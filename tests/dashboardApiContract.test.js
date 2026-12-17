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
  copilotDraftFind: CopilotDraft.find,
};

test.beforeEach(() => {
  process.env.JWT_SECRET = TEST_SECRET;
  process.env.NODE_ENV = 'test';
});

test.afterEach(() => {
  User.findById = originals.userFindById;
  Bot.findOne = originals.botFindOne;
  ChatPage.findOne = originals.chatPageFindOne;
  Conversation.aggregate = originals.conversationAggregate;
  Conversation.find = originals.conversationFind;
  CopilotDraft.find = originals.copilotDraftFind;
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
