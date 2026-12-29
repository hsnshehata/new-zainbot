'use strict';

// The handoff cap is the only thing that stops a bot from handing the same
// customer to support forever. These tests pin the narrow detector (merchant's
// own configured contact, or a support email/link when nothing is configured),
// the count, the park at the cap, and that a parked thread never counts again.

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
const Notification = require('../server/models/Notification');
const {
  DEFAULT_MAX_HANDOFFS,
  CONTACT_ANSWER_NOTICE_AT,
  detectHandoff,
  maxHandoffsPerConversation,
  capCustomerNoticeText,
  resetHandoffCap,
  recordHandoff,
} = require('../server/services/handoffCap');
const { detectContactRequest } = require('../server/services/conversationPolicy');

let mongod;
let owner;

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-handoff-cap'));
  owner = await User.create({
    username: 'cap_owner',
    email: 'cap_owner@example.com',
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
  await Promise.all([Bot.deleteMany({}), Conversation.deleteMany({}), Notification.deleteMany({})]);
});

async function makeBot(overrides = {}) {
  return Bot.create({
    name: 'Morph TV',
    userId: owner._id,
    facebookPageId: '111222333',
    ...overrides,
  });
}

async function makeConversation(bot) {
  return Conversation.create({
    botId: bot._id,
    channel: 'facebook',
    userId: 'facebook_7451234567890123',
    username: 'عميل فيسبوك',
    messages: [],
  });
}

test('a reply carrying the merchant configured support email counts', () => {
  const hit = detectHandoff('لو محتاج مساعدة اكتب لنا على support@morph-tv.com', {
    supportContactEmail: 'support@morph-tv.com',
  });
  assert.equal(hit.via, 'configured_email');
  assert.equal(hit.matched, 'support@morph-tv.com');
});

test('a reply with a different address than the configured one does not count', () => {
  const hit = detectHandoff('راسلنا على help@example.com', { supportContactEmail: 'support@morph-tv.com' });
  assert.equal(hit, null);
});

test('the bare words support or الدعم do not count', () => {
  assert.equal(detectHandoff('كلم الدعم الفني وهيحلوا المشكلة', {}), null);
  assert.equal(detectHandoff('please contact our support team', {}), null);
});

test('a configured support phone counts when it appears in the reply', () => {
  const hit = detectHandoff('اتصل على 0100 123 4567 في أي وقت', { supportContactPhone: '01001234567' });
  assert.equal(hit.via, 'configured_phone');
});

test('a configured support link counts when it appears in the reply', () => {
  const hit = detectHandoff('التفاصيل هنا https://morph-tv.com/support', { supportContactUrl: 'https://morph-tv.com/support' });
  assert.equal(hit.via, 'configured_link');
});

test('with nothing configured a support email in the reply still counts', () => {
  const hit = detectHandoff('ابعتلنا على support@morph-tv.com', {});
  assert.equal(hit.via, 'support_email');
});

test('with nothing configured a support link in the reply still counts', () => {
  const hit = detectHandoff('شوف https://morph-tv.com/support/install', {});
  assert.equal(hit.via, 'support_link');
});

test('a plain link that is not support is not a handoff', () => {
  assert.equal(detectHandoff('شوف https://morph-tv.com/games/', {}), null);
});

test('a bot with a configured contact does not fall back to another support address', () => {
  const hit = detectHandoff('ابعت لـ support@other.com', { supportContactEmail: 'support@morph-tv.com' });
  assert.equal(hit, null);
});

test('a bot with no setting reads the default of 2', async () => {
  const bot = await makeBot();
  assert.equal(bot.maxHandoffsPerConversation, DEFAULT_MAX_HANDOFFS);
  assert.equal(maxHandoffsPerConversation(bot), 2);
  assert.equal(maxHandoffsPerConversation({}), 2);
  assert.equal(maxHandoffsPerConversation({ maxHandoffsPerConversation: 0 }), 2);
});

test('a conversation starts with no handoffs counted', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);
  assert.equal(conversation.handoffCount, 0);
  assert.equal(conversation.handoffCappedAt, null);
  assert.equal(conversation.isHumanHandling, false);
});

