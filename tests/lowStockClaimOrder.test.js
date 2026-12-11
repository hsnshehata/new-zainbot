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
const warnings = [];
let scheduled = null;
let builderReturnsNull = false;
let saveShouldFail = false;

stub('node-cron', { schedule: (expression, fn) => { scheduled = fn; return { stop() {} }; } });
stub('axios', { get: async () => ({}), post: async () => ({}) });
stub('../server/logger', {
  info: () => {},
  warn: (message, meta) => { warnings.push({ message, meta }); },
  error: () => {},
});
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

// A builder we can force to fail, so the release path is exercised the way production can hit it.
stub('../server/services/lowStockDigest', {
  buildLowStockMessage: (items) => {
    if (builderReturnsNull) return null;
    return { title: `انخفاض مخزون ${items.length}`, message: 'low', dispatchText: 'low' };
  },
  MAX_LISTED: 5,
});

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
  async save() {
    if (saveShouldFail) throw new Error('mongo write failed');
    notifications.push(this.doc);
  }
}
stub('../server/models/Notification', FakeNotification);

const cronJobs = require('../server/cronJobs');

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
  warnings.length = 0;
  builderReturnsNull = false;
  saveShouldFail = false;
  for (const key of Object.keys(stores)) delete stores[key];
  stores.s1 = { _id: 's1', userId: 'u1', storeName: 'متجر واحد' };
}

async function runLowStockJob() {
  cronJobs.checkLowStock();
  assert.equal(typeof scheduled, 'function', 'the cron callback should be registered');
  await scheduled();
}

test('a message that cannot be built leaves the stock level unalerted, and the next run sends it', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 4 })];
  builderReturnsNull = true;

  await runLowStockJob();

  assert.equal(notifications.length, 0, 'nothing is saved when there is no message');
  assert.equal(products[0].lowStockAlertedStock, null, 'the level must not be burned');
  const released = warnings.find((entry) => entry.message === 'low_stock_alert_released_no_message');
  assert.ok(released, 'the release is logged');
  assert.equal(released.meta.storeId, 's1');
  assert.equal(released.meta.productCount, 1);

  builderReturnsNull = false;
  await runLowStockJob();

  assert.equal(notifications.length, 1, 'the same level still alerts once a message can be built');
  assert.equal(products[0].lowStockAlertedStock, 4);
});

test('a failed notification save leaves the stock level unalerted, and the next run retries it', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 3 })];
  saveShouldFail = true;

  await runLowStockJob();

  assert.equal(notifications.length, 0);
  assert.equal(dispatched.length, 0, 'no channel dispatch when the save failed');
  assert.equal(products[0].lowStockAlertedStock, null, 'the level must not be burned');
  const released = warnings.find((entry) => entry.message === 'low_stock_alert_released_save_failed');
  assert.ok(released, 'the release is logged');
  assert.equal(released.meta.storeId, 's1');
  assert.equal(released.meta.productCount, 1);
  assert.equal(released.meta.err, 'mongo write failed');

  saveShouldFail = false;
  await runLowStockJob();

  assert.equal(notifications.length, 1, 'the retry sends');
  assert.equal(products[0].lowStockAlertedStock, 3);
  assert.equal(dispatched.length, 1);
});

test('an already-alerted level is skipped and logged, without a second message', async () => {
  reset();
  products = [makeProduct({ _id: 'a', stock: 4, lowStockAlertedStock: 4 })];

  await runLowStockJob();

  assert.equal(notifications.length, 0);
  assert.equal(dispatched.length, 0);
  assert.equal(products[0].lowStockAlertedStock, 4);
});
