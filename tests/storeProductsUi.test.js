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
  // Point 22: the products panel is in the lazily loaded store chunk.
  const lazyMap = fs.readFileSync(path.join(pub, 'js', 'dashboard-lazy.js'), 'utf8');
  assert.match(lazyMap, /'\/js\/dashboard-store-products\.js'/);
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

test('products module applies Cloudinary delivery transform at render time only and preserves stored URLs', async () => {
  // Point 22: both files are in the lazily loaded store chunk now, so the
  // ordering guarantee moved from the page to the loader map: the Cloudinary
  // helper must still come before the products panel there.
  const lazyMap = fs.readFileSync(path.join(pub, 'js', 'dashboard-lazy.js'), 'utf8');
  const cldIdx = lazyMap.indexOf('/js/cloudinary-delivery.js');
  const prodIdx = lazyMap.indexOf('/js/dashboard-store-products.js');
  assert.ok(cldIdx !== -1 && prodIdx !== -1 && cldIdx < prodIdx, 'cloudinary-delivery.js must load before dashboard-store-products.js');

  const cldCode = fs.readFileSync(path.join(pub, 'js', 'cloudinary-delivery.js'), 'utf8');
  const prodCode = fs.readFileSync(path.join(pub, 'js', 'dashboard-store-products.js'), 'utf8');
  const win = { confirm: () => true };
  const sandbox = { window: win, globalThis: win, URL, FormData: class { append() {} } };
  vm.runInNewContext(cldCode, sandbox, { filename: 'cloudinary-delivery.js' });
  vm.runInNewContext(prodCode, sandbox, { filename: 'dashboard-store-products.js' });

  const plainCld = 'https://res.cloudinary.com/demo/image/upload/v1734000000/zainbot-store/item.jpg';
  const transformedCld = 'https://res.cloudinary.com/demo/image/upload/w_400/v1734000000/zainbot-store/item.jpg';
  const imgbb = 'https://i.ibb.co/abc/item.png';
  const products = [
    { _id: '1', productName: 'Plain CLD', price: 10, currency: 'EGP', stock: 5, imageUrl: plainCld },
    { _id: '2', productName: 'Transformed CLD', price: 20, currency: 'EGP', stock: 5, imageUrl: transformedCld },
    { _id: '3', productName: 'ImgBB', price: 30, currency: 'EGP', stock: 5, imageUrl: imgbb },
  ];
  const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const request = (url) => Promise.resolve(url.includes('/categories') ? [] : { products, total: products.length });
  win.ZainBotStoreProducts.mount({ root, store: { _id: 'abc' }, request, lang: 'en' });
  await new Promise((r) => setTimeout(r, 10));

  assert.ok(root.innerHTML.includes('src="https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1734000000/zainbot-store/item.jpg"'));
  assert.ok(root.innerHTML.includes(`src="${transformedCld}"`));
  assert.ok(root.innerHTML.includes(`src="${imgbb}"`));
  assert.equal(products[0].imageUrl, plainCld, 'stored/fetched product imageUrl must not be mutated');

  const imgs = root.innerHTML.match(/<img\b[^>]*>/g) || [];
  assert.equal(imgs.length, 3, 'all 3 product thumbnails should render');
  for (const tag of imgs) {
    assert.match(tag, /\bloading="lazy"/, 'dashboard product thumbnail must be lazy');
    assert.match(tag, /\bdecoding="async"/, 'dashboard product thumbnail must decode async');
  }
});
