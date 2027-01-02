'use strict';

// Real-Mongo tests for scripts/backfill-last-message-at.js using MongoMemoryServer.
// Verifies in-MongoDB $max aggregation projection (no full conversations loaded
// into Node), empty/missing-timestamp safety, --dry-run read-only behavior,
// idempotent re-runs, bounded bulkWrite batching, --limit enforcement,
// optimistic concurrency safety, batch failure accounting, and CLI exit codes.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Conversation = require('../server/models/Conversation');
const {
  LOG_PREFIX,
  parseCliArgs,
  buildBackfillPipeline,
  backfillLastMessageAt,
} = require('../scripts/backfill-last-message-at');

const SCRIPT_PATH = path.resolve(__dirname, '..', 'scripts', 'backfill-last-message-at.js');

let mongod;
let mongoUri;
const testBotId = new mongoose.Types.ObjectId();

function makeMemoryLog() {
  const entries = { info: [], warn: [], error: [] };
  return {
    entries,
    info(msg) {
      entries.info.push(msg);
    },
    warn(msg) {
      entries.warn.push(msg);
    },
    error(msg) {
      entries.error.push(msg);
    },
  };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  mongoUri = mongod.getUri('zainbot-backfill-last-message-at-test');
  await mongoose.connect(mongoUri);
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await Conversation.deleteMany({});
});

test('aggregation computes newest messages.timestamp per conversation and omits messages arrays from projected docs', async () => {
  const t1 = new Date('2026-12-10T08:00:00.000Z');
  const t2 = new Date('2026-12-12T15:45:00.000Z');
  const t3 = new Date('2026-12-11T12:30:00.000Z');

  // Out-of-order timestamps: newest (t2) is in the middle, not at the end.
  const outOfOrder = await Conversation.create({
    botId: testBotId,
    userId: 'user_out_of_order',
    channel: 'whatsapp',
    username: 'Sara',
    messages: [
      { role: 'user', content: 'first', timestamp: t1 },
      { role: 'assistant', content: 'newest-in-middle', timestamp: t2 },
      { role: 'user', content: 'older-at-end', timestamp: t3 },
    ],
  });

  // Conversation already holding the exact newest timestamp should be excluded by $match.
  await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'user_already_synced',
    channel: 'web',
    lastMessageAt: t3,
    messages: [
      { role: 'user', content: 'hello', timestamp: t1 },
      { role: 'assistant', content: 'hi', timestamp: t3 },
    ],
  });

  // Empty messages conversation should be excluded by $match.
  await Conversation.create({
    botId: testBotId,
    userId: 'user_empty',
    channel: 'instagram',
    messages: [],
  });

  // Stale lastMessageAt should be included so it gets corrected.
  const staleInsert = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'user_stale',
    channel: 'telegram',
    lastMessageAt: t1,
    messages: [
      { role: 'user', content: 'old', timestamp: t1 },
      { role: 'assistant', content: 'new', timestamp: t3 },
    ],
  });

  const projected = await Conversation.collection
    .aggregate(buildBackfillPipeline())
    .toArray();

  assert.equal(projected.length, 2);

  const byId = new Map(projected.map((doc) => [String(doc._id), doc]));
  const projOutOfOrder = byId.get(String(outOfOrder._id));
  const projStale = byId.get(String(staleInsert.insertedId));

  assert.ok(projOutOfOrder, 'out-of-order conversation should be selected');
  assert.equal(projOutOfOrder.computedLastMessageAt.toISOString(), t2.toISOString());
  assert.equal('messages' in projOutOfOrder, false, 'messages array must never be loaded into Node');
  assert.equal('userId' in projOutOfOrder, false, 'unneeded fields must not be projected');
  assert.equal('botId' in projOutOfOrder, false, 'unneeded fields must not be projected');

  assert.ok(projStale, 'stale conversation should be selected');
  assert.equal(projStale.computedLastMessageAt.toISOString(), t3.toISOString());
  assert.equal(projStale.lastMessageAt.toISOString(), t1.toISOString());
  assert.equal('messages' in projStale, false);
});

