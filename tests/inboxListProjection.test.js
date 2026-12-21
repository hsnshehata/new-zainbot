'use strict';

// End-to-end real-Mongo tests for GET /api/messages/conversations projection,
// on-demand full thread loading via GET /api/conversations/:botId/:userId (including
// ascending message order), GET /api/messages/daily/:botId bounded zero-filled daily counts,
// and the decoupled limited onboarding check (channel=web&hasTwoSided=true&limit=1).

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';
process.env.CREDENTIAL_ENCRYPTION_KEY =
  process.env.CREDENTIAL_ENCRYPTION_KEY || `base64:${Buffer.alloc(32, 7).toString('base64')}`;
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const supertest = require('supertest');
const axios = require('axios');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/server');
const messagesRoutes = require('../server/routes/messages');
const User = require('../server/models/User');
const Bot = require('../server/models/Bot');
const Conversation = require('../server/models/Conversation');
const CopilotDraft = require('../server/models/CopilotDraft');
const { signAccessToken } = require('../server/utils/authTokens');
const { progress } = require('../public/js/dashboard-onboarding');

let mongod;
let user;
let bot;
let token;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-inbox-projection-test'));
  user = await User.create({
    username: 'inbox_proj_owner',
    email: 'inbox-proj-owner@example.com',
    role: 'user',
    status: 'active',
  });
  bot = await Bot.create({
    name: 'Projection Test Bot',
    userId: user._id,
    welcomeMessage: 'Welcome!',
  });
  token = signAccessToken({
    _id: String(user._id),
    username: user.username,
    role: user.role,
    sessionVersion: 0,
  });
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const originalAxiosGet = axios.get;

test.beforeEach(async () => {
  await Conversation.deleteMany({});
  await CopilotDraft.deleteMany({});
  messagesRoutes._usernameEnrichment.clearCooldown();
});

test.afterEach(() => {
  axios.get = originalAxiosGet;
  messagesRoutes._usernameEnrichment.clearCooldown();
});

