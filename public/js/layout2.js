(function(){
  window.StoreLandingTemplates = window.StoreLandingTemplates || {};
  const id = 'layout2';
  const S = window.StorefrontSafe;
  // A6 reads the gated audience language at call time. Stale/missing locale
  // modules preserve the original Arabic copy rather than producing blanks.
  function uiText(key, fallback, values = {}){
    try {
      const lang = document.documentElement?.lang === 'en' ? 'en' : 'ar';
      const api = window.StorefrontLocale;
      if (api && typeof api.create === 'function') {
        const text = api.create(lang).t(key,values);
        if (typeof text === 'string') return text;
      }
    } catch (_) { /* Original copy remains usable under mixed caches. */ }
    return fallback;
  }
  function uiHtml(key, fallback, values = {}){
    return S.esc(uiText(key, fallback, values));
  }
  function productHref(id){
    try {
      const api = window.StorefrontLocale;
      let url;
      if (api && typeof api.productUrl === 'function') {
        try { url = new URL(api.productUrl(location.href,id)); }
        catch (_) { /* Fall through to URL-preserving mixed-cache path. */ }
      }
      if (!url) {
        url = new URL(location.href);
        url.searchParams.set('product',String(id));
      }
      return S.esc(url.search + url.hash);
    } catch (_) {
      return '?product=' + S.esc(encodeURIComponent(String(id)));
    }
  }
  // مرجع المتجر عشان السلة واللينكات
  let STORE_REF = null;
  // حالة الواجهة (بحث/مفضلة)
  const UI_STATE = { showFavs: false, query: '', currentCategory: 'all', page: 1 }; // إضافة currentCategory للفلترة حسب القسم + صفحة التحميل التدريجي
  const PAGE_SIZE = 40;
  // مجموعة لتحديد الأكثر مبيعاً
  let BESTSELLER_IDS = new Set();

  // نظام سلة بسيط باستخدام localStorage
  function cartKey(){ return STORE_REF? `zain_cart_${STORE_REF._id}` : 'zain_cart'; }
  function readCart(){
    try { return JSON.parse(localStorage.getItem(cartKey())||'{}'); } catch{ return {}; }
  }
  function writeCart(c){ localStorage.setItem(cartKey(), JSON.stringify(c)); }
  function cartCount(){ const c = readCart(); return Object.values(c).reduce((s,n)=> s + (Number(n)||0), 0); }
  function updateCartBadge(){
    const el = document.querySelector('.header-classic .icon.cart .badge');
    if (!el) return;
    const n = cartCount();
    el.textContent = n>99?'99+':String(n||0);
    el.style.display = n? 'inline-block' : 'none';
    // تحديث بادج الفاب
    const fab = document.querySelector('.fab-cart .badge');
    if (fab){ fab.textContent = n>99?'99+':String(n||0); fab.style.display = n? 'inline-block' : 'none'; }
  }
  function addToCart(p, qty=1, selectedOptions=null){
    if (!STORE_REF?.adminConfig?.enableCart) return; // لو السلة مقفولة
    if (p?.stockTracked === false) { alert(S.inventoryNotice()); return; }
    const stock = Number(p?.stock ?? 0);
    if (stock <= 0){
      alert(uiText('productHidden','المنتج غير متوفر حالياً وتم إخفاؤه من المتجر مؤقتًا'));
      return;
    }
    const c = readCart();
    const pid = String(p._id);
    let key = pid;
    if (selectedOptions && Array.isArray(selectedOptions) && selectedOptions.length){
      try { key = `${pid}::${encodeURIComponent(JSON.stringify(selectedOptions))}`; } catch(_){ key = pid; }
    }
    const cur = Number(c[key])||0;
    const wanted = cur + Number(qty||1);
    if (wanted > stock){
      c[key] = stock;
      writeCart(c);
      updateCartBadge();
      alert(uiText('maxQuantity', `أقصى كمية متاحة حالياً: ${stock}`, {count:stock}));
      return;
    }
    c[key] = wanted;
    writeCart(c);
    updateCartBadge();
  }

  // المفضلة باستخدام localStorage
  function favKey(){ return STORE_REF? `zain_wishlist_${STORE_REF._id}` : 'zain_wishlist'; }
  function readFavs(){
    try { const arr = JSON.parse(localStorage.getItem(favKey())||'[]'); return new Set((Array.isArray(arr)?arr:[]).map(String)); } catch{ return new Set(); }
  }
  function writeFavs(set){ try { localStorage.setItem(favKey(), JSON.stringify(Array.from(set||[]))); } catch{} }
  function isFavorite(id){ return readFavs().has(String(id)); }
  function toggleFavorite(id){
    const s = readFavs(); const key = String(id);
    if (s.has(key)) s.delete(key); else s.add(key);
    writeFavs(s); updateFavBadge();
    // حدث بسيط لتحديث قلوب البطاقات
    document.querySelectorAll(`.product-card [data-fav="${key}"]`).forEach(btn=>{
      const i = btn.querySelector('i');
      if (s.has(key)){ btn.classList.add('active'); i.className = 'fa-solid fa-heart'; }
      else { btn.classList.remove('active'); i.className = 'fa-regular fa-heart'; }
    });
    return s.has(key);
  }
  function updateFavBadge(){
    const el = document.querySelector('.header-classic .icon.favs .badge');
    if (!el) return; const n = readFavs().size; el.textContent = n>99?'99+':String(n||0); el.style.display = n? 'inline-block' : 'none';
  }

  // مشاركة المنتج
  function shareProduct(p){
    const url = new URL(location.href);
    url.searchParams.set('product', p._id);
    const shareData = { title: p.productName, text: p.description||p.productName, url: url.toString() };
    if (navigator.share){ navigator.share(shareData).catch(()=>{}); }
    else {
      navigator.clipboard?.writeText(shareData.url).then(()=>{
        try { const t = document.createElement('div'); t.textContent = uiText('productLinkCopied','تم نسخ رابط المنتج'); t.style.position='fixed'; t.style.insetInlineStart='50%'; t.style.insetBlockStart='20px'; t.style.transform='translateX(-50%)'; t.style.background='rgba(0,0,0,.8)'; t.style.color='#fff'; t.style.padding='8px 12px'; t.style.borderRadius='8px'; t.style.zIndex='1000'; document.body.appendChild(t); setTimeout(()=>t.remove(),1200); } catch{}
      });
    }
  }

  // واجهة السلة: فاب + درج
  function mountCartFab(){
    if (!STORE_REF?.adminConfig?.enableCart) return;
    if (document.querySelector('.fab-cart')) return;
    const fab = document.createElement('button');
    fab.className = 'fab fab-cart';
    fab.type = 'button';
    fab.setAttribute('aria-label', uiText('cart','السلة'));
    fab.innerHTML = `<i class="fa-solid fa-cart-shopping"></i><span class="badge" style="display:none">0</span>`;
    fab.addEventListener('click', openCartDrawer);
    document.body.appendChild(fab);
    updateCartBadge();
  }

  function renderCartList(container){
    const cart = readCart();
    const ids = Object.keys(cart);
    const items = ids.map(id => {
      const [pid, optStr] = String(id).split('::');
      let selectedOptions = [];
      if (optStr){ try { selectedOptions = JSON.parse(decodeURIComponent(optStr)); } catch(_){} }
      const p = (window.__ALL_PRODUCTS__||[]).find(x=>String(x._id)===String(pid));
      return { id, pid, qty: Number(cart[id])||0, p, selectedOptions };
    }).filter(x=>x.p);
    if (items.length===0){
      container.innerHTML = `<div style="text-align:center;color:#6b7280;padding:24px;">${uiHtml('cartEmpty','السلة فارغة')}</div>`;
      return { items: [], total: 0, currency: '' };
    }
    let total = 0; let currency = items[0].p.currency || '';
    container.innerHTML = items.map(({p, qty, selectedOptions, id})=>{
      const price = (p.hasOffer && p.discountedPrice) ? p.discountedPrice : p.price;
      total += Number(price||0) * qty;
      const opts = Array.isArray(selectedOptions) && selectedOptions.length
        ? `<div style="color:#6b7280;font-size:12px;margin-top:2px;">${selectedOptions.map(o=>`${S.esc(o.name)}: ${S.esc(o.value)}`).join(uiText('optionSeparator',' ، '))}</div>`
        : '';
      return `
        <div class="cart-item" data-key="${S.esc(id)}" data-id="${S.esc(p._id)}">
          <img src="${S.img(p.imageUrl,'/icons/icon-512.png')}" alt="${S.esc(p.productName)}" loading="lazy" decoding="async">
          <div>
            <div style="font-weight:700;">${S.esc(p.productName)}</div>
            ${opts}
            <div style="color:var(--primary-color);font-weight:800;">${S.esc(price)} <small>${S.esc(p.currency||'')}</small></div>
          </div>
          <div class="qty">
            <button data-act="dec">-</button>
            <span class="q">${S.esc(qty)}</span>
            <button data-act="inc">+</button>
            <button data-act="rm" title="${uiHtml('remove','إزالة')}" style="margin-inline-start:8px">✕</button>
          </div>
        </div>`;
    }).join('');
    return { items, total, currency };
  }

  let closeActiveCartDrawer = null;
  function openCartDrawer(event){
    if (!STORE_REF?.adminConfig?.enableCart) return;
    if (document.querySelector('.cart-drawer-backdrop')) return;
    const requestedOpener = event?.currentTarget || document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'cart-drawer-backdrop';
  backdrop.innerHTML = `<aside class="cart-drawer" role="dialog" aria-labelledby="storefront-cart-dialog-title"><header><span id="storefront-cart-dialog-title">${uiHtml('shoppingCart','سلة المشتريات')}</span><button type="button" class="btn btn-outline" data-close>${uiHtml('close','إغلاق')}</button></header><div class="cart-list"></div><div class="cart-footer"><div class="cart-total"><span>${uiHtml('total','الإجمالي')}</span><strong class="t">0</strong></div><div class="checkout-area"></div></div></aside>`;
    document.body.appendChild(backdrop);

    const listEl = backdrop.querySelector('.cart-list');
    const totalEl = backdrop.querySelector('.cart-total .t');
    const checkoutEl = backdrop.querySelector('.checkout-area');

    function loadCustomerCache(){
      try { return JSON.parse(localStorage.getItem(`zain_customer_${STORE_REF._id}`)||'{}'); } catch { return {}; }
    }
    function saveCustomerCache(obj){ try { localStorage.setItem(`zain_customer_${STORE_REF._id}`, JSON.stringify(obj||{})); } catch{} }

    // ضبط السلة حسب المخزون الحالي (حذف العناصر صفر مخزون وتقليل الكميات الزائدة)
    function normalizeCart(){
      try {
        const c = readCart();
        let changed = false;
        for (const id of Object.keys(c)){
          const [pid] = String(id).split('::');
          const p = (window.__ALL_PRODUCTS__||[]).find(x=> String(x._id)===String(pid));
          if (!p) continue;
          const stock = Number(p.stock ?? 0);
          const q = Number(c[id])||0;
          if (stock <= 0){ delete c[id]; changed = true; continue; }
          if (q > stock){ c[id] = stock; changed = true; }
          if (c[id] <= 0){ delete c[id]; changed = true; }
        }
        if (changed){ writeCart(c); }
      } catch(_){ /* no-op */ }
    }

    function refresh(){
      // قبل العرض اضبط السلة على المخزون
      normalizeCart();
      const { items, total, currency } = renderCartList(listEl);
      totalEl.textContent = `${total.toFixed(2)} ${currency}`;
      if (items.length===0){ checkoutEl.innerHTML = ''; return; }
      const cached = loadCustomerCache();
      checkoutEl.innerHTML = `
        <div id="coInit" class="checkout-form">
          <button class="btn btn-primary" id="coStart">${uiHtml('continueOrder','إكمال الطلب')}</button>
        </div>
        <div id="coPhonePanel" class="checkout-form hidden">
          <input type="tel" id="coPhone" placeholder="${uiHtml('phonePlaceholder','رقم الموبايل للتواصل')}" required>
          <button class="btn btn-primary" id="coPhoneConfirm">${uiHtml('continue','متابعة')}</button>
        </div>
        <div id="coStep2" class="checkout-form hidden">
          <input type="text" id="coName" placeholder="${uiHtml('namePlaceholder','الاسم الكامل')}" required>
          <input type="email" id="coEmail" placeholder="${uiHtml('emailPlaceholder','البريد الإلكتروني (اختياري)')}">
          <input type="text" id="coAddress" placeholder="${uiHtml('addressPlaceholder','العنوان بالتفصيل (المدينة/المنطقة/الشارع)')}" required>
          <small style="color:#6b7280;display:block;margin-top:4px;">${uiHtml('addressHelp','العنوان لازم يكون واضح عشان نوصل طلبك بسهولة')}</small>
          <div class="pay-methods" style="display:grid; gap:6px;">
            <label style="display:flex;align-items:center;gap:8px;"><input type="radio" name="pay" value="cod" checked> ${uiHtml('cashOnDelivery','الدفع عند الاستلام')}</label>
            <label style="display:flex;align-items:center;gap:8px;"><input type="radio" name="pay" value="wallet"> ${uiHtml('walletPay','إرسال الطلب على واتساب (تأكيد ودفع بالمحفظة أو إنستاباي)')}</label>
          </div>
          <div class="coupon-row" style="display:flex;gap:6px;margin-top:6px;"><input type="text" id="coCoupon" placeholder="${uiHtml('couponPlaceholder','كود الخصم (اختياري)')}" style="flex:1;text-transform:uppercase;"><button type="button" class="btn btn-outline" id="coApply">${uiHtml('apply','تطبيق')}</button></div><small id="coCouponMsg" style="display:block;min-height:16px;margin-top:2px;"></small>
          <textarea id="coNote" rows="2" placeholder="${uiHtml('notePlaceholder','ملاحظات (اختياري)')}"></textarea>
          <button class="btn btn-primary" id="coSubmit">${uiHtml('confirmOrder','تأكيد الطلب')}</button>
        </div>`;
      // تعبئة من الكاش لو موجود
      if (cached.phone){ checkoutEl.querySelector('#coPhone').value = cached.phone; }
      if (cached.name){ checkoutEl.querySelector('#coName').value = cached.name; }
      if (cached.email){ checkoutEl.querySelector('#coEmail').value = cached.email; }
      if (cached.address){ checkoutEl.querySelector('#coAddress').value = cached.address; }

      const init = checkoutEl.querySelector('#coInit');
      const phonePanel = checkoutEl.querySelector('#coPhonePanel');
      const step2 = checkoutEl.querySelector('#coStep2');
      let appliedCoupon = '';
      const couponMsg = checkoutEl.querySelector('#coCouponMsg');
      checkoutEl.querySelector('#coApply').onclick = async ()=>{
        const code = checkoutEl.querySelector('#coCoupon').value.trim();
        if (!code){ appliedCoupon=''; couponMsg.textContent=''; totalEl.textContent = `${total.toFixed(2)} ${currency}`; return; }
        try {
          const r = await fetch(`/api/coupons/${STORE_REF._id}/validate`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ code, items: items.map(x=>({ productId: x.p._id, quantity: x.qty })) }) });
          const j = await r.json().catch(()=>({}));
          if (!r.ok){ appliedCoupon=''; couponMsg.style.color='#dc2626'; couponMsg.textContent = j.message || uiText('invalidCoupon','كود الخصم غير صحيح'); totalEl.textContent = `${total.toFixed(2)} ${currency}`; return; }
          appliedCoupon = j.code;
          couponMsg.style.color='#059669';
          couponMsg.textContent = uiText('couponApplied', `تم تطبيق الكود: خصم ${Number(j.discount).toFixed(2)} ${currency}`, {amount:Number(j.discount).toFixed(2),currency});
          totalEl.textContent = `${Number(j.total).toFixed(2)} ${currency}`;
        } catch(_){ couponMsg.style.color='#dc2626'; couponMsg.textContent=uiText('couponError','تعذر التحقق من الكود، حاول مرة أخرى'); }
      };

      checkoutEl.querySelector('#coStart').onclick = ()=>{
        init.classList.add('hidden');
        phonePanel.classList.remove('hidden');
        checkoutEl.querySelector('#coPhone').focus();
      };

      checkoutEl.querySelector('#coPhoneConfirm').onclick = async ()=>{
        const phoneInput = checkoutEl.querySelector('#coPhone');
        const phone = phoneInput.value.trim();
        const digits = phone.replace(/\D+/g,'');
        if (!digits || digits.length < 6){ alert(uiText('invalidPhone','أدخل رقم موبايل صالح')); phoneInput.focus(); return; }
        // لا يوجد جلب عام لبيانات العميل: الخصوصية أولاً — الإدخال اليدوي فقط
        // (الحقول تُملأ من كاش الجهاز نفسه إن وُجد، وليس من سجلات المتجر)
        // نعرض النموذج الكامل
        phonePanel.classList.add('hidden');
        step2.classList.remove('hidden');
        checkoutEl.querySelector('#coName').focus();
      };

      checkoutEl.querySelector('#coSubmit').onclick = async ()=>{
        const phone = checkoutEl.querySelector('#coPhone').value.trim();
        const name = checkoutEl.querySelector('#coName').value.trim();
        const email = checkoutEl.querySelector('#coEmail').value.trim();
  const addr = checkoutEl.querySelector('#coAddress').value.trim();
        const note = checkoutEl.querySelector('#coNote').value.trim();
        const payVal = (checkoutEl.querySelector('input[name="pay"]:checked')?.value)||'cod';
  if (!name || !phone){ alert(uiText('namePhoneRequired','يرجى إدخال الاسم ورقم الموبايل')); return; }
  if (!addr || addr.length < 8){ alert(uiText('addressRequired','يرجى كتابة العنوان بالتفصيل (المدينة/المنطقة/الشارع/المعلم القريب)')); return; }
        const payload = {
          products: items.map(x=>({ productId: x.p._id, quantity: x.qty, selectedOptions: x.selectedOptions||[] })),
          paymentMethod: payVal==='cod' ? 'cash_on_delivery' : 'whatsapp_confirmation',
          customerName: name,
          customerWhatsapp: phone,
          customerEmail: email,
          customerAddress: addr,
          customerNote: note,
          ...(appliedCoupon ? { couponCode: appliedCoupon } : {})
        };
        checkoutEl.querySelector('#coSubmit').disabled = true;
        try {
          // مفتاح عدم تكرار: يُنشأ لكل محاولة طلب ويُعاد إرساله عند أي
          // إعادة محاولة (انقطاع شبكة/تكرار الضغط) فيعيد السيرفر الطلب
          // الأصلي بدل إنشاء طلب مكرر. يُمسح بعد النجاح أو عند تضارب 409.
          const idemStorageKey = `zainbot:idem:${STORE_REF._id}`;
          let idemKey = '';
          try { idemKey = localStorage.getItem(idemStorageKey) || ''; } catch(_){}
          if (!idemKey){
            idemKey = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            try { localStorage.setItem(idemStorageKey, idemKey); } catch(_){}
          }
          const r = await fetch(`/api/orders/${STORE_REF._id}/orders`, { method:'POST', headers:{ 'Content-Type':'application/json', 'Idempotency-Key': idemKey }, body: JSON.stringify(payload) });
          if (r.status === 409){
            try { localStorage.removeItem(idemStorageKey); } catch(_){}
            alert(uiText('orderConflict','حصل تضارب في الطلب، راجع السلة وحاول مرة أخرى'));
            checkoutEl.querySelector('#coSubmit').disabled = false;
            return;
          }
          if (r.status === 400 && appliedCoupon){
            const ej = await r.clone().json().catch(()=>({}));
            if (ej && /^COUPON_/.test(ej.code||'')){ alert(ej.message || uiText('invalidCoupon','كود الخصم غير صحيح')); checkoutEl.querySelector('#coSubmit').disabled = false; return; }
          }
          if (!r.ok) throw new Error('failed');
          const order = await r.json();
          try { localStorage.removeItem(idemStorageKey); } catch(_){}
          saveCustomerCache({ name, phone, email, address: addr });
          writeCart({});
          updateCartBadge();
          listEl.innerHTML = `<div style=\"text-align:center;color:#10b981;padding:24px;\">${uiHtml('orderSuccess','تم تسجيل الطلب بنجاح، سنقوم بالتواصل معك قريبًا')}</div>`;
          totalEl.textContent = `0.00 ${currency}`;
          checkoutEl.innerHTML = '';
          // في حالة المحفظة/إنستاباي: توجيه للواتساب برسالة تفاصيل الطلب
          if (payVal !== 'cod'){
            const wa = STORE_REF?.whatsapp ? String(STORE_REF.whatsapp).replace(/\D+/g,'') : '';
            if (wa){
              try {
                const lines = items.map(x=>{
                  const price = (x.p.hasOffer && x.p.discountedPrice) ? x.p.discountedPrice : x.p.price;
                  const optTxt = (x.selectedOptions && x.selectedOptions.length)
                    ? ` (${x.selectedOptions.map(o=>o.value).join(' / ')})`
                    : '';
                  return `- ${x.p.productName}${optTxt} × ${x.qty} = ${price} ${x.p.currency||''}`;
                });
                const sum = items.reduce((s,x)=>{
                  const price = (x.p.hasOffer && x.p.discountedPrice) ? Number(x.p.discountedPrice) : Number(x.p.price);
                  return s + (price||0) * x.qty;
                },0);
                const cur = items[0]?.p?.currency || '';
                const msg = `مرحبا، أتممت طلب عبر الموقع\nرقم الطلب: ${order._id}\nالاسم: ${name}\nالهاتف: ${phone}\n\nالمنتجات:\n${lines.join('\n')}\n\nالإجمالي: ${Number(order && order.totalPrice != null ? order.totalPrice : sum).toFixed(2)} ${cur}${order && order.discountAmount ? ` (بعد خصم ${Number(order.discountAmount).toFixed(2)})` : ''}\nطريقة الدفع: المحفظة/إنستاباي\n${note?`\nملاحظات: ${note}`:''}`;
                const url = `https://wa.me/${wa}?text=${encodeURIComponent(msg)}`;
                window.open(url, '_blank');
              } catch(_){ /* ignore */ }
            }
          }
        } catch(e){
          alert(uiText('orderError','تعذر إكمال الطلب، حاول مرة أخرى'));
          checkoutEl.querySelector('#coSubmit').disabled = false;
        }
      };
    }

    refresh();

    const dialog = backdrop.querySelector('.cart-drawer');
    const closeButton = backdrop.querySelector('[data-close]');
    const a11y = window.ZainBotA11y;
    const focusApi = a11y && typeof a11y.openDialog === 'function' &&
      typeof a11y.closeDialog === 'function' ? a11y : null;
    let closed = false;
    const resolveFallbackFocus = () => {
      const control = Array.from(document.querySelectorAll('.icons .cart, .fab-cart, .go-cart'))
        .find(el => el.isConnected && !el.disabled && el.getClientRects().length);
      if (control) return control;
      const storeApp = document.getElementById('store-app');
      if (storeApp && !storeApp.hasAttribute('tabindex')) storeApp.setAttribute('tabindex', '-1');
      return storeApp;
    };
    const finishClose = () => {
      if (closed) return;
      closed = true;
      if (closeActiveCartDrawer === closeDrawer) closeActiveCartDrawer = null;
      backdrop.remove();
    };
    const closeDrawer = () => {
      if (closed) return;
      if (focusApi) {
        try { focusApi.closeDialog(dialog); } finally { finishClose(); }
      } else {
        finishClose();
        const target = requestedOpener?.isConnected ? requestedOpener : resolveFallbackFocus();
        target?.focus?.();
      }
    };
    closeActiveCartDrawer = closeDrawer;
    backdrop.addEventListener('click', (e)=>{ if (e.target === backdrop) closeDrawer(); });
    closeButton.addEventListener('click', closeDrawer);
    if (focusApi) {
      dialog.setAttribute('aria-modal', 'true');
      try {
        focusApi.openDialog(dialog, {
          initialFocus: closeButton,
          opener: requestedOpener,
          fallbackFocus: resolveFallbackFocus,
          background: Array.from(document.body.children).filter(el => el !== backdrop),
          onClose: finishClose
        });
      } catch (_) {
        // Unwind a partially registered modal before removing its backdrop.
        closeDrawer();
        return;
      }
    }

    listEl.addEventListener('click', (e)=>{
      const btn = e.target.closest('button'); if (!btn) return;
      const itemEl = btn.closest('.cart-item'); const key = itemEl?.getAttribute('data-key');
      if (!key) return;
      const cart = readCart();
      const act = btn.getAttribute('data-act');
      if (act==='inc'){
        const [pid] = String(key).split('::');
        const p = (window.__ALL_PRODUCTS__||[]).find(x=> String(x._id)===String(pid));
        const stock = Number(p?.stock ?? Infinity);
        const next = (Number(cart[key])||0) + 1;
        if (next > stock){ alert(uiText('maxQuantity', `أقصى كمية متاحة حالياً: ${isFinite(stock)?stock:0}`, {count:isFinite(stock)?stock:0})); return; }
        cart[key] = next;
      }
      if (act==='dec'){ cart[key] = Math.max(1, (Number(cart[key])||0) - 1); }
      if (act==='rm'){ delete cart[key]; }
      writeCart(cart); updateCartBadge(); refresh();
    });
  }

  // دالة مساعدة لبناء بطاقة منتج
  function productCard(p, enableCart){
    const price = p.hasOffer && p.discountedPrice ? p.discountedPrice : p.price;
    const priceHtml = S.priceBlock(p) + S.stockLabel(p);
    // حساب البادجات على الصورة: خصم / جديد / الأكثر مبيعاً
    const wasPrice = p.hasOffer && p.originalPrice ? Number(p.originalPrice) : null;
    const nowPrice = Number(price||0);
    const discountPercent = wasPrice ? Math.max(0, Math.round((1 - (nowPrice/Math.max(1,wasPrice))) * 100)) : null;
    const createdAt = p.createdAt ? new Date(p.createdAt) : null;
    const daysSince = createdAt ? Math.floor((Date.now() - createdAt.getTime()) / (1000*60*60*24)) : Infinity;
    const isNewProd = daysSince <= 21; // جديد خلال 21 يوم
    const isBest = BESTSELLER_IDS.has(String(p._id));
    const fav = isFavorite(p._id);
    const ribbons = `
      <div class="ribbons">
        ${discountPercent!==null?`<span class="ribbon discount"><i class=\"fa-solid fa-tags\"></i><b>${uiHtml('discount', `خصم ${discountPercent}%`, {percent:discountPercent})}</b></span>`:''}
        ${isNewProd?`<span class="ribbon new"><i class=\"fa-solid fa-star\"></i><b>${uiHtml('new','جديد')}</b></span>`:''}
        ${isBest?`<span class="ribbon bestseller"><i class=\"fa-solid fa-fire\"></i><b>${uiHtml('bestSeller','الأكثر مبيعاً')}</b></span>`:''}
      </div>`;
    return `
      <div class="product-card" aria-label="${S.esc(p.productName)}" data-pid="${S.esc(p._id)}">
        <a class="image" href="${productHref(p._id)}" data-view="${S.esc(p._id)}" aria-label="${uiHtml('quickView','عرض سريع')}">
          <img src="${S.img(p.imageUrl,'/icons/icon-512.png')}" alt="${S.esc(p.productName)}" loading="lazy" decoding="async">
          ${ribbons}
          <button class="fav-toggle ${fav?'active':''}" title="${uiHtml('favoriteAdd','أضف للمفضلة')}" aria-label="${uiHtml('favoriteAdd','أضف للمفضلة')}" data-fav="${S.esc(p._id)}"><i class="${fav?'fa-solid fa-heart':'fa-regular fa-heart'}"></i></button>
        </a>
        <div class="content">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div style="font-weight:700;">${S.esc(p.productName)}</div>
          </div>
          ${priceHtml}
          ${p.description?`<div class="desc">${S.esc(p.description)}</div>`:''}
          <div class="actions">
            ${enableCart?`<button class="btn btn-primary" data-add="${S.esc(p._id)}" ${S.outOfStock(p)?'disabled aria-disabled="true"':''}><i class=\"fa-solid fa-cart-plus\"></i> ${S.outOfStock(p)?uiHtml('outOfStock','نفد المخزون'):uiHtml('addToCart','أضف للسلة')}</button>`:''}
            <button class="icon-btn" title="${uiHtml('viewProduct','عرض المنتج')}" aria-label="${uiHtml('viewProduct','عرض المنتج')}" data-view="${S.esc(p._id)}"><i class="fa-regular fa-eye"></i></button>
            <button class="icon-btn" title="${uiHtml('share','مشاركة')}" aria-label="${uiHtml('share','مشاركة')}" data-share="${S.esc(p._id)}"><i class="fa-solid fa-share-nodes"></i></button>
          </div>
        </div>
      </div>`;
  }

  function socialIcons(social){
    const items = [
      ['facebook','fa-brands fa-facebook'],
      ['instagram','fa-brands fa-instagram'],
      ['twitter','fa-brands fa-x-twitter'],
      ['youtube','fa-brands fa-youtube'],
      ['tiktok','fa-brands fa-tiktok'],
      ['linkedin','fa-brands fa-linkedin']
    ].filter(([k])=>social?.[k]).map(([k,icon])=>`<a href="${S.url(social[k],'#')}" target="_blank" rel="noopener" aria-label="${k}"><i class="${icon}"></i></a>`).join('');
    return items ? `<div class="social">${items}</div>` : '';
  }

  function renderHeader(store){
    return `
    <header class="header-classic">
      <div class="wrap">
        <div class="brand">
          ${store.storeLogoUrl?`<img src="${S.img(store.storeLogoUrl)}" alt="${S.esc(store.storeName)}">`:''}
          <span>${S.esc(store.storeName||'')}</span>
        </div>
        <nav class="nav" aria-label="${uiHtml('nav','قائمة التنقل')}">
          <a href="#featured">${uiHtml('home','الرئيسية')}</a>
          <a href="#products">${uiHtml('products','المنتجات')}</a>
          <a href="#about">${uiHtml('contactUs','اتصل بنا')}</a>
        </nav>
        <div class="icons">
          <div class="header-search" aria-label="${uiHtml('searchShort','بحث')}">
            <i class="fa-solid fa-magnifying-glass"></i>
            <input type="search" placeholder="${uiHtml('searchPlaceholder','ابحث عن منتج...')}" aria-label="${uiHtml('searchShort','بحث')}" />
          </div>
          <button type="button" class="icon favs" title="${uiHtml('favorites','المفضلة')}" aria-label="${uiHtml('favorites','المفضلة')}" aria-pressed="${UI_STATE.showFavs}"><i class="fa-regular fa-heart" aria-hidden="true"></i><span class="badge" style="display:none">0</span></button>
          ${store?.adminConfig?.enableCart?`<button type="button" class="icon cart" title="${uiHtml('cart','السلة')}" aria-label="${uiHtml('cart','السلة')}"><i class="fa-solid fa-cart-shopping" aria-hidden="true"></i><span class="badge" style="display:none">0</span></button>`:''}
        </div>
      </div>
    </header>`;
  }

  function renderBanner(admin, products){
    if (!admin?.banner?.enabled) return '';
    const b = admin.banner;
    // بناء الأزرار
    let ctas = '';
    if (b.linkType === 'product' && b.productId){
      const p = products?.find(x => String(x._id) === String(b.productId));
      if (p){
        ctas = `
          <a class="cta" href="${productHref(p._id)}" data-view="${S.esc(p._id)}"><i class="fa-regular fa-eye"></i> ${uiHtml('view','عرض')}</a>
          ${STORE_REF?.adminConfig?.enableCart?`<button class="cta" data-add="${S.esc(p._id)}" ${S.outOfStock(p)?'disabled aria-disabled="true"':''} style="display:inline-flex;align-items:center;gap:6px;"><i class=\"fa-solid fa-cart-plus\"></i> ${S.outOfStock(p)?uiHtml('outOfStock','نفد المخزون'):uiHtml('addToCart','أضف للسلة')}</button>`:''}
        `;
      }
    } else if (b.linkType === 'external' && b.externalUrl){
      ctas = `<a class="cta" href="${S.url(b.externalUrl,'#')}" target="_blank" rel="noopener">${uiHtml('goTo','انتقل إلى')}</a>`;
    }
    const text = b.text ? `<div class="banner-text">${S.esc(b.text)}</div>` : '';
    const img = b.imageUrl ? `<img class="banner-img" src="${S.img(b.imageUrl)}" alt="${uiHtml('banner','بنر')}">` : '';
    return `
      <div class="banner-classic">
        <div class="wrap">
          <div class="banner-hero">
            ${img}
            ${ctas?`<div class="banner-ctas">${ctas}</div>`:''}
          </div>
          ${text}
        </div>
      </div>`;
  }

  function renderCategoriesBar(categories, admin){
    const allPill = `<button class="pill active" data-cid="all"><i class="fa-regular fa-square"></i> ${uiHtml('all','الكل')}</button>`;
    const pills = categories.map(c=>`<button class="pill" data-cid="${S.esc(c._id)}"><i class="fa-regular fa-folder"></i> ${S.esc(c.name)}</button>`).join('');
    const extra = admin?.extraSection?.enabled && admin.extraSection.url && admin.extraSection.label
      ? `<a class="pill" href="${S.url(admin.extraSection.url,'#')}" target="_blank" rel="noopener">${S.esc(admin.extraSection.label)}</a>` : '';
    return `<div class="categories-bar"><div class="wrap">${allPill}${pills}${extra}</div></div>`;
  }

  function renderFeatured(products, enableCart){
    const top = products.slice(0,12).map(p=>productCard(p, enableCart)).join('');
    return `
      <section id="featured" class="section featured-mosaic">
        <div class="featured-head">
          <h2 class="section-title" style="margin:0;">${uiHtml('featured','منتجاتنا المميزة')}</h2>
        </div>
        <div class="featured-frame">
          <div class="featured-grid">${top}</div>
        </div>
      </section>`;
  }

  function renderCategoriesShow(categories){
    const list = categories.slice(0,6).map(c=>`<div class="cat" data-cid="${S.esc(c._id)}" role="link" tabindex="0" aria-label="${S.esc(c.name)}"><span>${S.esc(c.name)}</span></div>`).join('');
    return `<section id="cats" class="section"><h2 class="section-title" style="text-align:center;">${uiHtml('categories','تصفح حسب القسم')}</h2><div class="categories-show">${list}</div></section>`;
  }

  function renderAbout(store){
    // إزالة أيقونات السوشيال من هنا بناءً على الطلب — ستظهر فقط في الفوتر
    return `<section id="about" class="about-classic"><div class="wrap"><h2 class="section-title">${uiHtml('about','عن المتجر')}</h2><p style="line-height:1.8;color:#374151;">${S.esc(store.storeDescription||uiText('aboutDefault','مرحبا بك في متجرنا. نقدم لك أفضل المنتجات بأفضل الأسعار.'))}</p></div></section>`;
  }

  function renderFooter(store){
    const socials = socialIcons(store.socialLinks);
    const mapsBtn = store.googleMapsLink ? `<a href="${S.url(store.googleMapsLink,'#')}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;background:#10b981;color:#fff;padding:8px 12px;border-radius:8px;text-decoration:none;"><i class="fa-solid fa-map-location-dot"></i> ${uiHtml('maps','خرائط جوجل')}</a>` : '';
    const siteBtn = store.website ? `<a href="${S.url(store.website,'#')}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;background:#2563eb;color:#fff;padding:8px 12px;border-radius:8px;text-decoration:none;"><i class="fa-solid fa-globe"></i> ${uiHtml('website','الموقع الإلكتروني')}</a>` : '';
    const hasActions = Boolean(mapsBtn || siteBtn);
    const contacts = `
      <ul style="list-style:none;padding:0;margin:10px 0 0;display:grid;gap:6px;">
        ${store.whatsapp?`<li><a href="https://wa.me/${S.digits(store.whatsapp)}" target="_blank" rel="noopener"><i class=\"fa-brands fa-whatsapp\"></i> ${uiHtml('whatsapp','واتساب')}: ${S.esc(store.whatsapp)}</a></li>`:''}
        ${store.mobilePhone?`<li><a href="tel:${S.tel(store.mobilePhone)}"><i class=\"fa-solid fa-phone\"></i> ${uiHtml('mobile','موبايل')}: ${S.esc(store.mobilePhone)}</a></li>`:''}
        ${store.landline?`<li><a href="tel:${S.tel(store.landline)}"><i class=\"fa-solid fa-phone-volume\"></i> ${uiHtml('landline','أرضي')}: ${S.esc(store.landline)}</a></li>`:''}
        ${store.email?`<li><a href="mailto:${S.mail(store.email)}"><i class=\"fa-regular fa-envelope\"></i> ${uiHtml('email','البريد')}: ${S.esc(store.email)}</a></li>`:''}
        ${store.address?`<li><i class=\"fa-solid fa-location-dot\"></i> ${S.esc(store.address)}</li>`:''}
      </ul>`;
    const hasContacts = Boolean(store.whatsapp || store.mobilePhone || store.landline || store.email || store.address);
    const actions = hasActions ? `<div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap;">${mapsBtn}${siteBtn}</div>` : '';
    return `<footer class="footer-classic"><div class="wrap">
      <div>
        <div class="brand" style="color:#fff;gap:10px;">${store.storeLogoUrl?`<img src="${S.img(store.storeLogoUrl)}" alt="${S.esc(store.storeName)}" style="width:72px;height:72px;" loading="lazy" decoding="async">`:''}<strong>${S.esc(store.storeName||'')}</strong></div>
        <p style="opacity:.8;margin-top:8px;">${S.esc(store.footerText||'')}</p>
      </div>
      ${socials?`<div>
        <strong>${uiHtml('followUs','تابعنا')}</strong>
        ${socials || `<div style="margin-top:10px;color:#d1d5db;">${uiHtml('noSocial','لا توجد روابط اجتماعية')}</div>`}
      </div>`:''}
      ${(hasContacts||actions)?`<div>
        <strong>${uiHtml('getInTouch','تواصل معنا')}</strong>
        ${contacts}
        ${actions}
      </div>`:''}
    </div><div class="copyright">© ${(new Date).getFullYear()} ${S.esc(store.storeName||'')} - ${uiHtml('rights','جميع الحقوق محفوظة')}</div></footer>`;
  }

  function attachInteractions(root, ctx){
    // تأثير تصغير الهيدر عند السكرول
    const header = root.querySelector('.header-classic');
    const bannerImg = root.querySelector('.banner-hero .banner-img');
    const onScroll = () => {
      if (header){ if (window.scrollY>10) header.classList.add('scrolled'); else header.classList.remove('scrolled'); }
      if (bannerImg){ const y = window.scrollY||0; const t = Math.min(60, y*0.20); bannerImg.style.transform = `translateY(${t}px) scale(1.08)`; }
    };
    window.addEventListener('scroll', onScroll, { passive:true }); onScroll();

    // اعتراض نقر القلب مبكرًا (مرحلة الالتقاط) لمنع فتح العرض السريع
    root.addEventListener('click', (e)=>{
      const favBtn = e.target.closest('[data-fav]');
      if (favBtn){
        const pid = favBtn.getAttribute('data-fav');
        toggleFavorite(pid);
        if (UI_STATE.showFavs) applyFilters(root, ctx);
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    // تفاعل: عرض سريع
    root.addEventListener('click', (e)=>{
      if (e.defaultPrevented) return;
      // تجاهل لو النقرة على القلب داخل اللينك
      if (e.target.closest('[data-fav]')){ e.preventDefault(); return; }
      const viewBtn = e.target.closest('[data-view]');
      if (viewBtn){
        const pid = viewBtn.getAttribute('data-view');
        const p = ctx.products.find(x => String(x._id) === String(pid));
        if (p && showProduct(p, { store: ctx.store, opener: viewBtn })){
          const url = new URL(location.href);
          url.searchParams.set('product', p._id);
          history.pushState({ product: p._id }, '', url);
        }
        e.preventDefault();
        return;
      }
    });

    // تفاعل: إضافة للسلة
    root.addEventListener('click', (e)=>{
      const addBtn = e.target.closest('[data-add]');
      if (addBtn){
        const pid = addBtn.getAttribute('data-add');
        const p = ctx.products.find(x => String(x._id) === String(pid));
        if (p){
          const hasOptions = !!(p.optionsEnabled && Array.isArray(p.optionGroups) && p.optionGroups.some(g=>Array.isArray(g.values) && g.values.length));
          if (hasOptions){
            // افتح العرض السريع لاختيار الخيارات قبل الإضافة للسلة
            showProduct(p, { store: ctx.store, forceOptions: true, opener: addBtn });
          } else {
            addToCart(p, 1);
          }
        }
        e.preventDefault();
        return;
      }
    });

    // مشاركة المنتج
    root.addEventListener('click', (e)=>{
      const shareBtn = e.target.closest('[data-share]');
      if (shareBtn){
        const pid = shareBtn.getAttribute('data-share');
        const p = ctx.products.find(x => String(x._id) === String(pid));
        if (p) shareProduct(p);
        e.preventDefault();
        return;
      }
    });

    // تفعيل/إلغاء المفضلة على بطاقة المنتج (احتياطي لو ما اشتغلت مرحلة الالتقاط)
    root.addEventListener('click', (e)=>{
      const favBtn = e.target.closest('[data-fav]');
      if (favBtn){
        const pid = favBtn.getAttribute('data-fav');
        toggleFavorite(pid);
        if (UI_STATE.showFavs) applyFilters(root, ctx);
        e.preventDefault();
        return;
      }
    });

    // فتح السلة من أيقونة الهيدر
    const headerCart = root.querySelector('.icons .cart');
    if (headerCart){ headerCart.addEventListener('click', openCartDrawer); }

    // تفعيل وضع المفضلة
    const favsIcon = root.querySelector('.icons .favs');
    if (favsIcon){
      favsIcon.addEventListener('click', ()=>{
        UI_STATE.showFavs = !UI_STATE.showFavs;
        UI_STATE.page = 1;
        applyFilters(root, ctx);
      });
    }

    // البحث — الحقل ظاهر داخل الهيدر
    const searchInput = root.querySelector('.header-search input');
    if (searchInput){
      searchInput.addEventListener('input', ()=>{
        UI_STATE.query = (searchInput.value||'').trim().toLowerCase();
        UI_STATE.page = 1;
        applyFilters(root, ctx);
      });
    }

    // أسهم سحب لمنتجاتنا المميزة
    const fTrack = root.querySelector('#featured .featured-track');
    const fPrev = root.querySelector('#featured .featured-prev');
    const fNext = root.querySelector('#featured .featured-next');
    if (fTrack && fPrev && fNext){
      const by = () => Math.max(260, Math.floor(fTrack.clientWidth * 0.9));
      fPrev.addEventListener('click', ()=> fTrack.scrollBy({ left: -by(), behavior: 'smooth' }));
      fNext.addEventListener('click', ()=> fTrack.scrollBy({ left: by(), behavior: 'smooth' }));
    }

    // تفاعل أزرار الأقسام (فلترة حسب القسم)
    const catBar = root.querySelector('.categories-bar');
    if (catBar){
      catBar.addEventListener('click', (e)=>{
        const pill = e.target.closest('.pill');
        if (!pill) return;
        if (!pill.hasAttribute('data-cid')) return; // تجاهل الروابط الإضافية
        const cid = pill.getAttribute('data-cid') || 'all';
        UI_STATE.currentCategory = cid;
        UI_STATE.page = 1;
        catBar.querySelectorAll('.pill').forEach(b=>{
          b.classList.toggle('active', b.getAttribute('data-cid') === UI_STATE.currentCategory);
        });
        applyFilters(root, ctx);
      });
    }

    // زر عرض المزيد للتحميل التدريجي
    root.addEventListener('click', (e)=>{
      const moreBtn = e.target.closest('[data-load-more]');
      if (!moreBtn) return;
      UI_STATE.page = Math.max(1, (UI_STATE.page||1) + 1);
      applyFilters(root, ctx);
    });
  }

  function applyFilters(root, ctx){
    const favToggle = root.querySelector('.icons .favs');
    if (favToggle){
      favToggle.classList.toggle('active', UI_STATE.showFavs);
      favToggle.setAttribute('aria-pressed', String(UI_STATE.showFavs));
    }
    const grid = root.querySelector('#products .featured-grid'); if (!grid) return;
    const title = root.querySelector('#products .section-title');
    const favs = readFavs();
    let list = ctx.products.slice();
    if (UI_STATE.showFavs){ list = list.filter(p=>favs.has(String(p._id))); }
    if (UI_STATE.query){
      const q = UI_STATE.query;
      list = list.filter(p=> (p.productName||'').toLowerCase().includes(q) || (p.description||'').toLowerCase().includes(q));
    }
    // فلترة بالقسم المختار
    const catSelected = UI_STATE.currentCategory && UI_STATE.currentCategory !== 'all';
    if (catSelected){
      const catIdStr = String(UI_STATE.currentCategory);
      list = list.filter(p=>{
        const c = p.category;
        if (!c) return false;
        if (typeof c === 'string' || typeof c === 'number') return String(c) === catIdStr;
        if (typeof c === 'object') return String(c._id||'') === catIdStr;
        return false;
      });
    }
    const page = Math.max(1, UI_STATE.page || 1);
    const paged = list.slice(0, page * PAGE_SIZE);
    grid.innerHTML = paged.map(p=>productCard(p, ctx.store.adminConfig?.enableCart)).join('') || `<div style="grid-column:1/-1;text-align:center;color:#6b7280;">${uiHtml('noMatchingProducts','لا توجد منتجات مطابقة')}</div>`;
    const loadBtn = root.querySelector('[data-load-more]');
    if (loadBtn){
      const hasMore = list.length > paged.length;
      loadBtn.style.display = hasMore ? 'inline-flex' : 'none';
      loadBtn.textContent = hasMore ? uiText('loadMore','عرض المزيد من المنتجات') : uiText('noMore','لا مزيد من المنتجات');
    }
    // عنوان القسم حسب الحالة
    if (UI_STATE.query) title.textContent = uiText('searchResults','نتائج البحث');
    else if (UI_STATE.showFavs) title.textContent = uiText('favorites','المفضلة');
    else if (catSelected){
      const cat = (ctx.categories||[]).find(c=> String(c._id) === String(UI_STATE.currentCategory));
      title.textContent = cat?.name || uiText('allProducts','كل المنتجات');
    } else title.textContent = uiText('allProducts','كل المنتجات');

    // في حالة البحث أو المفضلة: إخفاء الأقسام غير المنتجات
    const searchMode = UI_STATE.query || UI_STATE.showFavs;
    ['.banner-classic','#cats','.about-classic'].forEach(sel=>{
      const el = root.querySelector(sel); if (!el) return;
      if (searchMode) el.classList.add('hidden'); else el.classList.remove('hidden');
    });
    // إخفاء قسم المميزة كذلك في حالة اختيار قسم
    const feat = root.querySelector('#featured');
    if (feat){ feat.classList.toggle('hidden', !!searchMode || !!catSelected); }
  }

  function showProduct(p, options = {}){
    const images = [p.imageUrl, ...(Array.isArray(p.images) ? p.images : [])].filter(Boolean);
    const nowPrice = p.hasOffer && p.discountedPrice ? p.discountedPrice : p.price;
    const wasPrice = p.hasOffer && p.originalPrice ? p.originalPrice : null;
    const percent = wasPrice ? Math.round((1 - (Number(nowPrice||0)/Number(wasPrice||1))) * 100) : null;
    const saved = wasPrice ? Math.max(0, Number(wasPrice) - Number(nowPrice||0)) : 0;

    const backdrop = document.createElement('div');
    backdrop.className = 'product-detail-backdrop';
    const normalizeValues = (vals)=>{
      try {
        const parts = Array.isArray(vals) ? vals : (typeof vals === 'string' ? [vals] : []);
        const out = [];
        for (const part of parts){
          if (typeof part !== 'string') continue;
          part
            .split(/[ ,،;؛\n]+/)
            .map(s=>s.trim())
            .filter(Boolean)
            .forEach(v=> out.push(v));
        }
        // unique while preserving order
        return Array.from(new Set(out));
      } catch(_) { return []; }
    };

    const hasOptions = !!(p.optionsEnabled && Array.isArray(p.optionGroups) && p.optionGroups.some(g=> normalizeValues(g.values).length));
    const optionsHtml = hasOptions ? `
      <div class="product-options" style="margin-block:10px;display:grid;gap:10px;">
        ${p.optionGroups.filter(g=> normalizeValues(g.values).length).map(g=>{
            const vals = normalizeValues(g.values);
            return `
          <div class="option-group" data-name="${S.esc(g.name)}" data-required="${g.required? 'true':'false'}">
            <label style="display:block;margin-block-end:4px;">${S.esc(g.name)}${g.required?' *':''}</label>
            <select data-opt style="inline-size:100%;padding:8px;border:1px solid #e5e7eb;border-radius:8px;">
              <option value="">${uiHtml('chooseOption', `اختر ${g.name ?? ''}...`, {name:g.name ?? ''})}</option>
              ${vals.map(v=>`<option value=\"${S.esc(v)}\">${S.esc(v)}</option>`).join('')}
            </select>
          </div>
        `}).join('')}
      </div>
    ` : '';

    backdrop.innerHTML = `
      <div class="product-detail">
        <button class="close" aria-label="${uiHtml('close','إغلاق')}"><i class="fa-solid fa-xmark"></i></button>
        <div class="media">
          <div class="main"><img src="${S.img(images[0],'/icons/icon-512.png')}" alt="${S.esc(p.productName)}" decoding="async"></div>
          <div class="thumbs">
            ${images.map((src,i)=>`<button data-idx="${i}"><img src="${S.img(src)}" alt="${uiHtml('imageNumber', `${p.productName ?? ''} - صورة ${i+1}`, {name:p.productName ?? '',number:i+1})}" loading="lazy" decoding="async"></button>`).join('')}
          </div>
        </div>
        <div class="info">
          <div class="title">${S.esc(p.productName)}</div>
          <div class="price-line">
            <div class="now">${S.esc(nowPrice)} <small>${S.esc(p.currency||'')}</small></div>
            ${wasPrice?`<div class="was">${S.esc(wasPrice)}</div>`:''}
          </div>
          ${p.description?`<div class="desc">${S.esc(p.description)}</div>`:''}
          ${p.detailedDescription?`<div class="desc" style="margin-top:6px;">${S.esc(p.detailedDescription)}</div>`:''}
          ${p.stockTracked === false ? '<p class="inventory-notice" role="note" dir="auto">' + S.esc(S.inventoryNotice()) + '</p>' : ''}
          ${optionsHtml}
          ${wasPrice?`<div class="offer-pill" title="${uiHtml('saved', `وفرت ${saved} ${p.currency||''}`, {amount:saved,currency:p.currency||''})}">${uiHtml('discount', `خصم ${percent||0}%`, {percent:percent||0})} • ${uiHtml('saved', `وفرت ${saved} ${p.currency||''}`, {amount:saved,currency:p.currency||''})}</div>`:''}
          <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            ${STORE_REF?.adminConfig?.enableCart?`<button class="btn btn-primary" data-add="${S.esc(p._id)}" ${S.outOfStock(p)?'disabled aria-disabled="true"':''}><i class=\"fa-solid fa-cart-plus\"></i> ${S.outOfStock(p)?uiHtml('outOfStock','نفد المخزون'):uiHtml('addToCart','أضف للسلة')}</button>`:''}
            <button class="btn btn-outline" data-close>${uiHtml('back','رجوع')}</button>
            <button class="btn btn-outline" data-share="${S.esc(p._id)}"><i class="fa-solid fa-share-nodes"></i> ${uiHtml('share','مشاركة')}</button>
          </div>
        </div>
      </div>`;

    // A cached pre-A1 loader may still serve this newer layout. In that
    // case keep baseline close behavior, without claiming modal isolation.
    const a11y = window.ZainBotA11y;
    const focusApi = a11y && typeof a11y.openDialog === 'function' &&
      typeof a11y.closeDialog === 'function' ? a11y : null;
    const dialog = backdrop.querySelector('.product-detail');
    dialog.setAttribute('role', 'dialog');
    if (focusApi) dialog.setAttribute('aria-modal', 'true');
    // Only one product detail owns this ID at a time.
    const title = dialog.querySelector('.title');
    title.id = 'storefront-product-dialog-title';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.setAttribute('tabindex', '-1');

    // A programmatic/direct-link opening may not have a clicked trigger.
    const focusableTriggers = 'a[href], button, input, select, textarea, [tabindex]';
    const resolveFallbackFocus = () => {
      const drawerClose = document.querySelector('.cart-drawer-backdrop [data-close]');
      if (drawerClose && drawerClose.isConnected) return drawerClose;
      const match = Array.from(document.querySelectorAll('[data-view]'))
        .find(el => el.getAttribute('data-view') === String(p._id) &&
          el.matches(focusableTriggers) && !el.disabled && el.getClientRects().length);
      if (match) return match;
      const storeApp = document.getElementById('store-app');
      if (storeApp && !storeApp.hasAttribute('tabindex')) storeApp.setAttribute('tabindex', '-1');
      return storeApp;
    };
    // Outside normal user paths an existing modal can still be open.
    // Don't stack another product detail or update its history entry.
    if (document.querySelector('.product-detail-backdrop')) return false;
    let updateUrlOnClose = true;
    let closed = false;
    const onPop = () => closeDetail(false);
    const finishClose = () => {
      if (closed) return;
      closed = true;
      window.removeEventListener('popstate', onPop);
      backdrop.remove();
      if (updateUrlOnClose) {
        const url = new URL(location.href);
        url.searchParams.delete('product');
        history.pushState({}, '', url);
      }
    };
    function closeDetail(pop = true){
      if (closed) return;
      updateUrlOnClose = pop;
      if (focusApi) {
        try { focusApi.closeDialog(dialog); }
        catch (_) { /* Keep baseline removal available if focus cleanup fails. */ }
        finally { finishClose(); }
      } else {
        finishClose();
      }
    }

    try {
      document.body.appendChild(backdrop);
      window.addEventListener('popstate', onPop);
    if (focusApi) {
      try {
        const requestedOpener = options.opener;
        const opener = requestedOpener && requestedOpener.isConnected &&
          requestedOpener.matches(focusableTriggers) ? requestedOpener : resolveFallbackFocus();
        focusApi.openDialog(dialog, {
          initialFocus: dialog.querySelector('.close'),
          opener,
          fallbackFocus: resolveFallbackFocus,
          background: Array.from(document.body.children).filter(el => el !== backdrop),
          onClose: finishClose
        });
      } catch (_) {
        // If setup failed after isolation, let the helper unwind its stack
        // before removing the backdrop. No history entry was opened yet.
        closeDetail(false);
        return false;
      }
    }

    const mainImg = backdrop.querySelector('.media .main img');
    backdrop.querySelectorAll('.thumbs button').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const idx = Number(btn.dataset.idx);
        const thumb = btn.querySelector('img');
        const src = thumb && thumb.getAttribute('src');
        if (src) mainImg.src = src;
      });
    });


    backdrop.addEventListener('click', (e)=>{
      if (e.target === backdrop) closeDetail();
    });
    backdrop.querySelector('.close').addEventListener('click', ()=> closeDetail());
    const backBtn = backdrop.querySelector('[data-close]');
    if (backBtn) backBtn.addEventListener('click', ()=> closeDetail());

    // التعامل مع أزرار الإضافة والمشاركة داخل نافذة التفاصيل + التحقق من الخيارات
    backdrop.addEventListener('click', (e)=>{
      const shareBtn = e.target.closest('[data-share]');
      if (shareBtn){
        shareProduct(p);
        e.preventDefault();
        return;
      }
      const addBtn = e.target.closest('[data-add]');
      if (addBtn){
        if (hasOptions){
          const groups = Array.from(backdrop.querySelectorAll('.option-group'));
          const selected = [];
          for (const g of groups){
            const required = g.getAttribute('data-required') === 'true';
            const select = g.querySelector('select[data-opt]');
            const val = (select?.value||'').trim();
            if (required && !val){
              alert(uiText('requiredOption', `يرجى اختيار ${g.getAttribute('data-name')}`, {name:g.getAttribute('data-name')}));
              select?.focus();
              return;
            }
            if (val){ selected.push({ name: g.getAttribute('data-name')||'', value: val }); }
          }
          // ثبّت ترتيب الخيارات لضمان اتحاد المفتاح لنفس الاختيارات
          selected.sort((a,b)=> (a.name||'').localeCompare(b.name||''));
          addToCart(p, 1, selected);
        } else {
          addToCart(p, 1);
        }
        closeDetail(false);
        e.preventDefault();
        return;
      }
    });
      return true;
    } catch (err) {
      closeDetail(false);
      console.warn('[Storefront] Product detail setup failed:', err);
      return false;
    }
  }

  function render(ctx){
    const { container, store, categories, products } = ctx;
    STORE_REF = store; // خزن المرجع للسلة والمشاركة
    // خريطة المنتجات لاستخدامها في السلة
    try { window.__ALL_PRODUCTS__ = Array.isArray(products) ? products.slice() : []; } catch(_){}
    const visibleProducts = Array.isArray(products) ? products.slice() : [];
    // احسب الأكثر مبيعاً (Top نسبة 15% أو 6 عناصر كحد أقصى) وخزنهم في مجموعة للاستخدام في البطاقات
    try {
      const sorted = visibleProducts.slice().sort((a,b)=> Number(b.salesCount||0) - Number(a.salesCount||0));
      const topCount = Math.max(3, Math.min(6, Math.ceil(sorted.length * 0.15)));
      BESTSELLER_IDS = new Set(sorted.slice(0, topCount).map(p=> String(p._id)));
    } catch(_) { BESTSELLER_IDS = new Set(); }
    const ctxView = { ...ctx, products: visibleProducts };
    container.innerHTML = [
      renderHeader(store),
      renderBanner(store.adminConfig, visibleProducts),
      renderCategoriesBar(Array.isArray(categories)?categories:[], store.adminConfig),
      renderFeatured(visibleProducts, store.adminConfig?.enableCart)
    ].join('');

    // قسم المنتجات الكامل (anchor)
    const productsSection = document.createElement('section');
    productsSection.id = 'products';
    productsSection.className = 'section';
  productsSection.innerHTML = `<h2 class="section-title" style="text-align:center;">${uiHtml('allProducts','كل المنتجات')}</h2><div class="featured-grid"></div><div class="load-more-wrap" style="text-align:center;margin-top:16px;"><button class="btn btn-outline" data-load-more>${uiHtml('loadMore','عرض المزيد من المنتجات')}</button></div>`;
    container.appendChild(productsSection);

    // About + Footer في النهاية
    container.insertAdjacentHTML('beforeend', renderAbout(store));
    container.insertAdjacentHTML('beforeend', renderFooter(store));

  attachInteractions(container, ctxView);
    // تحديث عدد السلة بعد الريندر
    updateCartBadge();
    updateFavBadge();
    mountCartFab();
    mountSupportWidget(store);
    // تطبيق أي فلاتر حالية (مبدئيًا عرض الكل)
    applyFilters(container, ctxView);
  }

  // زر الدعم العائم بنفس منطق صفحة الدردشة
  function mountSupportWidget(store){
    try {
      const cfg = store?.adminConfig?.supportWidget;
      if (!cfg?.enabled || !cfg.chatLink) return;
      if (document.getElementById('supportButtonContainer')) return;
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `
  <div id="supportButtonContainer" style="position: fixed; bottom: 20px; left: 20px; z-index: 1000;">
        <img id="supportButton" src="https://i.ibb.co/7JJScM0Q/zain-ai.png" alt="${uiHtml('customerSupport','دعم العملاء')}" style="width: 60px; height: 60px; border-radius: 50%; cursor: pointer; box-shadow: 0 2px 5px rgba(0,0,0,0.2); transition: transform 0.2s;">
      </div>
  <div id="chatIframeContainer" style="display: none; position: fixed; bottom: 20px; left: 20px; z-index: 1000;">
        <div style="position: relative; width: 350px; height: 530px; background: white; overflow: hidden;">
          <button id="closeChatIframe" style="position: absolute; top: 10px; left: 10px; background: #dc3545; color: white; border: none; border-radius: 50%; width: 30px; height: 30px; cursor: pointer; z-index: 1;">✕</button>
          <iframe src="${S.url(cfg.chatLink,'about:blank')}" style="position: absolute; top: -20px; width: 100%; height: 550px; border: none; border-radius: 8px;" scrolling="no"></iframe>
        </div>
      </div>`;
      document.body.appendChild(wrapper);
      const supportButton = document.getElementById('supportButton');
      const chatIframeContainer = document.getElementById('chatIframeContainer');
      const closeChatIframe = document.getElementById('closeChatIframe');
      supportButton.addEventListener('click', () => {
        chatIframeContainer.style.display = chatIframeContainer.style.display === 'none' ? 'block' : 'none';
        supportButton.style.display = chatIframeContainer.style.display === 'block' ? 'none' : 'block';
      });
      closeChatIframe.addEventListener('click', () => {
        chatIframeContainer.style.display = 'none';
        supportButton.style.display = 'block';
      });
    } catch (_) { /* no-op */ }
  }

  window.StoreLandingTemplates[id] = { render, showProduct, localeVersion: 'a6-20261230-r2' };
})();
