'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pub = path.join(__dirname, '..', 'public');

test('products module: AR/EN text parity and wired into dashboard', () => {
  const code = fs.readFileSync(path.join(pub, 'js', 'dashboard-store-products.js'), 'utf8');
  const win = {};
  vm.runInNewContext(code, { window: win, globalThis: win }, { filename: 'p.js' });
  const t = win.ZainBotStoreProducts._text;
  assert.deepEqual(Object.keys(t.en).sort(), Object.keys(t.ar).sort());
  const html = fs.readFileSync(path.join(pub, 'dashboard.html'), 'utf8');
  assert.match(html, /js\/dashboard-store-products\.js/);
  assert.match(code, /append\('image'/);
  assert.match(code, /\/api\/products\/'/);
});

test('products module mounts, lists, and escapes names (fake DOM)', async () => {
  const code = fs.readFileSync(path.join(pub, 'js', 'dashboard-store-products.js'), 'utf8');
  const win = { confirm: () => true };
  vm.runInNewContext(code, { window: win, globalThis: win, FormData: class { append() {} } }, { filename: 'p.js' });
  const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const calls = [];
  const request = (url) => { calls.push(url); return Promise.resolve({ products: [{ _id: '1', productName: '<img src=x onerror=1>', price: 5, currency: 'EGP', stock: 3, imageUrl: 'javascript:alert(1)' }], total: 1 }); };
  win.ZainBotStoreProducts.mount({ root, store: { _id: 'abc' }, request, lang: 'en' });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(calls.some((u) => /^\/api\/products\/abc\/products/.test(u)));
  assert.ok(root.innerHTML.includes('&lt;img'));
  assert.ok(!root.innerHTML.includes('<img src=x'));
  assert.ok(!root.innerHTML.includes('javascript:'));
});

test('server store link normalization trims dashes', () => {
  const { _normalizeStoreLink: n } = require('../server/controllers/storeController');
  assert.equal(n('-tutorial-demo-store'), 'tutorial-demo-store');
  assert.equal(n('My--Shop-_'), 'my-shop');
});