test('below the cap the bot keeps replying', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  const first = await recordHandoff({ bot, conversation, replyText: 'كلمنا على support@morph-tv.com' });
  assert.equal(first.counted, true);
  assert.equal(first.capped, false);
  assert.equal(conversation.handoffCount, 1);
  assert.equal(conversation.isHumanHandling, false);
});

test('reaching the cap parks the thread and clears only for a human', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  await recordHandoff({ bot, conversation, replyText: 'كلمنا على support@morph-tv.com' });
  const second = await recordHandoff({ bot, conversation, replyText: 'برضه كلمنا على support@morph-tv.com' });

  assert.equal(second.counted, true);
  assert.equal(second.capped, true);
  assert.equal(conversation.handoffCount, 2);
  assert.ok(conversation.handoffCappedAt instanceof Date);

  // No human is here yet, so the flag that says "a human is here" stays off.
  const stored = await Conversation.findById(conversation._id);
  assert.equal(stored.isHumanHandling, false);
  assert.equal(stored.handoffCount, 2);
  assert.ok(!stored.mutedUntil, 'the pause must not ride on a mute timer');
});

test('the cap hands the customer a closing message instead of silence', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  const first = await recordHandoff({ bot, conversation, replyText: 'كلمنا على support@morph-tv.com' });
  assert.equal(first.customerNotice, null, 'nothing is said below the cap');

  const second = await recordHandoff({ bot, conversation, replyText: 'كلمنا على support@morph-tv.com' });
  assert.equal(second.capped, true);
  assert.match(second.customerNotice, /support@morph-tv\.com/, 'the closing message repeats the contact');
  assert.match(second.customerNotice, /هحوّل المحادثة لفريق الدعم/);
});

test('a closing message exists even for a bot with no configured contact', () => {
  const text = capCustomerNoticeText({ name: 'بوت' });
  assert.match(text, /فريق الدعم/);
  assert.ok(!/@/.test(text), 'no invented address');
});

test('a parked thread never counts again', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  const third = await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });

  assert.equal(third.counted, false);
  assert.equal(third.alreadyCapped, true);
  const stored = await Conversation.findById(conversation._id);
  assert.equal(stored.handoffCount, 2);
});

test('a reply that is not a handoff does not touch the counter', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  const result = await recordHandoff({ bot, conversation, replyText: 'الجهاز بيشتغل على أندرويد 9 وأحدث' });
  assert.equal(result.counted, false);
  const stored = await Conversation.findById(conversation._id);
  assert.equal(stored.handoffCount, 0);
  assert.equal(stored.isHumanHandling, false);
});

test('the merchant gets one notice when the cap fires, carrying the count', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });

  let notice = null;
  for (let i = 0; i < 20 && !notice; i += 1) {
    notice = await Notification.findOne({ user: owner._id }).lean();
    if (!notice) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(notice, 'expected an in-app notice for the merchant');
  assert.match(notice.message, /2/);
  assert.match(notice.message, /وقف الرد/);
});

test('a lower cap fires sooner and a higher cap waits', async () => {
  const strict = await makeBot({ name: 'Strict', supportContactEmail: 'support@morph-tv.com', maxHandoffsPerConversation: 1 });
  const strictConv = await makeConversation(strict);
  const first = await recordHandoff({ bot: strict, conversation: strictConv, replyText: 'support@morph-tv.com' });
  assert.equal(first.capped, true);
  assert.ok(strictConv.handoffCappedAt instanceof Date);
  assert.equal(strictConv.isHumanHandling, false);

  const relaxed = await makeBot({ name: 'Relaxed', supportContactEmail: 'support@morph-tv.com', maxHandoffsPerConversation: 3 });
  const relaxedConv = await makeConversation(relaxed);
  for (let i = 0; i < 2; i += 1) {
    await recordHandoff({ bot: relaxed, conversation: relaxedConv, replyText: 'support@morph-tv.com' });
  }
  assert.equal(relaxedConv.handoffCappedAt, null);
  const third = await recordHandoff({ bot: relaxed, conversation: relaxedConv, replyText: 'support@morph-tv.com' });
  assert.equal(third.capped, true);
});

// ---- other channels ----

const fs = require('node:fs');
const path = require('node:path');
const { recordHandoffForUser } = require('../server/services/handoffCap');

