'use strict';

// Real-Mongo tests for Conversation.lastMessageAt deploy 1:
// - Schema field (Date, default: null) and compound index { botId: 1, lastMessageAt: -1 }
// - pre('save') hook keeps lastMessageAt up to date when messages change, never lowers it,
//   ignores missing/invalid timestamps, leaves the field alone when messages did not change,
//   and NEVER breaks a conversation save even if the hook's own computation (or logger) throws.
// - Atomic $push + $max updateOne paths (copilotService & assistantWriteTools).
// - Guard test ensuring no route or Conversation-touching controller references lastMessageAt
//   so deploy 1 cannot silently become deploy 2.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';
process.env.CREDENTIAL_ENCRYPTION_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY || `base64:${Buffer.alloc(32, 7).toString('base64')}`;
process.env.NODE_ENV = 'test';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const logger = require('../server/logger');
const User = require('../server/models/User');
const Bot = require('../server/models/Bot');
const Conversation = require('../server/models/Conversation');
const CopilotDraft = require('../server/models/CopilotDraft');
const { createCopilotService } = require('../server/services/copilotService');
const { createAssistantWriteTools } = require('../server/services/assistantWriteTools');

let mongod;
let user;
let bot;

const originalComputeNewestTimestamp = Conversation._lastMessageAtHelpers.computeNewestTimestamp;
const originalLoggerWarn = logger.warn;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-last-message-at-deploy1-test'));
  await Conversation.init();

  user = await User.create({
    username: 'lastmsg_deploy1_owner',
    email: 'lastmsg-deploy1@example.com',
    role: 'user',
    status: 'active',
  });
  bot = await Bot.create({
    name: 'LastMessageAt Deploy 1 Bot',
    userId: user._id,
    welcomeMessage: 'Welcome!',
  });
});

test.after(async () => {
  Conversation._lastMessageAtHelpers.computeNewestTimestamp = originalComputeNewestTimestamp;
  logger.warn = originalLoggerWarn;
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  Conversation._lastMessageAtHelpers.computeNewestTimestamp = originalComputeNewestTimestamp;
  logger.warn = originalLoggerWarn;
  await Conversation.deleteMany({});
  await CopilotDraft.deleteMany({});
});

test.afterEach(() => {
  Conversation._lastMessageAtHelpers.computeNewestTimestamp = originalComputeNewestTimestamp;
  logger.warn = originalLoggerWarn;
});

test('schema defines lastMessageAt (Date, default null) and compound index { botId: 1, lastMessageAt: -1 }', async () => {
  const pathDef = Conversation.schema.path('lastMessageAt');
  assert.ok(pathDef, 'lastMessageAt path must exist on conversationSchema');
  assert.equal(pathDef.instance, 'Date');
  assert.equal(pathDef.options.default, null);

  const emptyConv = await Conversation.create({
    botId: bot._id,
    userId: 'web_empty_user',
    channel: 'web',
    messages: [],
  });
  assert.equal(emptyConv.lastMessageAt, null);

  const indexes = await Conversation.collection.indexes();
  const hasCompoundIndex = indexes.some(
    (idx) => idx.key && idx.key.botId === 1 && idx.key.lastMessageAt === -1
  );
  assert.equal(hasCompoundIndex, true, 'compound index { botId: 1, lastMessageAt: -1 } must exist');
});

test('appending a message sets lastMessageAt to that message timestamp', async () => {
  const t1 = new Date('2026-12-16T10:00:00.000Z');
  const t2 = new Date('2026-12-16T10:05:30.000Z');

  const conv = await Conversation.create({
    botId: bot._id,
    userId: 'web_append_user',
    channel: 'web',
    messages: [],
  });
  assert.equal(conv.lastMessageAt, null);

  conv.messages.push({
    role: 'user',
    content: 'First message',
    timestamp: t1,
    messageId: 'msg_append_1',
  });
  await conv.save();

  const reloaded1 = await Conversation.findById(conv._id).lean();
  assert.equal(reloaded1.lastMessageAt.toISOString(), t1.toISOString());

  conv.messages.push({
    role: 'assistant',
    content: 'Second message',
    timestamp: t2,
    messageId: 'msg_append_2',
  });
  await conv.save();

  const reloaded2 = await Conversation.findById(conv._id).lean();
  assert.equal(reloaded2.lastMessageAt.toISOString(), t2.toISOString());
});

