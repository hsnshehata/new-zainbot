'use strict';
process.env.NODE_ENV = 'test'; process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
const test = require('node:test'); const assert = require('node:assert/strict');
const mongoose = require('mongoose'); const { MongoMemoryServer } = require('mongodb-memory-server');
const Product = require('../server/models/Product'); const Store = require('../server/models/Store');
const Order = require('../server/models/Order'); const Coupon = require('../server/models/Coupon');
const ops = require('../server/services/orderOps'); const oldNotify = ops.notifyOwnerOfNewOrder; ops.notifyOwnerOfNewOrder = async () => {};
const orderController = require('../server/controllers/orderController');
let db, serial = 0;
test.before(async () => { db = await MongoMemoryServer.create(); await mongoose.connect(db.getUri('store-order-validation')); await Product.init(); });
test.after(async () => { ops.notifyOwnerOfNewOrder = oldNotify; await mongoose.disconnect(); if (db) await db.stop(); });
function res() { return { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; }
async function fixture(stock = 5) {
  const store = await Store.create({ storeName: 'Validation ' + (++serial), storeLink: 'val-' + serial, templateId: 1, userId: new mongoose.Types.ObjectId(), currency: 'EGP' });
  const product = await Product.create({ storeId: store._id, productName: 'Item', price: 100, currency: 'EGP', stock });
  return { store, product };
}
const base = (f, over = {}) => ({ get: () => '', params: { storeId: String(f.store._id) }, body: { products: [{ productId: String(f.product._id), quantity: 1 }], paymentMethod: 'cash_on_delivery', customerName: 'Test Buyer', customerWhatsapp: '01000000009', customerAddress: '12 Test Street, Cairo', ...over } });
async function post(req) { const r = res(); await orderController.createOrder(req, r); return r; }

test('malformed store id answers 404, not 500', async () => {
  const f = await fixture(); const r = await post({ ...base(f), params: { storeId: 'not-an-id' } });
  assert.equal(r.statusCode, 404);
});
test('malformed or null product entries answer 400, not 500', async () => {
  const f = await fixture();
  for (const products of [[{ productId: 'abc', quantity: 1 }], [null], ['x'], [{ quantity: 1 }]]) {
    const r = await post(base(f, { products })); assert.equal(r.statusCode, 400, JSON.stringify(products));
  }
  assert.equal(await Order.countDocuments({ storeId: f.store._id }), 0);
});
test('fractional, zero, negative and huge quantities are rejected', async () => {
  const f = await fixture(5000);
  for (const quantity of [1.5, 0, -1, 1000, 'x', null]) {
    const r = await post(base(f, { products: [{ productId: String(f.product._id), quantity }] })); assert.equal(r.statusCode, 400, String(quantity));
  }
  assert.equal((await Product.findById(f.product._id)).stock, 5000);
});
test('too many lines are rejected', async () => {
  const f = await fixture();
  const products = Array.from({ length: 51 }, () => ({ productId: String(f.product._id), quantity: 1 }));
  assert.equal((await post(base(f, { products }))).statusCode, 400);
});
test('long customer fields are trimmed to safe limits', async () => {
  const f = await fixture(); const r = await post(base(f, { customerName: 'N'.repeat(500), customerAddress: 'A'.repeat(5000), customerNote: 'x'.repeat(5000) }));
  assert.equal(r.statusCode, 201); assert.equal(r.body.customerName.length, 120); assert.equal(r.body.customerAddress.length, 500); assert.equal(r.body.customerNote.length, 1000);
});
test('an unexpected error after a coupon was consumed returns the coupon use', async () => {
  const f = await fixture(); await Coupon.create({ storeId: f.store._id, code: 'T10', type: 'percent', value: 10, isActive: true });
  const orig = Order.prototype.save; Order.prototype.save = async function () { throw new Error('boom'); };
  let r; try { r = await post(base(f, { couponCode: 'T10' })); } finally { Order.prototype.save = orig; }
  assert.equal(r.statusCode, 500);
  const c = await Coupon.findOne({ storeId: f.store._id, code: 'T10' }); assert.equal(c.usedCount || 0, 0);
});
test('valid order still works and reserves stock once', async () => {
  const f = await fixture(3); const r = await post(base(f, { products: [{ productId: String(f.product._id), quantity: 2 }] }));
  assert.equal(r.statusCode, 201); assert.equal((await Product.findById(f.product._id)).stock, 1);
});
