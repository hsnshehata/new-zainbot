// /server/models/Coupon.js - store discount codes (new collection, additive)
const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 30 },
  type: { type: String, enum: ['percent', 'fixed'], required: true },
  value: { type: Number, required: true, min: 0 },
  minOrder: { type: Number, default: 0, min: 0 },
  startsAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
  usageLimit: { type: Number, default: 0, min: 0 }, // 0 = unlimited
  usedCount: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

couponSchema.index({ storeId: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('Coupon', couponSchema);
