'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

function stub(relativePath, exportsValue) {
  const resolved = require.resolve(relativePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
}

// ---- fixtures -------------------------------------------------------------
let products = [];
const stores = {};
const notifications = [];
const dispatched = [];
let scheduled = null;

stub('node-cron', { schedule: (expression, fn) => { scheduled = fn; return { stop() {} }; } });
stub('axios', { get: async () => ({}), post: async () => ({}) });
stub('../server/logger', { info: () => {}, warn: () => {}, error: () => {} });
stub('../server/utils/logSanitize', { redactSensitive: (value) => value });
stub('../server/models/Bot', {});
stub('../server/models/Conversation', {});
stub('../server/models/ChatOrder', {});
stub('../server/models/Booking', {});
stub('../server/services/metaAppCredentials', {
  exchangeLongLivedToken: async () => '',
  getFacebookAppCredentials: () => ({}),
  classifyGraphFailure: () => ({ kind: 'unknown' }),
});
stub('../server/services/channelTokenCrypto', { decryptChannelToken: (value) => value });
stub('../server/services/notificationDispatcher', {
  dispatchMultiChannelNotification: async (payload) => { dispatched.push(payload); return { delivered: 1, failed: 0 }; },
});
stub('../server/models/Store', { findById: async (id) => stores[String(id)] || null });

// Mirrors the real collection: only active products come back, and the alerted level is written only
// for rows whose stock still equals the scanned stock and that are still unalerted at that level.
function matchesMarkFilter(filter) {
  const guards = filter.$or || [];
  return products.filter((product) => {
    const guardHit = guards.some((guard) => String(guard._id) === String(product._id) && product.stock === guard.stock);
    return guardHit && product.lowStockAlertedStock !== product.stock;
  });
}

stub('../server/models/Product', {
  find: () => ({ select: async () => products.filter((product) => product.isActive !== false) }),
  countDocuments: async (filter) => matchesMarkFilter(filter).length,
  updateMany: async (filter) => {
    const matched = matchesMarkFilter(filter);
    for (const product of matched) product.lowStockAlertedStock = product.stock;
    return { modifiedCount: matched.length };
  },
});

class FakeNotification {
  constructor(doc) { this.doc = doc; }
  async save() { notifications.push(this.doc); }
}
stub('../server/models/Notification', FakeNotification);

const cronJobs = require('../server/cronJobs');
const { effectiveLowStockThreshold } = cronJobs;

function makeProduct(overrides) {
  return Object.assign({
    _id: `p${products.length + 1}`,
    productName: 'منتج تجريبي',
    stock: 5,
    lowStockAlertedStock: null,
    storeId: 's1',
  }, overrides);
}

function reset() {
  products = [];
  notifications.length = 0;
  dispatched.length = 0;
  for (const key of Object.keys(stores)) delete stores[key];
  stores.s1 = { _id: 's1', userId: 'u1', storeName: 'متجر واحد' };
  stores.s2 = { _id: 's2', userId: 'u2', storeName: 'متجر اتنين' };
}

async function runLowStockJob() {
  cronJobs.checkLowStock();
  assert.equal(typeof scheduled, 'function', 'the cron callback should be registered');
  await scheduled();
}

test('effectiveLowStockThreshold: product threshold wins, missing or invalid falls back to 10', () => {
  assert.equal(effectiveLowStockThreshold({ lowStockThreshold: 20 }), 20);
  assert.equal(effectiveLowStockThreshold({ lowStockThreshold: 0 }), 0);
  assert.equal(effectiveLowStockThreshold({ lowStockThreshold: null }), 10);
  assert.equal(effectiveLowStockThreshold({}), 10);
  assert.equal(effectiveLowStockThreshold({ lowStockThreshold: 'abc' }), 10);
});

test('a product with threshold 20 and stock 15 now gets alerted', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 15, lowStockThreshold: 20 })];

  await runLowStockJob();

  assert.equal(notifications.length, 1, 'one merchant message');
  assert.equal(products[0].lowStockAlertedStock, 15, 'the level is claimed');
  assert.equal(dispatched.length, 1, 'channel dispatch fired once');
  assert.match(notifications[0].title, /انخفاض مخزون/);
  assert.match(notifications[0].message, /15/);
});

test('a product already alerted at the same level is not alerted again', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 15, lowStockThreshold: 20 })];

  await runLowStockJob();
  await runLowStockJob();

  assert.equal(notifications.length, 1, 'second run stays quiet');
  assert.equal(products[0].lowStockAlertedStock, 15);
});

test('a new level still alerts after the first one (5 -> 3)', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 5 })];

  await runLowStockJob();
  products[0].stock = 3;
  await runLowStockJob();

  assert.equal(notifications.length, 2);
  assert.equal(products[0].lowStockAlertedStock, 3);
});

test('default threshold still 10: stock 12 is ignored, stock 8 alerts', async () => {
  reset();
  products = [
    makeProduct({ _id: 'a', stock: 12 }),
    makeProduct({ _id: 'b', stock: 8, storeId: 's2' }),
    makeProduct({ _id: 'c', stock: 2, isActive: false }),
  ];

  await runLowStockJob();

  assert.equal(notifications.length, 1);
  assert.equal(String(notifications[0].user), 'u2');
  assert.equal(products[0].lowStockAlertedStock, null);
  assert.equal(products[1].lowStockAlertedStock, 8);
  assert.equal(products[2].lowStockAlertedStock, null, 'inactive products are skipped');
});

test('a missing store does not burn the alert level; it fires once the store exists', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 4, storeId: 'missing' })];

  await runLowStockJob();

  assert.equal(notifications.length, 0, 'nothing to send without a merchant');
  assert.equal(products[0].lowStockAlertedStock, null, 'the level must stay unclaimed');

  stores.missing = { _id: 'missing', userId: 'u2', storeName: 'متجر جديد' };
  await runLowStockJob();

  assert.equal(notifications.length, 1, 'alerts once the store is back');
  assert.equal(products[0].lowStockAlertedStock, 4);
});

test('several products for one merchant give a single summary message', async () => {
  reset();
  products = [
    makeProduct({ _id: 'a', stock: 3 }),
    makeProduct({ _id: 'b', stock: 2 }),
  ];

  await runLowStockJob();

  assert.equal(notifications.length, 1, 'one message per user per run');
  assert.match(notifications[0].title, /2/);
  assert.match(notifications[0].message, /منتج/);
  assert.equal(dispatched.length, 1);
});