test('handles empty messages arrays, missing messages, and messages without timestamps safely without crashing', async () => {
  const validTs = new Date('2026-12-14T09:15:00.000Z');
  const newerTs = new Date('2026-12-15T18:20:00.000Z');

  const emptyConv = await Conversation.create({
    botId: testBotId,
    userId: 'empty_conv',
    channel: 'web',
    messages: [],
  });

  const missingMessagesField = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'missing_messages_field',
    channel: 'web',
  });

  const allMissingTimestamps = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'no_timestamps_at_all',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'missing timestamp field' },
      { role: 'assistant', content: 'null timestamp field', timestamp: null },
      { role: 'user', content: 'non-date timestamp', timestamp: 'not-a-date' },
    ],
  });

  const mixedTimestamps = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'mixed_timestamps',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'missing timestamp' },
      { role: 'assistant', content: 'null timestamp', timestamp: null },
      { role: 'user', content: 'older valid', timestamp: validTs },
      { role: 'assistant', content: 'newer valid', timestamp: newerTs },
    ],
  });

  const log = makeMemoryLog();
  const summary = await backfillLastMessageAt({
    collection: Conversation.collection,
    dryRun: false,
    log,
  });

  assert.equal(summary.scanned, 1);
  assert.equal(summary.updated, 1);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.failed, 0);

  const rawEmpty = await Conversation.collection.findOne({ _id: emptyConv._id });
  assert.equal('lastMessageAt' in rawEmpty, false, 'empty-message conversation must stay untouched');

  const rawMissingField = await Conversation.collection.findOne({ _id: missingMessagesField.insertedId });
  assert.equal('lastMessageAt' in rawMissingField, false, 'conversation missing messages field must stay untouched');

  const rawNoTs = await Conversation.collection.findOne({ _id: allMissingTimestamps.insertedId });
  assert.equal('lastMessageAt' in rawNoTs, false, 'conversation with no valid timestamps must stay untouched');

  const rawMixed = await Conversation.collection.findOne({ _id: mixedTimestamps.insertedId });
  assert.equal(rawMixed.lastMessageAt.toISOString(), newerTs.toISOString());
});

test('dry-run reports counts only and writes nothing to MongoDB', async () => {
  const ts1 = new Date('2026-12-13T10:00:00.000Z');
  const ts2 = new Date('2026-12-14T11:00:00.000Z');

  const conv1 = await Conversation.create({
    botId: testBotId,
    userId: 'dry_1',
    channel: 'whatsapp',
    messages: [{ role: 'user', content: 'hi', timestamp: ts1 }],
  });
  const conv2 = await Conversation.create({
    botId: testBotId,
    userId: 'dry_2',
    channel: 'web',
    messages: [{ role: 'user', content: 'hello', timestamp: ts2 }],
  });
  await Conversation.create({
    botId: testBotId,
    userId: 'dry_empty',
    channel: 'web',
    messages: [],
  });

  let bulkWriteCalls = 0;
  const wrappedCollection = {
    collectionName: Conversation.collection.collectionName,
    aggregate: (...args) => Conversation.collection.aggregate(...args),
    bulkWrite: async (...args) => {
      bulkWriteCalls += 1;
      return Conversation.collection.bulkWrite(...args);
    },
  };

  const log = makeMemoryLog();
  const summary = await backfillLastMessageAt({
    collection: wrappedCollection,
    dryRun: true,
    batchSize: 1,
    log,
  });

  assert.equal(bulkWriteCalls, 0, 'dry-run must never invoke bulkWrite');
  assert.equal(summary.dryRun, true);
  assert.equal(summary.scanned, 2);
  assert.equal(summary.wouldUpdate, 2);
  assert.equal(summary.updated, 0);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.failed, 0);

  const raw1 = await Conversation.collection.findOne({ _id: conv1._id });
  const raw2 = await Conversation.collection.findOne({ _id: conv2._id });
  assert.equal('lastMessageAt' in raw1, false, 'dry-run must not write lastMessageAt');
  assert.equal('lastMessageAt' in raw2, false, 'dry-run must not write lastMessageAt');
  assert.ok(log.entries.info.some((line) => line.startsWith(`${LOG_PREFIX} summary `)));
});

