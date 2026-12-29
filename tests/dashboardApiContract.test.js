'use strict';

// A05 — API boundary contracts for dashboard-consumed endpoints
// (users/profile, bots, messages, chat-page link, catalog connectors).
// Read-only boundary assertions: no server behavior is changed by this file.
// Uses the exported Express app only (never startServer(), which has
// WhatsApp/job side effects). Mongoose models are stubbed deterministically
// per test and every stub is restored in afterEach — no database, no network,
// no providers, no read that can trigger a provider send.

const test = require('node:test');
const assert = require('node:assert/strict');
const supertest = require('supertest');

const app = require('../server/server');
const axios = require('axios');
const messagesRoutes = require('../server/routes/messages');
const User = require('../server/models/User');
const Bot = require('../server/models/Bot');
const ChatPage = require('../server/models/ChatPage');
const Conversation = require('../server/models/Conversation');
const CopilotDraft = require('../server/models/CopilotDraft');
const { signAccessToken } = require('../server/utils/authTokens');

const TEST_SECRET = 'test-only-secret-that-is-at-least-32-bytes-long';
const OWNER_ID = '507f191e810c19729de86001';
const OTHER_BOT_ID = '507f191e810c19729de86002';

function fakeUserDoc() {
  return {
    _id: OWNER_ID,
    username: 'contract_owner',
    email: 'owner@example.com',
    whatsapp: '',
    role: 'user',
    status: 'active',
    sessionVersion: 0,
    password: 'must-never-leak',
    googleId: 'must-never-leak',
    telegramLinkCode: 'must-never-leak',
    bots: [],
  };
}

// authenticate() calls `User.findById(id).select(...).lean()` while the
// users routes `await User.findById(id)` directly, so the stub must support
// both the select/lean chain and direct await (via then).
function stubAuthenticatedUser(doc) {
  const chain = {
    select() {
      return { lean: async () => doc };
    },
  };
  chain.then = (resolve) => Promise.resolve(doc).then(resolve);
  User.findById = () => chain;
}

function ownerToken() {
  return signAccessToken({
    _id: OWNER_ID,
    username: 'contract_owner',
    role: 'user',
    sessionVersion: 0,
  });
}

const originals = {
  userFindById: User.findById,
  botFindOne: Bot.findOne,
  chatPageFindOne: ChatPage.findOne,
  conversationAggregate: Conversation.aggregate,
  conversationFind: Conversation.find,
  conversationCountDocuments: Conversation.countDocuments,
  conversationBulkWrite: Conversation.bulkWrite,
  conversationFindByIdAndUpdate: Conversation.findByIdAndUpdate,
  copilotDraftFind: CopilotDraft.find,
  axiosGet: axios.get,
  dateNow: Date.now,
};

test.beforeEach(() => {
  process.env.JWT_SECRET = TEST_SECRET;
  process.env.NODE_ENV = 'test';
  messagesRoutes._usernameEnrichment.clearCooldown();
});

test.afterEach(() => {
  User.findById = originals.userFindById;
  Bot.findOne = originals.botFindOne;
  ChatPage.findOne = originals.chatPageFindOne;
  Conversation.aggregate = originals.conversationAggregate;
  Conversation.find = originals.conversationFind;
  Conversation.countDocuments = originals.conversationCountDocuments;
  Conversation.bulkWrite = originals.conversationBulkWrite;
  Conversation.findByIdAndUpdate = originals.conversationFindByIdAndUpdate;
  CopilotDraft.find = originals.copilotDraftFind;
  axios.get = originals.axiosGet;
  Date.now = originals.dateNow;
  messagesRoutes._usernameEnrichment.clearCooldown();
});

test('profile without a token is 401 with a stable error code', async () => {
  const res = await supertest(app).get('/api/users/profile');

  assert.equal(res.status, 401);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error, 'AUTH_REQUIRED');
});

test('profile with a malformed token is 401 INVALID_SESSION', async () => {
  const res = await supertest(app)
    .get('/api/users/profile')
    .set('Authorization', 'Bearer not-a-real-token');

  assert.equal(res.status, 401);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error, 'INVALID_SESSION');
});

