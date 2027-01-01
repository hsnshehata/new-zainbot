'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pub = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(pub, 'dashboard.html'), 'utf8');
const code = fs.readFileSync(path.join(pub, 'js', 'dashboard-store.js'), 'utf8');
const main = fs.readFileSync(path.join(pub, 'js', 'dashboard_new.js'), 'utf8');
const translations = fs.readFileSync(path.join(pub, 'js', 'dashboard-translations.js'), 'utf8');
const lazy = fs.readFileSync(path.join(pub, 'js', 'dashboard-lazy.js'), 'utf8');
const preview = fs.readFileSync(path.join(pub, 'js', 'dashboard-store-template-preview.js'), 'utf8');

test('dashboard has a Store menu item, page section and a lazily loaded store chunk', () => {
  assert.match(html, /data-target="page-store"/);
  assert.match(html, /<section id="page-store" class="db-page">/);
  assert.match(html, /<div id="storePageRoot">/);
  // Point 22: the store suite left the eager list and is loaded on first use.
  assert.match(html, /js\/dashboard-lazy\.js/);
  assert.doesNotMatch(
    html, /<script src="js\/dashboard-store\.js/,
    'the store suite must not be an eager script any more'
  );
  assert.match(lazy, /'\/js\/dashboard-store\.js(\?v=[A-Za-z0-9._-]+)?'/, 'the loader map must carry the store suite');
  assert.match(translations, /menu_store: 'Store'/);
  assert.match(translations, /menu_store: 'المتجر'/);
  assert.match(main, /tabId === 'page-store'/);
});

test('module has matching AR and EN text and sanitizes link input', () => {
  const win = { location: { origin: 'https://zainbot.com' }, document: {} };
  vm.runInNewContext(code, { window: win, globalThis: win }, { filename: 'dashboard-store.js' });
  const { _text, _normalizeLink } = win.ZainBotStore;
  assert.deepEqual(Object.keys(_text.en).sort(), Object.keys(_text.ar).sort());
  assert.equal(_normalizeLink('  My Shop!! 2 '), 'my-shop-2');
  assert.equal(_normalizeLink('<script>'), 'script');
});

test('create flow posts the selected agent and keeps the cart on', () => {
  assert.match(code, /selectedBotId: String\(ctx\.bot\._id\)/);
  assert.match(code, /enableCart: true/);
  assert.match(code, /\/api\/stores\/mine\?botId=/);
});

test('the preview note says the images are the layout only, not the merchant store', () => {
  const win = { location: { origin: 'https://zainbot.com' }, document: {} };
  vm.runInNewContext(code, { window: win, globalThis: win }, { filename: 'dashboard-store.js' });
  const { _text } = win.ZainBotStore;
  assert.equal(_text.en.preview_note,
    'These images show the template layout only and do not reflect unsaved appearance changes. Previewing does not save or change your selection.');
  assert.equal(_text.ar.preview_note,
    'الصور توضح شكل القالب فقط، ولا تعكس تغييرات المظهر غير المحفوظة. المعاينة لا تحفظ ولا تغيّر اختيارك.');
  assert.equal(Object.keys(_text.en).sort().join(','), Object.keys(_text.ar).sort().join(','), 'both languages carry the same keys');
});

test('the saved-version line is the settings screen only', () => {
  const win = { location: { origin: 'https://zainbot.com' }, document: {} };
  vm.runInNewContext(code, { window: win, globalThis: win }, { filename: 'dashboard-store.js' });
  const { _text } = win.ZainBotStore;
  assert.equal(_text.en.preview_note_saved, 'Open store shows the saved version.');
  assert.equal(_text.ar.preview_note_saved, 'زر «فتح المتجر» يعرض النسخة المحفوظة.');
  // The create screen has no "Open store" button, so promising it there would be a lie.
  assert.match(code, /function mountTemplatePreview\(el, screen\)/);
  assert.match(code, /noteSaved: screen === 'settings' \? t\('preview_note_saved'\) : ''/);
  assert.match(code, /mountTemplatePreview\(el\);/, 'the create screen passes no screen');
  assert.match(code, /mountTemplatePreview\(el, 'settings'\);/, 'the settings screen asks for the line');
  // The renderer prints the second line only when the screen supplied it.
  const win2 = { document: {} };
  vm.runInNewContext(preview, { window: win2, globalThis: win2 }, { filename: 'dashboard-store-template-preview.js' });
  const P = win2.ZainBotStoreTemplatePreview;
  const base = { layout: 'layout1', lang: 'ar', layouts: ['layout1'], layoutLabel: 'قالب' };
  const withSaved = P.panelMarkup(Object.assign({}, base, { labels: { note: 'الملاحظة', noteSaved: 'زر «فتح المتجر» يعرض النسخة المحفوظة.' } }));
  const without = P.panelMarkup(Object.assign({}, base, { labels: { note: 'الملاحظة' } }));
  assert.match(withSaved, /data-store-preview-note-saved[^>]*>زر «فتح المتجر» يعرض النسخة المحفوظة\.</);
  assert.match(withSaved, /الملاحظة/, 'the shared note is still printed');
  assert.doesNotMatch(without, /data-store-preview-note-saved/, 'no saved-version line without the screen asking for it');
  assert.doesNotMatch(without, /فتح المتجر/, 'and no stray text about the button');
});

test('the store link card keeps its code, copy button and open button', () => {
  // Scope of P2-03 is text only: the address stays a code block, not a new link.
  assert.match(code, /<code dir="ltr" data-store-url/);
  assert.match(code, /data-store-copy/);
  assert.match(code, /<a class="btn btn-primary btn-sm" href="' \+ esc\(url\) \+ '" target="_blank" rel="noopener">/);
  assert.doesNotMatch(code, /data-store-url-link/);
});
