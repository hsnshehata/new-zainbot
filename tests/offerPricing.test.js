'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isOfferActive, effectiveUnitPrice } = require('../server/services/offerPricing');

const base = { price: 100, hasOffer: true, originalPrice: 100, discountedPrice: 80 };
test('offer active without dates', () => {
  assert.equal(isOfferActive(base), true);
  assert.equal(effectiveUnitPrice(base), 80);
});
test('offer inactive before start, after end, or with bad prices', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(effectiveUnitPrice({ ...base, offerStartsAt: '2026-07-01' }, now), 100);
  assert.equal(effectiveUnitPrice({ ...base, offerEndsAt: '2026-06-01' }, now), 100);
  assert.equal(effectiveUnitPrice({ ...base, offerStartsAt: '2026-06-01', offerEndsAt: '2026-06-30' }, now), 80);
  assert.equal(effectiveUnitPrice({ ...base, discountedPrice: 120 }, now), 100);
  assert.equal(effectiveUnitPrice({ ...base, hasOffer: false }, now), 100);
});