test('idempotency: skips already-equal conversations on first run and updates nothing on second run', async () => {
  const t1 = new Date('2026-12-10T09:00:00.000Z');
  const t2 = new Date('2026-12-15T16:00:00.000Z');
  const t3 = new Date('2026-12-16T20:00:00.000Z');

  const needsBackfill = await Conversation.create({
    botId: testBotId,
    userId: 'idem_needs',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'newer', timestamp: t2 },
      { role: 'assistant', content: 'older', timestamp: t1 },
    ],
  });

  const alreadyEqual = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'idem_equal',
    channel: 'web',
    lastMessageAt: t3,
    messages: [
      { role: 'user', content: 'hi', timestamp: t1 },
      { role: 'assistant', content: 'latest', timestamp: t3 },
    ],
  });

  const stale = await Conversation.collection.insertOne({
    botId: testBotId,
    userId: 'idem_stale',
    channel: 'facebook',
    lastMessageAt: t1,
    messages: [
      { role: 'user', content: 'old', timestamp: t1 },
      { role: 'user', content: 'new', timestamp: t3 },
    ],
  });

  const writtenIds = [];
  let bulkWriteCalls = 0;
  const spiedCollection = {
    collectionName: Conversation.collection.collectionName,
    aggregate: (...args) => Conversation.collection.aggregate(...args),
    bulkWrite: async (ops, opts) => {
      bulkWriteCalls += 1;
      for (const op of ops) {
        writtenIds.push(String(op.updateOne.filter._id));
      }
      return Conversation.collection.bulkWrite(ops, opts);
    },
  };

  const log = makeMemoryLog();
  const firstRun = await backfillLastMessageAt({
    collection: spiedCollection,
    dryRun: false,
    log,
  });

  assert.equal(firstRun.scanned, 2);
  assert.equal(firstRun.updated, 2);
  assert.equal(firstRun.skipped, 0);
  assert.equal(firstRun.failed, 0);
  assert.equal(bulkWriteCalls, 1);
  assert.equal(writtenIds.includes(String(alreadyEqual.insertedId)), false, 'already-equal doc must not be written');

  const rawNeeds = await Conversation.collection.findOne({ _id: needsBackfill._id });
  const rawEqual = await Conversation.collection.findOne({ _id: alreadyEqual.insertedId });
  const rawStale = await Conversation.collection.findOne({ _id: stale.insertedId });
  assert.equal(rawNeeds.lastMessageAt.toISOString(), t2.toISOString());
  assert.equal(rawEqual.lastMessageAt.toISOString(), t3.toISOString());
  assert.equal(rawStale.lastMessageAt.toISOString(), t3.toISOString());

  // Second run: zero documents scanned, zero bulkWrite calls, zero updates.
  bulkWriteCalls = 0;
  writtenIds.length = 0;
  const secondRun = await backfillLastMessageAt({
    collection: spiedCollection,
    dryRun: false,
    log,
  });

  assert.equal(bulkWriteCalls, 0, 'second run must issue zero bulkWrite calls');
  assert.equal(secondRun.scanned, 0);
  assert.equal(secondRun.updated, 0);
  assert.equal(secondRun.skipped, 0);
  assert.equal(secondRun.failed, 0);
});

