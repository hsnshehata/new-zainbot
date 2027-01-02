'use strict';

// scripts/backfill-last-message-at.js
// Backfills the stored `lastMessageAt` field on Conversation documents using
// an in-MongoDB aggregation ($match + $project with $max) and bounded
// bulkWrite batches.
//
// Rollout context:
// - Intended to run between Deploy 1 (which starts maintaining lastMessageAt on
//   writes) and Deploy 2 (which switches inbox list sorting to use lastMessageAt).
// - Operates on the native `conversations` collection directly so it works both
//   before and after `lastMessageAt` is declared on the Mongoose schema.
//
// Safety & idempotency contract:
// - Never loads whole Conversation documents or `messages` arrays into Node.
// - Computes max(messages.timestamp) inside MongoDB, ignoring messages with
//   missing, null, or non-Date timestamps; skips empty-message conversations.
// - Skips conversations whose stored `lastMessageAt` already equals the computed
//   value (both inside the aggregation and via optimistic concurrency filters in
//   bulkWrite so concurrent live writes are never clobbered).
// - Exits non-zero if any batch fails or if arguments/configuration are invalid.
//
// Usage:
//   MONGODB_URI="mongodb://..." node scripts/backfill-last-message-at.js [options]
//
// Options:
//   --dry-run           Report counts only; write nothing to MongoDB.
//   --limit N           Process at most N conversations that need backfilling.
//   --batch-size N      Number of updates per bulkWrite call (default: 500).
//   --help, -h          Print this usage information and exit.

const path = require('path');
const mongoose = require('mongoose');

const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_COLLECTION_NAME = 'conversations';
const LOG_PREFIX = '[backfill-last-message-at]';

function formatUsage() {
  return [
    'Usage: node scripts/backfill-last-message-at.js [--dry-run] [--limit N] [--batch-size N]',
    '',
    'Options:',
    '  --dry-run         Report counts only, write nothing',
    '  --limit N         Maximum number of conversations needing backfill to process',
    `  --batch-size N    Bounded bulkWrite batch size (default: ${DEFAULT_BATCH_SIZE})`,
    '  --help, -h        Show this help message',
  ].join('\n');
}

