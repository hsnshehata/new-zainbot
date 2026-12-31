'use strict';
// public/js/store-landing.js
// مسئول عن تحميل بيانات المتجر واختيار القالب المناسب وحقن ملفاته

(function(){
  const log = (...args) => console.log(`[Landing]`, ...args);

  // استخراج storeLink من المسار /store/:storeLink/landing
  function getStoreLinkFromPath(){
    const parts = location.pathname.split('/').filter(Boolean);
    const storeIndex = parts.indexOf('store');
    if (storeIndex !== -1 && parts[storeIndex+1]) return decodeURIComponent(parts[storeIndex+1]);
    return null;
  }

  // تحميل ملف CSS/JS ديناميكياً
  function loadCSS(href){
    return new Promise((resolve,reject)=>{
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve(href);
      link.onerror = () => reject(new Error('فشل تحميل CSS: '+href));
      document.head.appendChild(link);
    });
  }
  function loadScript(src){
    return new Promise((resolve,reject)=>{
      const s = document.createElement('script');
      s.src = src; s.defer = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error('فشل تحميل Script: '+src));
      document.body.appendChild(s);
    });
  }
  // سكريبت اختياري: لو الطلب اتعلّق (مش فشل، بس مفيش رد) لازم نكمل من غيره.
  // من غير المهلة دي الصفحة تفضل على اللودر للأبد لأن loadScript بيستنى onload/onerror.
  function loadOptionalScript(src, timeoutMs){
    return new Promise((resolve,reject)=>{
      let settled = false;
      const s = document.createElement('script');
      s.src = src; s.defer = true;
      const finish = (fn,value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => finish(reject, new Error('انتهت مهلة تحميل Script: '+src)), timeoutMs);
      s.onload = () => finish(resolve, src);
      s.onerror = () => finish(reject, new Error('فشل تحميل Script: '+src));
      document.body.appendChild(s);
    });
  }

  // جلب بيانات المتجر + الأقسام + المنتجات
  async function fetchStoreBundle(storeLink, opts = {}){
    // اجلب كل المنتجات (بدون حد 12) عشان البحث والأقسام يعرضوا الكل
    const { preloadAll = false } = opts;
    const storeRes = await fetch(`/api/stores/store/${encodeURIComponent(storeLink)}`);
    if (!storeRes.ok) throw new Error('تعذر جلب بيانات المتجر');
    const store = await storeRes.json();

    const limit = preloadAll ? 5000 : 5000; // حمّل كل المنتجات للواجهة (بحث/أقسام/مميزة)
    const [categoriesRes, productsRes, bestsellersRes] = await Promise.all([
      fetch(`/api/categories/${store._id}/categories`),
      fetch(`/api/products/${store._id}/products?limit=${limit}&sort=date-desc`),
      fetch(`/api/products/${store._id}/products/bestsellers?limit=4`)
    ]);

    const categories = categoriesRes.ok ? await categoriesRes.json() : [];
    const productsPayload = productsRes.ok ? await productsRes.json() : { products: [], total: 0 };
    const bestsellers = bestsellersRes.ok ? await bestsellersRes.json() : [];

    return { store, categories, products: productsPayload.products, bestsellers };
  }

  // تطبيق ألوان البراند على :root
  function applyBrandPalette(store){
    const root = document.documentElement;
    const primary = store.primaryColor || '#4f46e5';
    const secondary = store.secondaryColor || '#f3f4f6';
    root.style.setProperty('--primary-color', primary);
    root.style.setProperty('--bg-color', '#ffffff');
    root.style.setProperty('--surface', '#ffffff');
    // ممكن نشتق درجات بسيطة
  }

  // A6 activation is gated by matching version markers, not URL cache tags alone.
  const LOCALE_VERSION = 'a6-20261230-r2';
  const LOCALE_ASSET_TAG = '20261230-storefront-locale-r2';
  // مهلة السكريبتات الاختيارية: بعدها نكمل بدونها بدل ما الصفحة تعلّق على اللودر.
  const OPTIONAL_SCRIPT_TIMEOUT_MS = 4000;
  function applyLocale(language){
    const lang = language === 'en' ? 'en' : 'ar';
    const dir = lang === 'en' ? 'ltr' : 'rtl';
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    document.body.dir = dir;
  }
  async function loadWithArabicFallback(load, modern, legacy){
    try { await load(modern); return true; }
    catch (_) { await load(legacy); return false; }
  }
  function versioned(url){ return url.split('?')[0] + '?v=' + LOCALE_ASSET_TAG; }
  function localeReady(api){
    const locale = window.StorefrontLocale;
    try {
      return locale?.localeVersion === LOCALE_VERSION &&
        window.StorefrontSafe?.localeVersion === LOCALE_VERSION && api?.localeVersion === LOCALE_VERSION &&
        typeof locale.localeFromUrl === 'function' && typeof locale.create === 'function' &&
        typeof locale.urlForLocale === 'function' && typeof locale.productUrl === 'function' &&
        getComputedStyle(document.body).getPropertyValue('--storefront-locale-version').trim() === LOCALE_VERSION;
    } catch (_) { return false; }
  }

  // خريطة القوالب — الملفات الفعلية تعيش تحت /css و /js
  const TEMPLATE_ASSETS = {
    layout1: { css: '/css/layout1.css?v=20261229-storefront-header', js: '/js/layout1.js?v=20261229-storefront-cart-dialog', label: 'القالب الأول' },
    layout2: { css: '/css/layout2.css?v=20261229-storefront-header', js: '/js/layout2.js?v=20261229-storefront-cart-dialog', label: 'القالب الثاني' },
    layout3: { css: '/css/layout3.css?v=20261229-storefront-header', js: '/js/layout3.js?v=20261229-storefront-cart-dialog', label: 'القالب الثالث' },
    // لا يوجد قالب رابع منشور؛ أي store محفوظ عليه layout4 يستخدم الأول
    layout4: { css: '/css/layout1.css?v=20261229-storefront-header', js: '/js/layout1.js?v=20261229-storefront-cart-dialog', label: 'القالب الأول' },
    // قالبان إضافيان (خيارات جديدة): لكل قالب ملفاته الخاصة، والمحرك المشترك يُحمَّل عبر deps
    layout5: { css: '/css/layout5.css?v=20261231-template-editorial', js: '/js/layout5.js?v=20261231-template-editorial', label: 'القالب الخامس — Editorial', deps: ['/js/storefront-template-kit.js?v=20261231-template-kit'] },
    layout6: { css: '/css/layout6.css?v=20261231-template-commerce', js: '/js/layout6.js?v=20261231-template-commerce', label: 'القالب السادس — Commerce', deps: ['/js/storefront-template-kit.js?v=20261231-template-kit'] }
  };

  async function bootstrap(){
    let language = 'ar';
    let renderBodyAdditions = [];
    const arabicTitle = document.title;
    applyLocale('ar');
    try{
      const container = document.getElementById('store-app');
      const loader = document.getElementById('landing-loader');
      const storeLink = getStoreLinkFromPath();
      if (!storeLink){
        container.innerHTML = '<div style="padding:32px;">تعذر تحديد رابط المتجر</div>';
        return;
      }

      log('Fetching bundle for', storeLink);
      const params = new URLSearchParams(location.search);
      const requestedProductId = params.get('product');
      const { store, categories, products, bestsellers } = await fetchStoreBundle(storeLink, { preloadAll: !!requestedProductId });
      applyBrandPalette(store);

      const layoutId = store?.adminConfig?.landingLayout || 'layout1';
      const assets = TEMPLATE_ASSETS[layoutId] || TEMPLATE_ASSETS.layout1;
      // المعرّف الفعلي للقالب المحمّل (مثل layout4 يعاد توجيهه لملفات layout1)
      const templateId = TEMPLATE_ASSETS[layoutId] ? layoutId : 'layout1';

      // تحميل الـ CSS المشترك + CSS الخاص بالقالب + سكريبت القالب
      const baseLoaded = await loadWithArabicFallback(loadCSS, versioned('/css/landing-base.css'), '/css/landing-base.css');
      const layoutCssLoaded = await loadWithArabicFallback(loadCSS, versioned(assets.css), assets.css);
      document.body.setAttribute('data-layout', templateId);
      try {
        const f = document.createElement('link'); f.rel = 'stylesheet';
        f.href = '/css/fonts.css?v=20261219-fonts';
        document.head.appendChild(f);
      } catch (_) {}
      try { await loadCSS('/css/storefront-polish.css?v=20261128-2'); } catch (_) {}
      if (typeof window.cloudinaryDeliveryUrl !== 'function') {
        await loadScript('/js/cloudinary-delivery.js?v=20261217-cld');
      }
      let localeLoaded = false;
      try { await loadOptionalScript(versioned('/js/storefront-locale.js'), OPTIONAL_SCRIPT_TIMEOUT_MS); localeLoaded = true; }
      catch (_) { /* The locale dictionary is optional for the original Arabic flow. */ }
      const safeLoaded = await loadWithArabicFallback(src => loadOptionalScript(src, OPTIONAL_SCRIPT_TIMEOUT_MS), versioned('/js/storefront-safe.js'), '/js/storefront-safe.js?v=20261217-cld');
      if (!window.ZainBotA11y) {
        try { await loadOptionalScript('/js/ui-accessibility.js?v=20261229-storefront-focus', OPTIONAL_SCRIPT_TIMEOUT_MS); }
        catch (_) { /* Mixed-cache/offline recovery: layouts retain baseline close behavior. */ }
      }
      // ملفات مشتركة يحتاجها القالب قبل سكريبت القالب نفسه (layout1–3 لا تستخدمها)
      if (Array.isArray(assets.deps)) {
        for (const dep of assets.deps) {
          try { await loadScript(versioned(dep)); } catch (_) { /* القالب يبلّغ بنفسه إن احتاج الملف ولم يُحمَّل */ }
        }
      }
      const layoutLoaded = await loadWithArabicFallback(loadScript, versioned(assets.js), assets.js);

      // انتظار جاهزية القالب
      const api = window.StoreLandingTemplates?.[templateId];
      if (!api || typeof api.render !== 'function') {
        throw new Error('قالب غير جاهز للعرض: '+templateId);
      }

  // القالب الكلاسيكي بيضيف زر سلة عائم بدل "زيارة المنتجات" — لذلك لا نحقن أي زر هنا

      // Keep Arabic until every matching asset is ready. Layouts read the
      // effective document locale during render, never the raw URL alone.
      if (localeLoaded && baseLoaded && layoutCssLoaded && safeLoaded && layoutLoaded && localeReady(api)) {
        try {
          const locale = window.StorefrontLocale;
          if (locale.localeFromUrl(location.href) === 'en' && locale.create('en').language === 'en') language = 'en';
        } catch (_) { /* malformed/incompatible helper: keep Arabic */ }
      }
      applyLocale(language);
      if (language === 'en') {
        document.title = 'Smart Store - Landing Page | Zain AI';
        const message = loader?.querySelector('.loader-message');
        if (message) message.textContent = window.StorefrontLocale.create('en').t('loading');
      }

      // بناء الواجهة
      // Only track direct body nodes synchronously added by the EN render.
      // The product dialog's own lifecycle is not owned by the loader.
      const beforeRender = language === 'en' ? new Set(document.body.children) : null;
      try {
        api.render({ container, store, categories, products, bestsellers });
      } finally {
        if (beforeRender) renderBodyAdditions = Array.from(document.body.children).filter(node => !beforeRender.has(node));
      }

      // لو في منتج مطلوب من الكويري، اعرضه أو وضّح أنه تعذر عرضه.
      if (requestedProductId && typeof api.showProduct === 'function'){
        const prod = (Array.isArray(products) ? products : []).find(p => p && p._id != null && String(p._id) === String(requestedProductId));
        const alreadyOpen = Boolean(prod && language === 'en' && document.querySelector('.product-detail-backdrop'));
        const opened = prod ? api.showProduct(prod, { store }) : false;
        if (!prod || (language === 'en' && !alreadyOpen && opened === false)) {
          const notice = document.createElement('p');
          notice.id = 'product-link-notice';
          notice.tabIndex = -1;
          if (prod) notice.setAttribute('role', 'status');
          notice.textContent = language === 'en' ? window.StorefrontLocale.create('en').t('productUnavailable') : 'تعذر عرض المنتج المطلوب حاليًا. يمكنك متابعة تصفح منتجات المتجر.';
          notice.style.cssText = 'margin:16px; padding:12px 16px; border:1px solid #d1d5db; border-radius:10px; background:#f9fafb; color:#1f2937; text-align:center; scroll-margin-block-start:8rem;';
          const anchor = container.querySelector('.hero-header') || container.firstElementChild;
          if (anchor) anchor.after(notice);
          else container.prepend(notice);
          if (!prod) notice.focus();
        }
      }

      // إخفاء اللودر
      if (loader) loader.remove();

      // تم تعطيل زر واتساب العائم الخارجي عشان ما يغطّيش زر السلة
      // لو حبيت ترجّعه، فك الكود التالي وخليه يتفعل عند الحاجة:
      // const support = store?.adminConfig?.supportWidget;
      // if (layoutId !== 'layout1' && support?.enabled && support.chatLink){
      //   const fab = document.createElement('a');
      //   fab.href = support.chatLink; fab.target = '_blank'; fab.rel = 'noopener';
      //   fab.className = 'floating-support-btn';
      //   fab.innerHTML = '<i class="fa-brands fa-whatsapp"></i>';
      //   Object.assign(fab.style, {
      //     position:'fixed', right:'18px', bottom:'18px', width:'60px', height:'60px', display:'grid', placeItems:'center',
      //     background:'var(--primary-color)', color:'#fff', borderRadius:'50%', boxShadow:'var(--shadow-md)', zIndex:60
      //   });
      //   document.body.appendChild(fab);
      // }

      log('Landing rendered with', layoutId);
    }catch(err){
      const wasEnglish = language === 'en';
      if (wasEnglish) renderBodyAdditions.forEach(node => node.remove());
      applyLocale('ar');
      document.title = arabicTitle;
      console.error('[Landing] ❌', err);
      const container = document.getElementById('store-app');
      if (container){
        const box = document.createElement('div');
        box.style.cssText = 'padding:32px; color:#b91c1c;';
        box.textContent = 'حدث خطأ أثناء تحميل صفحة الهبوط: ' + (!wasEnglish && err && err.message ? err.message : '');
        container.replaceChildren(box);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
