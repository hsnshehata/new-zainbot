'use strict';

// Static template preview on the Store settings page.
//
// Locks the two things this feature must never do: change the #storeLayout
// <select> (or its save payload), and reach outside the dashboard bundle
// (no storefront CSS/JS, no runtime import, no external image URLs).
// Also checks the 20 shipped preview assets really are 390x1100 / 1280x1100.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const workspace = path.resolve(__dirname, '..');
const modulePath = path.join(workspace, 'public', 'js', 'dashboard-store-template-preview.js');
const storePath = path.join(workspace, 'public', 'js', 'dashboard-store.js');
const lazyPath = path.join(workspace, 'public', 'js', 'dashboard-lazy.js');
const assetsDir = path.join(workspace, 'public', 'img', 'store-templates');

const moduleSource = fs.readFileSync(modulePath, 'utf8');
const storeSource = fs.readFileSync(storePath, 'utf8');
const lazySource = fs.readFileSync(lazyPath, 'utf8');

const LAYOUTS = ['layout1', 'layout2', 'layout3', 'layout5', 'layout6'];
const LANGS = ['ar', 'en'];
const WIDTHS = [390, 1280];

function pngSize(buffer) {
  assert.equal(buffer.slice(1, 4).toString('ascii'), 'PNG', 'not a PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// ---------- minimal fake DOM ----------

function makeDoc() {
  const docListeners = {};
  const doc = {
    activeElement: null,
    listeners: docListeners,
    addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
    },
    dispatch(type, ev) { (docListeners[type] || []).forEach((fn) => fn(ev)); },
  };
  return doc;
}

function makeElement(doc, tag) {
  const listeners = {};
  const attrs = {};
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    innerHTML: '',
    hidden: true,
    focused: false,
    attrs,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    dispatch(type, ev) { (listeners[type] || []).forEach((fn) => fn(ev)); },
    setAttribute(name, value) { attrs[name] = String(value); },
    getAttribute(name) { return attrs[name] === undefined ? null : attrs[name]; },
    removeAttribute(name) { delete attrs[name]; },
    focus() { this.focused = true; doc.activeElement = this; },
    querySelectorAll(selector) {
      const pick = /\[data-store-template-preview-pick\]/;
      if (pick.test(selector)) {
        this._picks = this._picks || {};
        const ids = [...this.innerHTML.matchAll(/data-store-template-preview-pick="([^"]+)"/g)].map((m) => m[1]);
        return ids.map((id) => {
          if (!this._picks[id]) {
            const btn = makeElement(doc, 'button');
            btn.getAttribute = (name) => (name === 'data-store-template-preview-pick' ? id : attrs[name] === undefined ? null : attrs[name]);
            this._picks[id] = btn;
          }
          return this._picks[id];
        });
      }
      return [];
    },
    querySelector(selector) {
      const pickMatch = selector.match(/^\[data-store-template-preview-pick="([^"]+)"\]$/);
      if (pickMatch) {
        const all = this.querySelectorAll('[data-store-template-preview-pick]');
        return all.find((b) => b.getAttribute('data-store-template-preview-pick') === pickMatch[1]) || null;
      }
      if (selector === '[data-store-template-preview-close]') {
        if (!this.innerHTML.includes('data-store-template-preview-close')) return null;
        this._close = this._close || makeElement(doc, 'button');
        return this._close;
      }
      return null;
    },
  };
  return el;
}