test('--limit and --batch-size bound both processed count and bulkWrite batch sizes across incremental runs', async () => {
  const baseMs = new Date('2026-12-16T10:00:00.000Z').getTime();

  // 5 conversations needing backfill
  for (let i = 0; i < 5; i += 1) {
    await Conversation.create({
      botId: testBotId,
      userId: `limit_user_${i}`,
      channel: 'whatsapp',
      messages: [
        { role: 'user', content: `m1-${i}`, timestamp: new Date(baseMs + i * 1000) },
        { role: 'assistant', content: `m2-${i}`, timestamp: new Date(baseMs + i * 1000 + 500) },
      ],
    });
  }

  // 2 empty conversations that must not consume the limit
  for (let i = 0; i < 2; i += 1) {
    await Conversation.create({
      botId: testBotId,
      userId: `limit_empty_${i}`,
      channel: 'web',
      messages: [],
    });
  }

  const batchSizes = [];
  const spiedCollection = {
    collectionName: Conversation.collection.collectionName,
    aggregate: (...args) => Conversation.collection.aggregate(...args),
    bulkWrite: async (ops, opts) => {
      batchSizes.push(ops.length);
      return Conversation.collection.bulkWrite(ops, opts);
    },
  };

  const log = makeMemoryLog();

  // Run 1: limit=3, batchSize=2 -> should write 2 then 1 (total 3)
  const run1 = await backfillLastMessageAt({
    collection: spiedCollection,
    limit: 3,
    batchSize: 2,
    log,
  });

  assert.equal(run1.scanned, 3);
  assert.equal(run1.updated, 3);
  assert.equal(run1.failed, 0);
  assert.deepEqual(batchSizes, [2, 1]);

  const backfilledAfterRun1 = await Conversation.collection.countDocuments({
    lastMessageAt: { $type: 'date' },
  });
  assert.equal(backfilledAfterRun1, 3, '--limit 3 must backfill exactly 3 conversations');

  // Run 2: limit=3, batchSize=2 -> should write the remaining 2 in 1 batch
  batchSizes.length = 0;
  const run2 = await backfillLastMessageAt({
    collection: spiedCollection,
    limit: 3,
    batchSize: 2,
    log,
  });

  assert.equal(run2.scanned, 2);
  assert.equal(run2.updated, 2);
  assert.equal(run2.failed, 0);
  assert.deepEqual(batchSizes, [2]);

  const backfilledAfterRun2 = await Conversation.collection.countDocuments({
    lastMessageAt: { $type: 'date' },
  });
  assert.equal(backfilledAfterRun2, 5, 'all 5 non-empty conversations should now be backfilled');

  // Run 3: nothing left
  batchSizes.length = 0;
  const run3 = await backfillLastMessageAt({
    collection: spiedCollection,
    limit: 3,
    batchSize: 2,
    log,
  });

  assert.equal(run3.scanned, 0);
  assert.equal(run3.updated, 0);
  assert.deepEqual(batchSizes, []);
});

test('optimistic concurrency filter avoids clobbering a newer live lastMessageAt written mid-run', async () => {
  const olderTs = new Date('2026-12-15T10:00:00.000Z');
  const concurrentNewerTs = new Date('2026-12-16T22:00:00.000Z');

  const conv = await Conversation.create({
    botId: testBotId,
    userId: 'concurrent_user',
    channel: 'whatsapp',
    messages: [{ role: 'user', content: 'old', timestamp: olderTs }],
  });

  const racingCollection = {
    collectionName: Conversation.collection.collectionName,
    aggregate: (...args) => Conversation.collection.aggregate(...args),
    bulkWrite: async (ops, opts) => {
      // Simulate a live Deploy-1 write landing between aggregate and bulkWrite.
      await Conversation.collection.updateOne(
        { _id: conv._id },
        { $set: { lastMessageAt: concurrentNewerTs } }
      );
      return Conversation.collection.bulkWrite(ops, opts);
    },
  };

  const log = makeMemoryLog();
  const summary = await backfillLastMessageAt({
    collection: racingCollection,
    log,
  });

  assert.equal(summary.scanned, 1);
  assert.equal(summary.updated, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.failed, 0);

  const stored = await Conversation.collection.findOne({ _id: conv._id });
  assert.equal(
    stored.lastMessageAt.toISOString(),
    concurrentNewerTs.toISOString(),
    'concurrent newer lastMessageAt must not be overwritten by older computed value'
  );
});

