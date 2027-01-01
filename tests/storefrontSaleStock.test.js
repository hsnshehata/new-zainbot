'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cldCode = fs.readFileSync(path.join(__dirname, '..', 'public/js/cloudinary-delivery.js'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'public/js/storefront-safe.js'), 'utf8');
const win = { };
const sandbox = { window: win, globalThis: win, document: { documentElement: { lang: 'ar' } }, location: { href: 'https://zainbot.com/store/demo/landing' }, URL };
vm.runInNewContext(cldCode, sandbox, { filename: 'cloudinary-delivery.js' });
vm.runInNewContext(code, sandbox, { filename: 'storefront-safe.js' });
const S = win.StorefrontSafe;
const cld = win.cloudinaryDeliveryUrl;

test('sale badge shows percent and old price', () => {
  const html = S.priceBlock({ price: 100, currency: 'EGP', hasOffer: true, originalPrice: 100, discountedPrice: 75 });
  assert.match(html, /-25%/);
  assert.match(html, /<del/);
  assert.doesNotMatch(S.priceBlock({ price: 100, currency: 'EGP' }), /<del/);
});
test('out of stock and low stock labels', () => {
  assert.equal(S.outOfStock({ stock: 0 }), true);
  assert.equal(S.outOfStock({ stock: 0, stockTracked: false }), false);
  assert.match(S.stockLabel({ stock: 0 }), /نفد المخزون/);
  assert.match(S.stockLabel({ stock: 3 }), /باقي 3/);
  assert.equal(S.stockLabel({ stock: 50 }), '');
});

test('product controller accepts the string "true" for hasOffer (multipart sends strings)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'server', 'controllers', 'productController.js'), 'utf8');
  assert.equal((src.match(/\["yes", "true", "on", "1"\]\.includes\(String\(hasOffer\)/g) || []).length, 2);
});

