'use strict';

// Plan-limit reply, once-per-stock-level low-stock alerts, and dead Instagram token retries.
// In-memory Mongo only; Graph calls and cron registration are stubbed.

process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';
process.env.CREDENTIAL_ENCRYPTION_KEY = `base64:${Buffer.alloc(32, 7).toString('base64')}`;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret-that-is-at-least-32-bytes-long';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const cron = require('node-cron');
const axios = require('axios');

const captured = {};
cron.schedule = (expr, fn) => { captured[expr] = captured[expr] || []; captured[expr].push(fn); return { stop() {} }; };

const Notification = require('../server/models/Notification');
const Product = require('../server/models/Product');
const Store = require('../server/models/Store');
const Bot = require('../server/models/Bot');
const Conversation = require('../server/models/Conversation');
const cronJobs = require('../server/cronJobs');
const { QUOTA_CUSTOMER_REPLY, recordQuotaBlocked } = require('../server/services/quotaBlock');

let mongod;
test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('zainbot-quota-qa'));
});
test.after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('customer reply is neutral: no plan or API key wording', () => {
  assert.ok(!/باقة|API|مفتاح|ترقية|Growth/i.test(QUOTA_CUSTOMER_REPLY));
});

test('quota block keeps the customer message once and notifies the merchant once a day', async () => {
  const userId = new mongoose.Types.ObjectId();
  const botId = new mongoose.Types.ObjectId();
  const conversation = await Conversation.create({ botId, userId: 'fb_1', channel: 'facebook', messages: [] });
  const bot = { _id: botId, userId, name: 'فيلا' };
  await recordQuotaBlocked({ bot, conversation, content: 'عايز أحجز', messageId: 'm1', reason: 'daily_limit' });
  await recordQuotaBlocked({ bot, conversation, content: 'عايز أحجز', messageId: 'm1', reason: 'daily_limit' });
  await recordQuotaBlocked({ bot, conversation, content: 'ممكن رد', messageId: 'm2', reason: 'daily_limit' });
  const saved = await Conversation.findById(conversation._id).lean();
  assert.deepEqual(saved.messages.map((m) => m.messageId), ['m1', 'm2']);
  assert.equal(await Notification.countDocuments({ user: userId }), 1);
  // a notice older than 24h does not suppress a new one
  await Notification.updateMany({ user: userId }, { $set: { createdAt: new Date(Date.now() - 25 * 3600 * 1000) } });
  await recordQuotaBlocked({ bot, conversation, content: 'x', messageId: 'm3', reason: 'monthly_limit' });
  assert.equal(await Notification.countDocuments({ user: userId }), 2);
});

test('low stock job alerts a product once until its stock changes', async () => {
  const userId = new mongoose.Types.ObjectId();
  const store = await Store.create({ userId, storeName: 'متجر', storeLink: `s-${Date.now()}`, botId: new mongoose.Types.ObjectId() });
  const product = await Product.create({ storeId: store._id, productName: 'منتج', price: 10, stock: 3, isActive: true });
  cronJobs.checkLowStock();
  const job = captured['0 0 * * *'].slice(-1)[0];
  const run = async () => { await job(); await new Promise((r) => setTimeout(r, 400)); };
  await run();
  const afterFirst = await Notification.countDocuments({ user: userId });
  assert.ok(afterFirst >= 1);
  await run();
  await run();
  assert.equal(await Notification.countDocuments({ user: userId }), afterFirst, 'same stock level: no repeat alert');
  await Product.updateOne({ _id: product._id }, { $set: { stock: 2 } });
  await run();
  const afterChange = await Notification.countDocuments({ user: userId });
  assert.equal(afterChange, afterFirst * 2, 'stock changed: alerted again');
  await run();
  assert.equal(await Notification.countDocuments({ user: userId }), afterChange);
});

test('low stock: many products give one capped summary per user, one product keeps the normal message', async () => {
  const bigUser = new mongoose.Types.ObjectId();
  const smallUser = new mongoose.Types.ObjectId();
  const bigStore = await Store.create({ userId: bigUser, storeName: 'متجر كبير', storeLink: `big-${Date.now()}`, botId: new mongoose.Types.ObjectId() });
  const smallStore = await Store.create({ userId: smallUser, storeName: 'متجر صغير', storeLink: `small-${Date.now()}`, botId: new mongoose.Types.ObjectId() });
  for (let i = 0; i < 12; i += 1) {
    await Product.create({ storeId: bigStore._id, productName: `صنف ${i}`, price: 10, stock: i % 11, isActive: true });
  }
  await Product.create({ storeId: smallStore._id, productName: 'منتج وحيد', price: 10, stock: 4, isActive: true });
  cronJobs.checkLowStock();
  const job = captured['0 0 * * *'].slice(-1)[0];
  const run = async () => { await job(); await new Promise((r) => setTimeout(r, 400)); };
  await run();
  const mine = (u) => Notification.find({ user: u, title: /^انخفاض مخزون/ });
  const big = await mine(bigUser);
  assert.equal(big.length, 1, 'one summary for the whole run');
  assert.match(big[0].title, /12/);
  assert.equal((big[0].message.match(/•/g) || []).length, 5, 'listed names are capped');
  assert.match(big[0].message, /و7 منتج آخر/);
  const small = await mine(smallUser);
  assert.equal(small.length, 1);
  assert.match(small[0].title, /انخفاض مخزون منتج وحيد/);
  assert.match(small[0].message, /متجر صغير/);
  await run();
  assert.equal((await mine(bigUser)).length, 1, 'dedupe unchanged');
  assert.equal((await mine(smallUser)).length, 1);
});

test('rejected Instagram token is notified once and not retried until relinked', async () => {
  const userId = new mongoose.Types.ObjectId();
  const bot = await Bot.create({ name: 'igbot', userId, instagramApiKey: 'IGQ-test-token-1', instagramPageId: 'ig-1' });
  let calls = 0;
  const realGet = axios.get;
  axios.get = async () => { calls += 1; const e = new Error('rejected'); e.isAxiosError = true; e.response = { status: 400, data: { error: { code: 190, type: 'OAuthException' } } }; throw e; };
  try {
    cronJobs.refreshInstagramTokens();
    const run = captured['0 0 * * *'].slice(-1)[0];
    await run();
    const afterFirst = calls;
    assert.ok(afterFirst >= 1);
    assert.equal(await Notification.countDocuments({ user: userId }), 1);
    await run();
    await run();
    assert.equal(calls, afterFirst, 'no further Graph calls for the dead token');
    assert.equal(await Notification.countDocuments({ user: userId }), 1);
    // merchant relinks: new token, retried again
    const fresh = await Bot.findById(bot._id);
    fresh.instagramApiKey = 'IGQ-test-token-2';
    await fresh.save();
    await run();
    assert.ok(calls > afterFirst);
  } finally {
    axios.get = realGet;
  }
});

test('a quota-blocked message with no text is kept as a media placeholder', async () => {
  const userId = new mongoose.Types.ObjectId();
  const botId = new mongoose.Types.ObjectId();
  const conversation = await Conversation.create({ botId, userId: 'fb_media', channel: 'facebook', messages: [] });
  const bot = { _id: botId, userId, name: 'فيلا' };
  await recordQuotaBlocked({ bot, conversation, content: '', messageId: 'mm1', reason: 'daily_limit' });
  await recordQuotaBlocked({ bot, conversation, content: '   ', messageId: 'mm2', reason: 'daily_limit' });
  const saved = await Conversation.findById(conversation._id).lean();
  assert.deepEqual(saved.messages.map((m) => m.content), ['[وسائط]', '[وسائط]']);
});
