'use strict';

// End-to-end real-Mongo tests for GET /api/messages/conversations projection,
// on-demand full thread loading via GET /api/conversations/:botId/:userId, and
// the decoupled limited onboarding check (channel=web&hasTwoSided=true&limit=1).

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const supertest = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server/server');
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

test.beforeEach(async () => {
  await Conversation.deleteMany({});
  await CopilotDraft.deleteMany({});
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
  assert.deepEqual(steps, { personalized: true, trained: true, tested: true });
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
  assert.deepEqual(steps, { personalized: true, trained: true, tested: false });
});