test('GET /api/messages/conversations projects summaries (lastMessage + messageCount) and omits messages arrays', async () => {
  const olderTs = new Date('2026-12-15T10:00:00.000Z');
  const newerTs = new Date('2026-12-16T14:30:00.000Z');

  const bigMessages = [];
  for (let i = 0; i < 25; i++) {
    bigMessages.push({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Message #${i + 1}`,
      timestamp: new Date(newerTs.getTime() - (25 - i) * 1000),
    });
  }

  const bigConv = await Conversation.create({
    botId: bot._id,
    userId: 'whatsapp_201001112222',
    username: 'Sara',
    channel: 'whatsapp',
    isHumanHandling: true,
    category: 'order',
    lastKnownPhone: '01001112222',
    messages: bigMessages,
  });

  const olderConv = await Conversation.create({
    botId: bot._id,
    userId: 'web_visitor_1',
    username: 'Omar',
    channel: 'web',
    isHumanHandling: false,
    messages: [
      { role: 'user', content: 'Hello', timestamp: new Date(olderTs.getTime() - 5000) },
      { role: 'assistant', content: 'Hi Omar!', timestamp: olderTs },
    ],
  });

  const emptyConv = await Conversation.create({
    botId: bot._id,
    userId: 'instagram_user_9',
    username: 'Lina',
    channel: 'instagram',
    messages: [],
  });

  const draft = await CopilotDraft.create({
    draftCode: 'ABCD1234',
    botId: bot._id,
    merchantUserId: user._id,
    conversationId: bigConv._id,
    channel: 'whatsapp',
    customerUserId: bigConv.userId,
    customerName: bigConv.username,
    suggestedReply: 'Sure, shipping takes 2 days.',
    status: 'pending',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${bot._id}`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 3);

  // Ordered newest message timestamp first.
  const [first, second, third] = res.body.data;
  assert.equal(String(first._id), String(bigConv._id));
  assert.equal(first.userId, 'whatsapp_201001112222');
  assert.equal(first.username, 'Sara');
  assert.equal(first.channel, 'whatsapp');
  assert.equal(first.isHumanHandling, true);
  assert.equal(first.category, 'order');
  assert.equal(first.messageCount, 25);
  assert.equal(first.lastMessage.role, 'user');
  assert.equal(first.lastMessage.sender, 'user');
  assert.equal(first.lastMessage.content, 'Message #25');
  assert.equal(first.lastMessage.text, 'Message #25');
  assert.equal(first.updatedAt, bigMessages[24].timestamp.toISOString());
  assert.equal(first.hasPendingDraft, true);
  assert.equal(String(first.pendingDraft._id), String(draft._id));
  assert.equal(first.messages, undefined, 'list endpoint must not ship messages array');
  assert.equal(first.lastKnownPhone, undefined, 'unprojected fields must be omitted');

  assert.equal(String(second._id), String(olderConv._id));
  assert.equal(second.messageCount, 2);
  assert.equal(second.lastMessage.role, 'assistant');
  assert.equal(second.lastMessage.content, 'Hi Omar!');
  assert.equal(second.hasPendingDraft, false);
  assert.equal(second.pendingDraft, null);
  assert.equal(second.messages, undefined);

  assert.equal(String(third._id), String(emptyConv._id));
  assert.equal(third.messageCount, 0);
  assert.equal(third.lastMessage, null);
  assert.equal(third.updatedAt, null);
  assert.equal(third.messages, undefined);

  // Existing per-conversation route still serves the full thread when opened.
  const threadRes = await supertest(app)
    .get(`/api/conversations/${bot._id}/${encodeURIComponent(bigConv.userId)}`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(threadRes.status, 200);
  assert.ok(Array.isArray(threadRes.body));
  assert.equal(threadRes.body.length, 1);
  assert.equal(threadRes.body[0].messages.length, 25);
  assert.equal(threadRes.body[0].messages[0].content, 'Message #1');
  assert.equal(threadRes.body[0].messages[24].content, 'Message #25');
});

test('onboarding probe finds a buried two-sided web conversation with limit=1 and integrates with progress()', async () => {
  const faq = { type: 'qa', isActive: true, content: { question: 'Shipping?', answer: 'Three days.' } };

  // Oldest conversation: the only valid two-sided web conversation.
  const buriedWeb = await Conversation.create({
    botId: bot._id,
    userId: 'web_old_tester',
    username: 'Early Tester',
    channel: 'web',
    messages: [
      { role: 'user', content: 'Shipping?', timestamp: new Date('2026-12-01T10:00:00.000Z') },
      { role: 'assistant', content: 'Three days.', timestamp: new Date('2026-12-01T10:00:05.000Z') },
    ],
  });

  // Newer web conversation with ONLY a user message (must NOT satisfy onboarding).
  await Conversation.create({
    botId: bot._id,
    userId: 'web_user_only',
    username: 'Unanswered Web',
    channel: 'web',
    messages: [
      { role: 'user', content: 'Anyone there?', timestamp: new Date('2026-12-16T10:00:00.000Z') },
    ],
  });

  // Newer WhatsApp two-sided conversations (must NOT satisfy web onboarding).
  for (let i = 0; i < 5; i++) {
    await Conversation.create({
      botId: bot._id,
      userId: `whatsapp_recent_${i}`,
      username: `WA User ${i}`,
      channel: 'whatsapp',
      messages: [
        { role: 'user', content: 'Hi', timestamp: new Date(`2026-12-16T12:0${i}:00.000Z`) },
        { role: 'assistant', content: 'Hello!', timestamp: new Date(`2026-12-16T12:0${i}:05.000Z`) },
      ],
    });
  }

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${bot._id}&channel=web&hasTwoSided=true&limit=1`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.length, 1);
  assert.equal(String(res.body.data[0]._id), String(buriedWeb._id));
  assert.equal(res.body.data[0].channel, 'web');
  assert.equal(res.body.data[0].hasTwoSidedReply, true);
  assert.equal(res.body.data[0].messages, undefined);

  const steps = progress(bot, [faq], res.body.data);
  assert.deepEqual(steps, { personalized: true, trained: true, tested: true, connected: false });
});

test('onboarding probe returns empty array when no two-sided non-empty web conversation exists', async () => {
  const faq = { type: 'qa', isActive: true, content: { question: 'Shipping?', answer: 'Three days.' } };

  // User-only web conversation
  await Conversation.create({
    botId: bot._id,
    userId: 'web_only_user',
    channel: 'web',
    messages: [{ role: 'user', content: 'Hi' }],
  });

  // Whitespace-only assistant reply on web
  await Conversation.create({
    botId: bot._id,
    userId: 'web_blank_reply',
    channel: 'web',
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: '   ' },
    ],
  });

  // Two-sided conversation on telegram (not web)
  await Conversation.create({
    botId: bot._id,
    userId: 'tg_1',
    channel: 'telegram',
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
    ],
  });

  const res = await supertest(app)
    .get(`/api/messages/conversations?botId=${bot._id}&channel=web&hasTwoSided=true&limit=1`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data, []);

  const steps = progress(bot, [faq], res.body.data);
  assert.deepEqual(steps, { personalized: true, trained: true, tested: false, connected: false });
});

