'use strict';
// public/js/layout6.js
// القالب السادس: Commerce — شبكة كثيفة، سعر وسلة في الواجهة، بحث دائم.
// خيار إضافي فقط: لا يلمس layout1–3 ولا الافتراضي، ويعتمد على الـAPI الحقيقي.
(function(){
  window.StoreLandingTemplates = window.StoreLandingTemplates || {};
  const id = 'layout6';
  const S = window.StorefrontSafe || {};
  let activeKit = null;

  function card(kit, p){
    const esc = S.esc || (v => String(v == null ? '' : v));
    const href = kit.productHref(p._id);
    const out = S.outOfStock ? S.outOfStock(p) : false;
    const fav = kit.isFavorite(p._id);
    const sale = S.saleInfo ? S.saleInfo(p) : null;
    return [
      '<article class="cm-card">',
      '<a class="cm-card-media" href="', esc(href), '" data-view="', esc(p._id), '">',
      '<img src="', esc(S.img(p.imageUrl || '/icon-512.png')), '" alt="', esc(p.productName || ''), '" loading="lazy" decoding="async">',
      sale ? '<span class="cm-flag">-' + esc(sale.pct) + '%</span>' : '',
      '</a>',
      '<div class="cm-card-body">',
      '<h3 class="cm-name"><a href="', esc(href), '" data-view="', esc(p._id), '">', esc(p.productName || ''), '</a></h3>',
      '<div class="cm-price">', S.priceBlock ? S.priceBlock(p) : '', S.stockLabel ? S.stockLabel(p) : '', '</div>',
      '<div class="cm-actions">',
      kit.enableCart ? '<button type="button" class="cm-add" data-add="' + esc(p._id) + '"' + (out ? ' disabled aria-disabled="true"' : '') + '><i class="fa-solid fa-cart-plus" aria-hidden="true"></i> ' + (out ? kit.t('outOfStock', 'نفد', 'Sold out') : kit.t('addToCart', 'أضف للسلة', 'Add to cart')) + '</button>' : '',
      '<button type="button" class="cm-icon', fav ? ' is-active' : '', '" data-fav="', esc(p._id), '" aria-pressed="', String(fav), '" aria-label="', kit.t('favoriteAdd', 'أضف للمفضلة', 'Add to favorites'), '"><i class="', fav ? 'fa-solid fa-heart' : 'fa-regular fa-heart', '" aria-hidden="true"></i></button>',
      '<button type="button" class="cm-icon" data-share="', esc(p._id), '" aria-label="', kit.t('share', 'مشاركة', 'Share'), '"><i class="fa-solid fa-share-nodes" aria-hidden="true"></i></button>',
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
      gridEl: null, titleEl: null,
      emptyText: () => kit.t('noMatchingProducts', 'لا توجد منتجات مطابقة', 'No matching products')
    });
    activeKit = kit;

    container.innerHTML = [
      '<header class="cm-header">',
      '<div class="cm-wrap">',
      '<a class="cm-brand" href="#cm-top">', store.storeLogoUrl ? '<img src="' + S.esc(S.img(store.storeLogoUrl)) + '" alt="' + S.esc(store.storeName || '') + '">' : '', '<strong>' + S.esc(store.storeName || '') + '</strong></a>',
      '<div class="cm-search-wrap"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input type="search" data-search class="cm-search" placeholder="' + kit.t('searchPlaceholder', 'ابحث عن منتج...', 'Search products...') + '" aria-label="' + kit.t('search', 'البحث', 'Search') + '"></div>',
      '<div class="cm-tools">',
      '<button type="button" class="cm-icon" data-toggle-favs aria-pressed="false" aria-label="' + kit.t('favorites', 'المفضلة', 'Favorites') + '"><i class="fa-regular fa-heart" aria-hidden="true"></i><span class="cm-badge" data-fav-badge hidden>0</span></button>',
      kit.enableCart ? '<button type="button" class="cm-cart-btn" data-open-cart aria-label="' + kit.t('cart', 'السلة', 'Cart') + '"><i class="fa-solid fa-cart-shopping" aria-hidden="true"></i><span class="cm-badge" data-cart-badge hidden>0</span></button>' : '',
      '</div></div>',
      '<nav class="cm-cats" aria-label="' + kit.t('categories', 'الأقسام', 'Categories') + '"><div class="cm-wrap">',
      '<button type="button" class="cm-pill is-active" data-cid="all" aria-pressed="true">' + kit.t('all', 'الكل', 'All') + '</button>',
      cats.map(c => '<button type="button" class="cm-pill" data-cid="' + S.esc(c._id) + '" aria-pressed="false">' + S.esc(c.name) + '</button>').join(''),
      (admin.extraSection && admin.extraSection.enabled && admin.extraSection.url && admin.extraSection.label ? '<a class="cm-pill" href="' + S.esc(S.url(admin.extraSection.url, '#')) + '" target="_blank" rel="noopener">' + S.esc(admin.extraSection.label) + '</a>' : ''),
      '</div></nav></header>',
      '<main class="cm-main" id="cm-top"><div class="cm-wrap">',
      '<div class="cm-head"><h1 class="cm-title" data-grid-title>' + kit.t('allProducts', 'كل المنتجات', 'All products') + '</h1>',
      '<span class="cm-count" data-count>' + list.length + ' ' + kit.t('productsCount', 'منتج', 'items') + '</span></div>',
      '<div class="cm-grid" data-grid></div>',
      '<div class="cm-more"><button type="button" class="btn btn-outline" data-load-more>' + kit.t('loadMore', 'عرض المزيد', 'Load more') + '</button></div>',
      '</div></main>',
      '<footer class="cm-footer"><div class="cm-wrap">',
      '<div><strong>' + S.esc(store.storeName || '') + '</strong><p>' + S.esc(store.footerText || store.storeDescription || '') + '</p></div>',
      '<div class="cm-contacts">',
      store.whatsapp ? '<a href="https://wa.me/' + S.digits(store.whatsapp) + '" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> ' + S.esc(store.whatsapp) + '</a>' : '',
      store.mobilePhone ? '<a href="tel:' + S.tel(store.mobilePhone) + '"><i class="fa-solid fa-phone" aria-hidden="true"></i> ' + S.esc(store.mobilePhone) + '</a>' : '',
      store.email ? '<a href="mailto:' + S.mail(store.email) + '"><i class="fa-regular fa-envelope" aria-hidden="true"></i> ' + S.esc(store.email) + '</a>' : '',
      store.address ? '<span><i class="fa-solid fa-location-dot" aria-hidden="true"></i> ' + S.esc(store.address) + '</span>' : '',
      '</div></div><div class="cm-copy">© ' + new Date().getFullYear() + ' ' + S.esc(store.storeName || '') + ' - ' + kit.t('rights', 'جميع الحقوق محفوظة', 'All rights reserved') + '</div></footer>'
    ].join('');

    kit.gridEl = container.querySelector('[data-grid]');
    kit.titleEl = container.querySelector('[data-grid-title]');
    kit.config.gridEl = kit.gridEl;
    kit.config.titleEl = kit.titleEl;
    kit.config.onState = (state, visible) => {
      const count = container.querySelector('[data-count]');
      if (count) count.textContent = visible.length + ' ' + kit.t('productsCount', 'منتج', 'items');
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