test('appending an older message does not lower lastMessageAt', async () => {
  const newerTs = new Date('2026-12-16T15:00:00.000Z');
  const olderTs = new Date('2026-12-15T08:00:00.000Z');

  const conv = await Conversation.create({
    botId: bot._id,
    userId: 'web_older_append_user',
    channel: 'web',
    messages: [
      { role: 'user', content: 'Newer message', timestamp: newerTs, messageId: 'msg_newer_1' },
    ],
  });
  assert.equal(conv.lastMessageAt.toISOString(), newerTs.toISOString());

  conv.messages.push({
    role: 'user',
    content: 'Backfilled older message',
    timestamp: olderTs,
    messageId: 'msg_older_1',
  });
  await conv.save();

  const reloaded = await Conversation.findById(conv._id).lean();
  assert.equal(reloaded.messages.length, 2);
  assert.equal(
    reloaded.lastMessageAt.toISOString(),
    newerTs.toISOString(),
    'appending an older message must never lower lastMessageAt'
  );
});

test('a message with a missing or invalid timestamp does not break the save and does not corrupt lastMessageAt', async () => {
  const validTs = new Date('2026-12-16T12:00:00.000Z');

  // 1) Missing timestamp (explicit null) on an empty conversation -> save succeeds, lastMessageAt stays null.
  const convEmpty = await Conversation.create({
    botId: bot._id,
    userId: 'web_missing_ts_empty',
    channel: 'web',
    messages: [],
  });
  convEmpty.messages.push({
    role: 'user',
    content: 'Null timestamp message',
    timestamp: null,
    messageId: 'msg_null_ts_1',
  });
  await convEmpty.save();

  const reloadedEmpty = await Conversation.findById(convEmpty._id).lean();
  assert.equal(reloadedEmpty.messages.length, 1);
  assert.equal(reloadedEmpty.messages[0].content, 'Null timestamp message');
  assert.equal(reloadedEmpty.lastMessageAt, null);

  // 2) Missing timestamp (explicit null) after a valid message -> save succeeds, lastMessageAt stays validTs.
  const convWithValid = await Conversation.create({
    botId: bot._id,
    userId: 'web_missing_ts_after_valid',
    channel: 'web',
    messages: [
      { role: 'user', content: 'Valid first', timestamp: validTs, messageId: 'msg_valid_1' },
    ],
  });
  assert.equal(convWithValid.lastMessageAt.toISOString(), validTs.toISOString());

  convWithValid.messages.push({
    role: 'assistant',
    content: 'Missing timestamp follow-up',
    timestamp: null,
    messageId: 'msg_null_ts_2',
  });
  await convWithValid.save();

  const reloadedValid = await Conversation.findById(convWithValid._id).lean();
  assert.equal(reloadedValid.messages.length, 2);
  assert.equal(reloadedValid.lastMessageAt.toISOString(), validTs.toISOString());

  // 3) Invalid Date timestamp placed directly on the subdoc (so pre('save') genuinely receives
  //    an Invalid Date instead of Mongoose's default Date.now) must not throw, must persist the
  //    message, and must not corrupt lastMessageAt.
  convWithValid.messages.push({
    role: 'user',
    content: 'Invalid date subdoc',
    timestamp: null,
    messageId: 'msg_invalid_date_1',
  });
  const invalidSubdoc = convWithValid.messages[convWithValid.messages.length - 1];
  invalidSubdoc._doc.timestamp = new Date('not-a-real-date');
  assert.ok(invalidSubdoc.timestamp instanceof Date);
  assert.equal(Number.isNaN(invalidSubdoc.timestamp.getTime()), true);
  await convWithValid.save({ validateBeforeSave: false });

  const reloadedAfterInvalid = await Conversation.findById(convWithValid._id).lean();
  assert.equal(reloadedAfterInvalid.messages.length, 3);
  assert.equal(reloadedAfterInvalid.messages[2].content, 'Invalid date subdoc');
  assert.equal(
    reloadedAfterInvalid.lastMessageAt.toISOString(),
    validTs.toISOString(),
    'invalid timestamp must not corrupt lastMessageAt'
  );

  // Also verify helper directly ignores missing/invalid/non-Date values without throwing.
  assert.equal(
    Conversation._lastMessageAtHelpers.computeNewestTimestamp(
      [
        { timestamp: null },
        { timestamp: undefined },
        { timestamp: new Date('invalid') },
        { timestamp: 'not-a-date' },
        { timestamp: 1234567890 },
        { timestamp: false },
        null,
      ],
      validTs
    ),
    null
  );

  // 4) Pre-existing corrupt non-Date timestamp on a message does not break a later save.
  const rawInsert = await Conversation.collection.insertOne({
    botId: bot._id,
    userId: 'web_corrupt_raw_ts',
    channel: 'web',
    messages: [{ role: 'user', content: 'Legacy corrupt', timestamp: null }],
  });
  const loadedCorrupt = await Conversation.findById(rawInsert.insertedId);
  loadedCorrupt.messages[0]._doc.timestamp = 'not-a-date';
  const newerTs = new Date('2026-12-16T18:00:00.000Z');
  loadedCorrupt.messages.push({
    role: 'assistant',
    content: 'Recovery reply',
    timestamp: newerTs,
    messageId: 'msg_recover_1',
  });
  await loadedCorrupt.save({ validateBeforeSave: false });

  const reloadedCorrupt = await Conversation.findById(rawInsert.insertedId).lean();
  assert.equal(reloadedCorrupt.messages.length, 2);
  assert.equal(reloadedCorrupt.lastMessageAt.toISOString(), newerTs.toISOString());
});