test('GET /api/conversations/:botId/:userId sorts out-of-order stored messages ascending while keeping newest conversation first', async () => {
  const olderConv = await Conversation.create({
    botId: bot._id,
    userId: 'out_of_order_user',
    username: 'Nadia',
    channel: 'web',
    messages: [
      { role: 'assistant', content: 'older-second', timestamp: new Date('2026-12-15T10:00:20.000Z') },
      { role: 'user', content: 'older-first', timestamp: new Date('2026-12-15T10:00:05.000Z') },
    ],
  });

  const newerConv = await Conversation.create({
    botId: bot._id,
    userId: 'out_of_order_user',
    username: 'Nadia',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'third', timestamp: new Date('2026-12-16T23:47:52.000Z') },
      { role: 'user', content: 'first', timestamp: new Date('2026-12-16T23:47:31.000Z') },
      { role: 'assistant', content: 'second', timestamp: new Date('2026-12-16T23:47:35.000Z') },
    ],
  });

  const res = await supertest(app)
    .get(`/api/conversations/${bot._id}/out_of_order_user`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
  assert.equal(res.body.length, 2);

  // Conversation document order stays newest messages.timestamp descending.
  assert.equal(String(res.body[0]._id), String(newerConv._id));
  assert.equal(String(res.body[1]._id), String(olderConv._id));

  // Within each conversation, messages are sorted by timestamp ascending (oldest first).
  assert.deepEqual(
    res.body[0].messages.map((m) => m.timestamp),
    [
      '2026-12-16T23:47:31.000Z',
      '2026-12-16T23:47:35.000Z',
      '2026-12-16T23:47:52.000Z',
    ]
  );
  assert.deepEqual(
    res.body[0].messages.map((m) => m.content),
    ['first', 'second', 'third']
  );

  assert.deepEqual(
    res.body[1].messages.map((m) => m.timestamp),
    [
      '2026-12-15T10:00:05.000Z',
      '2026-12-15T10:00:20.000Z',
    ]
  );
  assert.deepEqual(
    res.body[1].messages.map((m) => m.content),
    ['older-first', 'older-second']
  );
});