function loadModule(doc) {
  const sandbox = { document: doc, console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(moduleSource, sandbox, { filename: 'dashboard-store-template-preview.js' });
  return sandbox.ZainBotStoreTemplatePreview;
}

function makeSelect(doc, value) {
  const el = makeElement(doc, 'select');
  const writes = [];
  let current = value;
  Object.defineProperty(el, 'value', {
    get() { return current; },
    set(next) { writes.push(next); current = next; },
  });
  el.writes = writes;
  return el;
}

const LABELS = {
  title: 'Template preview',
  close: 'Close preview',
  note: 'Static preview images: they show the template design only, not your store data.',
  mobile: 'Mobile 390px',
  desktop: 'Desktop 1280px',
  alt: 'static template preview',
};

// ---------- assets ----------

test('24 preview assets ship locally at the right pixel sizes', () => {
  const files = fs.readdirSync(assetsDir).filter((name) => name.endsWith('.png')).sort();
  assert.equal(files.length, 24, `expected 20 hero + 4 catalog assets, found ${files.length}`);
  for (const layout of LAYOUTS) {
    for (const lang of LANGS) {
      for (const width of WIDTHS) {
        const file = path.join(assetsDir, `${layout}-${lang}-${width}.png`);
        assert.ok(fs.existsSync(file), `missing ${path.basename(file)}`);
        const size = pngSize(fs.readFileSync(file));
        assert.equal(size.width, width, `${path.basename(file)} width`);
        assert.equal(size.height, 1100, `${path.basename(file)} height`);
      }
    }
  }
  // layout3 also ships supplemental catalog frames (products grid, same fixture).
  for (const lang of LANGS) {
    for (const width of WIDTHS) {
      const file = path.join(assetsDir, `layout3-${lang}-${width}-catalog.png`);
      assert.ok(fs.existsSync(file), `missing ${path.basename(file)}`);
      const size = pngSize(fs.readFileSync(file));
      assert.equal(size.width, width, `${path.basename(file)} width`);
      assert.equal(size.height, 1100, `${path.basename(file)} height`);
    }
  }
});

test('every layout/lang/width maps to a local dashboard asset', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);
  for (const layout of LAYOUTS) {
    for (const lang of LANGS) {
      for (const width of WIDTHS) {
        const src = mod.imageSrc(layout, lang, width);
        assert.equal(src, `/img/store-templates/${layout}-${lang}-${width}.png`);
        assert.ok(!/^https?:/i.test(src), 'preview must never point at an external URL');
        assert.ok(fs.existsSync(path.join(workspace, 'public', src)), `${src} exists in the bundle`);
      }
    }
  }
  assert.equal(mod.imageSrc('layout4', 'ar', 390), '', 'unknown layout yields no image');
  // Catalog frames exist for layout3 only, and are additive: the hero frame
  // for the same cell is untouched.
  for (const lang of LANGS) {
    for (const width of WIDTHS) {
      const catalog = mod.imageSrc('layout3', lang, width, 'catalog');
      assert.equal(catalog, `/img/store-templates/layout3-${lang}-${width}-catalog.png`);
      assert.ok(fs.existsSync(path.join(workspace, 'public', catalog)));
      assert.equal(mod.imageSrc('layout3', lang, width), `/img/store-templates/layout3-${lang}-${width}.png`);
    }
  }
  assert.equal(mod.imageSrc('layout5', 'ar', 390, 'catalog'), '', 'no catalog frame for other layouts');
  assert.equal(mod.hasCatalog('layout3', 'en'), true);
  assert.equal(mod.hasCatalog('layout1', 'en'), false);
});

// ---------- markup ----------

test('panel markup is bilingual, scalable and says it carries no store data', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);

  const nameFor = (id) => ({ layout1: 'Template 1', layout2: 'Template 2', layout3: 'Template 3', layout5: 'Template 5 — Editorial', layout6: 'Template 6 — Commerce' })[id];
  const en = mod.panelMarkup({ layout: 'layout5', lang: 'en', labels: LABELS, layouts: LAYOUTS, labelFor: nameFor, layoutLabel: 'Template 5 — Editorial' });
  assert.match(en, /dir="ltr"/);
  assert.match(en, /src="\/img\/store-templates\/layout5-en-390\.png"/);
  assert.match(en, /src="\/img\/store-templates\/layout5-en-1280\.png"/);
  assert.match(en, /alt="Template 5 — Editorial — static template preview \(390px\)"/);
  assert.match(en, /alt="Template 5 — Editorial — static template preview \(1280px\)"/);
  assert.match(en, /Mobile 390px/);
  assert.match(en, /Desktop 1280px/);
  assert.match(en, /role="region"/, 'panel is a labelled region');
  assert.match(en, /role="group" aria-label="[^"]*"/, 'the in-panel layout picker is a labelled group');
  assert.match(en, /data-store-template-preview-pick="layout5" aria-pressed="true"/, 'current layout is pressed');
  assert.match(en, /data-store-template-preview-pick="layout1" aria-pressed="false"/);
  assert.match(en, /aria-labelledby="storeTemplatePreviewTitle"/);
  assert.match(en, /id="storeTemplatePreviewTitle"/, 'the labelled heading exists');
  assert.match(en, /height:auto/, 'aspect ratio preserved on scale');
  assert.match(en, /max-width:100%/);
  assert.match(en, /not your store data/);
  assert.doesNotMatch(en, /https?:\/\//, 'no external URLs in preview markup');
  assert.doesNotMatch(en, /<(form|input|textarea)\b/i, 'preview has no form controls');
  assert.doesNotMatch(en, /catalog/, 'layout5 has no catalog frames');

  const ar = mod.panelMarkup({ layout: 'layout6', lang: 'ar', labels: LABELS, layoutLabel: 'القالب السادس — Commerce' });
  assert.match(ar, /dir="rtl"/);
  assert.match(ar, /dir="rtl"/);
  assert.match(ar, /layout6-ar-390\.png/);
  assert.match(ar, /alt="القالب السادس — Commerce — static template preview \(1280px\)"/);

  // layout3 carries the extra catalog frames next to the hero ones.
  const withCatalog = { ...LABELS, catalog: 'Catalog section' };
  const l3 = mod.panelMarkup({ layout: 'layout3', lang: 'en', labels: withCatalog, layouts: LAYOUTS, labelFor: nameFor, layoutLabel: 'Template 3' });
  assert.match(l3, /layout3-en-390\.png/);
  assert.match(l3, /layout3-en-1280\.png/);
  assert.match(l3, /layout3-en-390-catalog\.png/);
  assert.match(l3, /layout3-en-1280-catalog\.png/);
  assert.match(l3, /Catalog section/);
  assert.match(l3, /alt="Template 3 — Catalog section \(390px\)"/);
});

