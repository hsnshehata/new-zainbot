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
      stock_label: 'Stock', no_image: 'No image', offer_tag: 'Offer', keep_image: 'Leave empty to keep the current image.',
      low_stock: 'Low stock', out_stock: 'Out of stock', pct: 'Discount % (fills the price after discount)', starts: 'Offer starts (optional)', ends: 'Offer ends (optional)', date_bad: 'The offer end date must be after the start date.', offer_hint: 'The old price shows crossed out with a % badge on your store.', low_note: 'products low or out of stock', cat: 'Category (optional, type a new one or pick an existing one)', cats: 'Categories', cat_del: 'Delete category', cat_del_confirm: 'Delete this category? Its products stay in the store without a category.', cat_fail: 'Could not save the category.', cat_ren: 'Rename category', cat_ren_prompt: 'New category name',
      more: 'Load more', loading_more: 'Loading more products...', more_failed: 'Could not load more products.', more_retry: 'Try again',
      shown: 'Showing', of: 'of', loaded_scope: '(loaded items only)'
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
      stock_label: 'المخزون', no_image: 'بدون صورة', offer_tag: 'عرض', keep_image: 'سيبه فاضي عشان تحتفظ بالصورة الحالية.',
      low_stock: 'مخزون قليل', out_stock: 'نفد المخزون', pct: 'نسبة الخصم % (بتحسب السعر بعد الخصم)', starts: 'بداية العرض (اختياري)', ends: 'نهاية العرض (اختياري)', date_bad: 'تاريخ نهاية العرض لازم يكون بعد تاريخ البداية.', offer_hint: 'السعر القديم بيظهر مشطوب مع نسبة الخصم في متجرك.', low_note: 'منتج مخزونه قليل أو خلص', cat: 'القسم (اختياري، اكتب قسم جديد أو اختار من الموجودين)', cats: 'الأقسام', cat_del: 'حذف القسم', cat_del_confirm: 'حذف القسم ده؟ المنتجات هتفضل في المتجر بدون قسم.', cat_fail: 'تعذر حفظ القسم.', cat_ren: 'تعديل اسم القسم', cat_ren_prompt: 'الاسم الجديد للقسم',
      more: 'حمّل المزيد', loading_more: 'جارٍ تحميل المزيد...', more_failed: 'تعذر تحميل المزيد من المنتجات.', more_retry: 'حاول تاني',
      shown: 'معروض', of: 'من', loaded_scope: '(المحمّل فقط)'
    }
  };

  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function safeImg(u) {
    u = String(u || '').trim();
    if (!/^https:\/\//i.test(u)) return '';
    return typeof global.cloudinaryDeliveryUrl === 'function' ? global.cloudinaryDeliveryUrl(u) : u;
  }

  function mount(opts) {
    var root = opts.root, store = opts.store, request = opts.request;
    if (!root || !store || !store._id) return;
    var lang = opts.lang === 'en' ? 'en' : 'ar';
    var T = TEXT[lang];
    var base = '/api/products/' + encodeURIComponent(store._id) + '/products';
    var state = { cats: [], products: [], total: 0, cursor: '', gen: 0, more: 'idle', status: 'loading', editing: null, msg: null };

    function errText(err) {
      var m = err && (err.message || (err.data && err.data.message) || (err.payload && err.payload.message));
      return m && String(m).length < 300 ? String(m) : T.error_generic;
    }

    var catBase = '/api/categories/' + encodeURIComponent(store._id) + '/categories';
    function catId(p) { var c = p && p.category; return c && typeof c === 'object' ? c._id : (c || ''); }
    function catName(id) { var f = state.cats.filter(function (c) { return String(c._id) === String(id); })[0]; return f ? f.name : ''; }
    function loadCats() {
      return request(catBase, {}, { operation: 'read' }).then(function (r) { state.cats = Array.isArray(r) ? r : []; }).catch(function () {});
    }
    function ensureCategory(name) {
      name = String(name || '').trim();
      if (!name) return Promise.resolve('');
      var hit = state.cats.filter(function (c) { return String(c.name).toLowerCase() === name.toLowerCase(); })[0];
      if (hit) return Promise.resolve(hit._id);
      return request(catBase, { method: 'POST', body: JSON.stringify({ categoryName: name }) }, { operation: 'mutation' }).then(function (c) {
        if (c && c._id) { state.cats.push(c); return c._id; }
        throw new Error(T.cat_fail);
      });
    }

    function lowLimit(p) { return typeof p.lowStockThreshold === 'number' ? p.lowStockThreshold : 5; }
    function stockBadge(p) {
      if (p.stockTracked === false) return '';
      var n = Number(p.stock || 0);
      if (n <= 0) return ' <span style="background:#dc2626;color:#fff;border-radius:8px;padding:1px 8px;font-size:12px;display:inline-block;white-space:nowrap;margin-top:2px;">' + esc(T.out_stock) + '</span>';
      if (n <= lowLimit(p)) return ' <span style="background:#f59e0b;color:#111;border-radius:8px;padding:1px 8px;font-size:12px;display:inline-block;white-space:nowrap;margin-top:2px;">' + esc(T.low_stock) + '</span>';
      return '';
    }
    function lowCount() { return state.products.filter(function (p) { return p.stockTracked !== false && Number(p.stock || 0) <= lowLimit(p); }).length; }
    function dayValue(v) { if (!v) return ''; var d = new Date(v); if (isNaN(d)) return ''; return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

    function listHtml() {
      if (state.status === 'loading') return '<p>' + esc(T.loading) + '</p>';
      if (state.status === 'error') return '<p>' + esc(T.load_failed) + ' <button type="button" class="btn btn-secondary btn-sm" data-p-retry>' + esc(T.retry) + '</button></p>';
      if (!state.products.length) return '<p style="opacity:.8">' + esc(T.empty) + '</p>';
      var lc = lowCount();
      var chips = state.cats.length ? '<div style="margin-bottom:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;"><span style="opacity:.8;font-size:13px;">' + esc(T.cats) + ':</span>' + state.cats.map(function (c) {
        return '<span style="background:rgba(255,255,255,.08);border-radius:999px;padding:2px 10px;font-size:13px;">' + esc(c.name) + ' <button type="button" aria-label="' + esc(T.cat_ren) + '" title="' + esc(T.cat_ren) + '" data-cat-ren="' + esc(c._id) + '" style="background:none;border:none;color:inherit;cursor:pointer;">&#9998;</button><button type="button" aria-label="' + esc(T.cat_del) + '" title="' + esc(T.cat_del) + '" data-cat-del="' + esc(c._id) + '" style="background:none;border:none;color:inherit;cursor:pointer;">&times;</button></span>';
      }).join('') + '</div>' : '';
      return chips + (lc ? '<div role="status" style="margin-bottom:10px;padding:8px 12px;border-radius:8px;background:rgba(245,158,11,.15);color:#f59e0b;">⚠ ' + esc(lc) + ' ' + esc(T.low_note) + ' ' + esc(T.loaded_scope) + '</div>' : '') + '<div style="display:grid;gap:10px;">' + state.products.map(function (p) {
        var img = safeImg(p.imageUrl || (p.images && p.images[0]));
        var price = p.hasOffer && p.discountedPrice ? p.discountedPrice : p.price;
        return '<div class="glass-card" style="padding:12px;display:flex;gap:12px;align-items:center;flex-wrap:wrap;">' +
          (img ? '<img src="' + esc(img) + '" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;" loading="lazy" decoding="async">' :
            '<div style="width:56px;height:56px;border-radius:8px;background:rgba(255,255,255,.06);display:flex;align-items:center;justify-content:center;font-size:11px;">' + esc(T.no_image) + '</div>') +
          '<div style="flex:1;min-width:160px;"><strong>' + esc(p.productName) + '</strong><div style="opacity:.8;font-size:13px;">' +
          esc(price) + ' ' + esc(p.currency) + (catName(catId(p)) ? ' · ' + esc(catName(catId(p))) : '') + (p.hasOffer ? ' · ' + esc(T.offer_tag) : '') + ' · ' + esc(T.stock_label) + ': ' + esc(p.stock) + stockBadge(p) + '</div></div>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-p-edit="' + esc(p._id) + '">' + esc(T.edit) + '</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-p-del="' + esc(p._id) + '">' + esc(T.del) + '</button></div>';
      }).join('') + '</div>' + moreHtml();
    }

    function moreHtml() {
      // Paging controls are hidden while a form is open: rendering the list to
      // show progress would replace the form and lose what was typed.
      if (state.editing) return '';
      // No cursor means the server has nothing after the last row: never leave a
      // dead Load more on screen when a page came back empty.
      if (!state.cursor) return '';
      var loaded = state.products.length;
      if (!state.total || loaded >= state.total) return '';
      var note = '<div role="status" style="margin-top:10px;font-size:13px;opacity:.8;">' + esc(T.shown) + ' ' + esc(loaded) + ' ' + esc(T.of) + ' ' + esc(state.total) + '</div>';
      if (state.more === 'loading') return note + '<p style="margin-top:8px;">' + esc(T.loading_more) + '</p>';
      if (state.more === 'error') {
        return note + '<p style="margin-top:8px;">' + esc(T.more_failed) + ' <button type="button" class="btn btn-secondary btn-sm" data-p-more-retry>' + esc(T.more_retry) + '</button></p>';
      }
      return note + '<div style="margin-top:8px;"><button type="button" class="btn btn-secondary btn-sm" data-p-more>' + esc(T.more) + '</button></div>';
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
        '<label for="pCur" style="font-weight:600;">' + esc(T.currency) + '</label><select id="pCur" class="form-control">' +
        ['EGP', 'USD', 'SAR'].map(function (c) { return '<option' + (c === cur ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select>' +
        field('pStock', T.stock, p.stock !== undefined ? p.stock : '', 'number', 'min="0" step="1" inputmode="numeric"') +
        '<label for="pCat" style="font-weight:600;">' + esc(T.cat) + '</label><input id="pCat" list="pCatList" value="' + esc(catName(catId(p))) + '" maxlength="50" style="width:100%;"><datalist id="pCatList">' + state.cats.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist>' +
        '<label for="pDesc" style="font-weight:600;">' + esc(T.description) + '</label><textarea id="pDesc" rows="3">' + esc(p.description || '') + '</textarea>' +
        '<label style="display:flex;gap:8px;align-items:center;"><input id="pOffer" type="checkbox"' + (p.hasOffer ? ' checked' : '') + '> ' + esc(T.offer) + '</label>' +
        '<div data-p-offer style="display:' + (p.hasOffer ? 'grid' : 'none') + ';gap:10px;">' +
        '<small style="opacity:.7">' + esc(T.offer_hint) + '</small>' +
        field('pOrig', T.original, p.originalPrice || '', 'number', 'min="0" step="any"') +
        field('pPct', T.pct, '', 'number', 'min="1" max="99" step="1"') +
        field('pDisc', T.discounted, p.discountedPrice || '', 'number', 'min="0" step="any"') +
        field('pFrom', T.starts, dayValue(p.offerStartsAt), 'date') +
        field('pTo', T.ends, dayValue(p.offerEndsAt), 'date') + '</div>' +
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

    // Keyset paging: the cursor is the last loaded row, so a product added or
    // deleted while the merchant pages cannot repeat or skip a row.
    function cursorOf(p) {
      if (!p || !p._id || !p.createdAt) return '';
      return encodeURIComponent(String(p.createdAt)) + '_' + encodeURIComponent(p._id);
    }

    function pageUrl(cursor) { return base + '?limit=100&sort=date-desc&after=' + (cursor || ''); }

    function load() {
      state.status = 'loading'; state.cursor = ''; state.more = 'idle'; state.gen += 1; render();
      return loadCats().then(function () { return request(pageUrl(''), {}, { operation: 'read' }); }).then(function (r) {
        state.products = (r && r.products) || []; state.total = (r && r.total) || state.products.length;
        state.cursor = cursorOf(state.products[state.products.length - 1]); state.status = 'ready'; render();
      }).catch(function () { state.status = 'error'; render(); });
    }

    // Appends the next page. A failed page keeps everything already loaded.
    function loadMore() {
      if (state.editing || state.more === 'loading' || state.status !== 'ready' || !state.cursor) return Promise.resolve();
      var gen = state.gen;
      state.more = 'loading'; render();
      return request(pageUrl(state.cursor), {}, { operation: 'read' }).then(function (r) {
        if (gen !== state.gen) return; // a reload happened; this page is stale
        var seen = {}; state.products.forEach(function (p) { seen[p._id] = true; });
        var added = 0;
        ((r && r.products) || []).forEach(function (p) { if (!seen[p._id]) { seen[p._id] = true; state.products.push(p); added += 1; } });
        if (r && typeof r.total === 'number') state.total = r.total;
        var last = state.products[state.products.length - 1];
        state.cursor = added ? cursorOf(last) : '';
        state.more = 'idle';
        // Never repaint over an open form: it would erase what the merchant typed.
        if (!state.editing) render();
      }).catch(function () {
        if (gen !== state.gen) return;
        state.more = 'error';
        if (!state.editing) render();
      });
    }

    function flash(ok, text) { state.msg = { ok: ok, text: text }; }

    function bind() {
      var q = function (s) { return root.querySelector(s); };
      var add = q('[data-p-add]'); if (add) add.addEventListener('click', function () { state.editing = 'new'; state.msg = null; render(); });
      var retry = q('[data-p-retry]'); if (retry) retry.addEventListener('click', load);
      var more = q('[data-p-more]'); if (more) more.addEventListener('click', loadMore);
      var moreRetry = q('[data-p-more-retry]'); if (moreRetry) moreRetry.addEventListener('click', loadMore);
      var cancel = q('[data-p-cancel]'); if (cancel) cancel.addEventListener('click', function () { state.editing = null; render(); });
      [].forEach.call(root.querySelectorAll('[data-p-edit]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-p-edit');
          request(base + '/' + encodeURIComponent(id), {}, { operation: 'read' }).then(function (full) {
            state.products = state.products.map(function (x) { return x._id === id && full && full._id ? Object.assign({}, x, full) : x; });
          }).catch(function () {}).then(function () { state.editing = id; state.msg = null; render(); });
        });
      });
      [].forEach.call(root.querySelectorAll('[data-cat-ren]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-cat-ren');
          var nn = global.prompt ? global.prompt(T.cat_ren_prompt, catName(id)) : null;
          nn = nn ? String(nn).trim() : '';
          if (!nn || nn === catName(id)) return;
          request(catBase + '/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ categoryName: nn }) }, { operation: 'mutation' })
            .then(function () { return load(); }).catch(function (e) { flash(false, errText(e)); render(); });
        });
      });
      [].forEach.call(root.querySelectorAll('[data-cat-del]'), function (b) {
        b.addEventListener('click', function () {
          if (global.confirm && !global.confirm(T.cat_del_confirm)) return;
          request(catBase + '/' + encodeURIComponent(b.getAttribute('data-cat-del')), { method: 'DELETE' }, { operation: 'mutation' })
            .then(function () { return load(); }).catch(function (e) { flash(false, errText(e)); render(); });
        });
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
      var pct = q('#pPct');
      if (pct) pct.addEventListener('input', function () {
        var o = Number(q('#pOrig').value), v = Number(pct.value);
        if (o > 0 && v > 0 && v < 100) q('#pDisc').value = String(Math.round(o * (1 - v / 100) * 100) / 100);
      });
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
          var f = q('#pFrom').value, t2 = q('#pTo').value;
          if (f && t2 && t2 < f) return bad(T.date_bad);
          if (f) fd.append('offerStartsAt', new Date(f + 'T00:00:00').toISOString());
          if (t2) fd.append('offerEndsAt', new Date(t2 + 'T23:59:59').toISOString());
        }
        var file = q('#pImg').files && q('#pImg').files[0];
        if (file) fd.append('image', file);
        var btn = q('[data-p-save]'); btn.disabled = true; btn.textContent = T.saving;
        var isNew = state.editing === 'new';
        var catName0 = q('#pCat').value.trim();
        ensureCategory(catName0).then(function (cid) {
          if (cid) fd.append('category', cid); else if (!isNew) fd.append('category', 'none');
          return request(isNew ? base : base + '/' + encodeURIComponent(state.editing), { method: isNew ? 'POST' : 'PUT', body: fd }, { operation: 'mutation' });
        })
          .then(function () { state.editing = null; flash(true, T.saved); return load(); })
          .catch(function (e) { btn.disabled = false; btn.textContent = T.save; bad(errText(e)); });
      });
    }

    load();
  }

  global.ZainBotStoreProducts = { mount: mount, _text: TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