test('a save where messages did not change leaves lastMessageAt alone', async () => {
  // Case 1: Pre-backfill conversation with existing messages and lastMessageAt: null.
  // Updating non-message fields must leave lastMessageAt as null.
  const rawInsert = await Conversation.collection.insertOne({
    botId: bot._id,
    userId: 'web_pre_backfill_user',
    channel: 'web',
    isHumanHandling: false,
    lastMessageAt: null,
    messages: [
      { role: 'user', content: 'Old message before deploy 1', timestamp: new Date('2026-12-10T10:00:00.000Z') },
    ],
  });

  const preBackfill = await Conversation.findById(rawInsert.insertedId);
  preBackfill.isHumanHandling = true;
  preBackfill.category = 'order';
  await preBackfill.save();

  const reloadedPreBackfill = await Conversation.findById(rawInsert.insertedId).lean();
  assert.equal(reloadedPreBackfill.isHumanHandling, true);
  assert.equal(reloadedPreBackfill.category, 'order');
  assert.equal(
    reloadedPreBackfill.lastMessageAt,
    null,
    'saving non-message fields must leave lastMessageAt untouched (still null)'
  );

  // Case 2: Conversation with an existing lastMessageAt — mutating username/mute must leave it untouched
  // and not even invoke computeNewestTimestamp.
  let computeCalls = 0;
  Conversation._lastMessageAtHelpers.computeNewestTimestamp = (...args) => {
    computeCalls += 1;
    return originalComputeNewestTimestamp(...args);
  };

  const ts = new Date('2026-12-16T14:00:00.000Z');
  const conv = await Conversation.create({
    botId: bot._id,
    userId: 'web_non_msg_save',
    channel: 'web',
    messages: [{ role: 'user', content: 'Hello', timestamp: ts, messageId: 'msg_non_msg_1' }],
  });
  assert.equal(computeCalls, 1);

  conv.username = 'Updated Name';
  conv.mutedBy = 'owner_keyword';
  await conv.save();

  assert.equal(computeCalls, 1, 'hook must skip computation when messages did not change');
  const reloadedConv = await Conversation.findById(conv._id).lean();
  assert.equal(reloadedConv.username, 'Updated Name');
  assert.equal(reloadedConv.lastMessageAt.toISOString(), ts.toISOString());
});

