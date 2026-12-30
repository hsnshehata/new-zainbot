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

for (const [name, source] of [['layout1', layout1], ['layout2', layout2], ['layout3', layout3]]) {
  test(`${name} footer hides an empty follow-us column and an empty contact column`, () => {
    const socialLines = lineWith(source, '<strong>تابعنا</strong>');
    assert.equal(socialLines.length, 1);
    const socialIndex = source.indexOf('<strong>تابعنا</strong>');
    const socialWrapper = source.slice(Math.max(0, socialIndex - 80), socialIndex);
    assert.match(socialWrapper, /\$\{socials\?`<div>/, 'follow-us column must be conditional on socials');

    const contactIndex = source.indexOf('<strong>تواصل معنا</strong>');
    assert.notEqual(contactIndex, -1);
    const contactWrapper = source.slice(Math.max(0, contactIndex - 120), contactIndex);
    assert.match(contactWrapper, /\$\{\(hasContacts\|\|actions\)\?`<div>/, 'contact column must be conditional');

    const hasContacts = lineWith(source, 'const hasContacts = Boolean(');
    assert.equal(hasContacts.length, 1, 'hasContacts must be computed from the contact fields');
    assert.match(hasContacts[0], /whatsapp/);
    assert.match(hasContacts[0], /mobilePhone/);
    assert.match(hasContacts[0], /landline/);
    assert.match(hasContacts[0], /email/);
    assert.match(hasContacts[0], /address/);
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