test('GET /api/messages/daily/:botId bounds messages strictly to startDate..endDate and zero-fills missing days', async () => {
  const otherBot = await Bot.create({
    name: 'Other Isolated Bot',
    userId: user._id,
    welcomeMessage: 'Hi',
  });

  // Reproduce production defect: one conversation holds 14 old messages on 2026-12-05,
  // messages inside 2026-12-11..2026-12-17 with gaps on 12-13 and 12-15, plus a 2026-12-18 message.
  const dec05Messages = Array.from({ length: 14 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `old-${i}`,
    timestamp: new Date(`2026-12-05T10:${String(i).padStart(2, '0')}:00.000Z`),
  }));

  await Conversation.create({
    botId: bot._id,
    userId: 'daily_span_user',
    channel: 'whatsapp',
    messages: [
      ...dec05Messages,
      { role: 'user', content: 'd11-1', timestamp: new Date('2026-12-11T00:00:00.000Z') },
      { role: 'assistant', content: 'd11-2', timestamp: new Date('2026-12-11T15:30:00.000Z') },
      { role: 'user', content: 'd12-1', timestamp: new Date('2026-12-12T08:00:00.000Z') },
      { role: 'assistant', content: 'd12-2', timestamp: new Date('2026-12-12T08:00:05.000Z') },
      { role: 'user', content: 'd12-3', timestamp: new Date('2026-12-12T21:15:00.000Z') },
      { role: 'user', content: 'd14-1', timestamp: new Date('2026-12-14T11:00:00.000Z') },
      { role: 'user', content: 'd16-1', timestamp: new Date('2026-12-16T09:00:00.000Z') },
      { role: 'assistant', content: 'd16-2', timestamp: new Date('2026-12-16T09:00:10.000Z') },
      { role: 'user', content: 'd17-start', timestamp: new Date('2026-12-17T00:00:00.000Z') },
      { role: 'assistant', content: 'd17-end', timestamp: new Date('2026-12-17T23:59:59.000Z') },
      { role: 'user', content: 'd18-out', timestamp: new Date('2026-12-18T00:00:00.000Z') },
    ],
  });

  // Second conversation for the same bot contributes to 2026-12-14.
  await Conversation.create({
    botId: bot._id,
    userId: 'daily_second_user',
    channel: 'web',
    messages: [
      { role: 'assistant', content: 'd14-2', timestamp: new Date('2026-12-14T18:45:00.000Z') },
    ],
  });

  // Another bot's messages in the same range must never be counted.
  await Conversation.create({
    botId: otherBot._id,
    userId: 'other_bot_user',
    channel: 'whatsapp',
    messages: [
      { role: 'user', content: 'other-13', timestamp: new Date('2026-12-13T12:00:00.000Z') },
      { role: 'assistant', content: 'other-14', timestamp: new Date('2026-12-14T12:00:00.000Z') },
    ],
  });

  const res = await supertest(app)
    .get(`/api/messages/daily/${bot._id}?startDate=2026-12-11&endDate=2026-12-17`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, [
    { date: '2026-12-11', count: 2 },
    { date: '2026-12-12', count: 3 },
    { date: '2026-12-13', count: 0 },
    { date: '2026-12-14', count: 2 },
    { date: '2026-12-15', count: 0 },
    { date: '2026-12-16', count: 2 },
    { date: '2026-12-17', count: 2 },
  ]);
});

