'use strict';
// public/js/storefront-template-kit.js
// محرك مشترك لقالبي layout5 (Editorial) و layout6 (Commerce).
// يعتمد على الـAPI الحقيقي فقط: /api/coupons/:storeId/validate و /api/orders/:storeId/orders
// ونفس مفاتيح التخزين المحلي اللي بيستخدمها layout1 (zain_cart_*, zain_wishlist_*, zain_customer_*)
// عشان السلة والمفضلة تفضل مع المستخدم لو غيّر القالب.
// لا يلمس layout1–3 ولا يعتمد على أي دالة داخلية عندهم.
(function(){
  const S = window.StorefrontSafe || {};
  const esc = S.esc || (v => String(v == null ? '' : v));
  const img = S.img || (v => String(v || ''));
  const PAGE_SIZE = 12;

  function create(config){
    const { store, products, categories, container } = config;
    const card = p => config.card(p);
    const gridEl = () => config.gridEl;
    const titleEl = () => config.titleEl;
    const admin = store && store.adminConfig ? store.adminConfig : {};
    const enableCart = admin.enableCart !== false;
    const lang = () => (document.documentElement && document.documentElement.lang === 'en' ? 'en' : 'ar');

    // ---------- نصوص ----------
    function t(key, ar, en, values){
      try {
        const api = window.StorefrontLocale;
        if (api && typeof api.create === 'function'){
          const dict = api.create(lang());
          if (dict && typeof dict.t === 'function'){
            const out = dict.t(key, values || {});
            if (out && out !== key) return esc(out);
          }
        }
      } catch(_){}
      let text = lang() === 'en' ? (en || ar || '') : (ar || en || '');
      if (values) Object.keys(values).forEach(k => { text = text.replace(new RegExp('\\{' + k + '\\}', 'g'), values[k]); });
      return esc(text);
    }

    // ---------- سلة ----------
    const cartKey = () => (store ? 'zain_cart_' + store._id : 'zain_cart');
    function readCart(){ try { return JSON.parse(localStorage.getItem(cartKey()) || '{}') || {}; } catch(_){ return {}; } }
    function writeCart(c){ try { localStorage.setItem(cartKey(), JSON.stringify(c || {})); } catch(_){} }
    function cartCount(){ const c = readCart(); return Object.values(c).reduce((s, n) => s + (Number(n) || 0), 0); }
    function updateCartBadge(){
      const n = cartCount();
      container.querySelectorAll('[data-cart-badge]').forEach(b => { b.textContent = String(n); b.hidden = n === 0; });
    }
    function lineKey(p, selectedOptions){
      if (!selectedOptions || !selectedOptions.length) return String(p._id);
      return String(p._id) + '::' + encodeURIComponent(JSON.stringify(selectedOptions));
    }
    // نفس سياسة layout1: كمية غير متتبعة = ممنوع الشراء، صفر = ممنوع،
    // والكمية لا تتجاوز المتاح (تُقصّ مع تنبيه).
    function addToCart(p, qty, selectedOptions){
      if (!p || !enableCart) return false;
      if (p.stockTracked === false){
        toast(t('unconfirmedQuantity', 'الكمية غير مؤكدة في المتجر المتصل. يلزم تأكيدها قبل الشراء.', 'Quantity is unconfirmed in the connected store. Confirm it before ordering.'));
        return false;
      }
      const stock = Number(p.stock == null ? 0 : p.stock);
      if (stock <= 0){
        toast(t('productUnavailable', 'المنتج غير متوفر حالياً', 'This product is not available right now'));
        return false;
      }
      const c = readCart();
      const key = lineKey(p, selectedOptions);
      const current = Number(c[key]) || 0;
      const wanted = current + (Number(qty) || 1);
      if (wanted > stock){
        c[key] = stock;
        writeCart(c); updateCartBadge();
        toast(t('maxQuantity', 'أقصى كمية متاحة حالياً: ' + stock, 'Maximum available: ' + stock, { count: stock }));
        return true;
      }
      c[key] = wanted;
      writeCart(c); updateCartBadge();
      return true;
    }

    // ---------- مفضلة ----------
    const favKey = () => (store ? 'zain_wishlist_' + store._id : 'zain_wishlist');
    function readFavs(){ try { return new Set(JSON.parse(localStorage.getItem(favKey()) || '[]')); } catch(_){ return new Set(); } }
    function writeFavs(set){ try { localStorage.setItem(favKey(), JSON.stringify(Array.from(set || []))); } catch(_){} }
    function isFavorite(id){ return readFavs().has(String(id)); }
    function toggleFavorite(id){
      const set = readFavs();
      if (set.has(String(id))) set.delete(String(id)); else set.add(String(id));
      writeFavs(set);
      const n = set.size;
      container.querySelectorAll('[data-fav-badge]').forEach(b => { b.textContent = String(n); b.hidden = n === 0; });
      return set.has(String(id));
    }

    // ---------- روابط ----------
    function productHref(id){
      try {
        const api = window.StorefrontLocale;
        if (api && typeof api.productUrl === 'function') return api.productUrl(location.href, id);
      } catch(_){}
      const url = new URL(location.href);
      url.searchParams.set('product', id);
      return url.pathname + url.search;
    }
    function shareProduct(p){
      const href = productHref(p._id);
      const url = new URL(href, location.href).href;
      const text = (p.productName || '') + ' - ' + url;
      try {
        if (navigator.share) { navigator.share({ title: p.productName, text: p.productName, url }).catch(()=>{}); return; }
      } catch(_){}
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(()=>toast(t('linkCopied','تم نسخ الرابط','Link copied'))).catch(()=>{}); return; }
      } catch(_){}
      window.prompt(t('copyLink','انسخ الرابط','Copy the link'), url);
    }
    function toast(message){
      try {
        const box = document.createElement('div');
        box.className = 'stk-toast';
        box.setAttribute('role', 'status');
        box.textContent = message;
        document.body.appendChild(box);
        setTimeout(()=>{ box.remove(); }, 2200);
      } catch(_){}
    }

    // ---------- صفحة المنتج (حقيقية: صور، خيارات، مخزون، سلة، مشاركة) ----------
    let activeDetail = null;

    function normalizeOptions(groups){
      const out = [];
      (Array.isArray(groups) ? groups : []).forEach(g => {
        const raw = Array.isArray(g.values) ? g.values : (typeof g.values === 'string' ? [g.values] : []);
        const values = [];
        raw.forEach(part => {
          if (typeof part !== 'string') return;
          part.split(/[ ,،;؛\n]+/).map(s => s.trim()).filter(Boolean).forEach(v => { if (!values.includes(v)) values.push(v); });
        });
        if (values.length) out.push({ name: g.name || '', required: !!g.required, values });
      });
      return out;
    }

    function showProduct(p, options){
      options = options || {};
      if (!p) return false;
      if (options.fromHistory) detailPushed = false;
      closeDetail(false, true);
      const images = [p.imageUrl].concat(Array.isArray(p.images) ? p.images : []).filter(Boolean);
      const info = S.saleInfo ? S.saleInfo(p) : null;
      const nowPrice = (p.hasOffer && p.discountedPrice) ? p.discountedPrice : p.price;
      const groups = normalizeOptions(p.optionsEnabled ? p.optionGroups : []);
      const opener = options.opener || document.activeElement;

      const backdrop = document.createElement('div');
      backdrop.className = 'stk-detail-backdrop';
      backdrop.innerHTML = [
        '<div class="stk-detail" role="dialog" aria-modal="true" aria-labelledby="stk-detail-title">',
        '<button type="button" class="stk-detail-close" data-close aria-label="', t('close', 'إغلاق', 'Close'), '"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>',
        '<div class="stk-detail-media">',
        '<div class="stk-detail-main"><img src="', esc(img(images[0] || '/icon-512.png')), '" alt="', esc(p.productName || ''), '" decoding="async"></div>',
        images.length > 1 ? '<div class="stk-detail-thumbs">' + images.map((src, i) =>
          '<button type="button" data-idx="' + i + '" aria-label="' + t('imageNumber', 'صورة ' + (i + 1), 'Image ' + (i + 1)) + '"><img src="' + esc(img(src)) + '" alt="" loading="lazy" decoding="async"></button>').join('') + '</div>' : '',
        '</div>',
        '<div class="stk-detail-info">',
        '<h2 id="stk-detail-title">', esc(p.productName || ''), '</h2>',
        '<div class="stk-detail-price"><strong>', esc(nowPrice == null ? '' : nowPrice), ' <small>', esc(p.currency || ''), '</small></strong>',
        info && info.was ? '<s>' + esc(info.was) + '</s>' + '<span class="stk-off">' + t('discount', 'خصم ' + info.pct + '%', info.pct + '% off', { percent: info.pct }) + '</span>' : '',
        '</div>',
        S.stockLabel ? S.stockLabel(p) : '',
        p.description ? '<p class="stk-detail-desc">' + esc(p.description) + '</p>' : '',
        p.detailedDescription ? '<p class="stk-detail-desc">' + esc(p.detailedDescription) + '</p>' : '',
        p.stockTracked === false ? '<p class="stk-note" role="note">' + esc(S.inventoryNotice ? S.inventoryNotice() : t('stockUntracked', 'المخزون غير متتبع لهذا المنتج', 'Stock is not tracked for this product')) + '</p>' : '',
        groups.length ? '<div class="stk-options">' + groups.map(g =>
          '<label class="stk-option"><span>' + esc(g.name) + (g.required ? ' *' : '') + '</span>' +
          '<select data-opt data-name="' + esc(g.name) + '" data-required="' + (g.required ? 'true' : 'false') + '">' +
          '<option value="">' + t('chooseOption', 'اختر…', 'Choose…') + '</option>' +
          g.values.map(v => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('') +
          '</select></label>').join('') + '</div>' : '',
        '<div class="stk-detail-actions">',
        enableCart ? '<button type="button" class="btn btn-primary" data-detail-add' + (S.outOfStock && S.outOfStock(p) ? ' disabled aria-disabled="true"' : '') + '>' +
          (S.outOfStock && S.outOfStock(p) ? t('outOfStock', 'نفد المخزون', 'Out of stock') : t('addToCart', 'أضف للسلة', 'Add to cart')) + '</button>' : '',
        '<button type="button" class="btn btn-outline" data-detail-share><i class="fa-solid fa-share-nodes" aria-hidden="true"></i> ' + t('share', 'مشاركة', 'Share') + '</button>',
        '<button type="button" class="btn btn-outline" data-close>' + t('back', 'رجوع', 'Back') + '</button>',
        '</div></div></div>'
      ].join('');

      document.body.appendChild(backdrop);
      document.body.classList.add('stk-lock');
      const dialog = backdrop.querySelector('.stk-detail');

      const close = () => { closeDetail(true); };
      function onKey(e){
        if (e.key === 'Escape'){ e.preventDefault(); close(); return; }
        if (e.key !== 'Tab') return;
        const items = dialog.querySelectorAll('button:not([disabled]), a[href], select, input, [tabindex]:not([tabindex="-1"])');
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
      }
      backdrop.addEventListener('keydown', onKey);
      backdrop.addEventListener('click', e => {
        if (e.target === backdrop || e.target.closest('[data-close]')){ e.preventDefault(); close(); return; }
        const thumb = e.target.closest('[data-idx]');
        if (thumb){
          const src = images[Number(thumb.getAttribute('data-idx'))];
          const main = backdrop.querySelector('.stk-detail-main img');
          if (src && main){
            // A reused <img> keeps the one-time placeholder guard from an earlier
            // failed image; clear it so a later broken thumbnail still falls back.
            delete main.dataset.phDone;
            main.alt = p.productName || '';
            main.src = img(src);
          }
          return;
        }
        if (e.target.closest('[data-detail-share]')){ shareProduct(p); return; }
        const addBtn = e.target.closest('[data-detail-add]');
        if (addBtn){
          const chosen = [];
          let missing = '';
          backdrop.querySelectorAll('[data-opt]').forEach(sel => {
            const name = sel.getAttribute('data-name');
            const required = sel.getAttribute('data-required') === 'true';
            if (!sel.value){ if (required && !missing) missing = name; return; }
            chosen.push({ name, value: sel.value });
          });
          if (missing){
            toast(t('chooseRequired', 'اختر ' + missing, 'Choose ' + missing, { name: missing }));
            const sel = backdrop.querySelector('[data-opt][data-name="' + missing.replace(/"/g, '') + '"]');
            if (sel) sel.focus();
            return;
          }
          if (addToCart(p, 1, chosen)){
            addBtn.textContent = t('addedToCart', 'تمت الإضافة', 'Added');
            setTimeout(() => { addBtn.innerHTML = t('addToCart', 'أضف للسلة', 'Add to cart'); }, 1400);
            updateCartBadge();
          }
        }
      });

      activeDetail = { backdrop, opener, close };
      const firstFocus = dialog.querySelector('.stk-detail-close');
      if (firstFocus) firstFocus.focus();
      return true;
    }

    let detailPushed = false;

    function closeDetail(restoreFocus, fromHistory){
      if (!activeDetail) return false;
      const { backdrop, opener } = activeDetail;
      activeDetail = null;
      document.body.classList.remove('stk-lock');
      backdrop.remove();
      if (restoreFocus !== false && opener && typeof opener.focus === 'function'){ try { opener.focus(); } catch(_){} }
      if (fromHistory) return true;
      // إغلاق المستخدم: لو الفتح كان pushState نرجع خطوة للخلف، وإلا ننضّف الباراميتر
      const url = new URL(location.href);
      if (detailPushed){
        detailPushed = false;
        if (url.searchParams.has('product')){ try { history.back(); return true; } catch(_){} }
      }
      if (url.searchParams.has('product')){
        url.searchParams.delete('product');
        try { history.replaceState(history.state, '', url.pathname + url.search + url.hash); } catch(_){}
      }
      return true;
    }

    function syncDetailFromUrl(){
      const hasParam = new URL(location.href).searchParams.has('product');
      if (!hasParam && activeDetail) closeDetail(false, true);
      else if (hasParam && !activeDetail){
        const pid = new URL(location.href).searchParams.get('product');
        const p = (Array.isArray(products) ? products : []).find(x => String(x._id) === String(pid));
        if (p) showProduct(p, { fromHistory: true });
      }
    }
    window.addEventListener('popstate', syncDetailFromUrl);

    // ---------- السلة والدفع (نفس نقاط الـAPI ونفس شكل الطلب) ----------
    let activeCart = null;
    // توكن طلبات الكوبون على مستوى الكيت: أي إعادة رسم أو إغلاق للدرج يلغي
    // أي طلب في الطريق، وردّه المتأخر لا يكتب فوق الحالة الجديدة.
    let couponRequestToken = 0;
    // حالة نموذج الدفع محفوظة خارج الـDOM حتى لا تضيع عند إعادة رسم الدرج
    const checkoutState = { touched: false, name: '', phone: '', email: '', address: '', note: '', pay: 'cod', coupon: '', appliedCoupon: '', msg: '', msgClass: '', liveTotal: '', couponSignature: '' };
    // بصمة محتوى السلة: أي تغيير في الأصناف/الكميات يلغي الكوبون المطبَّق
    // والإجمالي المعروض، لأن الخصم محسوب على سلة مختلفة.
    function cartSignature(items){
      return (items || []).map(it => String(it.p._id) + 'x' + it.qty + (it.selectedOptions && it.selectedOptions.length ? JSON.stringify(it.selectedOptions) : '')).join('|');
    }

    function cartItems(){
      const cart = readCart();
      const all = Array.isArray(products) ? products : [];
      return Object.keys(cart).map(key => {
        const parts = String(key).split('::');
        const pid = parts[0];
        let selectedOptions = [];
        if (parts[1]) { try { selectedOptions = JSON.parse(decodeURIComponent(parts[1])); } catch(_){} }
        const p = all.find(x => String(x._id) === String(pid));
        return { key, p, qty: Number(cart[key]) || 0, selectedOptions };
      }).filter(x => x.p && x.qty > 0);
    }
    function normalizeCart(){
      const cart = readCart();
      let changed = false;
      Object.keys(cart).forEach(key => {
        const pid = String(key).split('::')[0];
        const p = (Array.isArray(products) ? products : []).find(x => String(x._id) === String(pid));
        if (!p) return;
        if (p.stockTracked === false) return;
        const stock = Number(p.stock == null ? 0 : p.stock);
        const qty = Number(cart[key]) || 0;
        if (stock <= 0 || qty <= 0){ delete cart[key]; changed = true; return; }
        if (qty > stock){ cart[key] = stock; changed = true; }
      });
      if (changed) writeCart(cart);
      return changed;
    }
    function lineTotal(p, qty){
      const price = (p.hasOffer && p.discountedPrice) ? Number(p.discountedPrice) : Number(p.price);
      return (Number.isFinite(price) ? price : 0) * qty;
    }
    function customerCache(){
      try { return JSON.parse(localStorage.getItem('zain_customer_' + store._id) || '{}') || {}; } catch(_){ return {}; }
    }
    function saveCustomerCache(obj){ try { localStorage.setItem('zain_customer_' + store._id, JSON.stringify(obj || {})); } catch(_){} }

    function openCart(){
      if (!enableCart || activeCart) return false;
      normalizeCart();
      const opener = document.activeElement;
      const backdrop = document.createElement('div');
      backdrop.className = 'stk-cart-backdrop';
      backdrop.innerHTML = [
        '<aside class="stk-cart" role="dialog" aria-modal="true" aria-labelledby="stk-cart-title">',
        '<header><h2 id="stk-cart-title">', t('shoppingCart', 'سلة المشتريات', 'Shopping cart'), '</h2>',
        '<button type="button" class="stk-cart-close" data-cart-close aria-label="', t('close', 'إغلاق', 'Close'), '"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></header>',
        '<div class="stk-cart-list" data-cart-list></div>',
        '<div class="stk-cart-footer"><div class="stk-cart-total"><span>', t('total', 'الإجمالي', 'Total'), '</span> <strong data-cart-total>0</strong></div>',
        '<div class="stk-checkout" data-checkout></div></div></aside>'
      ].join('');
      document.body.appendChild(backdrop);
      document.body.classList.add('stk-lock');
      activeCart = { backdrop, opener };
      backdrop.addEventListener('click', e => { if (e.target === backdrop || e.target.closest('[data-cart-close]')){ e.preventDefault(); closeCart(); } });
      backdrop.addEventListener('click', handleCartClick);
      backdrop.addEventListener('keydown', e => {
        if (e.key === 'Escape'){ e.preventDefault(); closeCart(); return; }
        if (e.key !== 'Tab') return;
        const panel = backdrop.querySelector('.stk-cart');
        const items = panel.querySelectorAll('button:not([disabled]), a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))){ e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
      });
      renderCart();
      const focusTarget = backdrop.querySelector('.stk-cart-close');
      if (focusTarget) focusTarget.focus();
      return true;
    }
    function closeCart(){
      if (!activeCart) return false;
      couponRequestToken += 1;
      const { backdrop, opener } = activeCart;
      activeCart = null;
      document.body.classList.remove('stk-lock');
      backdrop.remove();
      updateCartBadge();
      if (opener && typeof opener.focus === 'function'){ try { opener.focus(); } catch(_){} }
      return true;
    }
    function renderCart(){
      if (!activeCart) return;
      const listEl = activeCart.backdrop.querySelector('[data-cart-list]');
      const totalEl = activeCart.backdrop.querySelector('[data-cart-total]');
      const checkoutEl = activeCart.backdrop.querySelector('[data-checkout]');
      const items = cartItems();
      const currency = items.length ? (items[0].p.currency || '') : '';
      const total = items.reduce((sum, it) => sum + lineTotal(it.p, it.qty), 0);
      if (!items.length){
        listEl.innerHTML = '<p class="stk-cart-empty">' + t('cartEmpty', 'السلة فارغة', 'Your cart is empty') + '</p>';
        totalEl.textContent = '0.00 ' + currency;
        checkoutEl.innerHTML = '';
        checkoutState.appliedCoupon = '';
        checkoutState.couponSignature = '';
        checkoutState.liveTotal = '';
        checkoutState.msg = '';
        checkoutState.msgClass = '';
        checkoutState.coupon = '';
        return;
      }
      listEl.innerHTML = items.map(it => [
        '<div class="stk-cart-item" data-key="', esc(it.key), '">',
        '<img src="', esc(img(it.p.imageUrl || '/icon-512.png')), '" alt="', esc(it.p.productName || ''), '" loading="lazy" decoding="async">',
        '<div class="stk-cart-item-info"><strong>', esc(it.p.productName || ''), '</strong>',
        it.selectedOptions.length ? '<span class="stk-cart-opts">' + it.selectedOptions.map(o => esc(o.name) + ': ' + esc(o.value)).join(' · ') + '</span>' : '',
        '<span class="stk-cart-price">', esc(lineTotal(it.p, it.qty)), ' <small>', esc(it.p.currency || ''), '</small></span></div>',
        '<div class="stk-qty"><button type="button" data-act="dec" aria-label="', t('decrease', 'تقليل', 'Decrease'), '">−</button>',
        '<span>', esc(it.qty), '</span>',
        '<button type="button" data-act="inc" aria-label="', t('increase', 'زيادة', 'Increase'), '">+</button>',
        '<button type="button" data-act="rm" aria-label="', t('remove', 'إزالة', 'Remove'), '">✕</button></div></div>'
      ].join('')).join('');
      totalEl.textContent = total.toFixed(2) + ' ' + currency;
      if (checkoutState.appliedCoupon && checkoutState.couponSignature !== cartSignature(items)){
        checkoutState.liveTotal = total.toFixed(2) + ' ' + currency;
      }
      renderCheckout(checkoutEl, items, total, currency);
    }

    // نفس قيد layout1 داخل الدرج أيضًا: الكمية لا تتجاوز المتاح،
    // والكمية غير المتتبعة لا تُزاد. وبعد كل إعادة رسم نرجّع الفوكس
    // لنفس الزر بدل ما يضيع على body.
    function handleCartClick(e){
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const row = e.target.closest('[data-key]');
      if (!row) return;
      const key = row.getAttribute('data-key');
      const pid = String(key).split('::')[0];
      const product = (Array.isArray(products) ? products : []).find(x => String(x._id) === pid);
      const act = btn.getAttribute('data-act');
      const cart = readCart();
      const qty = Number(cart[key]) || 0;

      if (act === 'inc'){
        if (product && product.stockTracked === false){
          toast(t('unconfirmedQuantity', 'الكمية غير مؤكدة في المتجر المتصل. يلزم تأكيدها قبل الشراء.', 'Quantity is unconfirmed in the connected store. Confirm it before ordering.'));
          return;
        }
        const stock = product ? Number(product.stock == null ? 0 : product.stock) : Infinity;
        if (Number.isFinite(stock) && qty + 1 > stock){
          cart[key] = stock;
          writeCart(cart);
          renderCart();
          updateCartBadge();
          toast(t('maxQuantity', 'أقصى كمية متاحة حالياً: ' + stock, 'Maximum available: ' + stock, { count: stock }));
          focusCartControl(key, 'inc');
          return;
        }
        cart[key] = qty + 1;
      } else if (act === 'dec'){
        if (qty <= 1) delete cart[key]; else cart[key] = qty - 1;
      } else if (act === 'rm'){
        delete cart[key];
      }
      writeCart(cart);
      renderCart();
      updateCartBadge();
      focusCartControl(key, act);
    }

    function focusCartControl(key, act){
      if (!activeCart) return;
      const scope = activeCart.backdrop;
      const same = scope.querySelector('[data-key="' + String(key).replace(/"/g, '') + '"] [data-act="' + act + '"]');
      const target = same || scope.querySelector('[data-key="' + String(key).replace(/"/g, '') + '"] [data-act="inc"]') || scope.querySelector('.stk-cart-close');
      if (target && typeof target.focus === 'function'){ try { target.focus(); } catch(_){} }
    }

    function renderCheckout(host, items, total, currency){
      couponRequestToken += 1;
      const cached = customerCache();
      const signature = cartSignature(items);
      if (checkoutState.appliedCoupon && checkoutState.couponSignature !== signature){
        checkoutState.appliedCoupon = '';
        checkoutState.liveTotal = '';
        checkoutState.coupon = '';
        checkoutState.msgClass = 'is-error';
        checkoutState.msg = t('couponReset', 'تم إلغاء الكوبون بعد تغيير السلة، أعد تطبيقه', 'Coupon cleared after the cart changed. Apply it again.');
        checkoutState.couponSignature = signature;
      }
      if (!checkoutState.touched){
        checkoutState.name = checkoutState.name || cached.name || '';
        checkoutState.phone = checkoutState.phone || cached.phone || '';
        checkoutState.email = checkoutState.email || cached.email || '';
        checkoutState.address = checkoutState.address || cached.address || '';
      }
      const v = checkoutState;
      host.innerHTML = [
        '<form class="stk-checkout-form" novalidate>',
        '<label><span>', t('namePlaceholder', 'الاسم الكامل', 'Full name'), '</span><input type="text" name="name" autocomplete="name" value="', esc(v.name), '" required></label>',
        '<label><span>', t('phonePlaceholder', 'رقم الموبايل للتواصل', 'Mobile number'), '</span><input type="tel" name="phone" autocomplete="tel" value="', esc(v.phone), '" required></label>',
        '<label><span>', t('emailPlaceholder', 'البريد الإلكتروني (اختياري)', 'Email (optional)'), '</span><input type="email" name="email" autocomplete="email" value="', esc(v.email), '"></label>',
        '<label><span>', t('addressPlaceholder', 'العنوان بالتفصيل (المدينة/المنطقة/الشارع)', 'Full address (city / area / street)'), '</span><textarea name="address" rows="2" required>', esc(v.address), '</textarea></label>',
        '<div class="stk-pay"><label><input type="radio" name="pay" value="cod"', v.pay === 'cod' ? ' checked' : '', '> ', t('cashOnDelivery', 'الدفع عند الاستلام', 'Cash on delivery'), '</label>',
        '<label><input type="radio" name="pay" value="wallet"', v.pay === 'wallet' ? ' checked' : '', '> ', t('walletPay', 'إرسال الطلب على واتساب (تأكيد ودفع بالمحفظة أو إنستاباي)', 'Send order on WhatsApp (wallet / InstaPay)'), '</label></div>',
        '<div class="stk-coupon"><input type="text" name="coupon" value="', esc(v.coupon), '" placeholder="', t('couponPlaceholder', 'كود الخصم (اختياري)', 'Discount code (optional)'), '"><button type="button" data-apply>', t('apply', 'تطبيق', 'Apply'), '</button></div>',
        '<small class="stk-coupon-msg', v.msgClass ? ' ' + v.msgClass : '', '" data-coupon-msg>', esc(v.msg), '</small>',
        '<textarea name="note" rows="2" placeholder="', t('notePlaceholder', 'ملاحظات (اختياري)', 'Notes (optional)'), '">', esc(v.note), '</textarea>',
        '<button type="submit" class="btn btn-primary">', t('confirmOrder', 'تأكيد الطلب', 'Place order'), '</button>',
        '<p class="stk-checkout-total" data-live-total>', v.liveTotal || (total.toFixed(2) + ' ' + esc(currency)), '</p>',
        '</form>'
      ].join('');

      const form = host.querySelector('form');
      const msg = form.querySelector('[data-coupon-msg]');
      const liveTotal = form.querySelector('[data-live-total]');
      const couponInput = form.querySelector('[name="coupon"]');
      let appliedCoupon = v.appliedCoupon || '';

      function setCouponView(next){
        // النموذج ده ممكن يكون اتشال من الـDOM (إعادة رسم/إغلاق): الرد متقادم
        if (!msg.isConnected) return;
        appliedCoupon = next.applied || '';
        checkoutState.appliedCoupon = appliedCoupon;
        checkoutState.liveTotal = appliedCoupon ? (next.total || '') : '';
        checkoutState.msg = next.message || '';
        checkoutState.msgClass = next.cls || '';
        msg.className = 'stk-coupon-msg' + (next.cls ? ' ' + next.cls : '');
        msg.textContent = next.message || '';
        liveTotal.textContent = appliedCoupon && next.total ? next.total : (total.toFixed(2) + ' ' + currency);
      }
      function clearCoupon(message, cls){
        checkoutState.couponSignature = '';
        setCouponView({ applied: '', total: '', message: message || '', cls: cls || '' });
      }

      form.querySelectorAll('[name]').forEach(field => {
        const evt = field.tagName === 'SELECT' || field.type === 'radio' ? 'change' : 'input';
        field.addEventListener(evt, () => {
          checkoutState.touched = true;
          if (field.type === 'radio'){ if (field.checked) checkoutState[field.name] = field.value; }
          else checkoutState[field.name] = field.value;
        });
      });

      // تعديل الكود يدويًا بعد التطبيق يلغي الخصم المعروض فورًا (ويُلغي أي رد متأخر)
      couponInput.addEventListener('input', () => {
        checkoutState.coupon = couponInput.value;
        // أي تعديل يدوي يلغي أي طلب كوبون ما زال في الطريق (رد متأخر لا يكتب فوق الحالة)
        couponRequestToken += 1;
        const differs = appliedCoupon && couponInput.value.trim().toUpperCase() !== String(appliedCoupon).trim().toUpperCase();
        if (differs || checkoutState.msgClass === 'is-error'){
          clearCoupon('', '');
        }
      });

      form.querySelector('[data-apply]').addEventListener('click', async () => {
        const code = (couponInput.value || '').trim();
        const current = cartItems();
        const seq = ++couponRequestToken;
        checkoutState.coupon = code;
        if (!code){
          clearCoupon('', '');
          return;
        }
        try {
          const res = await fetch('/api/coupons/' + store._id + '/validate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, items: current.map(x => ({ productId: x.p._id, quantity: x.qty })) })
          });
          const data = await res.json().catch(() => ({}));
          if (seq !== couponRequestToken || !msg.isConnected) return;
          if (!res.ok){
            clearCoupon(data.message || t('invalidCoupon', 'كود الخصم غير صحيح', 'Invalid discount code'), 'is-error');
            return;
          }
          checkoutState.couponSignature = cartSignature(current);
          const appliedText = t('couponApplied', 'تم تطبيق الكود: خصم ' + Number(data.discount).toFixed(2) + ' ' + currency, 'Code applied: ' + Number(data.discount).toFixed(2) + ' ' + currency + ' off', { amount: Number(data.discount).toFixed(2), currency });
          setCouponView({ applied: data.code, total: Number(data.total).toFixed(2) + ' ' + currency, message: appliedText, cls: 'is-ok' });
        } catch(_) {
          if (seq !== couponRequestToken || !msg.isConnected) return;
          clearCoupon(t('couponError', 'تعذر التحقق من الكود، حاول مرة أخرى', 'Could not check the code, try again'), 'is-error');
        }
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = form.querySelector('[type="submit"]');
        const name = (form.querySelector('[name="name"]').value || '').trim();
        const phone = (form.querySelector('[name="phone"]').value || '').trim();
        const email = (form.querySelector('[name="email"]').value || '').trim();
        const address = (form.querySelector('[name="address"]').value || '').trim();
        const note = (form.querySelector('[name="note"]').value || '').trim();
        const pay = (form.querySelector('input[name="pay"]:checked') || {}).value || 'cod';
        const current = cartItems();
        if (!current.length){ renderCart(); return; }
        if (!name || !phone){ toast(t('namePhoneRequired', 'يرجى إدخال الاسم ورقم الموبايل', 'Enter your name and mobile number')); return; }
        if (!address || address.length < 8){ toast(t('addressRequired', 'يرجى كتابة العنوان بالتفصيل (المدينة/المنطقة/الشارع/المعلم القريب)', 'Enter your full address (city / area / street / landmark)')); return; }

        const payload = {
          products: current.map(x => ({ productId: x.p._id, quantity: x.qty, selectedOptions: x.selectedOptions || [] })),
          paymentMethod: pay === 'cod' ? 'cash_on_delivery' : 'whatsapp_confirmation',
          customerName: name, customerWhatsapp: phone, customerEmail: email,
          customerAddress: address, customerNote: note
        };
        if (appliedCoupon) payload.couponCode = appliedCoupon;

        submitBtn.disabled = true;
        const idemStorageKey = 'zainbot:idem:' + store._id;
        let idemKey = '';
        try { idemKey = localStorage.getItem(idemStorageKey) || ''; } catch(_){}
        if (!idemKey){
          idemKey = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
          try { localStorage.setItem(idemStorageKey, idemKey); } catch(_){}
        }
        try {
          const res = await fetch('/api/orders/' + store._id + '/orders', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
            body: JSON.stringify(payload)
          });
          if (res.status === 409){
            try { localStorage.removeItem(idemStorageKey); } catch(_){}
            submitBtn.disabled = false;
            toast(t('orderConflict', 'حصل تضارب في الطلب، راجع السلة وحاول مرة أخرى', 'Order conflict, review your cart and try again'));
            return;
          }
          if (res.status === 400 && appliedCoupon){
            const err = await res.json().catch(() => ({}));
            if (err && /^COUPON_/.test(err.code || '')){
              submitBtn.disabled = false;
              toast(err.message || t('invalidCoupon', 'كود الخصم غير صحيح', 'Invalid discount code'));
              return;
            }
          }
          if (!res.ok) throw new Error('failed');
          const order = await res.json();
          try { localStorage.removeItem(idemStorageKey); } catch(_){}
          saveCustomerCache({ name, phone, email, address });
          checkoutState.touched = false;
          checkoutState.coupon = ''; checkoutState.appliedCoupon = ''; checkoutState.msg = ''; checkoutState.msgClass = ''; checkoutState.liveTotal = ''; checkoutState.note = '';
          writeCart({});
          updateCartBadge();
          const listEl = activeCart && activeCart.backdrop.querySelector('[data-cart-list]');
          const totalEl = activeCart && activeCart.backdrop.querySelector('[data-cart-total]');
          if (listEl) listEl.innerHTML = '<p class="stk-cart-done" role="status">' + t('orderSuccess', 'تم تسجيل الطلب بنجاح، سنقوم بالتواصل معك قريبًا', 'Order placed. We will contact you shortly') + '</p>';
          if (totalEl) totalEl.textContent = '0.00 ' + currency;
          host.innerHTML = '';
          if (pay !== 'cod' && store.whatsapp){
            try {
              const wa = String(store.whatsapp).replace(/\D+/g, '');
              const lines = current.map(x => {
                const price = (x.p.hasOffer && x.p.discountedPrice) ? x.p.discountedPrice : x.p.price;
                const optTxt = x.selectedOptions.length ? ' (' + x.selectedOptions.map(o => o.value).join(' / ') + ')' : '';
                return '- ' + x.p.productName + optTxt + ' × ' + x.qty + ' = ' + price + ' ' + (x.p.currency || '');
              });
              const sum = current.reduce((s, x) => s + lineTotal(x.p, x.qty), 0);
              const cur = current[0] ? (current[0].p.currency || '') : '';
              const totalText = Number(order && order.totalPrice != null ? order.totalPrice : sum).toFixed(2);
              const body = 'مرحبا، أتممت طلب عبر الموقع\nرقم الطلب: ' + order._id + '\nالاسم: ' + name + '\nالهاتف: ' + phone + '\n\nالمنتجات:\n' + lines.join('\n') + '\n\nالإجمالي: ' + totalText + ' ' + cur + (note ? '\nملاحظات: ' + note : '');
              if (wa) window.open('https://wa.me/' + wa + '?text=' + encodeURIComponent(body), '_blank');
            } catch(_){}
          }
        } catch(err) {
          submitBtn.disabled = false;
          toast(t('orderError', 'تعذر إكمال الطلب، حاول مرة أخرى', 'Could not complete the order, try again'));
        }
      });
    }

    // ---------- بحث/فلترة/مفضلة ----------
    function currentList(){
      let list = (Array.isArray(products) ? products : []).slice();
      const favs = readFavs();
      if (state.showFavs) list = list.filter(p => favs.has(String(p._id)));
      if (state.query){
        const q = state.query.toLowerCase();
        list = list.filter(p => String(p.productName || '').toLowerCase().includes(q) || String(p.description || '').toLowerCase().includes(q));
      }
      if (state.category && state.category !== 'all'){
        const cid = String(state.category);
        list = list.filter(p => {
          const c = p.category;
          if (!c) return false;
          if (typeof c === 'object') return String(c._id || '') === cid;
          return String(c) === cid;
        });
      }
      return list;
    }

    function apply(){
      const grid = gridEl();
      if (!grid) return;
      const all = currentList();
      const list = typeof config.gridSource === 'function' ? config.gridSource(all, state) : all;
      const page = Math.max(1, state.page || 1);
      const paged = list.slice(0, page * PAGE_SIZE);
      grid.innerHTML = paged.length
        ? paged.map(p => card(p)).join('')
        : '<p class="stk-empty" role="status">' + esc(config.emptyText ? config.emptyText() : t('noMatchingProducts', 'لا توجد منتجات مطابقة', 'No matching products')) + '</p>';
      const titleNode = titleEl();
      if (titleNode){
        let title = t('allProducts', 'كل المنتجات', 'All products');
        if (state.showFavs) title = t('favorites', 'المفضلة', 'Favorites');
        else if (state.category && state.category !== 'all'){
          const cat = (Array.isArray(categories) ? categories : []).find(c => String(c._id) === String(state.category));
          if (cat && cat.name) title = esc(cat.name);
        }
        titleNode.textContent = title;
      }
      const more = container.querySelector('[data-load-more]');
      if (more) more.hidden = list.length <= paged.length;
      container.querySelectorAll('[data-cid]').forEach(btn => {
        const active = String(btn.getAttribute('data-cid')) === String(state.showFavs ? '__favs' : state.category);
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      if (typeof config.onState === 'function') config.onState(state, list);
    }

    function decorate(root){
      root.addEventListener('click', e => {
        const favBtn = e.target.closest('[data-fav]');
        if (favBtn){
          e.preventDefault(); e.stopPropagation();
          const id = favBtn.getAttribute('data-fav');
          const active = toggleFavorite(id);
          favBtn.classList.toggle('is-active', active);
          favBtn.setAttribute('aria-pressed', String(active));
          const icon = favBtn.querySelector('i');
          if (icon) icon.className = active ? 'fa-solid fa-heart' : 'fa-regular fa-heart';
          if (state.showFavs) apply();
          return;
        }
        const viewBtn = e.target.closest('[data-view]');
        if (viewBtn){
          e.preventDefault();
          const id = viewBtn.getAttribute('data-view');
          const p = (Array.isArray(products) ? products : []).find(x => String(x._id) === String(id));
          if (p){
            const opener = viewBtn;
            if (showProduct(p, { opener })){
              const url = new URL(location.href);
              url.searchParams.set('product', p._id);
              detailPushed = true;
              history.pushState({ product: p._id }, '', url.pathname + url.search + url.hash);
            }
          }
          return;
        }
        const addBtn = e.target.closest('[data-add]');
        if (addBtn){
          e.preventDefault();
          const id = addBtn.getAttribute('data-add');
          const p = (Array.isArray(products) ? products : []).find(x => String(x._id) === String(id));
          if (!p) return;
          const groups = normalizeOptions(p.optionsEnabled ? p.optionGroups : []);
          if (groups.length){ showProduct(p, { opener: addBtn, forceOptions: true }); return; }
          if (addToCart(p, 1)){
            const label = addBtn.innerHTML;
            addBtn.textContent = t('addedToCart', 'تمت الإضافة', 'Added');
            setTimeout(() => { addBtn.innerHTML = label; }, 1400);
            updateCartBadge();
          }
          return;
        }
        const shareBtn = e.target.closest('[data-share]');
        if (shareBtn){
          e.preventDefault();
          const id = shareBtn.getAttribute('data-share');
          const p = (Array.isArray(products) ? products : []).find(x => String(x._id) === String(id));
          if (p) shareProduct(p);
          return;
        }
        const cidBtn = e.target.closest('[data-cid]');
        if (cidBtn){
          e.preventDefault();
          state.category = cidBtn.getAttribute('data-cid');
          state.showFavs = false;
          state.page = 1;
          apply();
          return;
        }
        if (e.target.closest('[data-open-cart]')){ e.preventDefault(); openCart(); return; }
        const favsBtn = e.target.closest('[data-toggle-favs]');
        if (favsBtn){
          e.preventDefault();
          state.showFavs = !state.showFavs;
          state.page = 1;
          favsBtn.setAttribute('aria-pressed', String(state.showFavs));
          favsBtn.classList.toggle('is-active', state.showFavs);
          apply();
          return;
        }
        if (e.target.closest('[data-load-more]')){ e.preventDefault(); state.page += 1; apply(); return; }
      });

      root.querySelectorAll('[data-search]').forEach(input => {
        input.addEventListener('input', () => { state.query = input.value.trim(); state.page = 1; apply(); });
      });
    }

    function mountSupport(){
      const support = admin.supportWidget;
      if (!support || !support.enabled || !support.chatLink) return;
      if (document.querySelector('.stk-support')) return;
      const link = document.createElement('a');
      link.className = 'stk-support';
      link.href = String(support.chatLink);
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', t('contactUs', 'اتصل بنا', 'Contact us'));
      link.innerHTML = '<i class="fa-solid fa-comments" aria-hidden="true"></i>';
      document.body.appendChild(link);
    }

    const state = { query: '', category: 'all', showFavs: false, page: 1 };

    return {
      t, esc, img, store, admin, enableCart, products, categories, container, state,
      addToCart, updateCartBadge, toggleFavorite, isFavorite, readFavs, readCart,
      productHref, shareProduct, showProduct, closeDetail, openCart, closeCart,
      apply, decorate, mountSupport, currentList, normalizeOptions, toast, config
    };
  }

  window.StorefrontTemplateKit = { create };
})();