function parsePositiveInt(flagName, rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    throw new Error(`${flagName} requires a positive integer value`);
  }
  const str = String(rawValue).trim();
  if (!/^[1-9]\d*$/.test(str)) {
    throw new Error(`${flagName} must be a positive integer, got "${rawValue}"`);
  }
  const parsed = Number(str);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${flagName} must be a safe positive integer, got "${rawValue}"`);
  }
  return parsed;
}

function parseCliArgs(argv) {
  const options = {
    dryRun: false,
    limit: null,
    batchSize: DEFAULT_BATCH_SIZE,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    if (arg === '--limit') {
      i += 1;
      options.limit = parsePositiveInt('--limit', argv[i]);
      continue;
    }

    if (arg.startsWith('--limit=')) {
      options.limit = parsePositiveInt('--limit', arg.slice('--limit='.length));
      continue;
    }

    if (arg === '--batch-size') {
      i += 1;
      options.batchSize = parsePositiveInt('--batch-size', argv[i]);
      continue;
    }

    if (arg.startsWith('--batch-size=')) {
      options.batchSize = parsePositiveInt('--batch-size', arg.slice('--batch-size='.length));
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }

    throw new Error(`Unexpected positional argument: ${arg}`);
  }

  return options;
}

function createScriptLogger(log = console) {
  const infoFn =
    typeof log.info === 'function'
      ? log.info.bind(log)
      : typeof log.log === 'function'
        ? log.log.bind(log)
        : console.log.bind(console);
  const warnFn = typeof log.warn === 'function' ? log.warn.bind(log) : infoFn;
  const errorFn =
    typeof log.error === 'function' ? log.error.bind(log) : console.error.bind(console);

  return {
    info(event, meta) {
      if (meta !== undefined) {
        infoFn(`${LOG_PREFIX} ${event} ${JSON.stringify(meta)}`);
      } else {
        infoFn(`${LOG_PREFIX} ${event}`);
      }
    },
    warn(event, meta) {
      if (meta !== undefined) {
        warnFn(`${LOG_PREFIX} ${event} ${JSON.stringify(meta)}`);
      } else {
        warnFn(`${LOG_PREFIX} ${event}`);
      }
    },
    error(event, meta) {
      if (meta !== undefined) {
        errorFn(`${LOG_PREFIX} ${event} ${JSON.stringify(meta)}`);
      } else {
        errorFn(`${LOG_PREFIX} ${event}`);
      }
    },
  };
}

/**
 * Builds the MongoDB aggregation pipeline that computes max(messages.timestamp)
 * inside MongoDB and streams only `{ _id, lastMessageAt, computedLastMessageAt }`
 * for conversations that actually need `lastMessageAt` written or updated.
 */
function buildBackfillPipeline({ limit = null } = {}) {
  if (limit !== null && limit !== undefined) {
    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new Error(`limit must be a positive integer, got ${limit}`);
    }
  }

  const pipeline = [
    // Skip empty-message or missing-messages documents before doing array work.
    {
      $match: {
        'messages.0': { $exists: true },
      },
    },
    // Compute max(messages.timestamp) across valid Date timestamps inside
    // MongoDB without loading whole Conversation documents into Node.
    {
      $project: {
        _id: 1,
        lastMessageAt: 1,
        computedLastMessageAt: {
          $cond: [
            { $isArray: '$messages' },
            {
              $max: {
                $map: {
                  input: {
                    $filter: {
                      input: '$messages',
                      as: 'msg',
                      cond: { $eq: [{ $type: '$$msg.timestamp' }, 'date'] },
                    },
                  },
                  as: 'msg',
                  in: '$$msg.timestamp',
                },
              },
            },
            null,
          ],
        },
      },
    },
    // Keep only conversations with a valid computed timestamp whose stored
    // lastMessageAt does not already equal it.
    {
      $match: {
        computedLastMessageAt: { $type: 'date' },
        $expr: { $ne: ['$lastMessageAt', '$computedLastMessageAt'] },
      },
    },
  ];

  if (limit !== null && limit !== undefined) {
    pipeline.push({ $limit: limit });
  }

  return pipeline;
}

/**
 * Builds an idempotent bulkWrite updateOne operation with an optimistic
 * concurrency check on the observed `lastMessageAt` value so concurrent live
 * updates are never overwritten.
 */
function buildBulkUpdateOp(doc) {
  const filter =
    doc.lastMessageAt === undefined
      ? { _id: doc._id, lastMessageAt: { $exists: false } }
      : { _id: doc._id, lastMessageAt: doc.lastMessageAt };

  return {
    updateOne: {
      filter,
      update: {
        $set: { lastMessageAt: doc.computedLastMessageAt },
      },
    },
  };
}

function isValidDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

async function backfillLastMessageAt({
  collection,
  dryRun = false,
  limit = null,
  batchSize = DEFAULT_BATCH_SIZE,
  log = console,
}) {
  if (!collection || typeof collection.aggregate !== 'function' || typeof collection.bulkWrite !== 'function') {
    throw new Error('A valid MongoDB collection with aggregate() and bulkWrite() is required');
  }
  if (!Number.isSafeInteger(batchSize) || batchSize <= 0) {
    throw new Error(`batchSize must be a positive integer, got ${batchSize}`);
  }
  if (limit !== null && limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)) {
    throw new Error(`limit must be a positive integer, got ${limit}`);
  }

  const logger = createScriptLogger(log);
  const pipeline = buildBackfillPipeline({ limit });

  const summary = {
    dryRun: Boolean(dryRun),
    scanned: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    wouldUpdate: 0,
    batches: 0,
    failedBatches: 0,
  };

  logger.info('starting', {
    dryRun: summary.dryRun,
    limit: limit ?? null,
    batchSize,
    collection: collection.collectionName || DEFAULT_COLLECTION_NAME,
  });

  let batch = [];

  async function flushBatch() {
    if (batch.length === 0) return;

    const currentBatch = batch;
    batch = [];
    const batchNumber = summary.batches + 1;

    if (summary.dryRun) {
      summary.wouldUpdate += currentBatch.length;
      summary.batches += 1;
      logger.info('dry_run_batch', {
        batch: batchNumber,
        size: currentBatch.length,
      });
      return;
    }

    try {
      const result = await collection.bulkWrite(currentBatch, { ordered: false });
      const modified = Number(result?.modifiedCount ?? result?.nModified ?? 0);
      const skippedInBatch = Math.max(0, currentBatch.length - modified);

      summary.updated += modified;
      summary.skipped += skippedInBatch;
      summary.wouldUpdate += currentBatch.length;
      summary.batches += 1;

      logger.info('batch_complete', {
        batch: batchNumber,
        size: currentBatch.length,
        updated: modified,
        skipped: skippedInBatch,
      });
    } catch (error) {
      summary.batches += 1;
      summary.failedBatches += 1;

      if (error && error.result && Array.isArray(error.writeErrors) && error.writeErrors.length > 0) {
        const modified = Number(error.result.modifiedCount ?? error.result.nModified ?? 0);
        const failedInBatch = error.writeErrors.length;
        const skippedInBatch = Math.max(0, currentBatch.length - modified - failedInBatch);

        summary.updated += modified;
        summary.skipped += skippedInBatch;
        summary.failed += failedInBatch;
      } else {
        summary.failed += currentBatch.length;
      }

      logger.error('batch_failed', {
        batch: batchNumber,
        size: currentBatch.length,
        error: error && error.message ? error.message : String(error),
      });
    }
  }

  const cursor = collection.aggregate(pipeline, {
    allowDiskUse: true,
    batchSize,
  });

  try {
    for await (const doc of cursor) {
      summary.scanned += 1;

      const computed = doc.computedLastMessageAt;
      if (!isValidDate(computed)) {
        summary.skipped += 1;
        continue;
      }

      if (isValidDate(doc.lastMessageAt) && doc.lastMessageAt.getTime() === computed.getTime()) {
        summary.skipped += 1;
        continue;
      }

      batch.push(buildBulkUpdateOp(doc));
      if (batch.length >= batchSize) {
        await flushBatch();
      }
    }

    await flushBatch();
  } finally {
    if (typeof cursor.close === 'function') {
      await cursor.close();
    }
  }

  logger.info('summary', {
    dryRun: summary.dryRun,
    scanned: summary.scanned,
    updated: summary.updated,
    skipped: summary.skipped,
    failed: summary.failed,
    wouldUpdate: summary.wouldUpdate,
    batches: summary.batches,
    failedBatches: summary.failedBatches,
  });

  return summary;
}

async function main(argv = process.argv.slice(2), env = process.env, log = console) {
  const options = parseCliArgs(argv);

  if (options.help) {
    const out = typeof log.log === 'function' ? log.log.bind(log) : console.log.bind(console);
    out(formatUsage());
    return null;
  }

  if (env === process.env) {
    require('dotenv').config({
      path: path.resolve(__dirname, '..', '.env'),
      override: false,
    });
  }

  const uri = (env.MONGODB_URI || env.MONGO_URI || '').trim();
  if (!uri) {
    throw new Error('MONGODB_URI (or MONGO_URI) is required');
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
  });

  try {
    const collection = mongoose.connection.collection(DEFAULT_COLLECTION_NAME);
    return await backfillLastMessageAt({
      collection,
      dryRun: options.dryRun,
      limit: options.limit,
      batchSize: options.batchSize,
      log,
    });
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main()
    .then((summary) => {
      if (summary && (summary.failed > 0 || summary.failedBatches > 0)) {
        process.exit(1);
      }
    })
    .catch((error) => {
      console.error(
        `${LOG_PREFIX} fatal ${JSON.stringify({ error: error && error.message ? error.message : String(error) })}`
      );
      process.exit(1);
    });
}

module.exports = {
  DEFAULT_BATCH_SIZE,
  DEFAULT_COLLECTION_NAME,
  LOG_PREFIX,
  formatUsage,
  parseCliArgs,
  buildBackfillPipeline,
  buildBulkUpdateOp,
  backfillLastMessageAt,
  main,
};
