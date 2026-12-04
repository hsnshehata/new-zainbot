// /server/models/Product.js
const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  importSource: { type: String, enum: ['shopify', 'woocommerce'] },
  importSourceId: { type: String },
  productName: {
    type: String,
    required: true,
    trim: true,
    minlength: [3, 'اسم المنتج يجب أن يكون 3 أحرف على الأقل'],
    maxlength: [100, 'اسم المنتج يجب ألا يتجاوز 100 حرف']
  },
  description: { type: String, trim: true, default: '' },
  // وصف تفصيلي يظهر في صفحة تفاصيل المنتج
  detailedDescription: { type: String, trim: true, default: '' },
  price: {
    type: Number,
    required: true,
    min: [0, 'السعر يجب أن يكون أكبر من أو يساوي 0']
  },
  // سعر التكلفة (يظهر فقط في لوحة التحكم)
  costPrice: {
    type: Number,
    default: 0,
    min: [0, 'سعر التكلفة يجب أن يكون أكبر من أو يساوي 0']
  },
  // الباركود الأساسي للمُنتج (النصي)
  barcode: { type: String, default: '' },
    // حقول الأكواد المولدة (مثال: [numericCode, alnumCode, shortCode])
    generatedCodes: { type: [String], default: [] },
  hasOffer: { type: Boolean, default: false },
  offerStartsAt: { type: Date, default: null },
  offerEndsAt: { type: Date, default: null },
  originalPrice: {
    type: Number,
    required: function () { return this.hasOffer; },
    min: [0, 'السعر الأصلي يجب أن يكون أكبر من أو يساوي 0']
  },
  discountedPrice: {
    type: Number,
    required: function () { return this.hasOffer; },
    min: [0, 'السعر بعد الخصم يجب أن يكون أكبر من أو يساوي 0']
  },
  currency: {
    type: String,
    required: true,
    enum: ['EGP', 'USD', 'SAR'],
    default: 'EGP'
  },
  stock: {
    type: Number,
    required: true,
    min: [0, 'المخزون يجب أن يكون أكبر من أو يساوي 0']
  },
  stockTracked: { type: Boolean, default: true },
  // Undefined on historical imports: never invent their missing balance.
  catalogInventory: {
    type: new mongoose.Schema({
      sourceKey: { type: String, required: true },
      remoteQuantity: { type: Number, required: true, min: 0 },
      localAllocated: { type: Number, required: true, min: 0 },
      syncGeneration: { type: Number, required: true, min: 0 },
    }, { _id: false }),
    default: undefined,
  },
  // Stock level at which the merchant was last sent a low-stock alert. The nightly job alerts a
  // product once and stays quiet until its stock changes.
  lowStockAlertedStock: { type: Number, default: null },
  lowStockThreshold: {
    type: Number,
    min: [0, 'عتبة المخزون المنخفض يجب أن تكون أكبر من أو يساوي 0'],
    default: 10
  },
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
  imageUrl: { type: String, default: '' },
  // صور إضافية للمعرض داخل تفاصيل المنتج
  images: { type: [String], default: [] },
  // تمكين خيارات المنتج (مثل المقاسات/الألوان)
  optionsEnabled: { type: Boolean, default: false },
  optionGroups: {
    type: [
      new mongoose.Schema({
        name: { type: String, trim: true, required: true },
        values: { type: [String], default: [] },
        required: { type: Boolean, default: false }
      }, { _id: false })
    ],
    default: []
  },
  // Durable stock reservation tokens: one entry per order that atomically
  // decremented stock through the reservation protocol. Reserve and release
  // are both idempotent against this token, so a crash between the stock
  // update and the order state transition can be reconciled exactly once.
  // Tokens are pulled (without a stock change) once the owning order reaches
  // a terminal state. Entries pre-date no orders: only new-protocol orders
  // (Order.stockStatus set) ever create one.
  reservations: {
    type: [
      new mongoose.Schema({
        orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
        qty: { type: Number, required: true, min: 1 },
        at: { type: Date, default: Date.now }
      }, { _id: false })
    ],
    default: []
  },
  // Restoration ledger: one entry per (order, product) restock, written in
  // the same atomic update as the stock increment, so a retried or swept
  // restore can never double-restore.
  restorations: {
    type: [
      new mongoose.Schema({
        orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
        // Scoped to the reservation generation (Order.stockEpoch) the
        // restore belongs to, so repeated confirm/cancel cycles restore
        // every cycle, not just the first.
        epoch: { type: String, default: '' },
        qty: { type: Number, required: true, min: 1 },
        at: { type: Date, default: Date.now }
      }, { _id: false })
    ],
    default: []
  },
  salesCount: { type: Number, default: 0, min: [0, 'عدد المبيعات يجب أن يكون أكبر من أو يساوي 0'] }, // إضافة salesCount
  isActive: { type: Boolean, default: true }, // إضافة isActive
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// فهرس لتحسين البحث والأداء
productSchema.index({ storeId: 1 });
productSchema.index({ storeId: 1, importSource: 1, importSourceId: 1 }, {
  unique: true,
  partialFilterExpression: { importSource: { $exists: true }, importSourceId: { $exists: true } }
});
productSchema.index({ category: 1 });
productSchema.index({ salesCount: -1 }); // فهرس لتحسين جلب الأكثر مبيعاً

// تحديث updatedAt وتأكيد السعر بعد الخصم
productSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  if (this.hasOffer && this.discountedPrice >= this.originalPrice) {
    return next(new Error('السعر بعد الخصم يجب أن يكون أقل من السعر الأصلي'));
  }
  next();
});

module.exports = mongoose.model('Product', productSchema);