test('records failed batch counts, logs with clear prefix, and continues remaining batches', async () => {
  const ts = new Date('2026-12-16T08:00:00.000Z');
  for (let i = 0; i < 4; i += 1) {
    await Conversation.create({
      botId: testBotId,
      userId: `fail_batch_${i}`,
      channel: 'web',
      messages: [{ role: 'user', content: `msg ${i}`, timestamp: ts }],
    });
  }

  let callCount = 0;
  const flakyCollection = {
    collectionName: Conversation.collection.collectionName,
    aggregate: (...args) => Conversation.collection.aggregate(...args),
    bulkWrite: async (ops, opts) => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error('simulated transient batch write error');
      }
      return Conversation.collection.bulkWrite(ops, opts);
    },
  };

  const log = makeMemoryLog();
  const summary = await backfillLastMessageAt({
    collection: flakyCollection,
    batchSize: 2,
    log,
  });

  assert.equal(summary.scanned, 4);
  assert.equal(summary.failed, 2);
  assert.equal(summary.failedBatches, 1);
  assert.equal(summary.updated, 2);
  assert.equal(summary.batches, 2);
  assert.ok(
    log.entries.error.some(
      (line) => line.startsWith(`${LOG_PREFIX} batch_failed `) && line.includes('simulated transient batch write error')
    )
  );
});