// ---------- behaviour ----------

test('open/close toggles aria-expanded, focus and Escape without touching the select', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);
  const button = makeElement(doc, 'button');
  const panel = makeElement(doc, 'div');
  const select = makeSelect(doc, 'layout3');
  const layoutNames = { layout1: 'Template 1', layout2: 'Template 2', layout3: 'Template 3', layout5: 'Template 5', layout6: 'Template 6' };

  const controller = mod.attach({
    button, panel, select, lang: 'en', labels: LABELS,
    layoutLabel: (id) => layoutNames[id],
  });

  assert.equal(button.getAttribute('aria-expanded'), null);
  assert.equal((doc.listeners.keydown || []).length, 0, 'no document listener before the panel opens');
  button.dispatch('click', { preventDefault() {} });
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.hidden, false);
  assert.match(panel.innerHTML, /layout3-en-390\.png/, 'preview shows the selected layout');
  assert.equal(select.writes.length, 0, 'opening must not write the select');
  assert.equal((doc.listeners.keydown || []).length, 1, 'exactly one Escape listener while open');

  // Escape raised OUTSIDE the panel is ignored completely: another screen's
  // Escape must not be swallowed, and the panel must stay open.
  let outsidePrevented = false;
  let outsideStopped = false;
  const otherScreen = makeElement(doc, 'div');
  doc.dispatch('keydown', { key: 'Escape', target: otherScreen, preventDefault() { outsidePrevented = true; }, stopPropagation() { outsideStopped = true; } });
  assert.equal(outsidePrevented, false, 'a foreign Escape is not preventDefault-ed');
  assert.equal(outsideStopped, false, 'a foreign Escape is not stopped');
  assert.equal(panel.hidden, false, 'a foreign Escape leaves the panel open');

  // Escape from inside the panel closes it, claims the event, restores focus.
  button.focused = false;
  let prevented = false;
  let stopped = false;
  const insideTarget = { insidePanel: true };
  panel.contains = (t) => t === insideTarget;
  doc.dispatch('keydown', { key: 'Escape', target: insideTarget, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented, true);
  assert.equal(stopped, true, 'the panel claims its own Escape so no other screen reacts');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.hidden, true);
  assert.equal(panel.innerHTML, '');
  assert.equal(button.focused, true, 'focus returns to the preview button');
  assert.equal(select.writes.length, 0, 'closing must not write the select');
  assert.equal((doc.listeners.keydown || []).length, 0, 'the Escape listener is removed with the same reference');

  // Re-open, then switch the select: the preview follows, the selection stays.
  button.dispatch('click', { preventDefault() {} });
  select.value = 'layout6';
  select.dispatch('change', {});
  assert.match(panel.innerHTML, /layout6-en-390\.png/);
  assert.equal(select.value, 'layout6');
  assert.equal(select.writes.length, 1, 'only the test itself wrote the select');
  assert.equal(select.writes[0], 'layout6');

  controller.close();
  assert.equal(button.getAttribute('aria-expanded'), 'false');
});

