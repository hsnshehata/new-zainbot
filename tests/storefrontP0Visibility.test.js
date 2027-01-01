'use strict';

// Storefront P0 visibility (Codex patch p0-store-v2-223d131c):
// the header cart icon only exists when the merchant enabled the cart, the
// footer drops a "follow us" / "contact us" column that has nothing in it,
// and the layout3 support button only exists when the support widget is on.
// These are template literals inside the layout factories, so the contract is
// asserted against the source, and the interaction bindings are asserted to
// stay null-guarded so a missing button can never throw.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const layout1 = read('public/js/layout1.js');
const layout2 = read('public/js/layout2.js');
const layout3 = read('public/js/layout3.js');

const lineWith = (source, needle) => source.split('\n').filter((line) => line.includes(needle));

test('layout1 header cart icon is gated on enableCart', () => {
  const lines = lineWith(layout1, '<button type="button" class="icon cart"');
  assert.equal(lines.length, 1, 'exactly one header cart icon');
  assert.match(lines[0], /\$\{store\?\.adminConfig\?\.enableCart\?/, 'cart icon must be conditional');
});

test('layout2 header cart icon is gated on enableCart', () => {
  const lines = lineWith(layout2, '<button type="button" class="icon cart"');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /\$\{store\?\.adminConfig\?\.enableCart\?/);
});

test('layout3 top bar cart and support buttons are gated', () => {
  const cartLines = lineWith(layout3, 'class="util-btn go-cart"');
  assert.equal(cartLines.length, 1);
  assert.match(cartLines[0], /\$\{store\?\.adminConfig\?\.enableCart\?/);

  const supportLines = lineWith(layout3, 'class="util-btn go-support"');
  assert.equal(supportLines.length, 1);
  assert.match(supportLines[0], /\$\{\(store\?\.adminConfig\?\.supportWidget\?\.enabled && store\?\.adminConfig\?\.supportWidget\?\.chatLink\)\?/);
});

const vm = require('node:vm');
const extract = (source, from, to) => {
  const i = source.indexOf(from);
  const j = source.indexOf(to, i + from.length);
  assert.ok(i >= 0 && j > i, `missing ${from}`);
  return source.slice(i, j);
};
// Render the real footer with the file's own locale helpers and socialIcons.
function footerRenderer(name, source) {
  const helpers = name === 'layout3'
    ? extract(source, 'function text(', 'function productHref(')
    : extract(source, 'function uiText(', 'function productHref(');
  const socialStart = source.indexOf('function socialIcons(');
  const social = source.slice(socialStart, source.indexOf('\n  function ', socialStart + 10));
  const footer = extract(source, 'function renderFooter(store){', '  function attachInteractions(root, ctx){');
  const S = {
    esc: String, img: String,
    url: (u) => u || '#', digits: (v) => String(v).replace(/\D/g, ''),
    tel: (v) => String(v), mail: (v) => String(v),
  };
  const ctx = { S, window: {}, document: { documentElement: { lang: 'ar' } } };
  return vm.runInNewContext(`${helpers}\n${social}\n${footer}\nrenderFooter`, ctx);
}

for (const [name, source] of [['layout1', layout1], ['layout2', layout2], ['layout3', layout3]]) {
  test(`${name} footer hides an empty follow-us column and an empty contact column`, () => {
    const renderFooter = footerRenderer(name, source);
    const empty = renderFooter({ storeName: 'Demo', footerText: '' });
    assert.ok(!empty.includes('تابعنا'), 'follow-us column must be hidden when there are no socials');
    assert.ok(!empty.includes('تواصل معنا'), 'contact column must be hidden when there are no contacts');

    const withSocial = renderFooter({ storeName: 'Demo', socialLinks: { facebook: 'https://facebook.com/demo' } });
    assert.ok(withSocial.includes('تابعنا'), 'follow-us column shows when socials exist');
    assert.ok(!withSocial.includes('تواصل معنا'), 'contact column stays hidden without contacts');

    for (const field of ['whatsapp', 'mobilePhone', 'landline', 'email', 'address']) {
      const withContact = renderFooter({ storeName: 'Demo', [field]: field === 'email' ? 'a@b.co' : '0100000000' });
      assert.ok(withContact.includes('تواصل معنا'), `contact column shows when ${field} is set`);
    }
  });
}

test('a missing cart or support button can never throw in its binding', () => {
  assert.match(layout1, /const headerCart = root\.querySelector\('\.icons \.cart'\);\s*\n\s*if \(headerCart\)/);
  assert.match(layout2, /const headerCart = root\.querySelector\('\.icons \.cart'\);\s*\n\s*if \(headerCart\)/);
  assert.match(layout3, /const goCartBtn = container\.querySelector\('\.go-cart'\);\s*\n\s*if \(goCartBtn\)/);
  assert.match(layout3, /const btn = root\.querySelector\('\.go-support'\);/);
  for (const source of [layout1, layout2]) {
    assert.match(source, /const el = document\.querySelector\('\.header-classic \.icon\.cart \.badge'\);\s*\n\s*if \(!el\) return;/);
  }
  assert.match(layout3, /const topBadge = document\.querySelector\('\.top-utility-bar \.go-cart \.badge'\);\s*\n\s*if \(topBadge\)/);
});

test('the floating cart button keeps its own enableCart gate', () => {
  for (const source of [layout1, layout2, layout3]) {
    const mount = source.slice(source.indexOf('function mountCartFab'));
    assert.match(mount.slice(0, 200), /if \(!STORE_REF\?\.adminConfig\?\.enableCart\) return;/, 'fab must stay gated');
  }
});

test('pricing, stock and merchant settings are untouched by the P0 change', () => {
  assert.match(layout1, /function productCard\(p, enableCart\)/);
  assert.match(layout1, /\$\{enableCart\?`<button class="btn btn-primary" data-add=/);
  assert.match(layout1, /if \(!STORE_REF\?\.adminConfig\?\.enableCart\) return; \/\/ لو السلة مقفولة/);
});