test('CLI honors --dry-run, --limit, --batch-size, prints summary, and rejects invalid arguments with non-zero exit', async () => {
  const ts1 = new Date('2026-12-15T01:00:00.000Z');
  const ts2 = new Date('2026-12-15T02:00:00.000Z');
  const ts3 = new Date('2026-12-15T03:00:00.000Z');

  for (const [idx, ts] of [ts1, ts2, ts3].entries()) {
    await Conversation.create({
      botId: testBotId,
      userId: `cli_user_${idx}`,
      channel: 'whatsapp',
      messages: [{ role: 'user', content: `hello ${idx}`, timestamp: ts }],
    });
  }

  const cliEnv = {
    ...process.env,
    MONGODB_URI: mongoUri,
    MONGO_URI: '',
  };

  // 1) --dry-run writes nothing and exits 0.
  const dryRes = spawnSync(process.execPath, [SCRIPT_PATH, '--dry-run', '--limit', '2', '--batch-size', '1'], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.equal(dryRes.status, 0, `dry-run exited ${dryRes.status}: ${dryRes.stderr}`);
  assert.match(dryRes.stdout, /\[backfill-last-message-at\] summary /);
  assert.match(dryRes.stdout, /"scanned":2/);
  assert.match(dryRes.stdout, /"updated":0/);
  assert.match(dryRes.stdout, /"failed":0/);
  assert.equal(
    await Conversation.collection.countDocuments({ lastMessageAt: { $type: 'date' } }),
    0,
    'CLI --dry-run must not write to MongoDB'
  );

  // 2) Apply with --limit=2 --batch-size=2 writes exactly 2 docs.
  const limitRes = spawnSync(process.execPath, [SCRIPT_PATH, '--limit=2', '--batch-size=2'], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.equal(limitRes.status, 0, `apply --limit=2 exited ${limitRes.status}: ${limitRes.stderr}`);
  assert.match(limitRes.stdout, /"scanned":2/);
  assert.match(limitRes.stdout, /"updated":2/);
  assert.equal(
    await Conversation.collection.countDocuments({ lastMessageAt: { $type: 'date' } }),
    2
  );

  // 3) Apply remaining 1 doc, then verify second full run updates 0.
  const finishRes = spawnSync(process.execPath, [SCRIPT_PATH], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.equal(finishRes.status, 0, `finish run exited ${finishRes.status}: ${finishRes.stderr}`);
  assert.match(finishRes.stdout, /"updated":1/);

  const secondRes = spawnSync(process.execPath, [SCRIPT_PATH], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.equal(secondRes.status, 0, `second run exited ${secondRes.status}: ${secondRes.stderr}`);
  assert.match(secondRes.stdout, /"scanned":0/);
  assert.match(secondRes.stdout, /"updated":0/);

  // 4) Invalid CLI arguments exit non-zero.
  const badLimit = spawnSync(process.execPath, [SCRIPT_PATH, '--limit', '0'], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.notEqual(badLimit.status, 0, '--limit 0 must exit non-zero');

  const unknownFlag = spawnSync(process.execPath, [SCRIPT_PATH, '--dryrun'], {
    env: cliEnv,
    encoding: 'utf8',
  });
  assert.notEqual(unknownFlag.status, 0, 'unknown flag must exit non-zero');

  // Unit check of parseCliArgs defaults & errors.
  assert.deepEqual(parseCliArgs([]), {
    dryRun: false,
    limit: null,
    batchSize: 500,
    help: false,
  });
  assert.throws(() => parseCliArgs(['--batch-size', '-1']), /positive integer/);
  assert.throws(() => parseCliArgs(['--limit', 'abc']), /positive integer/);
});

test('CLI exits non-zero when a MongoDB bulkWrite batch fails while still recording partial updates', async () => {
  const ts1 = new Date('2026-12-16T05:00:00.000Z');
  const ts2 = new Date('2026-12-16T06:00:00.000Z');

  const okConv = await Conversation.create({
    botId: testBotId,
    userId: 'partial_ok_user',
    channel: 'whatsapp',
    messages: [{ role: 'user', content: 'ok', timestamp: ts1 }],
  });
  const blockedConv = await Conversation.create({
    botId: testBotId,
    userId: 'reject_last_message_at',
    channel: 'whatsapp',
    messages: [{ role: 'user', content: 'blocked', timestamp: ts2 }],
  });

  // Add a temporary collection validator that rejects setting lastMessageAt on
  // the blocked document so MongoDB raises a real MongoBulkWriteError.
  await mongoose.connection.db.command({
    collMod: Conversation.collection.collectionName,
    validator: {
      $nor: [
        {
          userId: 'reject_last_message_at',
          lastMessageAt: { $exists: true },
        },
      ],
    },
    validationLevel: 'strict',
    validationAction: 'error',
  });

  try {
    const cliEnv = {
      ...process.env,
      MONGODB_URI: mongoUri,
      MONGO_URI: '',
    };

    const res = spawnSync(process.execPath, [SCRIPT_PATH, '--batch-size', '10'], {
      env: cliEnv,
      encoding: 'utf8',
    });

    assert.equal(res.status, 1, `expected non-zero exit on batch failure, got ${res.status}`);
    assert.match(res.stderr, /\[backfill-last-message-at\] batch_failed /);
    assert.match(res.stdout, /\[backfill-last-message-at\] summary /);
    assert.match(res.stdout, /"scanned":2/);
    assert.match(res.stdout, /"updated":1/);
    assert.match(res.stdout, /"failed":1/);

    const storedOk = await Conversation.collection.findOne({ _id: okConv._id });
    const storedBlocked = await Conversation.collection.findOne({ _id: blockedConv._id });
    assert.equal(storedOk.lastMessageAt.toISOString(), ts1.toISOString());
    assert.equal('lastMessageAt' in storedBlocked, false);
  } finally {
    await mongoose.connection.db.command({
      collMod: Conversation.collection.collectionName,
      validator: {},
      validationLevel: 'off',
    });
  }
});
