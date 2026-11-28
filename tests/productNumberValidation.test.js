const test = require('node:test');
const assert = require('node:assert');
const { _productNumberProblem: check } = require('../server/controllers/productController');

test('accepts normal values and price 0', () => {
  assert.strictEqual(check({ price: '100', stock: '5' }), null);
  assert.strictEqual(check({ price: 0, stock: 0 }), null);
});
test('rejects negative, NaN and fractional stock', () => {
  assert.ok(check({ price: '-1', stock: '5' }));
  assert.ok(check({ price: 'abc', stock: '5' }));
  assert.ok(check({ price: '10', stock: '-3' }));
  assert.ok(check({ price: '10', stock: '2.5' }));
  assert.ok(check({ price: '10', stock: 'x' }));
});
test('offer price must be lower than the original price', () => {
  assert.strictEqual(check({ price: 250, stock: 1, offerEnabled: true, originalPrice: 250, discountedPrice: 200 }), null);
  assert.ok(check({ price: 250, stock: 1, offerEnabled: true, originalPrice: 200, discountedPrice: 250 }));
  assert.ok(check({ price: 250, stock: 1, offerEnabled: true, originalPrice: 250, discountedPrice: 250 }));
  assert.ok(check({ price: 250, stock: 1, offerEnabled: true, originalPrice: 250, discountedPrice: 'x' }));
});
