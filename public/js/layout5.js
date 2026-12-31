'use strict';
// public/js/layout5.js
// القالب الخامس: Editorial — عرض تحريري واسع، صور كبيرة، مساحات بيضاء.
// خيار إضافي فقط: لا يلمس layout1–3 ولا الافتراضي، ويعتمد على الـAPI الحقيقي.
(function(){
  window.StoreLandingTemplates = window.StoreLandingTemplates || {};
  const id = 'layout5';
  const S = window.StorefrontSafe || {};
  let activeKit = null;

  function card(kit, p){
    const p2 = kit;
    const href = kit.productHref(p._id);
    const out = S.outOfStock ? S.outOfStock(p) : false;
    const fav = kit.isFavorite(p._id);
    const sale = S.saleInfo ? S.saleInfo(p) : null;
    const name = S.esc ? S.esc(p.productName || '') : (p.productName || '');
    return [
      '<article class="ed-card">',
      '<a class="ed-card-media" href="', S.esc ? S.esc(href) : href, '" data-view="', S.esc ? S.esc(p._id) : p._id, '" aria-label="', p2.t('viewProduct', 'عرض المنتج', 'View product'), '">',
      '<img src="', S.esc ? S.esc(S.img(p.imageUrl || '/icon-512.png')) : '', '" alt="', name, '" loading="lazy" decoding="async">',
      sale ? '<span class="ed-card-flag">' + p2.t('sale', 'عرض', 'Sale') + '</span>' : '',
      '</a>',
      '<div class="ed-card-body">',
      '<h3 class="ed-card-title"><a href="', S.esc ? S.esc(href) : href, '" data-view="', S.esc ? S.esc(p._id) : p._id, '">', name, '</a></h3>',
      '<div class="ed-card-price">', S.priceBlock ? S.priceBlock(p) : '', S.stockLabel ? S.stockLabel(p) : '', '</div>',
      '<div class="ed-card-actions">',
      kit.enableCart ? '<button type="button" class="btn btn-primary ed-add" data-add="' + (S.esc ? S.esc(p._id) : p._id) + '"' + (out ? ' disabled aria-disabled="true"' : '') + '>' + (out ? p2.t('outOfStock', 'نفد المخزون', 'Out of stock') : p2.t('addToCart', 'أضف للسلة', 'Add to cart')) + '</button>' : '',
      '<button type="button" class="ed-icon', fav ? ' is-active' : '', '" data-fav="', S.esc ? S.esc(p._id) : p._id, '" aria-pressed="', String(fav), '" aria-label="', p2.t('favoriteAdd', 'أضف للمفضلة', 'Add to favorites'), '"><i class="', fav ? 'fa-solid fa-heart' : 'fa-regular fa-heart', '" aria-hidden="true"></i></button>',
      '<button type="button" class="ed-icon" data-share="', S.esc ? S.esc(p._id) : p._id, '" aria-label="', p2.t('share', 'مشاركة', 'Share'), '"><i class="fa-solid fa-share-nodes" aria-hidden="true"></i></button>',
      '</div></div></article>'
    ].join('');
  }

  function render(ctx){
    const { container, store, categories, products } = ctx;
    try { window.__ALL_PRODUCTS__ = Array.isArray(products) ? products.slice() : []; } catch(_){}
    const admin = (store && store.adminConfig) || {};
    const list = Array.isArray(products) ? products : [];
    const cats = Array.isArray(categories) ? categories : [];
    const kit = window.StorefrontTemplateKit.create({
      store, products: list, categories: cats, container,
      card: p => card(kit, p),
      gridEl: null,
      titleEl: null,
      // لا تكرار: المختارات تعرض أول ٣، والشبكة تعرض الباقي. مع فلتر أو ≤٣ منتجات
      // تختفي المختارات وتظهر كل النتائج في الشبكة.
      gridSource: (list, state) => {
        const filtered = state.showFavs || !!state.query || (state.category && state.category !== 'all');
        return (filtered || list.length <= 3) ? list : list.slice(3);
      },
      emptyText: () => kit.t('noMatchingProducts', 'لا توجد منتجات مطابقة', 'No matching products')
    });
    activeKit = kit;

    const heroImage = admin.banner && admin.banner.enabled && admin.banner.imageUrl ? admin.banner.imageUrl : (list[0] ? list[0].imageUrl : '');
    const heroText = (admin.banner && admin.banner.text) || store.storeDescription || '';

    container.innerHTML = [
      '<header class="ed-header">',
      '<div class="ed-wrap">',
      '<a class="ed-brand" href="#top">', store.storeLogoUrl ? '<img src="' + S.esc(S.img(store.storeLogoUrl)) + '" alt="' + S.esc(store.storeName || '') + '">' : '', '<span>' + S.esc(store.storeName || '') + '</span></a>',
      '<nav class="ed-nav" aria-label="' + kit.t('nav', 'قائمة التنقل', 'Navigation') + '"><a href="#ed-featured">' + kit.t('featured', 'مختارات', 'Featured') + '</a><a href="#ed-products">' + kit.t('products', 'المنتجات', 'Products') + '</a><a href="#ed-about">' + kit.t('about', 'عن المتجر', 'About') + '</a></nav>',
      '<div class="ed-tools">',
      '<input type="search" data-search class="ed-search" placeholder="' + kit.t('searchPlaceholder', 'ابحث عن منتج...', 'Search products...') + '" aria-label="' + kit.t('search', 'البحث', 'Search') + '">',
      '<button type="button" class="ed-icon" data-toggle-favs aria-pressed="false" aria-label="' + kit.t('favorites', 'المفضلة', 'Favorites') + '"><i class="fa-regular fa-heart" aria-hidden="true"></i><span class="ed-badge" data-fav-badge hidden>0</span></button>',
      kit.enableCart ? '<button type="button" class="ed-icon" data-open-cart aria-label="' + kit.t('cart', 'السلة', 'Cart') + '"><i class="fa-solid fa-cart-shopping" aria-hidden="true"></i><span class="ed-badge" data-cart-badge hidden>0</span></button>' : '',
      '</div></div></header>',
      '<section class="ed-hero" id="top">',
      '<div class="ed-wrap ed-hero-inner">',
      '<div class="ed-hero-copy"><p class="ed-kicker">' + kit.t('featured', 'مختارات', 'Featured') + '</p>',
      '<h1>' + S.esc(store.storeName || '') + '</h1>',
      heroText ? '<p class="ed-lede">' + S.esc(heroText) + '</p>' : '',
      '<a class="btn btn-primary" href="#ed-products">' + kit.t('products', 'تصفح المنتجات', 'Browse products') + '</a></div>',
      heroImage ? '<div class="ed-hero-media"><img src="' + S.esc(S.img(heroImage)) + '" alt="" decoding="async"></div>' : '',
      '</div></section>',
      '<nav class="ed-cats" aria-label="' + kit.t('categories', 'الأقسام', 'Categories') + '"><div class="ed-wrap">',
      '<button type="button" class="ed-pill is-active" data-cid="all" aria-pressed="true">' + kit.t('all', 'الكل', 'All') + '</button>',
      cats.map(c => '<button type="button" class="ed-pill" data-cid="' + S.esc(c._id) + '" aria-pressed="false">' + S.esc(c.name) + '</button>').join(''),
      (admin.extraSection && admin.extraSection.enabled && admin.extraSection.url && admin.extraSection.label ? '<a class="ed-pill" href="' + S.esc(S.url(admin.extraSection.url, '#')) + '" target="_blank" rel="noopener">' + S.esc(admin.extraSection.label) + '</a>' : ''),
      '</div></nav>',
      '<section class="ed-section" id="ed-featured"><div class="ed-wrap">',
      '<h2 class="ed-title">' + kit.t('featured', 'منتجات مختارة', 'Featured products') + '</h2>',
      '<div class="ed-featured">' + list.slice(0, 3).map(p => card(kit, p)).join('') + '</div>',
      '</div></section>',
      '<section class="ed-section" id="ed-products"><div class="ed-wrap">',
      '<h2 class="ed-title" data-grid-title>' + kit.t('allProducts', 'كل المنتجات', 'All products') + '</h2>',
      '<div class="ed-grid" data-grid></div>',
      '<div class="ed-more"><button type="button" class="btn btn-outline" data-load-more>' + kit.t('loadMore', 'عرض المزيد', 'Load more') + '</button></div>',
      '</div></section>',
      '<section class="ed-section ed-about" id="ed-about"><div class="ed-wrap">',
      '<h2 class="ed-title">' + kit.t('about', 'عن المتجر', 'About the store') + '</h2>',
      '<p>' + S.esc(store.storeDescription || kit.t('aboutDefault', 'مرحبا بك في متجرنا.', 'Welcome to our store.')) + '</p>',
      '</div></section>',
      '<footer class="ed-footer"><div class="ed-wrap">',
      '<div class="ed-foot-brand"><strong>' + S.esc(store.storeName || '') + '</strong><p>' + S.esc(store.footerText || '') + '</p></div>',
      '<div class="ed-foot-contact">',
      store.whatsapp ? '<a href="https://wa.me/' + S.digits(store.whatsapp) + '" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> ' + S.esc(store.whatsapp) + '</a>' : '',
      store.mobilePhone ? '<a href="tel:' + S.tel(store.mobilePhone) + '"><i class="fa-solid fa-phone" aria-hidden="true"></i> ' + S.esc(store.mobilePhone) + '</a>' : '',
      store.email ? '<a href="mailto:' + S.mail(store.email) + '"><i class="fa-regular fa-envelope" aria-hidden="true"></i> ' + S.esc(store.email) + '</a>' : '',
      store.address ? '<span><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ' + S.esc(store.address) + '</span>' : '',
      '</div></div><div class="ed-copy">© ' + new Date().getFullYear() + ' ' + S.esc(store.storeName || '') + ' - ' + kit.t('rights', 'جميع الحقوق محفوظة', 'All rights reserved') + '</div></footer>'
    ].join('');

    kit.gridEl = container.querySelector('[data-grid]');
    kit.titleEl = container.querySelector('[data-grid-title]');
    kit.config.gridEl = kit.gridEl;
    kit.config.titleEl = kit.titleEl;
    kit.config.onState = (state) => {
      const featured = container.querySelector('#ed-featured');
      if (!featured) return;
      const filtered = state.showFavs || !!state.query || (state.category && state.category !== 'all');
      featured.hidden = filtered || list.length <= 3;
    };
    kit.decorate(container);
    kit.apply();
    kit.updateCartBadge();
    kit.mountSupport();
  }

  function showProduct(p, options){
    if (!activeKit) return false;
    return activeKit.showProduct(p, options || {});
  }

  window.StoreLandingTemplates[id] = { render, showProduct, localeVersion: 'a6-20261230-r2' };
})();