test('profile returns the envelope shape and never leaks credentials', async () => {
  stubAuthenticatedUser(fakeUserDoc());

  const res = await supertest(app)
    .get('/api/users/profile')
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.data, 'profile must use the { success, data } envelope');
  assert.equal(res.body.data.username, 'contract_owner');
  assert.equal(res.body.data.role, 'user');
  for (const secret of ['password', 'sessionVersion', 'googleId', 'telegramLinkCode']) {
    assert.equal(
      res.body.data[secret],
      undefined,
      `profile must never expose ${secret}`
    );
  }
});

test('bot detail with a malformed id is 404 BOT_NOT_FOUND, never 500', async () => {
  stubAuthenticatedUser(fakeUserDoc());

  const res = await supertest(app)
    .get('/api/bots/not-an-object-id')
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'BOT_NOT_FOUND');
});

test("another user's bot is indistinguishable from a missing bot (404, no data)", async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => null;

  const res = await supertest(app)
    .get(`/api/bots/${OTHER_BOT_ID}`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'BOT_NOT_FOUND');
  assert.equal(res.body.data, undefined);
});

test('messages conversations without botId is 400 BOT_ID_REQUIRED, not an unfiltered read', async () => {
  stubAuthenticatedUser(fakeUserDoc());

  const res = await supertest(app)
    .get('/api/messages/conversations')
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'BOT_ID_REQUIRED');
});

test('messages conversations returns projected summaries without full messages arrays', async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({ _id: OTHER_BOT_ID, userId: OWNER_ID });

  let capturedPipeline = null;
  const lastTs = new Date('2026-12-16T12:00:00.000Z');
  const convId = '507f191e810c19729de86011';
  const emptyConvId = '507f191e810c19729de86012';
  const draftId = '507f191e810c19729de86021';

  Conversation.find = () => {
    throw new Error('GET /api/messages/conversations must project via aggregate, not Conversation.find');
  };
  Conversation.aggregate = async (pipeline) => {
    capturedPipeline = pipeline;
    return [
      {
        _id: convId,
        botId: OTHER_BOT_ID,
        userId: 'whatsapp_201001234567',
        username: 'Mona',
        channel: 'whatsapp',
        updatedAt: undefined,
        isHumanHandling: true,
        category: 'order',
        messageCount: 42,
        lastMessage: {
          _id: '507f191e810c19729de86031',
          messageId: 'wamid.123',
          role: 'assistant',
          content: 'Your order is confirmed.',
          timestamp: lastTs,
        },
        lastKnownPhone: '01001234567',
      },
      {
        _id: emptyConvId,
        botId: OTHER_BOT_ID,
        userId: 'web_guest_1',
        username: '',
        channel: 'web',
        updatedAt: null,
        isHumanHandling: false,
        category: '',
        messageCount: 0,
        lastMessage: null,
      },
    ];
  };
  CopilotDraft.find = () => ({
    sort: () => ({
      lean: async () => [
        {
          _id: draftId,
          conversationId: convId,
          suggestedReply: 'Draft reply text',
          status: 'pending',
        },
      ],
    }),
  });

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${OTHER_BOT_ID}`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 2);

  // Pipeline projects before sorting and applies no default pagination limit.
  assert.ok(Array.isArray(capturedPipeline), 'aggregate pipeline must be executed');
  const projectIdx = capturedPipeline.findIndex((s) => s.$project && s.$project.lastMessage);
  const sortIdx = capturedPipeline.findIndex((s) => s.$sort);
  assert.ok(projectIdx > 0 && sortIdx > projectIdx, 'summary $project must precede $sort');
  assert.equal(capturedPipeline.some((s) => s.$limit), false, 'default list must not paginate yet');
  assert.equal(capturedPipeline[projectIdx].$project.messages, undefined, 'messages array must not be projected');

  const [first, second] = res.body.data;
  assert.deepEqual(first, {
    _id: convId,
    botId: OTHER_BOT_ID,
    userId: 'whatsapp_201001234567',
    username: 'Mona',
    channel: 'whatsapp',
    updatedAt: lastTs.toISOString(),
    isHumanHandling: true,
    handoffCappedAt: null,
    handoffCount: 0,
    category: 'order',
    messageCount: 42,
    lastMessage: {
      _id: '507f191e810c19729de86031',
      messageId: 'wamid.123',
      role: 'assistant',
      sender: 'bot',
      content: 'Your order is confirmed.',
      text: 'Your order is confirmed.',
      timestamp: lastTs.toISOString(),
    },
    pendingDraft: {
      _id: draftId,
      conversationId: convId,
      suggestedReply: 'Draft reply text',
      status: 'pending',
    },
    hasPendingDraft: true,
  });
  assert.equal(first.messages, undefined, 'summary must omit messages array');
  assert.equal(first.lastKnownPhone, undefined, 'unneeded fields must not leak into summary');

  assert.equal(second.messageCount, 0);
  assert.equal(second.lastMessage, null);
  assert.equal(second.updatedAt, null);
  assert.equal(second.pendingDraft, null);
  assert.equal(second.hasPendingDraft, false);
  assert.equal(second.messages, undefined);
  assert.equal(second.handoffCappedAt, null);
});

test('a thread parked by the handoff cap reaches the inbox with the cap, not as a human handoff', async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({ _id: OTHER_BOT_ID, userId: OWNER_ID });

  const cappedAt = new Date('2026-12-29T07:52:44.000Z');
  Conversation.aggregate = async () => [
    {
      _id: '507f191e810c19729de86051',
      botId: OTHER_BOT_ID,
      userId: 'facebook_7451234567890123',
      username: 'مستخدم فيسبوك',
      channel: 'facebook',
      updatedAt: cappedAt,
      isHumanHandling: false,
      handoffCappedAt: cappedAt,
      handoffCount: 2,
      category: '',
      messageCount: 4,
      lastMessage: { role: 'assistant', content: 'support@morph-tv.com', timestamp: cappedAt },
    },
  ];
  CopilotDraft.find = () => ({ sort: () => ({ lean: async () => [] }) });

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${OTHER_BOT_ID}`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  const row = res.body.data[0];
  assert.equal(row.isHumanHandling, false, 'no human took over');
  assert.equal(row.handoffCappedAt, cappedAt.toISOString(), 'the inbox can show the cap');
  assert.equal(row.handoffCount, 2);
});