test('re-attaching detaches the previous controller instead of stacking listeners', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);
  const first = mod.attach({ button: makeElement(doc, 'button'), panel: makeElement(doc, 'div'), select: makeSelect(doc, 'layout1'), lang: 'en', labels: LABELS });
  assert.equal((doc.listeners.keydown || []).length, 0, 'attaching alone adds nothing');
  first.open();
  assert.equal((doc.listeners.keydown || []).length, 1);

  const secondButton = makeElement(doc, 'button');
  const secondPanel = makeElement(doc, 'div');
  const second = mod.attach({ button: secondButton, panel: secondPanel, select: makeSelect(doc, 'layout2'), lang: 'ar', labels: LABELS });
  assert.equal((doc.listeners.keydown || []).length, 0, 're-attach detaches the previous controller');
  assert.notEqual(second, first);
  second.open();
  assert.equal((doc.listeners.keydown || []).length, 1);
  second.detach();
  assert.equal((doc.listeners.keydown || []).length, 0, 'detach removes the document listener');
  assert.equal(second.isOpen(), false, 'detach closes the panel');
  assert.equal(secondPanel.hidden, true, 'detach leaves no dangling panel');
  assert.equal(secondPanel.innerHTML, '', 'detach clears the panel contents');
  // The toggle listener is gone with the controller: a later click does nothing.
  secondButton.dispatch('click', { preventDefault() {} });
  assert.equal(second.isOpen(), false, 'a detached controller ignores clicks');
  assert.equal((doc.listeners.keydown || []).length, 0, 'and re-adds no listener');
});

test('the in-panel picker browses any template without touching the select', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);
  const button = makeElement(doc, 'button');
  const panel = makeElement(doc, 'div');
  const select = makeSelect(doc, 'layout5');
  const names = { layout1: 'Template 1', layout2: 'Template 2', layout3: 'Template 3', layout5: 'Template 5', layout6: 'Template 6' };
  mod.attach({
    button, panel, select, lang: 'en', labels: LABELS, layouts: LAYOUTS,
    layoutLabel: (id) => names[id],
  });
  button.dispatch('click', { preventDefault() {} });
  assert.match(panel.innerHTML, /layout5-en-390\.png/, 'opens on the real selection');

  const picks = panel.querySelectorAll('[data-store-template-preview-pick]');
  assert.equal(picks.length, 5, 'every template is browsable from the panel');
  picks.find((b) => b.getAttribute('data-store-template-preview-pick') === 'layout6')
    .dispatch('click', { preventDefault() {} });
  assert.match(panel.innerHTML, /layout6-en-390\.png/, 'preview switches to the browsed template');
  assert.match(panel.innerHTML, /data-store-template-preview-pick="layout6" aria-pressed="true"/);
  assert.equal(select.value, 'layout5', 'the real selection is untouched');
  assert.equal(select.writes.length, 0, 'the picker never writes the select');
});

test('create -> settings -> create leaves one controller, one listener and no dangling panel', () => {
  const doc = makeDoc();
  const mod = loadModule(doc);
  const screens = [];
  const cycle = () => {
    const button = makeElement(doc, 'button');
    const panel = makeElement(doc, 'div');
    const select = makeSelect(doc, 'layout2');
    const c = mod.attach({ button, panel, select, lang: 'ar', labels: LABELS, layouts: LAYOUTS });
    c.open();
    assert.equal((doc.listeners.keydown || []).length, 1, 'exactly one Escape listener per screen');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    screens.push({ c, button, panel, select });
    return c;
  };
  cycle(); cycle(); cycle();
  assert.equal((doc.listeners.keydown || []).length, 1, 'three screen switches leave a single listener');
  assert.equal(screens.filter((s) => s.c.isOpen()).length, 1, 'only the current screen panel is open');
  screens[2].c.detach();
  assert.equal((doc.listeners.keydown || []).length, 0);
});

