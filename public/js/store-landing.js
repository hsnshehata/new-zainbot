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

  // خريطة القوالب — الملفات الفعلية تعيش تحت /css و /js
  const TEMPLATE_ASSETS = {
    layout1: { css: '/css/layout1.css?v=20261229-storefront-header', js: '/js/layout1.js?v=20261229-storefront-cart-dialog', label: 'القالب الأول' },
    layout2: { css: '/css/layout2.css?v=20261229-storefront-header', js: '/js/layout2.js?v=20261229-storefront-cart-dialog', label: 'القالب الثاني' },
    layout3: { css: '/css/layout3.css?v=20261229-storefront-header', js: '/js/layout3.js?v=20261229-storefront-cart-dialog', label: 'القالب الثالث' },
    // لا يوجد قالب رابع منشور؛ أي store محفوظ عليه layout4 يستخدم الأول
    layout4: { css: '/css/layout1.css?v=20261229-storefront-header', js: '/js/layout1.js?v=20261229-storefront-cart-dialog', label: 'القالب الأول' }
  };

  async function bootstrap(){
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
      await loadCSS('/css/landing-base.css');
      await loadCSS(assets.css);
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
      await loadScript('/js/storefront-safe.js?v=20261217-cld');
      if (!window.ZainBotA11y) {
        try { await loadScript('/js/ui-accessibility.js?v=20261229-storefront-focus'); }
        catch (_) { /* Mixed-cache/offline recovery: layouts retain baseline close behavior. */ }
      }
      await loadScript(assets.js);

      // انتظار جاهزية القالب
      const api = window.StoreLandingTemplates?.[templateId];
      if (!api || typeof api.render !== 'function') {
        throw new Error('قالب غير جاهز للعرض: '+templateId);
      }

  // القالب الكلاسيكي بيضيف زر سلة عائم بدل "زيارة المنتجات" — لذلك لا نحقن أي زر هنا

      // بناء الواجهة
      api.render({ container, store, categories, products, bestsellers });

      // لو في منتج مطلوب من الكويري، اعرضه أو وضّح أنه تعذر عرضه.
      if (requestedProductId && typeof api.showProduct === 'function'){
        const prod = (Array.isArray(products) ? products : []).find(p => p && p._id != null && String(p._id) === String(requestedProductId));
        if (prod) {
          api.showProduct(prod, { store });
        } else {
          const notice = document.createElement('p');
          notice.id = 'product-link-notice';
          notice.tabIndex = -1;
          notice.textContent = 'تعذر عرض المنتج المطلوب حاليًا. يمكنك متابعة تصفح منتجات المتجر.';
          notice.style.cssText = 'margin:16px; padding:12px 16px; border:1px solid #d1d5db; border-radius:10px; background:#f9fafb; color:#1f2937; text-align:center; scroll-margin-block-start:8rem;';
          const anchor = container.querySelector('.hero-header') || container.firstElementChild;
          if (anchor) anchor.after(notice);
          else container.prepend(notice);
          notice.focus();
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
      console.error('[Landing] ❌', err);
      const container = document.getElementById('store-app');
      if (container){
        const box = document.createElement('div');
        box.style.cssText = 'padding:32px; color:#b91c1c;';
        box.textContent = 'حدث خطأ أثناء تحميل صفحة الهبوط: ' + (err && err.message ? err.message : '');
        container.replaceChildren(box);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
