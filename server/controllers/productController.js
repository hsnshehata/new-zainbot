const { checkCountLimit, denyResponse } = require('../services/freePlanLimits');
// /server/controllers/productController.js
const Product = require('../models/Product');
const Store = require('../models/Store');
const Category = require('../models/Category');
const Order = require('../models/Order');
const { uploadImage } = require('./uploadController');
const mongoose = require('mongoose');
const Bot = require('../models/Bot');
const logger = require('../logger');

// authorize store access (reuse similar logic)
async function authorizeStoreAccess(storeId, userId, userRole) {
  const store = await Store.findById(storeId);
  if (!store) {
    const e = new Error('المتجر غير موجود');
    e.status = 404;
    throw e;
  }
  if (userRole === 'superadmin') return store;
  if (String(store.userId) === String(userId)) return store;
  if (store.botId) {
    const bot = await Bot.findById(store.botId);
    if (bot && String(bot.userId) === String(userId)) return store;
  }
  const e = new Error('غير مصرح لك');
  e.status = 403;
  throw e;
}

// Public storefront field set: anonymous product-list responses must never
// expose merchant-internal fields (costPrice, lowStockThreshold, barcode,
// generatedCodes). The dashboard reads full docs via the authenticated
// getProduct endpoint instead.
const PUBLIC_PRODUCT_PROJECTION = {
  _id: 1,
  storeId: 1,
  productName: 1,
  description: 1,
  detailedDescription: 1,
  price: 1,
  hasOffer: { $cond: [{ $and: [
    { $eq: ['$hasOffer', true] },
    { $or: [{ $eq: [{ $ifNull: ['$offerStartsAt', null] }, null] }, { $lte: ['$offerStartsAt', '$$NOW'] }] },
    { $or: [{ $eq: [{ $ifNull: ['$offerEndsAt', null] }, null] }, { $gte: ['$offerEndsAt', '$$NOW'] }] },
  ] }, true, false] },
  originalPrice: 1,
  discountedPrice: 1,
  currency: 1,
  stock: 1,
  // Compute the public availability flag without returning source/ledger data.
  // A legacy or incomplete import is unconfirmed, not confirmed physical zero.
  stockTracked: { $cond: [
    { $in: ['$importSource', ['shopify', 'woocommerce']] },
    { $and: [ { $eq: [{ $type: '$catalogInventory.sourceKey' }, 'string'] },
      { $gt: ['$catalogInventory.syncGeneration', 0] }, { $ne: ['$stockTracked', false] } ] },
    { $ifNull: ['$stockTracked', true] },
  ] },
  salesCount: 1,
  imageUrl: 1,
  images: 1,
  optionsEnabled: 1,
  optionGroups: 1,
  isActive: 1,
  createdAt: 1,
  updatedAt: 1,
};

