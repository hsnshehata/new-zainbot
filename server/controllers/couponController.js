'use strict';
const mongoose = require('mongoose');
const Coupon = require('../models/Coupon');
const Store = require('../models/Store');
const Product = require('../models/Product');
const logger = require('../logger');
const { normalizeCode, evaluateCoupon } = require('../services/couponService');
const { effectiveUnitPrice } = require('../services/offerPricing');

async function ownStore(req, res) {
  const { storeId } = req.params;
  if (!mongoose.isValidObjectId(storeId)) { res.status(400).json({ message: 'معرف المتجر غير صحيح' }); return null; }
  const store = await Store.findOne({ _id: storeId, userId: req.user.userId });
  if (!store) { res.status(404).json({ message: 'المتجر غير موجود' }); return null; }
  return store;
}

function parseBody(b, partial) {
  const out = {};
  if (!partial || b.code !== undefined) out.code = normalizeCode(b.code);
  if (!partial || b.type !== undefined) out.type = b.type === 'fixed' ? 'fixed' : 'percent';
  if (!partial || b.value !== undefined) out.value = Number(b.value);
  if (b.minOrder !== undefined) out.minOrder = Math.max(0, Number(b.minOrder) || 0);
  if (b.usageLimit !== undefined) out.usageLimit = Math.max(0, Math.floor(Number(b.usageLimit) || 0));
  if (b.startsAt !== undefined) out.startsAt = b.startsAt ? new Date(b.startsAt) : null;
  if (b.expiresAt !== undefined) out.expiresAt = b.expiresAt ? new Date(b.expiresAt) : null;
  if (b.isActive !== undefined) out.isActive = b.isActive === true || b.isActive === 'true';
  return out;
}

function validate(d, partial) {
  if (!partial && !d.code) return 'اكتب كود الخصم';
  if (d.code !== undefined && !/^[A-Z0-9_-]{3,30}$/.test(d.code)) return 'الكود حروف إنجليزي وأرقام فقط (3 إلى 30)';
  if (d.value !== undefined && !(d.value > 0)) return 'قيمة الخصم لازم تكون أكبر من صفر';
  if (d.type === 'percent' && d.value > 100) return 'النسبة لا تزيد عن 100';
  if (d.startsAt && isNaN(d.startsAt)) return 'تاريخ البداية غير صحيح';
  if (d.expiresAt && isNaN(d.expiresAt)) return 'تاريخ الانتهاء غير صحيح';
  return '';
}

exports.listCoupons = async (req, res) => {
  try {
    if (!(await ownStore(req, res))) return;
    const coupons = await Coupon.find({ storeId: req.params.storeId }).sort({ createdAt: -1 }).limit(200);
    res.json({ coupons });
  } catch (e) { logger.error('coupon_list_error', { err: e.message }); res.status(500).json({ message: 'خطأ في جلب الكوبونات' }); }
};

exports.createCoupon = async (req, res) => {
  try {
    if (!(await ownStore(req, res))) return;
    const d = parseBody(req.body, false);
    const bad = validate(d, false);
    if (bad) return res.status(400).json({ message: bad });
    const coupon = await Coupon.create({ ...d, storeId: req.params.storeId });
    res.status(201).json({ coupon });
  } catch (e) {
    if (e && e.code === 11000) return res.status(409).json({ message: 'الكود ده موجود قبل كده' });
    logger.error('coupon_create_error', { err: e.message }); res.status(500).json({ message: 'خطأ في إنشاء الكوبون' });
  }
};

exports.updateCoupon = async (req, res) => {
  try {
    if (!(await ownStore(req, res))) return;
    const d = parseBody(req.body, true);
    delete d.code; // code is fixed once created
    const bad = validate({ ...d, type: d.type }, true);
    if (bad) return res.status(400).json({ message: bad });
    const coupon = await Coupon.findOneAndUpdate({ _id: req.params.couponId, storeId: req.params.storeId }, { $set: d }, { new: true });
    if (!coupon) return res.status(404).json({ message: 'الكوبون غير موجود' });
    res.json({ coupon });
  } catch (e) { logger.error('coupon_update_error', { err: e.message }); res.status(500).json({ message: 'خطأ في تعديل الكوبون' }); }
};

exports.deleteCoupon = async (req, res) => {
  try {
    if (!(await ownStore(req, res))) return;
    const r = await Coupon.deleteOne({ _id: req.params.couponId, storeId: req.params.storeId });
    if (!r.deletedCount) return res.status(404).json({ message: 'الكوبون غير موجود' });
    res.json({ ok: true });
  } catch (e) { logger.error('coupon_delete_error', { err: e.message }); res.status(500).json({ message: 'خطأ في حذف الكوبون' }); }
};

// Public: POST /api/coupons/:storeId/validate  { code, items:[{productId,quantity}] }
// Server recomputes the subtotal from real product prices.
exports.validateCoupon = async (req, res) => {
  try {
    const { storeId } = req.params;
    if (!mongoose.isValidObjectId(storeId)) return res.status(400).json({ message: 'معرف المتجر غير صحيح' });
    const code = normalizeCode(req.body && req.body.code);
    const items = Array.isArray(req.body && req.body.items) ? req.body.items.slice(0, 100) : [];
    if (!code) return res.status(400).json({ message: 'اكتب كود الخصم' });
    let subtotal = 0;
    for (const it of items) {
      if (!mongoose.isValidObjectId(it && it.productId)) continue;
      const p = await Product.findOne({ _id: it.productId, storeId });
      const q = Math.max(1, Math.floor(Number(it.quantity) || 1));
      if (p) subtotal += (Number(effectiveUnitPrice(p)) || 0) * q;
    }
    const coupon = await Coupon.findOne({ storeId, code });
    const r = evaluateCoupon(coupon, subtotal);
    if (!r.ok) return res.status(400).json({ code: r.code, message: r.message });
    res.json({ code, discount: r.discount, subtotal, total: Math.round((subtotal - r.discount) * 100) / 100 });
  } catch (e) { logger.error('coupon_validate_error', { err: e.message }); res.status(500).json({ message: 'خطأ في التحقق من الكود' }); }
};