test('CRITICAL: if the hook computation throws, conversation.save() still succeeds, logs, leaves lastMessageAt untouched, and persists the message', async () => {
  const t1 = new Date('2026-12-16T09:00:00.000Z');
  const t2 = new Date('2026-12-16T09:30:00.000Z');
  const t3 = new Date('2026-12-16T09:45:00.000Z');

  const conv = await Conversation.create({
    botId: bot._id,
    userId: 'whatsapp_merchant_critical_save',
    channel: 'whatsapp',
    messages: [{ role: 'user', content: 'Initial order inquiry', timestamp: t1, messageId: 'msg_crit_1' }],
  });
  assert.equal(conv.lastMessageAt.toISOString(), t1.toISOString());

  // 1) Stub the helper the hook uses so its computation throws unconditionally.
  const warnLogs = [];
  logger.warn = (event, meta) => {
    warnLogs.push({ event, meta });
  };
  Conversation._lastMessageAtHelpers.computeNewestTimestamp = () => {
    throw new Error('simulated lastMessageAt computation failure');
  };

  conv.messages.push({
    role: 'user',
    content: 'Merchant customer message that MUST NOT be lost',
    timestamp: t2,
    messageId: 'msg_crit_2',
  });

  // Save MUST resolve without throwing.
  await assert.doesNotReject(async () => {
    await conv.save();
  });

  // Verify the message was actually persisted to MongoDB and lastMessageAt was left untouched.
  const persistedAfterThrow = await Conversation.findById(conv._id).lean();
  assert.equal(persistedAfterThrow.messages.length, 2, 'message must be persisted in MongoDB');
  assert.equal(
    persistedAfterThrow.messages[1].content,
    'Merchant customer message that MUST NOT be lost'
  );
  assert.equal(persistedAfterThrow.messages[1].messageId, 'msg_crit_2');
  assert.equal(
    persistedAfterThrow.lastMessageAt.toISOString(),
    t1.toISOString(),
    'lastMessageAt must be left untouched when hook computation throws'
  );
  assert.equal(warnLogs.length, 1, 'hook failure must be logged');
  assert.equal(warnLogs[0].event, 'conversation_last_message_at_sync_failed');
  assert.match(warnLogs[0].meta.err, /simulated lastMessageAt computation failure/);

  // 2) Even if BOTH the computation AND logger.warn throw, save() STILL succeeds and persists the message.
  logger.warn = () => {
    throw new Error('simulated logger outage');
  };
  conv.messages.push({
    role: 'assistant',
    content: 'Reply saved even when both hook and logger fail',
    timestamp: t3,
    messageId: 'msg_crit_3',
  });

  await assert.doesNotReject(async () => {
    await conv.save();
  });

  const persistedAfterDoubleThrow = await Conversation.findById(conv._id).lean();
  assert.equal(persistedAfterDoubleThrow.messages.length, 3);
  assert.equal(
    persistedAfterDoubleThrow.messages[2].content,
    'Reply saved even when both hook and logger fail'
  );
  assert.equal(persistedAfterDoubleThrow.lastMessageAt.toISOString(), t1.toISOString());
});

test('atomic updateOne $push paths (copilotService & assistantWriteTools) update lastMessageAt via $max and never lower it', async () => {
  // 1) copilotService.approveAndSendDraft -> ConversationModel.updateOne with $push + $max
  const preBackfillConv = await Conversation.collection.insertOne({
    botId: bot._id,
    userId: 'whatsapp_201001234567',
    channel: 'whatsapp',
    isHumanHandling: false,
    lastMessageAt: null,
    messages: [
      { role: 'user', content: 'Price?', timestamp: new Date('2026-12-16T08:00:00.000Z') },
    ],
  });

  const draft = await CopilotDraft.create({
    draftCode: 'COP12345',
    botId: bot._id,
    merchantUserId: user._id,
    conversationId: preBackfillConv.insertedId,
    channel: 'whatsapp',
    customerUserId: 'whatsapp_201001234567',
    customerName: 'Ahmed',
    suggestedReply: 'Price is 200 EGP',
    status: 'pending',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const copilot = createCopilotService({
    Conversation,
    CopilotDraft,
    Bot,
    channelGuard: { assertBotAllowed: () => {} },
    channelDeliveryService: { deliverReply: async () => true },
    auditService: { recordAudit: async () => {} },
  });

  const copilotRes = await copilot.approveAndSendDraft({
    draftId: draft._id,
    merchantUserId: user._id,
    actorUserId: user._id,
    approvedVia: 'telegram',
  });
  assert.equal(copilotRes.ok, true);

  const afterCopilot = await Conversation.findById(preBackfillConv.insertedId).lean();
  assert.equal(afterCopilot.messages.length, 2);
  assert.ok(afterCopilot.lastMessageAt instanceof Date, 'copilot updateOne must set lastMessageAt');
  assert.equal(
    afterCopilot.lastMessageAt.toISOString(),
    afterCopilot.messages[1].timestamp.toISOString()
  );

  // 2) assistantWriteTools message_customer -> Conversation.updateOne with $push + $max
  //    First verify it sets lastMessageAt from null, then verify $max never lowers a newer timestamp.
  const nullConv = await Conversation.create({
    botId: bot._id,
    userId: 'whatsapp_201007776666',
    channel: 'whatsapp',
    messages: [],
  });
  assert.equal(nullConv.lastMessageAt, null);

  const futureTs = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const futureConv = await Conversation.create({
    botId: bot._id,
    userId: 'whatsapp_201009998888',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'Future msg', timestamp: futureTs, messageId: 'msg_future_1' },
    ],
  });
  assert.equal(futureConv.lastMessageAt.toISOString(), futureTs.toISOString());

  const writeTools = createAssistantWriteTools({
    Bot,
    Conversation,
    channelGuard: { assertBotAllowed: () => {} },
    channelDeliveryService: { deliverReply: async () => true },
  });

  await writeTools.executeAction({
    merchantUserId: user._id,
    pendingAction: {
      _id: new mongoose.Types.ObjectId(),
      toolName: 'message_customer',
      proposedPayload: {
        botId: String(bot._id),
        conversationId: String(nullConv._id),
        customerName: 'Customer',
        text: 'Hello from assistant tool (null -> set)',
      },
    },
  });

  const afterNullWriteTool = await Conversation.findById(nullConv._id).lean();
  assert.equal(afterNullWriteTool.messages.length, 1);
  assert.ok(afterNullWriteTool.lastMessageAt instanceof Date);
  assert.equal(
    afterNullWriteTool.lastMessageAt.toISOString(),
    afterNullWriteTool.messages[0].timestamp.toISOString()
  );

  await writeTools.executeAction({
    merchantUserId: user._id,
    pendingAction: {
      _id: new mongoose.Types.ObjectId(),
      toolName: 'message_customer',
      proposedPayload: {
        botId: String(bot._id),
        conversationId: String(futureConv._id),
        customerName: 'Customer',
        text: 'Hello from assistant tool (must not lower)',
      },
    },
  });

  const afterWriteTool = await Conversation.findById(futureConv._id).lean();
  assert.equal(afterWriteTool.messages.length, 2);
  assert.equal(
    afterWriteTool.lastMessageAt.toISOString(),
    futureTs.toISOString(),
    '$max must never lower lastMessageAt below an existing newer timestamp'
  );
});

