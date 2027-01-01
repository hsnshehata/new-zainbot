'use strict';
// Keyset (cursor) paging on the public product list: equal timestamps and a
// catalog that changes between pages must not repeat or skip a row.
// Synthetic in-memory Mongo only.
process.env.MONGOMS_VERSION = process.env.MONGOMS_VERSION || '7.0.24';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'paging-tie-secret-that-is-at-least-32-bytes';
process.env.CRON_JOBS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Store = require('../server/models/Store');
const Product = require('../server/models/Product');

let mongod, serverHandle, baseUrl, store;
const SAME_MS = new Date('2026-12-20T10:00:00.000Z');

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri('paging-tie');
  const app = require('../server/server');
  await new Promise((resolve, reject) => {
    serverHandle = app.listen(0, '127.0.0.1', async () => {
      try {
        if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
        baseUrl = `http://127.0.0.1:${serverHandle.address().port}`;
        resolve();
      } catch (err) { reject(err); }
    });
  });
  store = await Store.create({ storeName: 'متجر تعادل', storeLink: 'qa-paging-tie', templateId: 1, currency: 'EGP' });
});

test.after(async () => {
  if (serverHandle) await new Promise((r) => serverHandle.close(r));
  await mongoose.disconnect();
  await mongod.stop();
});

function docs(n, prefix) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push({ storeId: store._id, productName: (prefix || 'منتج') + ' ' + i, price: 10, currency: 'EGP', stock: 5, createdAt: SAME_MS, updatedAt: SAME_MS });
  }
  return out;
}

async function page(after, extra) {
  const qs = 'limit=100&sort=date-desc' + (after === undefined ? '' : '&after=' + encodeURIComponent(after)) + (extra || '');
  const res = await fetch(`${baseUrl}/api/products/${store._id}/products?${qs}`);
  return { status: res.status, body: await res.json() };
}

async function fresh(n) {
  await Product.deleteMany({ storeId: store._id });
  await Product.insertMany(docs(n));
}

const cursorOf = (p) => String(p.createdAt) + '_' + String(p._id);

test('120 products sharing one createdAt page without duplicates or gaps', async () => {
  await fresh(120);
  const p1 = await page('');
  assert.equal(p1.status, 200);
  assert.equal(p1.body.total, 120);
  assert.equal(p1.body.products.length, 100);
  const p2 = await page(cursorOf(p1.body.products[99]));
  assert.equal(p2.body.products.length, 20);
  const ids = [...p1.body.products, ...p2.body.products].map((p) => String(p._id));
  assert.equal(new Set(ids).size, 120, 'every product appears exactly once');
});

test('201 rows with equal timestamps cross both boundaries with no duplicate', async () => {
  await fresh(201);
  const seen = [];
  let cursor = '';
  for (let i = 0; i < 3; i += 1) {
    const r = await page(cursor);
    assert.equal(r.status, 200);
    seen.push(...r.body.products.map((p) => String(p._id)));
    cursor = cursorOf(r.body.products[r.body.products.length - 1]);
  }
  assert.equal(seen.length, 201);
  assert.equal(new Set(seen).size, 201, 'no row repeats across three cursor pages');
  const final = await page(cursor);
  assert.equal(final.body.products.length, 0, 'the cursor runs out exactly at the end');
});

test('products added between pages do not repeat or hide a row', async () => {
  await fresh(120);
  const p1 = await page('');
  assert.equal(p1.body.products.length, 100);
  await Product.insertMany(docs(5, 'جديد'));
  const p2 = await page(cursorOf(p1.body.products[99]));
  const first = p1.body.products.map((p) => String(p._id));
  const second = p2.body.products.map((p) => String(p._id));
  assert.equal(first.filter((id) => second.includes(id)).length, 0, 'no row shows on both pages');
  const union = new Set([...first, ...second]);
  assert.equal(union.size, 120, 'the 120 original products are all reachable');
  assert.equal(p2.body.total, 125, 'total reports the catalog as it is now');
});

test('a product deleted between pages does not make the next page skip a row', async () => {
  await fresh(120);
  const p1 = await page('');
  const victim = p1.body.products[110 - 100 + 0]; // first row of the next page
  await Product.deleteOne({ _id: p1.body.products[0]._id });
  const p2 = await page(cursorOf(p1.body.products[99]));
  const second = p2.body.products.map((p) => String(p._id));
  assert.equal(second.includes(String(p1.body.products[0]._id)), false, 'a deleted row is gone');
  assert.equal(new Set([...p1.body.products.slice(1).map((p) => String(p._id)), ...second]).size, 119, 'no surviving row is skipped');
});

test('a malformed or conflicting cursor is a clear 400, never a 500', async () => {
  await fresh(3);
  const bad = await page('not-a-cursor');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.message, 'الكورسور غير صالح، ابدأ من أول القائمة.');
  const badId = await page('2026-12-20T10:00:00.000Z_nope');
  assert.equal(badId.status, 400);
  const both = await page('', '&page=2');
  assert.equal(both.status, 400);
  const wrongSort = await page('', '&sort=price-asc');
  assert.equal(wrongSort.status, 400);
});

test('without after the response is exactly what it was before', async () => {
  await fresh(5);
  const plain = await page(undefined);
  assert.equal(plain.status, 200);
  assert.deepEqual(Object.keys(plain.body).sort(), ['products', 'total']);
  assert.equal(plain.body.products.length, 5);
  assert.equal(plain.body.total, 5);
  const res = await fetch(`${baseUrl}/api/products/${store._id}/products?page=2&limit=2`);
  const paged = await res.json();
  assert.equal(paged.products.length, 2, 'page paging still works');
  assert.equal(paged.total, 5);
});
