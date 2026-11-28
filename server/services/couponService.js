'use strict';
// Coupon rules. Pure helpers (normalizeCode, evaluateCoupon) plus the atomic
// usage counter. The server always recomputes the discount; the browser never
// sends an amount.

function normalizeCode(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 30);
}

function round2(n) { return Math.round(n * 100) / 100; }

// Returns { ok:true, discount } or { ok:false, code, message } (Arabic message).
function evaluateCoupon(coupon, subtotal, now = new Date()) {
  if (!coupon || coupon.isActive === false) return { ok: false, code: 'COUPON_INVALID', message: 'كود الخصم غير صحيح' };
  if (coupon.startsAt && new Date(coupon.startsAt) > now) return { ok: false, code: 'COUPON_NOT_STARTED', message: 'كود الخصم لسه ما بدأش' };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < now) return { ok: false, code: 'COUPON_EXPIRED', message: 'كود الخصم انتهت صلاحيته' };
  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) return { ok: false, code: 'COUPON_USED_UP', message: 'كود الخصم وصل للحد الأقصى من الاستخدام' };
  const sub = Number(subtotal) || 0;
  if (coupon.minOrder > 0 && sub < coupon.minOrder) return { ok: false, code: 'COUPON_MIN_ORDER', message: `الحد الأدنى للطلب لاستخدام الكود ${coupon.minOrder}` };
  let discount = coupon.type === 'percent' ? sub * (Math.min(coupon.value, 100) / 100) : coupon.value;
  discount = round2(Math.min(Math.max(discount, 0), sub));
  if (discount <= 0) return { ok: false, code: 'COUPON_INVALID', message: 'كود الخصم غير صحيح' };
  return { ok: true, discount };
}

// Atomically take one use. Returns true if taken.
async function consumeUse(Coupon, couponId) {
  const r = await Coupon.updateOne(
    { _id: couponId, isActive: true, $expr: { $or: [{ $eq: ['$usageLimit', 0] }, { $lt: ['$usedCount', '$usageLimit'] }] } },
    { $inc: { usedCount: 1 } }
  );
  return r.modifiedCount === 1;
}

async function releaseUse(Coupon, couponId) {
  await Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
}

module.exports = { normalizeCode, evaluateCoupon, consumeUse, releaseUse };