test('messages conversations supports cheap filtered+limited onboarding probe without draft lookup', async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({ _id: OTHER_BOT_ID, userId: OWNER_ID });

  let capturedPipeline = null;
  let draftLookupCalled = false;
  const lastTs = new Date('2026-12-16T15:00:00.000Z');

  Conversation.aggregate = async (pipeline) => {
    capturedPipeline = pipeline;
    return [
      {
        _id: '507f191e810c19729de86041',
        botId: OTHER_BOT_ID,
        userId: 'web_tester_1',
        username: 'Visitor',
        channel: 'web',
        updatedAt: lastTs,
        isHumanHandling: false,
        category: '',
        messageCount: 2,
        lastMessage: {
          role: 'assistant',
          content: 'Three days.',
          timestamp: lastTs,
        },
      },
    ];
  };
  CopilotDraft.find = () => {
    draftLookupCalled = true;
    throw new Error('onboarding probe should not enrich copilot drafts');
  };

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${OTHER_BOT_ID}&channel=web&hasTwoSided=true&limit=1`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 1);
  assert.equal(draftLookupCalled, false);

  const matchStage = capturedPipeline[0].$match;
  assert.ok(Array.isArray(matchStage.$and), 'filtered query must combine botId, channel, and two-sided filters');
  assert.ok(matchStage.$and.some((c) => c.channel === 'web'), 'channel=web filter applied in DB');
  assert.equal(matchStage.$and.filter((c) => c.messages && c.messages.$elemMatch).length, 2, 'user+assistant $elemMatch filters applied in DB');
  assert.equal(capturedPipeline[1].$limit, 1, 'onboarding probe short-circuits with $limit: 1 before projection');
  assert.equal(capturedPipeline.some((s) => s.$sort), false, 'onboarding probe skips full-collection $sort');

  const [item] = res.body.data;
  assert.equal(item.channel, 'web');
  assert.equal(item.hasTwoSidedReply, true);
  assert.equal(item.messageCount, 2);
  assert.equal(item.messages, undefined);
});

test('daily messages requires authentication and enforces bot ownership', async () => {
  const unauthRes = await supertest(app).get(`/api/messages/daily/${OTHER_BOT_ID}`);
  assert.equal(unauthRes.status, 401);

  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => null;

  const foreignRes = await supertest(app)
    .get(`/api/messages/daily/${OTHER_BOT_ID}?startDate=2026-12-11&endDate=2026-12-17`)
    .set('Authorization', `Bearer ${ownerToken()}`);
  assert.equal(foreignRes.status, 404);
  assert.equal(foreignRes.body.error, 'BOT_NOT_FOUND');
});

test('daily messages aggregates in Mongo without Conversation.find and zero-fills requested range', async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({ _id: OTHER_BOT_ID, userId: OWNER_ID });

  let capturedPipeline = null;
  Conversation.find = () => {
    throw new Error('GET /api/messages/daily/:botId must aggregate in Mongo, not call Conversation.find');
  };
  Conversation.aggregate = async (pipeline) => {
    capturedPipeline = pipeline;
    return [
      { date: '2026-12-11', count: 4 },
      { date: '2026-12-14', count: 2 },
    ];
  };

  const res = await supertest(app)
    .get(`/api/messages/daily/${OTHER_BOT_ID}?startDate=2026-12-11&endDate=2026-12-17`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  assert.ok(Array.isArray(capturedPipeline), 'aggregate pipeline must be executed');
  assert.deepEqual(
    capturedPipeline.map((stage) => Object.keys(stage)[0]),
    ['$match', '$unwind', '$match', '$group', '$project', '$sort']
  );

  // Stage 0 matches bot + pre-filters conversations with messages in range;
  // Stage 1 unwinds messages; Stage 2 filters individual messages by timestamp range.
  assert.equal(capturedPipeline[1].$unwind, '$messages');
  assert.equal(
    capturedPipeline[2].$match['messages.timestamp'].$gte.toISOString(),
    '2026-12-11T00:00:00.000Z'
  );
  assert.equal(
    capturedPipeline[2].$match['messages.timestamp'].$lte.toISOString(),
    '2026-12-17T23:59:59.999Z'
  );
  assert.deepEqual(capturedPipeline[5], { $sort: { date: 1 } });

  assert.deepEqual(res.body, [
    { date: '2026-12-11', count: 4 },
    { date: '2026-12-12', count: 0 },
    { date: '2026-12-13', count: 0 },
    { date: '2026-12-14', count: 2 },
    { date: '2026-12-15', count: 0 },
    { date: '2026-12-16', count: 0 },
    { date: '2026-12-17', count: 0 },
  ]);
});

function stubFetchMessagesQuery(docs, total = docs.length) {
  Conversation.find = () => ({
    select() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    lean: async () => docs.map((d) => ({ ...d })),
  });
  Conversation.countDocuments = async () => total;
}

test('GET /api/messages/:botId caps lookups, bounds concurrency, batches writes via bulkWrite, and keeps response shape', async () => {
  const { ENRICH_MAX_PER_REQUEST, ENRICH_CONCURRENCY } = messagesRoutes._usernameEnrichment;
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({
    _id: OTHER_BOT_ID,
    userId: OWNER_ID,
    facebookApiKey: 'fb-test-token',
  });

  const sampleMsg = { role: 'user', content: 'hi', timestamp: '2026-12-16T12:00:00.000Z' };
  const docs = [
    { _id: '507f191e810c19729de86100', userId: 'facebook_named_1', username: 'Already Named', messages: [sampleMsg] },
    { _id: '507f191e810c19729de86101', userId: 'facebook_named_2', username: 'Also Named', messages: [sampleMsg] },
  ];
  for (let i = 1; i <= 10; i++) {
    docs.push({
      _id: `507f191e810c19729de862${String(i).padStart(2, '0')}`,
      userId: `facebook_user_${i}`,
      username: i % 2 === 0 ? 'مستخدم فيسبوك' : '',
      messages: [sampleMsg],
    });
  }
  stubFetchMessagesQuery(docs, docs.length);

  Conversation.findByIdAndUpdate = () => {
    throw new Error('GET /api/messages/:botId must batch writes via bulkWrite, not findByIdAndUpdate');
  };

  const bulkWriteCalls = [];
  Conversation.bulkWrite = async (ops, opts) => {
    bulkWriteCalls.push({ ops, opts });
    return { modifiedCount: ops.length };
  };

  let inFlight = 0;
  let maxInFlight = 0;
  const lookedUpUrls = [];
  axios.get = async (url) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    lookedUpUrls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 15));
    inFlight -= 1;
    const id = url.split('/').pop();
    return { data: { name: `Resolved ${id}` } };
  };

  const res = await supertest(app)
    .get(`/api/messages/${OTHER_BOT_ID}?type=facebook&page=1&limit=20`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  // Exact top-level response shape preserved
  assert.deepEqual(
    Object.keys(res.body).sort(),
    ['conversations', 'currentPage', 'hasMore', 'nextCursor', 'totalConversations', 'totalPages']
  );
  assert.equal(res.body.totalConversations, 12);
  assert.equal(res.body.currentPage, 1);
  assert.equal(res.body.totalPages, 1);
  assert.equal(res.body.conversations.length, 12);

  // Lookups capped and concurrency bounded
  assert.equal(lookedUpUrls.length, ENRICH_MAX_PER_REQUEST, 'lookups must be capped per request');
  assert.ok(maxInFlight <= ENRICH_CONCURRENCY, `concurrency ${maxInFlight} must not exceed ${ENRICH_CONCURRENCY}`);
  assert.ok(maxInFlight >= 2, 'lookups should run concurrently up to the concurrency limit');

  // Single batched bulkWrite, touching only username (never lastMessageAt)
  assert.equal(bulkWriteCalls.length, 1, 'all resolved usernames must be persisted in one bulkWrite');
  assert.equal(bulkWriteCalls[0].ops.length, ENRICH_MAX_PER_REQUEST);
  for (const op of bulkWriteCalls[0].ops) {
    assert.ok(op.updateOne, 'each bulk op must be updateOne');
    assert.deepEqual(Object.keys(op.updateOne.update.$set), ['username']);
  }

  // Already-named conversations untouched; first ENRICH_MAX_PER_REQUEST unnamed enriched; remainder keep fallback
  assert.equal(res.body.conversations[0].username, 'Already Named');
  assert.equal(res.body.conversations[1].username, 'Also Named');
  for (let i = 0; i < ENRICH_MAX_PER_REQUEST; i++) {
    const conv = res.body.conversations[2 + i];
    assert.equal(conv.username, `Resolved user_${i + 1}`);
    assert.deepEqual(Object.keys(conv).sort(), ['_id', 'messages', 'userId', 'username']);
  }
  for (let i = ENRICH_MAX_PER_REQUEST; i < 10; i++) {
    const conv = res.body.conversations[2 + i];
    const expectedFallback = (i + 1) % 2 === 0 ? 'مستخدم فيسبوك' : `facebook_user_${i + 1}`;
    assert.equal(conv.username, expectedFallback);
    assert.equal(conv.lastMessageAt, undefined);
  }
});

test('GET /api/messages/:botId cools down failed and placeholder lookups and retries after TTL expires', async () => {
  const { ENRICH_FAILURE_COOLDOWN_MS } = messagesRoutes._usernameEnrichment;
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({
    _id: OTHER_BOT_ID,
    userId: OWNER_ID,
    facebookApiKey: 'fb-test-token',
  });

  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;

  const docs = [];
  for (let i = 1; i <= 7; i++) {
    docs.push({
      _id: `507f191e810c19729de863${String(i).padStart(2, '0')}`,
      userId: `facebook_u${i}`,
      username: 'مستخدم فيسبوك',
      messages: [{ role: 'user', content: `msg ${i}`, timestamp: '2026-12-16T12:00:00.000Z' }],
    });
  }
  stubFetchMessagesQuery(docs, docs.length);

  Conversation.findByIdAndUpdate = () => {
    throw new Error('findByIdAndUpdate must not be called');
  };

  const bulkWriteCalls = [];
  Conversation.bulkWrite = async (ops) => {
    bulkWriteCalls.push(ops);
    // Reflect persisted usernames into our in-memory stub docs
    for (const op of ops) {
      const target = docs.find((d) => d._id === op.updateOne.filter._id);
      if (target) target.username = op.updateOne.update.$set.username;
    }
    return { modifiedCount: ops.length };
  };

  let recoverFirst = false;
  const lookedUpIds = [];
  axios.get = async (url) => {
    const id = url.split('/').pop();
    lookedUpIds.push(id);
    if (id === 'u1') {
      if (recoverFirst) return { data: { name: 'Recovered User 1' } };
      const err = new Error('Graph 500');
      err.response = { status: 500, data: { error: { code: 2 } } };
      throw err;
    }
    if (id === 'u2') {
      return { data: { error: { code: 100, message: 'Unsupported get request' } } };
    }
    if (id === 'u3') {
      return { data: { name: 'مستخدم فيسبوك' } };
    }
    return { data: { name: `Name ${id}` } };
  };

  // Call 1: u1 (throws), u2 (Graph error), u3 (same placeholder) fail/cool down; u4, u5 succeed
  const res1 = await supertest(app)
    .get(`/api/messages/${OTHER_BOT_ID}?type=facebook`)
    .set('Authorization', `Bearer ${ownerToken()}`);
  assert.equal(res1.status, 200);
  assert.deepEqual(lookedUpIds, ['u1', 'u2', 'u3', 'u4', 'u5']);
  assert.equal(bulkWriteCalls.length, 1);
  assert.deepEqual(
    bulkWriteCalls[0].map((op) => op.updateOne.update.$set.username),
    ['Name u4', 'Name u5']
  );
  assert.equal(res1.body.conversations[0].username, 'مستخدم فيسبوك');
  assert.equal(res1.body.conversations[3].username, 'Name u4');
  assert.equal(res1.body.conversations[4].username, 'Name u5');

  // Call 2 (1 minute later, within cooldown): u1..u3 are skipped, u6..u7 are enriched
  lookedUpIds.length = 0;
  bulkWriteCalls.length = 0;
  fakeNow += 60_000;
  const res2 = await supertest(app)
    .get(`/api/messages/${OTHER_BOT_ID}?type=facebook`)
    .set('Authorization', `Bearer ${ownerToken()}`);
  assert.equal(res2.status, 200);
  assert.deepEqual(lookedUpIds, ['u6', 'u7']);
  assert.equal(bulkWriteCalls.length, 1);
  assert.deepEqual(
    bulkWriteCalls[0].map((op) => op.updateOne.update.$set.username),
    ['Name u6', 'Name u7']
  );

  // Call 3 (2 minutes later, still within cooldown): zero lookups, zero writes
  lookedUpIds.length = 0;
  bulkWriteCalls.length = 0;
  fakeNow += 60_000;
  const res3 = await supertest(app)
    .get(`/api/messages/${OTHER_BOT_ID}?type=facebook`)
    .set('Authorization', `Bearer ${ownerToken()}`);
  assert.equal(res3.status, 200);
  assert.deepEqual(lookedUpIds, []);
  assert.equal(bulkWriteCalls.length, 0);

  // Call 4 (after cooldown TTL expires): u1..u3 are retried; u1 recovers
  lookedUpIds.length = 0;
  bulkWriteCalls.length = 0;
  recoverFirst = true;
  fakeNow += ENRICH_FAILURE_COOLDOWN_MS + 1;
  const res4 = await supertest(app)
    .get(`/api/messages/${OTHER_BOT_ID}?type=facebook`)
    .set('Authorization', `Bearer ${ownerToken()}`);
  assert.equal(res4.status, 200);
  assert.deepEqual(lookedUpIds, ['u1', 'u2', 'u3']);
  assert.equal(bulkWriteCalls.length, 1);
  assert.equal(bulkWriteCalls[0].length, 1);
  assert.equal(res4.body.conversations[0].username, 'Recovered User 1');
});

test('username failure cooldown map stays bounded and self-expiring in memory', () => {
  const {
    ENRICH_COOLDOWN_MAX_ENTRIES,
    cooldownMap,
    recordFailureCooldown,
    isInFailureCooldown,
  } = messagesRoutes._usernameEnrichment;

  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < ENRICH_COOLDOWN_MAX_ENTRIES + 50; i++) {
    recordFailureCooldown(`bot:facebook:conv_${i}`, baseNow + i, 1000);
  }
  assert.equal(cooldownMap.size, ENRICH_COOLDOWN_MAX_ENTRIES);
  // Oldest entries were evicted
  assert.equal(isInFailureCooldown('bot:facebook:conv_0', baseNow + 500), false);
  // Newest entry is active before TTL and self-expires after TTL
  const newestKey = `bot:facebook:conv_${ENRICH_COOLDOWN_MAX_ENTRIES + 49}`;
  assert.equal(isInFailureCooldown(newestKey, baseNow + ENRICH_COOLDOWN_MAX_ENTRIES + 50), true);
  assert.equal(isInFailureCooldown(newestKey, baseNow + ENRICH_COOLDOWN_MAX_ENTRIES + 2000), false);
  assert.equal(cooldownMap.has(newestKey), false, 'expired entry must be removed on read');
});

test('public chat link lookup rejects a malformed bot id with 400 before any lookup', async () => {
  const res = await supertest(app).get('/api/chat-page/public/bot/not-an-id');

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
});

test('public chat link lookup for an unknown bot is 404 with linkId only on success', async () => {
  ChatPage.findOne = () => ({ select: () => ({ lean: async () => null }) });

  const res = await supertest(app).get(
    `/api/chat-page/public/bot/${OTHER_BOT_ID}`
  );

  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.linkId, undefined);
});

test('catalog connector status without a token is 401 JSON', async () => {
  const res = await supertest(app).get(
    `/api/catalog-connectors/bots/${OTHER_BOT_ID}/shopify`
  );

  assert.equal(res.status, 401);
  assert.match(res.headers['content-type'] || '', /application\/json/);
});

test('catalog connector status with a malformed bot id is 404, never a provider call', async () => {
  stubAuthenticatedUser(fakeUserDoc());

  const res = await supertest(app)
    .get('/api/catalog-connectors/bots/not-an-id/shopify')
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'BOT_NOT_FOUND');
});

test('catalog connector status rejects an unknown provider with 404', async () => {
  stubAuthenticatedUser(fakeUserDoc());

  const res = await supertest(app)
    .get(`/api/catalog-connectors/bots/${OTHER_BOT_ID}/unknown-provider`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'CONNECTOR_NOT_FOUND');
});

test('catalog connector status for an owned bot without a store reports unconfigured, no secrets', async () => {
  stubAuthenticatedUser(fakeUserDoc());
  Bot.findOne = async () => ({ _id: OTHER_BOT_ID, storeId: null });

  const res = await supertest(app)
    .get(`/api/catalog-connectors/bots/${OTHER_BOT_ID}/shopify`)
    .set('Authorization', `Bearer ${ownerToken()}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.configured, false);
  assert.equal(res.body.state, 'idle');
  for (const secret of ['token', 'consumerKey', 'consumerSecret']) {
    assert.equal(
      res.body[secret],
      undefined,
      `connector status must never embed ${secret}`
    );
  }
});
