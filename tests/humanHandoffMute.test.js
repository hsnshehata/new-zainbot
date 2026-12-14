'use strict';

// A person replying on the page side should quiet the bot in that one thread, and a bot's own
// reply must never do that. The whole feature rests on telling those two echoes apart, so these
// tests pin both directions plus the fail-safe on unknown sources.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';
process.env.CREDENTIAL_ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY || 'hex:' + 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Bot = require('../server/models/Bot');
const User = require('../server/models/User');
const Conversation = require('../server/models/Conversation');
const { classifyEcho, applyHumanHandoffMute, PAGE_INBOX_APP_ID } = require('../server/services/humanHandoff');
const { HUMAN_HANDOFF_MUTE_MS } = require('../server/services/conversationPolicy');

const OUR_APP_ID = '499020366015281';
const PSID = '7451234567890123';

let mongod;
let owner;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-handoff-qa'));
  owner = await User.create({
    username: 'handoff_owner',
    email: 'handoff_owner@example.com',
    role: 'user',
    status: 'active',
    subscriptionTier: 'growth_1k',
  });
});

test.after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test.beforeEach(async () => {
  await Promise.all([Bot.deleteMany({}), Conversation.deleteMany({})]);
});

function echo(overrides = {}) {
  return { is_echo: true, mid: 'mid.human.1', text: 'أهلاً، أنا كريم', ...overrides };
}

test('our own Send API echo is not a human', () => {
  assert.deepEqual(classifyEcho(echo({ app_id: OUR_APP_ID }), { ourAppId: OUR_APP_ID }), {
    human: false,
    reason: 'our_app',
  });
});

test('a reply from the Page inbox is a human', () => {
  assert.deepEqual(classifyEcho(echo({ app_id: PAGE_INBOX_APP_ID }), { ourAppId: OUR_APP_ID }), {
    human: true,
    reason: 'page_inbox',
  });
});

test('a missing app id with a message id we sent is ours, and anything else is unknown', () => {
  assert.equal(classifyEcho(echo({ mid: 'mid.ours' }), { ourAppId: OUR_APP_ID, ourMessageIds: ['mid.ours'] }).reason, 'our_mid');
  assert.deepEqual(classifyEcho(echo({ mid: 'mid.someone' }), { ourAppId: OUR_APP_ID }), {
    human: false,
    reason: 'unknown_no_app_id',
  });
  assert.equal(classifyEcho(echo({ app_id: '999999999' }), { ourAppId: OUR_APP_ID }).human, false);
});

test('our own echo never mutes the conversation, even with the flag on', async () => {
  const bot = await Bot.create({ name: 'handoff bot', userId: owner._id, humanHandoffMuteEnabled: true });

  const result = await applyHumanHandoffMute({
    bot,
    message: echo({ app_id: OUR_APP_ID }),
    recipientId: PSID,
    Conversation,
    ourAppId: OUR_APP_ID,
  });

  assert.equal(result.muted, false);
  assert.equal(result.reason, 'our_app');
  assert.equal(await Conversation.countDocuments({ botId: bot._id, mutedUntil: { $ne: null } }), 0);
});

test('a human reply mutes that conversation for four hours and only that one', async () => {
  const bot = await Bot.create({ name: 'handoff bot', userId: owner._id, humanHandoffMuteEnabled: true });
  await Conversation.create({ botId: bot._id, channel: 'facebook', userId: 'facebook_999', messages: [] });

  const now = Date.UTC(2026, 11, 14, 14, 0, 0);
  const result = await applyHumanHandoffMute({
    bot,
    message: echo({ app_id: PAGE_INBOX_APP_ID }),
    recipientId: PSID,
    Conversation,
    ourAppId: OUR_APP_ID,
    now,
  });

  assert.equal(result.muted, true);
  assert.equal(result.reason, 'page_inbox');
  assert.equal(result.until, new Date(now + HUMAN_HANDOFF_MUTE_MS).toISOString());

  const muted = await Conversation.findOne({ botId: bot._id, userId: `facebook_${PSID}` }).lean();
  assert.equal(muted.mutedBy, 'human_echo');
  assert.equal(new Date(muted.mutedUntil).getTime(), now + HUMAN_HANDOFF_MUTE_MS);

  const other = await Conversation.findOne({ botId: bot._id, userId: 'facebook_999' }).lean();
  assert.equal(other.mutedUntil, undefined);
});

test('the flag is off by default, and off means nothing happens', async () => {
  const bot = await Bot.create({ name: 'default bot', userId: owner._id });
  assert.equal(bot.humanHandoffMuteEnabled, false);

  const result = await applyHumanHandoffMute({
    bot,
    message: echo({ app_id: PAGE_INBOX_APP_ID }),
    recipientId: PSID,
    Conversation,
    ourAppId: OUR_APP_ID,
  });

  assert.equal(result.muted, false);
  assert.equal(result.reason, 'disabled');
  assert.equal(await Conversation.countDocuments({ botId: bot._id }), 0);
});

test('an unknown source is logged as unknown and never mutes', async () => {
  const bot = await Bot.create({ name: 'unknown bot', userId: owner._id, humanHandoffMuteEnabled: true });

  const result = await applyHumanHandoffMute({
    bot,
    message: echo({ mid: 'mid.unseen' }),
    recipientId: PSID,
    Conversation,
    ourAppId: OUR_APP_ID,
  });

  assert.equal(result.muted, false);
  assert.equal(result.reason, 'unknown_no_app_id');
});
