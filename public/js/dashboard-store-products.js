// Store products manager for the dashboard Store page. Uses the existing
// endpoints: GET /api/products/:storeId/products, and authenticated
// POST/PUT/DELETE (multipart, field "image"). Plan limits (50 products on
// Free) are enforced by the server; its message is shown as-is.
(function (global) {
  'use strict';

  var TEXT = {
    en: {
      title: 'Products', count: 'products', add: 'Add product', empty: 'No products yet. Add your first product so customers can order.',
      loading: 'Loading products...', load_failed: 'Could not load products.', retry: 'Try again',
      name: 'Product name (at least 3 characters)', price: 'Price', currency: 'Currency', stock: 'Stock quantity',
      description: 'Description', offer: 'This product has a discount', original: 'Price before discount', discounted: 'Price after discount',
      image: 'Product image (JPG or PNG, up to 5 MB)', save: 'Save product', saving: 'Saving...', cancel: 'Cancel', edit: 'Edit', del: 'Delete',
      confirm_del: 'Delete this product? This cannot be undone.', saved: 'Product saved.', deleted: 'Product deleted.',
      name_short: 'Product name must be at least 3 characters.', price_bad: 'Enter a valid price.', stock_bad: 'Enter a valid stock quantity (0 or more).',
      offer_bad: 'The price after discount must be lower than the price before discount.', error_generic: 'Something went wrong. Try again.',
      stock_label: 'Stock', no_image: 'No image', offer_tag: 'Offer', keep_image: 'Leave empty to keep the current image.'
    },
    ar: {
      title: 'المنتجات', count: 'منتج', add: 'إضافة منتج', empty: 'لسه مفيش منتجات. أضف أول منتج عشان العملاء يقدروا يطلبوا.',
      loading: 'جارٍ تحميل المنتجات...', load_failed: 'تعذر تحميل المنتجات.', retry: 'حاول تاني',
      name: 'اسم المنتج (3 حروف على الأقل)', price: 'السعر', currency: 'العملة', stock: 'الكمية المتاحة',
      description: 'الوصف', offer: 'المنتج عليه خصم', original: 'السعر قبل الخصم', discounted: 'السعر بعد الخصم',
      image: 'صورة المنتج (JPG أو PNG حتى 5 ميجا)', save: 'حفظ المنتج', saving: 'جارٍ الحفظ...', cancel: 'إلغاء', edit: 'تعديل', del: 'حذف',
      confirm_del: 'حذف المنتج ده؟ مش هينفع ترجعه.', saved: 'تم حفظ المنتج.', deleted: 'تم حذف المنتج.',
      name_short: 'اسم المنتج لازم يكون 3 حروف على الأقل.', price_bad: 'اكتب سعر صحيح.', stock_bad: 'اكتب كمية صحيحة (صفر أو أكتر).',
      offer_bad: 'السعر بعد الخصم لازم يكون أقل من السعر قبل الخصم.', error_generic: 'حصل خطأ. حاول تاني.',
      stock_label: 'المخزون', no_image: 'بدون صورة', offer_tag: 'عرض', keep_image: 'سيبه فاضي عشان تحتفظ بالصورة الحالية.'
    }
  };

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeImg(u) {
    u = String(u || '');
    return /^https:\/\//i.test(u) ? u : '';
  }

  function mount(opts) {
    var root = opts.root, store = opts.store, request = opts.request;
    if (!root || !store || !store._id) return;
    var lang = opts.lang === 'en' ? 'en' : 'ar';
    var T = TEXT[lang];
    var base = '/api/products/' + encodeURIComponent(store._id) + '/products';
    var state = { products: [], total: 0, status: 'loading', editing: null, msg: null };

    function errText(err) {
      var m = err && (err.message || (err.data && err.data.message) || (err.payload && err.payload.message));
      return m && String(m).length < 300 ? String(m) : T.error_generic;
    }

    function listHtml() {
      if (state.status === 'loading') return '<p>' + esc(T.loading) + '</p>';
      if (state.status === 'error') return '<p>' + esc(T.load_failed) + ' <button type="button" class="btn btn-secondary btn-sm" data-p-retry>' + esc(T.retry) + '</button></p>';
      if (!state.products.length) return '<p style="opacity:.8">' + esc(T.empty) + '</p>';
      return '<div style="display:grid;gap:10px;">' + state.products.map(function (p) {
        var img = safeImg(p.imageUrl || (p.images && p.images[0]));
        var price = p.hasOffer && p.discountedPrice ? p.discountedPrice : p.price;
        return '<div class="glass-card" style="padding:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;">' +
          (img ? '<img src="' + esc(img) + '" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;">' :
            '<div style="width:56px;height:56px;border-radius:8px;background:rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;font-size:11px;">' + esc(T.no_image) + '</div>') +
          '<div style="flex:1;min-width:160px;"><strong>' + esc(p.productName) + '</strong><div style="opacity:.8;font-size:13px;">' +
          esc(price) + ' ' + esc(p.currency) + (p.hasOffer ? ' · ' + esc(T.offer_tag) : '') + ' · ' + esc(T.stock_label) + ': ' + esc(p.stock) + '</div></div>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-p-edit="' + esc(p._id) + '">' + esc(T.edit) + '</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-p-del="' + esc(p._id) + '">' + esc(T.del) + '</button></div>';
      }).join('') + '</div>';
    }

    function formHtml() {
      var p = state.editing === 'new' ? {} : (state.products.filter(function (x) { return x._id === state.editing; })[0] || {});
      var cur = p.currency || 'EGP';
      function field(id, label, val, type, extra) {
        return '<label for="' + id + '" style="font-weight:600;">' + esc(label) + '</label>' +
          '<input id="' + id + '" type="' + (type || 'text') + '" value="' + esc(val) + '" ' + (extra || '') + ' style="width:100%;">';
      }
      return '<form class="glass-card" data-p-form novalidate style="padding:20px;display:grid;gap:10px;max-width:760px;margin-bottom:16px;">' +
        field('pName', T.name, p.productName || '') +
        field('pPrice', T.price, p.price !== undefined ? p.price : '', 'number', 'min="0" step="any" inputmode="decimal"') +
        '<label for="pCur" style="font-weight:600;">' + esc(T.currency) + '</label><select id="pCur">' +
        ['EGP', 'USD', 'SAR'].map(function (c) { return '<option' + (c === cur ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select>' +
        field('pStock', T.stock, p.stock !== undefined ? p.stock : '', 'number', 'min="0" step="1" inputmode="numeric"') +
        '<label for="pDesc" style="font-weight:600;">' + esc(T.description) + '</label><textarea id="pDesc" rows="3">' + esc(p.description || '') + '</textarea>' +
        '<label style="display:flex;gap:8px;align-items:center;"><input id="pOffer" type="checkbox"' + (p.hasOffer ? ' checked' : '') + '> ' + esc(T.offer) + '</label>' +
        '<div data-p-offer style="display:' + (p.hasOffer ? 'grid' : 'none') + ';gap:10px;">' +
        field('pOrig', T.original, p.originalPrice || '', 'number', 'min="0" step="any"') +
        field('pDisc', T.discounted, p.discountedPrice || '', 'number', 'min="0" step="any"') + '</div>' +
        '<label for="pImg" style="font-weight:600;">' + esc(T.image) + '</label><input id="pImg" type="file" accept="image/png,image/jpeg">' +
        (p._id ? '<small style="opacity:.7">' + esc(T.keep_image) + '</small>' : '') +
        '<div data-p-msg role="status" style="min-height:20px;"></div>' +
        '<div style="display:flex;gap:10px;"><button type="submit" class="btn btn-primary" data-p-save>' + esc(T.save) + '</button>' +
        '<button type="button" class="btn btn-secondary" data-p-cancel>' + esc(T.cancel) + '</button></div></form>';
    }

    function render() {
      root.innerHTML = '<div style="margin-top:24px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;">' +
        '<h3>' + esc(T.title) + (state.status === 'ready' ? ' (' + esc(state.total) + ')' : '') + '</h3>' +
        (state.editing ? '' : '<button type="button" class="btn btn-primary btn-sm" data-p-add>' + esc(T.add) + '</button>') + '</div>' +
        (state.msg ? '<div role="status" data-p-flash style="margin-bottom:10px;color:' + (state.msg.ok ? '#34d399' : '#f87171') + '">' + esc(state.msg.text) + '</div>' : '') +
        (state.editing ? formHtml() : '') + listHtml() + '</div>';
      bind();
    }

    function load() {
      state.status = 'loading'; render();
      return request(base + '?limit=100', {}, { operation: 'read' }).then(function (r) {
        state.products = (r && r.products) || []; state.total = (r && r.total) || state.products.length; state.status = 'ready'; render();
      }).catch(function () { state.status = 'error'; render(); });
    }

    function flash(ok, text) { state.msg = { ok: ok, text: text }; }

    function bind() {
      var q = function (s) { return root.querySelector(s); };
      var add = q('[data-p-add]'); if (add) add.addEventListener('click', function () { state.editing = 'new'; state.msg = null; render(); });
      var retry = q('[data-p-retry]'); if (retry) retry.addEventListener('click', load);
      var cancel = q('[data-p-cancel]'); if (cancel) cancel.addEventListener('click', function () { state.editing = null; render(); });
      [].forEach.call(root.querySelectorAll('[data-p-edit]'), function (b) {
        b.addEventListener('click', function () { state.editing = b.getAttribute('data-p-edit'); state.msg = null; render(); });
      });
      [].forEach.call(root.querySelectorAll('[data-p-del]'), function (b) {
        b.addEventListener('click', function () {
          if (!global.confirm(T.confirm_del)) return;
          request(base + '/' + encodeURIComponent(b.getAttribute('data-p-del')), { method: 'DELETE' }, { operation: 'mutation' })
            .then(function () { flash(true, T.deleted); return load(); })
            .catch(function (e) { flash(false, errText(e)); render(); });
        });
      });
      var offer = q('#pOffer');
      if (offer) offer.addEventListener('change', function () { q('[data-p-offer]').style.display = offer.checked ? 'grid' : 'none'; });
      var form = q('[data-p-form]');
      if (!form) return;
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var msg = q('[data-p-msg]');
        function bad(t) { msg.style.color = '#f87171'; msg.textContent = t; }
        var name = q('#pName').value.trim(), price = Number(q('#pPrice').value), stockRaw = q('#pStock').value;
        var stock = Number(stockRaw), hasOffer = q('#pOffer').checked;
        if (name.length < 3) return bad(T.name_short);
        if (!q('#pPrice').value || !isFinite(price) || price < 0) return bad(T.price_bad);
        if (stockRaw === '' || !isFinite(stock) || stock < 0 || Math.floor(stock) !== stock) return bad(T.stock_bad);
        var fd = new FormData();
        fd.append('productName', name); fd.append('price', String(price)); fd.append('currency', q('#pCur').value);
        fd.append('stock', String(stock)); fd.append('description', q('#pDesc').value.trim());
        fd.append('hasOffer', hasOffer ? 'true' : 'false');
        if (hasOffer) {
          var o = Number(q('#pOrig').value), d = Number(q('#pDisc').value);
          if (!isFinite(o) || !isFinite(d) || o <= 0 || d <= 0 || d >= o) return bad(T.offer_bad);
          fd.append('originalPrice', String(o)); fd.append('discountedPrice', String(d));
        }
        var file = q('#pImg').files && q('#pImg').files[0];
        if (file) fd.append('image', file);
        var btn = q('[data-p-save]'); btn.disabled = true; btn.textContent = T.saving;
        var isNew = state.editing === 'new';
        request(isNew ? base : base + '/' + encodeURIComponent(state.editing), { method: isNew ? 'POST' : 'PUT', body: fd }, { operation: 'mutation' })
          .then(function () { state.editing = null; flash(true, T.saved); return load(); })
          .catch(function (e) { btn.disabled = false; btn.textContent = T.save; bad(errText(e)); });
      });
    }

    load();
  }

  global.ZainBotStoreProducts = { mount: mount, _text: TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