test('GUARD: routes and controllers may read lastMessageAt but never write it, and only behind the sort flag', () => {
  const repoRoot = path.resolve(__dirname, '..');
  const dirsToScan = [
    path.join(repoRoot, 'server', 'routes'),
    path.join(repoRoot, 'server', 'controllers'),
  ];

  // Pre-existing unrelated file that writes ChatCustomer.lastMessageAt (does not reference Conversation).
  const allowedUnrelatedChatCustomerFile = path.join('server', 'controllers', 'chatCustomersController.js');

  function collectJsFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return collectJsFiles(fullPath);
      if (entry.isFile() && entry.name.endsWith('.js')) return [fullPath];
      return [];
    });
  }

  const writeViolations = [];
  for (const dir of dirsToScan) {
    for (const filePath of collectJsFiles(dir)) {
      const relPath = path.relative(repoRoot, filePath).split(path.sep).join('/');
      const source = fs.readFileSync(filePath, 'utf8');
      if (!/\blastMessageAt\b/.test(source)) continue;

      if (relPath === allowedUnrelatedChatCustomerFile) {
        // Double-check this pre-existing file still has nothing to do with Conversation.
        assert.equal(
          /\bConversation\b/.test(source),
          false,
          `${relPath} must not reference Conversation alongside lastMessageAt`
        );
        continue;
      }

      // Deploy 2 reads the field. The write side stays in the model hook and the
      // two $push paths in server/services, so a route or controller that writes
      // it is a regression, not a feature.
      const writesField =
        /\$(set|max|min|inc|push)[^;]{0,200}lastMessageAt/.test(source) ||
        /\blastMessageAt\s*=(?!=)/.test(source);

      if (writesField) writeViolations.push(relPath);
    }
  }

  assert.deepEqual(
    writeViolations,
    [],
    `Routes and controllers must not write lastMessageAt; found in: ${writeViolations.join(', ')}`
  );

  // Any reader must sit behind the flag, so merging the branch changes no inbox
  // until the backfill has run and the flag is turned on deliberately.
  const controllerSource = fs.readFileSync(
    path.join(repoRoot, 'server', 'controllers', 'messagesController.js'),
    'utf8'
  );
  const routeSource = fs.readFileSync(
    path.join(repoRoot, 'server', 'routes', 'messages.js'),
    'utf8'
  );

  assert.match(controllerSource, /INBOX_LAST_MESSAGE_AT_SORT === 'on'/);
  assert.match(routeSource, /INBOX_LAST_MESSAGE_AT_SORT === 'on'/);
});