// مولد أكواد المنتج: يعيد مصفوفة بثلاث صيغ مختلفة (رقمي، أحرف+أرقام، قصير)
function generateProductCodes() {
  const now = Date.now().toString();
  const rand = Math.floor(Math.random() * 9000) + 1000; // 4 digits
  // رقم مكوّن من 12 خانة (جزء من الطابع الزمني + رقم عشوائي)
  const numeric = (now.slice(-8) + String(rand)).slice(0, 12);
  // رمز أبجدي رقمي قصير
  const alnum = `P-${now.slice(-6)}-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
  // رمز قصير فريد
  const short = Math.random().toString(36).slice(2,10).toUpperCase();
  return [numeric, alnum, short];
}

// إنشاء منتج جديد
function parseOfferWindow(offerStartsAt, offerEndsAt) {
  const { toDate } = require('../services/offerPricing');
  const start = offerStartsAt ? toDate(offerStartsAt) : null;
  const end = offerEndsAt ? toDate(offerEndsAt) : null;
  if ((offerStartsAt && !start) || (offerEndsAt && !end)) return { error: 'تاريخ العرض غير صالح' };
  if (start && end && end <= start) return { error: 'تاريخ نهاية العرض يجب أن يكون بعد تاريخ البداية' };
  return { start, end };
}

// Shared numeric checks for create/update. Returns an Arabic message or null.
function productNumberProblem({ price, stock, lowStockThreshold, offerEnabled, originalPrice, discountedPrice }) {
  const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
  if (price !== undefined && !(num(price) >= 0 && Number.isFinite(num(price)))) return 'السعر غير صالح';
  if (stock !== undefined && !(Number.isInteger(num(stock)) && num(stock) >= 0)) return 'المخزون لازم يكون رقم صحيح من صفر أو أكتر';
  if (lowStockThreshold !== undefined && lowStockThreshold !== '' && !(Number.isInteger(num(lowStockThreshold)) && num(lowStockThreshold) >= 0)) return 'حد التنبيه غير صالح';
  if (offerEnabled) {
    const o = num(originalPrice); const d = num(discountedPrice);
    if (!(Number.isFinite(o) && o > 0 && Number.isFinite(d) && d >= 0)) return 'أسعار العرض غير صالحة';
    if (d >= o) return 'السعر بعد الخصم لازم يكون أقل من السعر الأصلي';
  }
  return null;
}
exports._productNumberProblem = productNumberProblem;

exports.createProduct = async (req, res) => {
  const { storeId } = req.params;
  const { productName, description, detailedDescription, price, hasOffer, originalPrice, discountedPrice, offerStartsAt, offerEndsAt, currency, stock, lowStockThreshold, category, optionsEnabled, optionGroups, costPrice } = req.body;
  const userId = req.user.userId;
  const file = req.file;

  try {
    logger.info('product_create_attempt', {
      storeId,
      userId,
      productName,
      description,
      price,
      hasOffer,
      originalPrice,
      discountedPrice,
      currency,
      stock,
      lowStockThreshold,
      category,
      hasFile: !!file,
      file: file ? { originalname: file.originalname, mimetype: file.mimetype, size: file.size } : null
    });

    // التحقق من وجود المتجر وملكيته
    // authorize
    let store;
    try {
      store = await authorizeStoreAccess(storeId, userId, req.user.role);
    } catch (e) {
      logger.warn('product_create_auth_failed', { storeId, userId, err: e.message });
      return res.status(e.status || 403).json({ message: e.message });
    }

    {
      const productCount = await Product.countDocuments({ storeId });
      const verdict = checkCountLimit(req.user, 'productsPerStore', productCount);
      if (!verdict.allowed) return denyResponse(res, verdict);
    }

    // التحقق من الحقول المطلوبة
    if (!productName || !price || !currency || stock === undefined) {
      logger.warn('product_create_missing_fields', { storeId, productName, price, currency, stock });
      return res.status(400).json({ message: 'اسم المنتج، السعر، العملة، والمخزون مطلوبة' });
    }

    // التحقق من حقول العرض
    const offerEnabled = ["yes", "true", "on", "1"].includes(String(hasOffer).toLowerCase());
    if (offerEnabled && (!originalPrice || !discountedPrice)) {
      logger.warn('product_create_missing_offer_fields', { storeId });
      return res.status(400).json({ message: 'السعر الأصلي والسعر بعد الخصم مطلوبان عند تفعيل العرض' });
    }

    {
      const problem = productNumberProblem({ price, stock, lowStockThreshold, offerEnabled, originalPrice, discountedPrice });
      if (problem) return res.status(400).json({ message: problem });
    }
    const offerWindow = offerEnabled ? parseOfferWindow(offerStartsAt, offerEndsAt) : { start: null, end: null };
    if (offerWindow.error) return res.status(400).json({ message: offerWindow.error });

    // التحقق من القسم إذا تم إرساله
    let categoryId = null;
    if (category && category !== 'null' && mongoose.isValidObjectId(category)) {
      const categoryExists = await Category.findOne({ _id: category, storeId });
      if (!categoryExists) {
        logger.warn('product_create_category_missing', { category, storeId });
        return res.status(404).json({ message: 'القسم غير موجود' });
      }
      categoryId = category;
    }

    // رفع الصورة إذا وجدت
    let imageUrl = '';
    if (file) {
      try {
        const uploadResult = await uploadImage(file);
        // استخدم رابط العرض المباشر للصورة لضمان الظهور الصحيح في الواجهة
        imageUrl = uploadResult.displayUrl || uploadResult.url;
        logger.info('product_image_uploaded', { storeId, imageUrl });
      } catch (uploadErr) {
        logger.error('product_image_upload_error', { storeId, err: uploadErr.message });
        if (uploadErr.message.includes('timeout')) {
          return res.status(408).json({ message: 'تأخر في رفع الصورة، جرب صورة بحجم أصغر أو تحقق من الاتصال بالإنترنت' });
        }
        return res.status(400).json({ message: `خطأ في رفع الصورة: ${uploadErr.message}` });
      }
    }

    // معالجة الصور الإضافية (إن وجدت)
    let images = [];
    if (req.body.images) {
      try {
        if (Array.isArray(req.body.images)) {
          images = req.body.images.filter(Boolean);
        } else if (typeof req.body.images === 'string') {
          // قد تكون JSON string أو قائمة مفصولة بفواصل
          const txt = req.body.images.trim();
          if (txt.startsWith('[')) {
            images = JSON.parse(txt);
          } else {
            images = txt.split(',').map(s => s.trim()).filter(Boolean);
          }
        }
      } catch (e) {
        logger.warn('product_images_parse_failed', { storeId, err: e.message });
      }
    }

    // إذا لم تكن هناك صورة مرفوعة، فحاول الحصول على الصورة الأساسية من payload (import/export)
    if (!imageUrl) {
      if (req.body.primaryImage) {
        imageUrl = req.body.primaryImage;
      } else if (req.body.imageUrl) {
        imageUrl = req.body.imageUrl;
      } else if (images.length) {
        imageUrl = images[0];
      }
    }

    // معالجة مجموعات الخيارات
    let optionsEnabledBool = optionsEnabled === 'yes' || optionsEnabled === true;
    let optionGroupsArr = [];
    if (optionsEnabledBool && optionGroups !== undefined) {
      try {
        if (typeof optionGroups === 'string') optionGroupsArr = JSON.parse(optionGroups);
        else if (Array.isArray(optionGroups)) optionGroupsArr = optionGroups;
        if (!Array.isArray(optionGroupsArr)) optionGroupsArr = [];
      } catch (e) {
        logger.warn('product_option_groups_parse_failed', { storeId, err: e.message });
        optionGroupsArr = [];
      }
    }

    // إنشاء المنتج
    const newProduct = new Product({
      storeId,
      productName,
      description: description || '',
      detailedDescription: detailedDescription || '',
      price: parseFloat(price),
      costPrice: costPrice !== undefined ? parseFloat(costPrice) : 0,
      hasOffer: offerEnabled,
      offerStartsAt: offerWindow.start,
      offerEndsAt: offerWindow.end,
      originalPrice: offerEnabled ? parseFloat(originalPrice) : undefined,
      discountedPrice: offerEnabled ? parseFloat(discountedPrice) : undefined,
      currency,
      stock: parseInt(stock),
      lowStockThreshold: parseInt(lowStockThreshold) || 10,
      category: categoryId,
      imageUrl,
      images,
      optionsEnabled: optionsEnabledBool,
      optionGroups: optionGroupsArr,
      isActive: true,
      salesCount: 0
    });

    // توليد/اعتماد أكواد المنتج: إذا أُرسلت generatedCodes/barcode في payload فاحفظها، وإلا ولّد تلقائياً
    try {
      let providedCodes = undefined;
      if (req.body.generatedCodes) {
        try {
          providedCodes = typeof req.body.generatedCodes === 'string' ? JSON.parse(req.body.generatedCodes) : req.body.generatedCodes;
        } catch (e) {
          // قد يكون مصفوفة مفصولة بفواصل
          if (typeof req.body.generatedCodes === 'string') {
            providedCodes = req.body.generatedCodes.split(',').map(s => String(s).trim()).filter(Boolean);
          }
        }
      }

      if (Array.isArray(providedCodes) && providedCodes.length) {
        newProduct.generatedCodes = providedCodes;
        // إذا تم إرسال barcode صريح استخدمه، وإلا استخدم أول كود من المصفوفة
        newProduct.barcode = req.body.barcode ? String(req.body.barcode) : providedCodes[0];
      } else if (req.body.barcode) {
        newProduct.barcode = String(req.body.barcode);
      } else {
        const genCodes = generateProductCodes();
        newProduct.generatedCodes = genCodes;
        newProduct.barcode = genCodes[0];
      }
    } catch (e) {
      logger.warn('product_codes_generate_failed', { storeId, err: e.message });
    }

    await newProduct.save();
    logger.info('product_created', { storeId, productName, imageUrl });
    res.status(201).json(newProduct);
  } catch (err) {
    logger.error('product_create_error', { storeId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في إنشاء المنتج: ' + (err.message || 'غير معروف') });
  }
};

// تعديل منتج
exports.updateProduct = async (req, res) => {
  const { storeId, productId } = req.params;
  const { productName, description, detailedDescription, price, hasOffer, originalPrice, discountedPrice, offerStartsAt, offerEndsAt, currency, stock, lowStockThreshold, category, optionsEnabled, optionGroups, costPrice } = req.body;
  const userId = req.user.userId;
  const file = req.file;

  try {
    logger.info('product_update_attempt', {
      storeId,
      productId,
      userId,
      productName,
      description,
      price,
      hasOffer,
      originalPrice,
      discountedPrice,
      currency,
      stock,
      lowStockThreshold,
      category,
      hasFile: !!file,
      file: file ? { originalname: file.originalname, mimetype: file.mimetype, size: file.size } : null
    });

    // التحقق من وجود المتجر
    // authorize
    let store;
    try {
      store = await authorizeStoreAccess(storeId, userId, req.user.role);
    } catch (e) {
      logger.warn('product_update_auth_failed', { storeId, productId, userId, err: e.message });
      return res.status(e.status || 403).json({ message: e.message });
    }

    // التحقق من وجود المنتج
    const product = await Product.findOne({ _id: productId, storeId }).populate('category');
    if (!product) {
      logger.warn('product_update_not_found', { storeId, productId });
      return res.status(404).json({ message: 'المنتج غير موجود' });
    }

    if (product.importSource && stock !== undefined && Number(stock) !== product.stock) {
      return res.status(409).json({ code: 'CATALOG_STOCK_REMOTE_MANAGED',
        message: 'عدّل كمية هذا المنتج في المتجر المتصل ثم زامن الكتالوج. / Change this product quantity in the connected store, then sync the catalog.' });
    }

    // التحقق من القسم إذا تم إرساله
    let categoryId = product.category ? product.category._id : null;
    if (category === 'none') categoryId = null;
    if (category && category !== 'null' && mongoose.isValidObjectId(category)) {
      const categoryExists = await Category.findOne({ _id: category, storeId });
      if (!categoryExists) {
        logger.warn('product_update_category_missing', { category, storeId });
        return res.status(404).json({ message: 'القسم غير موجود' });
      }
      categoryId = category;
    }

    // رفع الصورة إذا وجدت
    if (file) {
      try {
        const uploadResult = await uploadImage(file);
        // استخدم رابط العرض المباشر للصورة لضمان الظهور الصحيح في الواجهة
        product.imageUrl = uploadResult.displayUrl || uploadResult.url;
        logger.info('product_image_updated', { storeId, productId, imageUrl: product.imageUrl });
      } catch (uploadErr) {
        logger.error('product_update_image_error', { storeId, productId, err: uploadErr.message });
        if (uploadErr.message.includes('timeout')) {
          return res.status(408).json({ message: 'تأخر في رفع الصورة، جرب صورة بحجم أصغر أو تحقق من الاتصال بالإنترنت' });
        }
        return res.status(400).json({ message: `خطأ في رفع الصورة: ${uploadErr.message}` });
      }
    }

    {
      const offerSent = hasOffer !== undefined && String(hasOffer).toLowerCase() !== 'false' && ['yes', 'true', 'on', '1'].indexOf(String(hasOffer).toLowerCase()) >= 0;
      const problem = productNumberProblem({ price, stock, lowStockThreshold, offerEnabled: offerSent, originalPrice, discountedPrice });
      if (problem) return res.status(400).json({ message: problem });
    }
  // تحديث الحقول
    product.productName = productName || product.productName;
  product.description = description !== undefined ? description : product.description;
  product.detailedDescription = detailedDescription !== undefined ? detailedDescription : product.detailedDescription;
    product.price = price !== undefined ? parseFloat(price) : product.price;
    if (costPrice !== undefined) product.costPrice = parseFloat(costPrice);
    // A partial update (for example image only) must not wipe the offer:
    // offer fields change only when hasOffer is actually sent.
    if (hasOffer !== undefined) {
      product.hasOffer = ["yes", "true", "on", "1"].includes(String(hasOffer).toLowerCase());
      product.originalPrice = product.hasOffer ? parseFloat(originalPrice) : undefined;
      product.discountedPrice = product.hasOffer ? parseFloat(discountedPrice) : undefined;
      const w = product.hasOffer ? parseOfferWindow(offerStartsAt, offerEndsAt) : { start: null, end: null };
      if (w.error) return res.status(400).json({ message: w.error });
      product.offerStartsAt = w.start;
      product.offerEndsAt = w.end;
    }
    product.currency = currency || product.currency;
    product.stock = stock !== undefined ? parseInt(stock) : product.stock;
    product.lowStockThreshold = lowStockThreshold !== undefined ? parseInt(lowStockThreshold) : product.lowStockThreshold;
    product.category = categoryId;
    // معالجة الصور الإضافية (إن وجدت)
    if (req.body.images !== undefined) {
      try {
        if (Array.isArray(req.body.images)) {
          product.images = req.body.images.filter(Boolean);
        } else if (typeof req.body.images === 'string') {
          const txt = req.body.images.trim();
          if (txt.startsWith('[')) {
            product.images = JSON.parse(txt);
          } else {
            product.images = txt.split(',').map(s => s.trim()).filter(Boolean);
          }
        }
      } catch (e) {
        logger.warn('product_update_images_parse_failed', { storeId, productId, err: e.message });
      }
    }

    // تحديث مجموعات الخيارات
    const optionsEnabledBool = optionsEnabled === 'yes' || optionsEnabled === true || optionsEnabled === 'true';
    if (optionsEnabled !== undefined) {
      product.optionsEnabled = optionsEnabledBool;
    }
    if (optionGroups !== undefined) {
      try {
        let parsed = optionGroups;
        if (typeof optionGroups === 'string') parsed = JSON.parse(optionGroups);
        if (!Array.isArray(parsed)) parsed = [];
        product.optionGroups = parsed;
      } catch (e) {
        logger.warn('product_update_option_groups_parse_failed', { storeId, productId, err: e.message });
      }
    }
    product.isActive = true;
    product.salesCount = product.salesCount || 0;

    await product.save();
    logger.info('product_updated', { storeId, productId: product._id, productName: product.productName, imageUrl: product.imageUrl });
    res.status(200).json(product);
  } catch (err) {
    logger.error('product_update_error', { storeId, productId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في تعديل المنتج: ' + (err.message || 'غير معروف') });
  }
};

// حذف منتج
exports.deleteProduct = async (req, res) => {
  const { storeId, productId } = req.params;
  const userId = req.user.userId;

  try {
    logger.info('product_delete_attempt', { storeId, productId, userId });
    // التحقق من وجود المتجر
    // authorize
    let store;
    try {
      store = await authorizeStoreAccess(storeId, userId, req.user.role);
    } catch (e) {
      logger.warn('product_delete_auth_failed', { storeId, productId, userId, err: e.message });
      return res.status(e.status || 403).json({ message: e.message });
    }

    // التحقق من وجود المنتج
    const product = await Product.findOne({ _id: productId, storeId });
    if (!product) {
      logger.warn('product_delete_not_found', { storeId, productId });
      return res.status(404).json({ message: 'المنتج غير موجود' });
    }

    if (product.importSource) {
      // Keep the source row and durable allocations even after token cleanup.
      // A later explicit import can reactivate it, but cannot recreate stock.
      await Product.updateOne({ _id: product._id, storeId }, { $set: { isActive: false } });
    } else await product.deleteOne();
    logger.info('product_deleted', { storeId, productId, productName: product.productName });
    res.status(200).json({ message: 'تم حذف المنتج بنجاح' });
  } catch (err) {
    logger.error('product_delete_error', { storeId, productId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في حذف المنتج: ' + (err.message || 'غير معروف') });
  }
};

// جلب المنتجات
exports.getProducts = async (req, res) => {
  const { storeId } = req.params;
  const { category, random, limit, sort, filter, search, page, after } = req.query;

  try {
    logger.info('products_fetch_attempt', {
      storeId,
      category,
      random,
      limit,
      sort,
      filter,
      search,
      page
    });

    // التحقق من وجود المتجر
    const store = await Store.findById(storeId);
    if (!store) {
      logger.warn('products_fetch_store_not_found', { storeId });
      return res.status(404).json({ message: 'المتجر غير موجود' });
    }

    // بناء الاستعلام
    const query = { storeId, isActive: true };
    if (category && category !== 'null') {
      query.category = category;
    }
    if (filter === 'offers') {
      query.hasOffer = true;
    }
    if (search) {
      query.productName = { $regex: search, $options: 'i' };
    }

    // Keyset paging: after=<createdAt>_<id>. An empty value asks for the first
    // page in cursor order. Without this parameter nothing about this route
    // changes.
    const cursorRaw = typeof after === 'string' ? after : (Array.isArray(after) ? after[0] : undefined);
    let cursor = null;
    if (cursorRaw !== undefined) {
      if (page) {
        return res.status(400).json({ message: 'استخدم page أو after، مش الاتنين مع بعض.' });
      }
      if (sort && sort !== 'date-desc') {
        return res.status(400).json({ message: 'after محتاج sort=date-desc.' });
      }
      if (cursorRaw !== '') {
        const sep = cursorRaw.lastIndexOf('_');
        const cPart = sep > 0 ? cursorRaw.slice(0, sep) : '';
        const idPart = sep > 0 ? cursorRaw.slice(sep + 1) : '';
        const cDate = new Date(cPart);
        if (!cPart || !idPart || isNaN(cDate.getTime()) || !mongoose.Types.ObjectId.isValid(idPart)) {
          return res.status(400).json({ message: 'الكورسور غير صالح، ابدأ من أول القائمة.' });
        }
        cursor = { createdAt: cDate, id: new mongoose.Types.ObjectId(idPart) };
      }
    }
    const findQuery = cursor ? {
      ...query,
      $or: [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
      ],
    } : query;

    let productsQuery = Product.find(findQuery).select(PUBLIC_PRODUCT_PROJECTION).populate({
      path: 'category',
      select: 'name',
      options: { lean: true }
    });

    // الترتيب
    if (cursorRaw !== undefined) {
      // Cursor mode always uses the same total order the cursor is built from,
      // including the first page, or the boundary would not be well defined.
      productsQuery = productsQuery.sort({ createdAt: -1, _id: -1 });
    } else if (sort === 'price-asc') {
      productsQuery = productsQuery.sort({ price: 1 });
    } else if (sort === 'price-desc') {
      productsQuery = productsQuery.sort({ price: -1 });
    } else if (sort === 'date-desc') {
      productsQuery = productsQuery.sort({ createdAt: -1 });
    }

    // Pagination
    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 10;
    const skip = cursor ? 0 : (pageNum - 1) * limitNum;

    // جلب عدد المنتجات الكلي
    const total = await Product.countDocuments(query);

    // جلب منتجات عشوائية
    if (random === 'true') {
      // Aggregation pipelines do not cast types like Mongoose queries do:
      // string ids from the query string must become ObjectIds or $match
      // silently matches nothing.
      const aggregateMatch = { ...query, storeId: new mongoose.Types.ObjectId(storeId) };
      if (query.category && mongoose.Types.ObjectId.isValid(query.category)) {
        aggregateMatch.category = new mongoose.Types.ObjectId(query.category);
      }
      productsQuery = Product.aggregate([
        { $match: aggregateMatch },
        { $sample: { size: parseInt(limitNum) } },
        {
          $lookup: {
            from: 'categories',
            localField: 'category',
            foreignField: '_id',
            as: 'category'
          }
        },
        { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            ...PUBLIC_PRODUCT_PROJECTION,
            category: {
              $cond: {
                if: { $eq: ['$category', {}] },
                then: null,
                else: { _id: '$category._id', name: '$category.name' }
              }
            }
          }
        }
      ]);
    } else {
      productsQuery = productsQuery.skip(skip).limit(limitNum);
    }

    let products = await productsQuery;
    if (random === 'true') {
      products = products.map(product => ({
        ...product,
        category: product.category ? { _id: product.category._id, name: product.category.name } : null
      }));
    }

    logger.info('products_fetch_success', {
      storeId,
      count: products.length,
      total,
      random: random === 'true',
      page: pageNum,
      limit: limitNum,
      category,
      sort,
      filter
    });
    res.status(200).json({ products, total });
  } catch (err) {
    logger.error('products_fetch_error', { storeId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في جلب المنتجات: ' + (err.message || 'غير معروف') });
  }
};

// جلب المنتجات الأكثر مبيعاً
exports.getBestsellers = async (req, res) => {
  const { storeId } = req.params;
  const { limit = 4 } = req.query;

  try {
    logger.info('bestsellers_fetch_attempt', { storeId, limit });

    if (!mongoose.isValidObjectId(storeId)) {
      logger.warn('bestsellers_invalid_store_id', { storeId });
      return res.status(400).json({ message: 'معرف المتجر غير صالح' });
    }

    const storeIdObj = new mongoose.Types.ObjectId(storeId);

    const store = await Store.findById(storeIdObj);
    if (!store) {
      logger.warn('bestsellers_store_not_found', { storeId });
      return res.status(404).json({ message: 'المتجر غير موجود' });
    }

    // جلب المنتجات الأكثر مبيعاً بناءً على الطلبات
    let bestsellers = await Order.aggregate([
      { $match: { storeId: storeIdObj } },
      { $unwind: '$products' },
      {
        $group: {
          _id: '$products.productId',
          totalQuantity: { $sum: '$products.quantity' }
        }
      },
      { $sort: { totalQuantity: -1 } },
      { $limit: parseInt(limit) },
      {
        $lookup: {
          from: 'products',
          localField: '_id',
          foreignField: '_id',
          as: 'product'
        }
      },
      { $unwind: '$product' },
      { $match: { 'product.isActive': true } },
      {
        $lookup: {
          from: 'categories',
          localField: 'product.category',
          foreignField: '_id',
          as: 'product.category'
        }
      },
      { $unwind: { path: '$product.category', preserveNullAndEmptyArrays: true } },
      {
        $replaceRoot: {
          newRoot: {
            $mergeObjects: [
              '$product',
              {
                category: {
                  $cond: {
                    if: { $eq: ['$product.category', []] },
                    then: null,
                    else: '$product.category'
                  }
                }
              }
            ]
          }
        }
      },
      { $project: { ...PUBLIC_PRODUCT_PROJECTION, category: 1, totalQuantity: 1 } }
    ]);

    // إذا لم يكن هناك طلبات، جلب أحدث المنتجات
    if (bestsellers.length === 0) {
      logger.info('bestsellers_no_orders_fallback', { storeId });
      bestsellers = await Product.find({ storeId, isActive: true })
        .select(PUBLIC_PRODUCT_PROJECTION)
        .sort({ createdAt: -1 })
        .limit(parseInt(limit))
        .populate({
          path: 'category',
          select: 'name',
          options: { lean: true }
        });
    }

    logger.info('bestsellers_fetch_success', { storeId, count: bestsellers.length });
    res.status(200).json(bestsellers);
  } catch (err) {
    logger.error('bestsellers_fetch_error', { storeId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في جلب المنتجات الأكثر مبيعاً: ' + (err.message || 'غير معروف') });
  }
};

// جلب منتج واحد
exports.getProduct = async (req, res) => {
  const { storeId, productId } = req.params;
  const userId = req.user ? req.user.userId : null;

  if (!mongoose.isObjectIdOrHexString(storeId) || !mongoose.isObjectIdOrHexString(productId)) {
    return res.status(400).json({ message: 'معرّف المتجر أو المنتج غير صالح' });
  }

  try {
    logger.info('product_fetch_attempt', { storeId, productId, userId: userId || 'public' });
    // التحقق من وجود المتجر
    const store = await Store.findById(storeId);
    if (!store) {
      logger.warn('product_fetch_store_not_found', { storeId, productId });
      return res.status(404).json({ message: 'المتجر غير موجود' });
    }

    // Full product documents carry merchant-internal fields (costPrice,
    // lowStockThreshold, barcode, generatedCodes). Only the store owner
    // (bot-linked owner or superadmin) may read them; any other caller
    // gets the same public projection the storefront list already exposes.
    let fullAccess = false;
    try {
      await authorizeStoreAccess(storeId, userId, req.user ? req.user.role : null);
      fullAccess = true;
    } catch (authErr) {
      fullAccess = false;
    }

    // التحقق من وجود المنتج
    let productQuery = Product.findOne({ _id: productId, storeId, isActive: true });
    if (!fullAccess) {
      productQuery = productQuery.select(PUBLIC_PRODUCT_PROJECTION).lean();
    }
    const product = await productQuery.populate({
      path: 'category',
      select: 'name',
      options: { lean: true }
    });
    if (!product) {
      logger.warn('product_fetch_not_found', { storeId, productId });
      return res.status(404).json({ message: 'المنتج غير موجود' });
    }

    logger.info('product_fetch_success', { storeId, productId, productName: product.productName, imageUrl: product.imageUrl });
    res.status(200).json(product);
  } catch (err) {
    logger.error('product_fetch_error', { storeId, productId, err: err.message, stack: err.stack });
    res.status(500).json({ message: 'خطأ في جلب المنتج' });
  }
};