test('GET /api/messages/daily/:botId zero-fills empty ranges, honors exact ISO timestamp bounds, and rejects invalid ranges', async () => {
  // No conversations at all -> every day in requested range returned with count 0.
  const emptyRes = await supertest(app)
    .get(`/api/messages/daily/${bot._id}?startDate=2026-12-11&endDate=2026-12-13`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.body, [
    { date: '2026-12-11', count: 0 },
    { date: '2026-12-12', count: 0 },
    { date: '2026-12-13', count: 0 },
  ]);

  // Exact ISO timestamp cutoffs exclude messages outside the sub-day boundary.
  await Conversation.create({
    botId: bot._id,
    userId: 'iso_bound_user',
    channel: 'web',
    messages: [
      { role: 'user', content: 'before-start', timestamp: new Date('2026-12-11T08:00:00.000Z') },
      { role: 'assistant', content: 'inside-start', timestamp: new Date('2026-12-11T14:00:00.000Z') },
      { role: 'user', content: 'inside-end', timestamp: new Date('2026-12-13T10:00:00.000Z') },
      { role: 'assistant', content: 'after-end', timestamp: new Date('2026-12-13T18:00:00.000Z') },
    ],
  });

  const isoRes = await supertest(app)
    .get(`/api/messages/daily/${bot._id}?startDate=2026-12-11T12:00:00.000Z&endDate=2026-12-13T12:00:00.000Z`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(isoRes.status, 200);
  assert.deepEqual(isoRes.body, [
    { date: '2026-12-11', count: 1 },
    { date: '2026-12-12', count: 0 },
    { date: '2026-12-13', count: 1 },
  ]);

  // Inverted range and invalid calendar date return 400.
  const invertedRes = await supertest(app)
    .get(`/api/messages/daily/${bot._id}?startDate=2026-12-17&endDate=2026-12-11`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(invertedRes.status, 400);

  const invalidRes = await supertest(app)
    .get(`/api/messages/daily/${bot._id}?startDate=2026-02-30&endDate=2026-03-05`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(invalidRes.status, 400);
});

test('GET /api/messages/:botId caps Graph lookups, batches bulkWrite to MongoDB, and cools down failures', async () => {
  const { ENRICH_MAX_PER_REQUEST } = messagesRoutes._usernameEnrichment;
  const socialBot = await Bot.create({
    name: 'Social Enrich Bot',
    userId: user._id,
    facebookApiKey: 'test-fb-page-token',
  });

  const baseTs = new Date('2026-12-16T12:00:00.000Z').getTime();
  const initialLastMessageAtById = new Map();
  // Create 8 Facebook conversations ordered newest -> oldest (user_1 newest, user_8 oldest)
  for (let i = 1; i <= 8; i++) {
    const created = await Conversation.create({
      botId: socialBot._id,
      userId: `facebook_user_${i}`,
      username: 'مستخدم فيسبوك',
      channel: 'facebook',
      messages: [
        {
          role: 'user',
          content: `Hello from user ${i}`,
          timestamp: new Date(baseTs - i * 1000),
        },
      ],
    });
    initialLastMessageAtById.set(String(created._id), created.lastMessageAt ? created.lastMessageAt.toISOString() : null);
  }

  const lookedUp = [];
  axios.get = async (url) => {
    const id = url.split('/').pop();
    lookedUp.push(id);
    if (id === 'user_1') {
      throw new Error('temporary Graph error');
    }
    return { data: { name: `Customer ${id}` } };
  };

  // Call 1: capped at ENRICH_MAX_PER_REQUEST (5); user_1 fails and cools down; user_2..user_5 persisted
  const res1 = await supertest(app)
    .get(`/api/messages/${socialBot._id}?type=facebook&page=1&limit=20`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res1.status, 200);
  assert.deepEqual(
    Object.keys(res1.body).sort(),
    ['conversations', 'currentPage', 'hasMore', 'nextCursor', 'totalConversations', 'totalPages']
  );
  assert.equal(res1.body.totalConversations, 8);
  assert.equal(res1.body.currentPage, 1);
  assert.equal(res1.body.totalPages, 1);
  assert.equal(res1.body.conversations.length, 8);
  assert.equal(lookedUp.length, ENRICH_MAX_PER_REQUEST);
  assert.deepEqual(lookedUp, ['user_1', 'user_2', 'user_3', 'user_4', 'user_5']);

  assert.equal(res1.body.conversations[0].username, 'مستخدم فيسبوك');
  assert.equal(res1.body.conversations[1].username, 'Customer user_2');
  assert.equal(res1.body.conversations[4].username, 'Customer user_5');
  assert.equal(res1.body.conversations[5].username, 'مستخدم فيسبوك');

  const storedAfter1 = await Conversation.find({ botId: socialBot._id })
    .sort({ 'messages.timestamp': -1 })
    .lean();
  assert.equal(storedAfter1[0].username, 'مستخدم فيسبوك');
  assert.equal(storedAfter1[1].username, 'Customer user_2');
  assert.equal(storedAfter1[4].username, 'Customer user_5');
  assert.equal(storedAfter1[5].username, 'مستخدم فيسبوك');
  for (const doc of storedAfter1) {
    const actual = doc.lastMessageAt ? new Date(doc.lastMessageAt).toISOString() : null;
    assert.equal(actual, initialLastMessageAtById.get(String(doc._id)), 'enrichment must not touch lastMessageAt');
  }

  // Call 2: user_1 is in cooldown (not retried), user_2..user_5 persisted, user_6..user_8 enriched
  lookedUp.length = 0;
  const res2 = await supertest(app)
    .get(`/api/messages/${socialBot._id}?type=facebook&page=1&limit=20`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res2.status, 200);
  assert.deepEqual(lookedUp, ['user_6', 'user_7', 'user_8']);
  assert.equal(res2.body.conversations[0].username, 'مستخدم فيسبوك');
  assert.equal(res2.body.conversations[5].username, 'Customer user_6');
  assert.equal(res2.body.conversations[7].username, 'Customer user_8');

  // Call 3: zero lookups (all others persisted, user_1 still in cooldown)
  lookedUp.length = 0;
  const res3 = await supertest(app)
    .get(`/api/messages/${socialBot._id}?type=facebook&page=1&limit=20`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(res3.status, 200);
  assert.deepEqual(lookedUp, []);
});