test('whatsapp counts through the conversation it finds for the channel', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const wa = await Conversation.create({
    botId: bot._id,
    channel: 'whatsapp',
    userId: '201234567890',
    messages: [],
  });
  // a same-id thread on another channel must not be touched
  const fb = await Conversation.create({
    botId: bot._id,
    channel: 'facebook',
    userId: '201234567890',
    messages: [],
  });

  const result = await recordHandoffForUser({
    bot,
    channel: 'whatsapp',
    userId: '201234567890',
    replyText: 'كلمنا على support@morph-tv.com',
  });

  assert.equal(result.counted, true);
  const waStored = await Conversation.findById(wa._id);
  const fbStored = await Conversation.findById(fb._id);
  assert.equal(waStored.handoffCount, 1);
  assert.equal(fbStored.handoffCount, 0);
});

test('instagram parks the thread at the cap through the same path', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const ig = await Conversation.create({
    botId: bot._id,
    channel: 'instagram',
    userId: 'instagram_17841400000000000',
    messages: [],
  });

  await recordHandoffForUser({ bot, channel: 'instagram', userId: 'instagram_17841400000000000', replyText: 'support@morph-tv.com' });
  const second = await recordHandoffForUser({ bot, channel: 'instagram', userId: 'instagram_17841400000000000', replyText: 'support@morph-tv.com' });

  assert.equal(second.capped, true);
  const stored = await Conversation.findById(ig._id);
  assert.equal(stored.isHumanHandling, false);
  assert.ok(stored.handoffCappedAt instanceof Date);
  assert.equal(stored.handoffCount, 2);
});

test('a reply that is not a handoff costs no conversation read and counts nothing', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  await Conversation.create({ botId: bot._id, channel: 'whatsapp', userId: '201234567890', messages: [] });

  const result = await recordHandoffForUser({
    bot,
    channel: 'whatsapp',
    userId: '201234567890',
    replyText: 'الجهاز بيشتغل على أندرويد 9 وأحدث',
  });
  assert.equal(result.counted, false);
  const stored = await Conversation.findOne({ channel: 'whatsapp', userId: '201234567890' });
  assert.equal(stored.handoffCount, 0);
});