test('cloudinary delivery helper inserts f_auto,q_auto on plain Cloudinary URLs and is idempotent', () => {
  const plain = 'https://res.cloudinary.com/demo/image/upload/v1734000000/zainbot-store/shirt.jpg';
  const expected = 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1734000000/zainbot-store/shirt.jpg';
  assert.equal(cld(plain), expected);
  assert.equal(cld(cld(plain)), expected);
  assert.equal(S.img(plain), expected);
  assert.equal(S.img(S.img(plain)), expected);

  const noVersion = 'https://res.cloudinary.com/demo/image/upload/zainbot-store/shirt.jpg?v=2#top';
  assert.equal(cld(noVersion), 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/zainbot-store/shirt.jpg?v=2#top');

  const rootAsset = 'https://res.cloudinary.com/demo/image/upload/shirt.jpg';
  assert.equal(cld(rootAsset), 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/shirt.jpg');
});

test('cloudinary delivery helper leaves already-transformed Cloudinary URLs untouched', () => {
  const cases = [
    'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v1734000000/zainbot-store/shirt.jpg',
    'https://res.cloudinary.com/demo/image/upload/c_limit,w_1200,h_1200,q_auto,f_auto/v1734000000/zainbot-store/shirt.jpg',
    'https://res.cloudinary.com/demo/image/upload/w_400/v1734000000/zainbot-store/shirt.jpg',
    'https://res.cloudinary.com/demo/image/upload/t_product_thumb/v1734000000/shirt.jpg',
    'https://res.cloudinary.com/demo/image/upload/s--AbCd1234--/v1734000000/shirt.jpg',
  ];
  for (const u of cases) {
    assert.equal(cld(u), u);
    assert.equal(S.img(u), u);
  }
});

test('cloudinary delivery helper leaves non-Cloudinary URLs, non-upload paths, relative paths, and data URIs untouched', () => {
  const untouched = [
    'https://i.ibb.co/7JJScM0Q/zain-ai.png',
    'https://cdn.merchant.example/image/upload/v1/product.jpg',
    'https://res.cloudinary.com.evil.example/demo/image/upload/v1/product.jpg',
    'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4',
    'https://res.cloudinary.com/demo/image/fetch/https://example.com/a.jpg',
    '/icons/icon-512.png',
    'images/product.png',
    'data:image/png;base64,iVBORw0KGgo=',
    'data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E',
  ];
  for (const u of untouched) {
    assert.equal(cld(u), u);
    assert.equal(S.img(u), u);
  }
  // Non-image links via S.url must never be rewritten.
  const plain = 'https://res.cloudinary.com/demo/image/upload/v1/file.jpg';
  assert.equal(S.url(plain), plain);
});

test('storefront loader wires cloudinary-delivery.js before storefront-safe.js', () => {
  const landingHtml = fs.readFileSync(path.join(__dirname, '..', 'public/landing.html'), 'utf8');
  const landingJs = fs.readFileSync(path.join(__dirname, '..', 'public/js/store-landing.js'), 'utf8');
  assert.match(landingHtml, /\/js\/cloudinary-delivery\.js\?v=/);
  assert.ok(landingJs.indexOf('/js/cloudinary-delivery.js') < landingJs.indexOf('/js/storefront-safe.js'));
});

test('layout1 and layout2 lazy-load below-the-fold images and keep above-the-fold hero images eager', () => {
  for (const file of ['layout1.js', 'layout2.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public/js', file), 'utf8');

    // Cart item + product card images match layout3.js: loading="lazy" decoding="async".
    const productImgMatches = src.match(/<img src="\$\{S\.img\(p\.imageUrl,'\/icons\/icon-512\.png'\)\}" alt="\$\{S\.esc\(p\.productName\)\}" loading="lazy" decoding="async">/g) || [];
    assert.equal(productImgMatches.length, 2, `${file}: cart item and productCard images must be lazy + async`);

    // Product detail gallery thumbs match layout3.js: loading="lazy" decoding="async".
    const thumb = src.match(/<button data-idx="\$\{i\}"><img [^>]*><\/button>/);
    assert.ok(thumb, `${file}: detail gallery thumbnails must exist`);
    assert.match(thumb[0], /src="\$\{S\.img\(src\)\}"/, `${file}: thumbnail image source`);
    assert.match(thumb[0], /alt="[^"]+"/, `${file}: thumbnail alt text`);
    assert.match(thumb[0], /loading="lazy" decoding="async"/, `${file}: detail gallery thumbnails must be lazy + async`);

    // Footer logo is below the fold: loading="lazy" decoding="async".
    assert.match(
      src,
      /<img src="\$\{S\.img\(store\.storeLogoUrl\)\}" alt="\$\{S\.esc\(store\.storeName\)\}" style="width:72px;height:72px;" loading="lazy" decoding="async">/,
      `${file}: footer logo must be lazy + async`
    );

    // Above-the-fold header logo, hero banner, modal main image, and fixed support button stay eager (no loading="lazy").
    const headerBlock = src.match(/function renderHeader[\s\S]*?^  \}/m)[0];
    assert.match(headerBlock, /<img src="\$\{S\.img\(store\.storeLogoUrl\)\}" alt="\$\{S\.esc\(store\.storeName\)\}">/, `${file}: header logo must remain eager`);
    assert.doesNotMatch(headerBlock, /loading="lazy"/, `${file}: header logo must remain eager`);

    const bannerBlock = src.match(/function renderBanner[\s\S]*?^  \}/m)[0];
    assert.match(bannerBlock, /<img class="banner-img" src="\$\{S\.img\(b\.imageUrl\)\}" alt="[^"]+">/, `${file}: hero banner must remain eager`);
    assert.doesNotMatch(bannerBlock, /loading="lazy"/, `${file}: hero banner must not be lazy`);

    assert.match(
      src,
      /<div class="main"><img src="\$\{S\.img\(images\[0\],'\/icons\/icon-512\.png'\)\}" alt="\$\{S\.esc\(p\.productName\)\}" decoding="async"><\/div>/,
      `${file}: product detail main image must decode async without lazy`
    );

    const supportBlock = src.match(/function mountSupportWidget[\s\S]*?^  \}/m)[0];
    assert.match(supportBlock, /<img id="supportButton"/, `${file}: fixed support button must exist`);
    assert.doesNotMatch(supportBlock, /loading="lazy"/, `${file}: fixed support button must remain eager`);

    // Exactly 4 of the 8 <img> sites get loading="lazy" (cart item, product card, footer logo, gallery thumbs).
    assert.equal((src.match(/<img\b/g) || []).length, 8, `${file}: expected 8 img sites`);
    assert.equal((src.match(/loading="lazy"/g) || []).length, 4, `${file}: expected 4 lazy img sites`);
  }
});
