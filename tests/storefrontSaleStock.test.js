'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '..', 'public/js/storefront-safe.js'), 'utf8');
const win = { };
vm.runInNewContext(code, { window: win, document: { documentElement: { lang: 'ar' } }, URL }, {});
const S = win.StorefrontSafe;

test('sale badge shows percent and old price', () => {
  const html = S.priceBlock({ price: 100, currency: 'EGP', hasOffer: true, originalPrice: 100, discountedPrice: 75 });
  assert.match(html, /-25%/);
  assert.match(html, /<del/);
  assert.doesNotMatch(S.priceBlock({ price: 100, currency: 'EGP' }), /<del/);
});
test('out of stock and low stock labels', () => {
  assert.equal(S.outOfStock({ stock: 0 }), true);
  assert.equal(S.outOfStock({ stock: 0, stockTracked: false }), false);
  assert.match(S.stockLabel({ stock: 0 }), /نفد المخزون/);
  assert.match(S.stockLabel({ stock: 3 }), /باقي 3/);
  assert.equal(S.stockLabel({ stock: 50 }), '');
});

test('product controller accepts the string "true" for hasOffer (multipart sends strings)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'controllers', 'productController.js'), 'utf8');
  assert.equal((src.match(/\["yes", "true", "on", "1"\]\.includes\(String\(hasOffer\)/g) || []).length, 2);
});
