'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCode, evaluateCoupon } = require('../server/services/couponService');

const base = { isActive: true, type: 'percent', value: 10, minOrder: 0, usageLimit: 0, usedCount: 0 };

test('normalizeCode uppercases and strips spaces', () => assert.equal(normalizeCode(' sa le 10 '), 'SALE10'));
test('percent discount', () => assert.deepEqual(evaluateCoupon(base, 250), { ok: true, discount: 25 }));
test('fixed discount capped at subtotal', () => {
  assert.equal(evaluateCoupon({ ...base, type: 'fixed', value: 50 }, 250).discount, 50);
  assert.equal(evaluateCoupon({ ...base, type: 'fixed', value: 500 }, 250).discount, 250);
});
test('min order, expiry, start, limit, inactive', () => {
  assert.equal(evaluateCoupon({ ...base, minOrder: 300 }, 250).code, 'COUPON_MIN_ORDER');
  assert.equal(evaluateCoupon({ ...base, expiresAt: new Date(Date.now() - 1000) }, 250).code, 'COUPON_EXPIRED');
  assert.equal(evaluateCoupon({ ...base, startsAt: new Date(Date.now() + 100000) }, 250).code, 'COUPON_NOT_STARTED');
  assert.equal(evaluateCoupon({ ...base, usageLimit: 2, usedCount: 2 }, 250).code, 'COUPON_USED_UP');
  assert.equal(evaluateCoupon({ ...base, isActive: false }, 250).code, 'COUPON_INVALID');
  assert.equal(evaluateCoupon(null, 250).code, 'COUPON_INVALID');
});

test('coupons dashboard module: AR/EN parity and wired in', () => {
  const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dashboard-store-coupons.js'), 'utf8');
  const win = {};
  vm.runInNewContext(code, { window: win, globalThis: win }, { filename: 'c.js' });
  const t = win.ZainBotStoreCoupons._text;
  assert.deepEqual(Object.keys(t.en).sort(), Object.keys(t.ar).sort());
  // Point 22: the coupons panel ships in the lazily loaded store chunk, so the
  // dashboard page no longer names it directly; the loader map does.
  const lazy = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dashboard-lazy.js'), 'utf8');
  assert.match(lazy, /'\/js\/dashboard-store-coupons\.js'/);
  for (const l of ['layout1', 'layout2', 'layout3']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', l + '.js'), 'utf8');
    assert.match(src, /api\/coupons\//);
    assert.match(src, /id="coCoupon"/);
  }
});