test('each reply path calls the hook after the send', () => {
  const root = path.join(__dirname, '..', 'server', 'controllers');
  const fb = fs.readFileSync(path.join(root, 'facebookController.js'), 'utf8');
  const ig = fs.readFileSync(path.join(root, 'instagramController.js'), 'utf8');
  const wa = fs.readFileSync(path.join(root, 'whatsappController.js'), 'utf8');

  // Facebook: the customer reply path and the edit path.
  assert.equal((fb.match(/await noteBotReplyHandoff\(/g) || []).length, 2);
  // Instagram: the customer reply path and the edit path.
  assert.equal((ig.match(/await noteBotReplyHandoff\(/g) || []).length, 2);
  // WhatsApp has no conversation document in scope; it counts by lookup, and
  // only on a send that actually succeeded.
  assert.match(wa, /const handoff = await recordHandoffForUser\(\{\s*bot,\s*channel: 'whatsapp',\s*userId,\s*replyText: reply,\s*customerMessage: message \|\| '',\s*\}\)/);
  // The closing message goes out on every channel that can send one.
  assert.match(fb, /sendHandoffCapNotice\(/);
  assert.match(ig, /sendHandoffCapNotice\(/);
  assert.match(wa, /postWhatsAppText\(phoneNumberId, userId, handoff\.customerNotice\)/);
  const waSendFailed = wa.indexOf('whatsapp_reply_send_failed');
  const waHook = wa.indexOf('const handoff = await recordHandoffForUser(');
  assert.ok(waSendFailed !== -1 && waHook > waSendFailed, 'whatsapp must count only after a successful send');
});

// ---- the customer's own question about how to reach support ----
//
// Dec 29, 2026, thread 6b3365541325f4f5b88ac117 on the Morph TV page: one
// handoff at 07:47Z, then the customer asked "ازاي اتواصل مع فريق الدعم" at
// 07:52Z. The answer to that question was counted as handoff 2, the cap fired,
// and the thread was parked with isHumanHandling=true while nobody was there.

test('detectContactRequest recognises the question that parked that thread', () => {
  assert.equal(detectContactRequest('ازاي اتواصل مع فريق الدعم'), true);
  assert.equal(detectContactRequest('إزاي أتواصل مع فريق الدعم؟'), true);
  assert.equal(detectContactRequest('ايه ايميل الدعم'), true);
  assert.equal(detectContactRequest('ممكن رقم الدعم'), true);
  assert.equal(detectContactRequest('how do I contact support'), true);
  assert.equal(detectContactRequest("what's your support email"), true);
});

test('detectContactRequest ignores ordinary talk that mentions support', () => {
  assert.equal(detectContactRequest('الدعم مش بيرد'), false);
  assert.equal(detectContactRequest('المشكلة في الدعم ازاي احلها'), false);
  assert.equal(detectContactRequest('عايز اكلم حد'), false);
  assert.equal(detectContactRequest('بكام الاشتراك'), false);
  assert.equal(detectContactRequest(''), false);
});

test('answering the customer question about support is not a second handoff', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  const first = await recordHandoff({
    bot,
    conversation,
    replyText: 'ابعتلنا على support@morph-tv.com',
    customerMessage: 'الشاشة مش بتقبل التثبيت',
  });
  assert.equal(first.counted, true);

  const answer = await recordHandoff({
    bot,
    conversation,
    replyText: 'ده ايميل الدعم: support@morph-tv.com',
    customerMessage: 'ازاي اتواصل مع فريق الدعم',
  });
  assert.equal(answer.counted, false);
  assert.equal(answer.reason, 'contact_answer');
  assert.equal(answer.capped, false);

  const stored = await Conversation.findById(conversation._id);
  assert.equal(stored.handoffCount, 1, 'the counter is untouched by the answer');
  assert.equal(stored.handoffCappedAt, null, 'the thread is not parked');
  assert.equal(stored.isHumanHandling, false);
  assert.equal(stored.contactAnswerCount, 1);
});

test('repeating the contact question never parks the thread, but the merchant hears it once', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  for (let i = 0; i < CONTACT_ANSWER_NOTICE_AT + 2; i += 1) {
    await recordHandoff({
      bot,
      conversation,
      replyText: 'ابعتلنا على support@morph-tv.com',
      customerMessage: 'ازاي اتواصل مع الدعم',
    });
  }

  const stored = await Conversation.findById(conversation._id);
  assert.equal(stored.handoffCount, 0);
  assert.equal(stored.handoffCappedAt, null);
  assert.equal(stored.isHumanHandling, false);
  assert.equal(stored.contactAnswerCount, CONTACT_ANSWER_NOTICE_AT + 2);
  assert.ok(stored.contactAnswerNoticeAt instanceof Date);

  let notices = [];
  for (let i = 0; i < 20 && notices.length === 0; i += 1) {
    notices = await Notification.find({ user: owner._id }).lean();
    if (!notices.length) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(notices.length, 1, 'one notice for the thread, not one per answer');
  assert.match(notices[0].message, /طريقة التواصل مع الدعم/);
});

test('a question that is not about the contact still counts like before', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  const result = await recordHandoff({
    bot,
    conversation,
    replyText: 'ابعتلنا على support@morph-tv.com',
    customerMessage: 'الشاشة بتفصل لوحدها بعد التثبيت',
  });
  assert.equal(result.counted, true);
  assert.equal(conversation.contactAnswerCount, 0);
});

test('a human releasing the thread starts the count over', async () => {
  const bot = await makeBot({ supportContactEmail: 'support@morph-tv.com' });
  const conversation = await makeConversation(bot);

  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  assert.ok(conversation.handoffCappedAt instanceof Date);

  resetHandoffCap(conversation);
  assert.equal(conversation.handoffCount, 0);
  assert.equal(conversation.handoffCappedAt, null);
  assert.equal(conversation.contactAnswerCount, 0);
  assert.equal(conversation.contactAnswerNoticeAt, null);

  const afterRelease = await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  assert.equal(afterRelease.counted, true);
  assert.equal(afterRelease.capped, false, 'the first handoff after release must not re-park it');
  assert.equal(conversation.handoffCount, 1);

  const second = await recordHandoff({ bot, conversation, replyText: 'support@morph-tv.com' });
  assert.equal(second.capped, true, 'a later loop can park the thread again');
});