test('preview module never performs requests or imports storefront runtime', () => {
  const code = moduleSource.replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\brequest\s*\(/, 'preview must not call request()');
  assert.doesNotMatch(code, /\bfetch\s*\(/);
  assert.doesNotMatch(code, /XMLHttpRequest/);
  assert.doesNotMatch(code, /landing-base|store-landing|storefront-template-kit|layout[0-9]\.(css|js)/,
    'preview must not import storefront runtime, CSS or JS');
});

// ---------- integration guards on the dashboard module ----------

test('the native select and the save payload are untouched', () => {
  const selectTags = storeSource.match(/<select id="storeLayout" class="form-control">/g) || [];
  assert.equal(selectTags.length, 2, 'create + settings keep one native select each');
  assert.match(storeSource, /layoutOptions\('layout1'\)/, 'create form default unchanged');
  assert.match(storeSource, /layoutOptions\(LAYOUTS\.indexOf\(admin\.landingLayout\) >= 0 \? admin\.landingLayout : 'layout1'\)/,
    'settings form still preselects the stored layout');

  const payloadKeys = [
    'storeName:', 'storeLink:', 'whatsapp:', 'storeDescription:', 'storeLogoUrl:', 'primaryColor:',
    'landingLayout: el.querySelector(\'#storeLayout\').value', 'enableCart:',
    'socialLinks.facebook', 'socialLinks.instagram', 'address:', 'footerText:',
  ];
  for (const key of payloadKeys) {
    assert.ok(storeSource.includes(key), `save payload key missing: ${key}`);
  }
  assert.match(storeSource, /var LAYOUTS = \['layout1', 'layout2', 'layout3', 'layout5', 'layout6'\];/,
    'the five layout keys are unchanged');

  assert.match(storeSource, /previewController && previewController\.detach\) previewController\.detach\(\);/,
    'render() detaches the previous preview controller before replacing the DOM');

  // The preview button must not be a submit button, and the panel must live
  // outside the <form> so nothing inside it can be submitted or serialized.
  const toggleButtons = storeSource.match(/'<button type="button" class="btn btn-secondary btn-sm" data-store-template-preview-toggle '/g) || [];
  assert.equal(toggleButtons.length, 2, 'create + settings both use a type=button toggle');
  const createBtn = storeSource.slice(0, storeSource.indexOf('renderSettings'));
  assert.match(createBtn, /data-store-template-preview-toggle/, 'create screen has the preview button');
  assert.match(createBtn, /data-store-template-preview-panel/, 'create screen has the preview panel');
  // The settings screen passes 'settings' so the preview can add the line about the
  // open-store button that only that screen has; the create screen passes nothing.
  assert.equal((storeSource.match(/^\s+mountTemplatePreview\(el\);$/gm) || []).length, 1,
    'the create screen calls mountTemplatePreview(el)');
  assert.equal((storeSource.match(/^\s+mountTemplatePreview\(el, 'settings'\);$/gm) || []).length, 1,
    'the settings screen calls mountTemplatePreview(el, \'settings\')');
  const createBody = storeSource.slice(storeSource.indexOf('function renderCreate'), storeSource.indexOf('function renderSettings'));
  const settingsBody = storeSource.slice(storeSource.indexOf('function renderSettings'), storeSource.indexOf('function load()'));
  assert.match(createBody, /mountTemplatePreview\(el\);/, 'renderCreate mounts the preview');
  assert.match(settingsBody, /mountTemplatePreview\(el, 'settings'\);/, 'renderSettings mounts the preview with its own screen');
  assert.match(createBody, /data-store-template-preview-toggle/, 'renderCreate renders the toggle');
  assert.match(settingsBody, /data-store-template-preview-toggle/, 'renderSettings renders the toggle');
  assert.match(createBody, /data-store-template-preview-panel/, 'renderCreate renders the panel');
  assert.match(settingsBody, /data-store-template-preview-panel/, 'renderSettings renders the panel');
  const formEnd = storeSource.indexOf("'<p data-store-msg aria-live=\"polite\" style=\"min-height:1.4em;\"></p></form>'");
  const panelMarkupAt = storeSource.lastIndexOf('data-store-template-preview-panel');
  assert.ok(formEnd > 0 && panelMarkupAt > formEnd, 'preview panel renders after the settings form');
});

test('the preview module is loaded with the Store tab and cache-busted', () => {
  assert.match(lazySource, /'\/js\/dashboard-store-template-preview\.js\?v=[^']+'/);
  assert.ok(
    lazySource.indexOf('dashboard-store-template-preview.js') < lazySource.indexOf("'/js/dashboard-store.js?v="),
    'preview module loads before dashboard-store.js'
  );
});
