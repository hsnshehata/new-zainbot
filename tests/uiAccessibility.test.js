'use strict';

// E01 — focus primitive (§7.3) behavioral fixtures.
//
// No DOM library is available in this workspace, so these fixtures implement
// the exact DOM surface the helper uses (activeElement, focus/focusin,
// keydown dispatch, querySelectorAll for the helper's selector shapes,
// inert + hidden/disabled/type/tabindex state). Browser acceptance with real
// Tab/Shift+Tab/Escape/activeElement waits for the A03 harness.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MODULE_PATH = path.join(__dirname, '..', 'public', 'js', 'ui-accessibility.js');
const SOURCE = fs.readFileSync(MODULE_PATH, 'utf8');

function loadFresh() {
  delete require.cache[MODULE_PATH];
  return require(MODULE_PATH);
}

// --- Minimal fake DOM -------------------------------------------------------

function tokenMatches(el, token) {
  const trimmed = token.trim();
  const parsed = trimmed.match(/^([a-zA-Z][a-zA-Z0-9]*)?(\[([^\]=]+)(?:="([^"]*)")?\])?$/);
  assert.ok(parsed, `fixture matcher cannot parse selector token: ${token}`);
  const tag = parsed[1] || null;
  const attr = parsed[3] || null;
  const value = parsed[4];
  if (tag && el.tagName !== tag.toUpperCase()) {
    return false;
  }
  if (attr) {
    if (!el.hasAttribute(attr)) {
      return false;
    }
    if (value !== undefined && el.getAttribute(attr) !== value) {
      return false;
    }
  }
  return true;
}

class FakeElement {
  constructor(tagName, attrs = {}) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.disabled = false;
    this.hidden = false;
    this.type = undefined;
    this.inert = false;
    this.isConnected = true;
    this.style = {};
    this.className = '';
    for (const [name, value] of Object.entries(attrs)) {
      this.setAttribute(name, value);
    }
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  setAttribute(name, value = '') {
    this.attributes.set(name, String(value));
    if (name === 'disabled') {
      this.disabled = true;
    }
    if (name === 'hidden') {
      this.hidden = true;
    }
    if (name === 'type') {
      this.type = String(value);
    }
    if (name === 'inert') {
      this.inert = true;
    }
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'disabled') {
      this.disabled = false;
    }
    if (name === 'hidden') {
      this.hidden = false;
    }
    if (name === 'inert') {
      this.inert = false;
    }
  }

  appendChild(child) {
    child.parentNode = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    return child;
  }

  remove() {
    if (this.parentNode) {
      const siblings = this.parentNode.children;
      const at = siblings.indexOf(this);
      if (at !== -1) {
        siblings.splice(at, 1);
      }
      this.parentNode = null;
    }
    this.isConnected = false;
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) {
        return true;
      }
      current = current.parentNode;
    }
    return false;
  }

  querySelectorAll(selector) {
    const tokens = String(selector).split(',').map((part) => part.trim()).filter(Boolean);
    const found = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (tokens.some((token) => tokenMatches(child, token))) {
          found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  focus() {
    const doc = globalThis.document;
    if (doc && typeof doc._setActive === 'function') {
      doc._setActive(this);
    }
  }
}

class FakeDocument {
  constructor() {
    this.listeners = new Map();
    this.addCalls = [];
    this.activeElement = null;
    this.body = new FakeElement('body');
    this.body.isConnected = true;
  }

  addEventListener(type, handler) {
    this.addCalls.push(type);
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(handler);
  }

  removeEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    const at = list.indexOf(handler);
    if (at !== -1) {
      list.splice(at, 1);
    }
  }

  listenerCount(type) {
    return (this.listeners.get(type) || []).length;
  }

  _setActive(el) {
    this.activeElement = el;
    this.dispatch('focusin', el);
  }

  dispatch(type, target, extra = {}) {
    const event = {
      type,
      target,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    for (const handler of [...(this.listeners.get(type) || [])]) {
      handler(event);
    }
    return event;
  }

  keydown(target, { key, shiftKey = false } = {}) {
    return this.dispatch('keydown', target, { key, shiftKey });
  }
}

function install() {
  const doc = new FakeDocument();
  const previousDocument = globalThis.document;
  const previousA11y = globalThis.ZainBotA11y;
  globalThis.document = doc;
  const api = loadFresh();
  return {
    doc,
    api,
    restore() {
      if (previousDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = previousDocument;
      }
      if (previousA11y === undefined) {
        delete globalThis.ZainBotA11y;
      } else {
        globalThis.ZainBotA11y = previousA11y;
      }
    },
  };
}

function button(attrs = {}) {
  return new FakeElement('button', attrs);
}

function dialogWith(...children) {
  const dlg = new FakeElement('div', { role: 'dialog' });
  dlg.isConnected = true;
  for (const child of children) {
    dlg.appendChild(child);
  }
  return dlg;
}

// --- Contract surface: no business logic ------------------------------------

test('helper exposes exactly openDialog/closeDialog and owns no business state', () => {
  const { api, restore } = install();
  try {
    assert.deepEqual(Object.keys(api).sort(), ['closeDialog', 'openDialog']);
    assert.equal(typeof api.openDialog, 'function');
    assert.equal(typeof api.closeDialog, 'function');
    assert.equal(globalThis.ZainBotA11y, api);

    // The helper must never fetch, poll, time, or restyle: timers and
    // modal classes belong to the integration handler (E02/E03).
    for (const banned of [
      'setTimeout',
      'setInterval',
      'requestAnimationFrame',
      'fetch(',
      'XMLHttpRequest',
      'classList',
      'querySelector(',
    ]) {
      assert.ok(!SOURCE.includes(banned), `helper source must not contain ${banned}`);
    }
    // No `.active` class selector/manipulation (`.activeElement` is fine).
    assert.doesNotMatch(SOURCE, /\.active(?![A-Za-z])/);
  } finally {
    restore();
  }
});

test('openDialog requires an element', () => {
  const { api, restore } = install();
  try {
    assert.throws(() => api.openDialog(null), TypeError);
    assert.throws(() => api.openDialog(undefined), TypeError);
  } finally {
    restore();
  }
});

// --- Initial focus -----------------------------------------------------------

test('open focuses initialFocus, else the first tabbable control', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();

    const first = button();
    const second = button();
    const dlg = dialogWith(first, second);
    api.openDialog(dlg, { opener: trigger, initialFocus: second });
    assert.equal(doc.activeElement, second);
    api.closeDialog(dlg);
    assert.equal(doc.activeElement, trigger);

    api.openDialog(dlg, { opener: trigger });
    assert.equal(doc.activeElement, first);
    api.closeDialog(dlg);
  } finally {
    restore();
  }
});

test('hidden, disabled, type=hidden, and tabindex=-1 controls are skipped', () => {
  const { api, doc, restore } = install();
  try {
    const visible = button();
    const disabledBtn = button({ disabled: '' });
    const hiddenBtn = button({ hidden: '' });
    const hiddenInput = new FakeElement('input', { type: 'hidden' });
    const skipped = button({ tabindex: '-1' });
    const last = button();
    const dlg = dialogWith(visible, disabledBtn, hiddenBtn, hiddenInput, skipped, last);
    api.openDialog(dlg, {});

    assert.equal(doc.activeElement, visible);

    // Forward wrap from the last visible stop returns to the first one,
    // proving the four skipped controls are not in the tab order.
    last.focus();
    const wrapped = doc.keydown(last, { key: 'Tab' });
    assert.equal(wrapped.defaultPrevented, true);
    assert.equal(doc.activeElement, visible);

    // Backward wrap from the first visible stop lands on the last one.
    const wrappedBack = doc.keydown(visible, { key: 'Tab', shiftKey: true });
    assert.equal(wrappedBack.defaultPrevented, true);
    assert.equal(doc.activeElement, last);

    api.closeDialog(dlg);
  } finally {
    restore();
  }
});

test('dynamic content added after open joins the live tab order', () => {
  const { api, doc, restore } = install();
  try {
    const first = button();
    const dlg = dialogWith(first);
    api.openDialog(dlg, {});
    assert.equal(doc.activeElement, first);

    const late = button();
    dlg.appendChild(late);

    const wrapped = doc.keydown(first, { key: 'Tab', shiftKey: true });
    assert.equal(wrapped.defaultPrevented, true);
    assert.equal(doc.activeElement, late);

    const wrappedForward = doc.keydown(late, { key: 'Tab' });
    assert.equal(wrappedForward.defaultPrevented, true);
    assert.equal(doc.activeElement, first);

    api.closeDialog(dlg);
  } finally {
    restore();
  }
});

test('dialog without focusable content falls back to itself and traps Tab', () => {
  const { api, doc, restore } = install();
  try {
    const dlg = dialogWith();
    api.openDialog(dlg, {});
    assert.equal(doc.activeElement, dlg);
    assert.equal(dlg.getAttribute('tabindex'), '-1');

    const trapped = doc.keydown(dlg, { key: 'Tab' });
    assert.equal(trapped.defaultPrevented, true);
    assert.equal(doc.activeElement, dlg);

    api.closeDialog(dlg);
    assert.equal(dlg.getAttribute('tabindex'), null);
  } finally {
    restore();
  }
});

// --- Background isolation + stack --------------------------------------------

test('background stays isolated until the last stacked dialog closes', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();

    const background = new FakeElement('main');
    const firstA = button();
    const dlgA = dialogWith(firstA);
    const firstB = button();
    const dlgB = dialogWith(firstB);

    api.openDialog(dlgA, { opener: trigger, background: [background] });
    assert.equal(background.inert, true);

    // Lower dialogs isolate like background once covered.
    api.openDialog(dlgB, { background: [background] });
    assert.equal(dlgA.inert, true);
    assert.equal(background.inert, true);
    assert.equal(doc.activeElement, firstB);

    // Escape closes only the top dialog; isolation holds for the rest.
    doc.keydown(firstB, { key: 'Escape' });
    assert.equal(background.inert, true);
    assert.equal(dlgA.inert, false);

    api.closeDialog(dlgA);
    assert.equal(background.inert, false);
    assert.equal(doc.activeElement, trigger);
    assert.equal(doc.listenerCount('keydown'), 0);
    assert.equal(doc.listenerCount('focusin'), 0);
  } finally {
    restore();
  }
});

test('Escape closes exactly the top dialog and restores focus inside the next one', () => {
  const { api, doc, restore } = install();
  try {
    const a1 = button();
    const a2 = button();
    const dlgA = dialogWith(a1, a2);
    const b1 = button();
    const b2 = button();
    const dlgB = dialogWith(b1, b2);
    const background = new FakeElement('main');

    api.openDialog(dlgA, { background: [background] });
    api.openDialog(dlgB, { background: [background] });
    assert.equal(doc.activeElement, b1);

    doc.keydown(b2, { key: 'Escape' });
    assert.equal(background.inert, true);
    assert.equal(doc.activeElement, a1);

    // Tab now wraps inside A only.
    a2.focus();
    doc.keydown(a2, { key: 'Tab' });
    assert.equal(doc.activeElement, a1);

    api.closeDialog(dlgA);
    assert.equal(background.inert, false);
  } finally {
    restore();
  }
});

test('prior inert state is preserved instead of blindly cleared', () => {
  const { api, doc, restore } = install();
  try {
    const alreadyInert = new FakeElement('main', { inert: '' });
    const first = button();
    const dlg = dialogWith(first);

    api.openDialog(dlg, { background: [alreadyInert] });
    assert.equal(alreadyInert.inert, true);
    api.closeDialog(dlg);
    assert.equal(alreadyInert.inert, true);
    assert.ok(alreadyInert.hasAttribute('inert'));
  } finally {
    restore();
  }
});

test('an ancestor passed as background is never made inert', () => {
  const { api, doc, restore } = install();
  try {
    const shell = new FakeElement('main');
    const first = button();
    const dlg = dialogWith(first);
    shell.appendChild(dlg);

    api.openDialog(dlg, { background: [shell] });
    assert.equal(shell.inert, false);
    assert.equal(doc.activeElement, first);
    api.closeDialog(dlg);
  } finally {
    restore();
  }
});

// --- Opener fallbacks ----------------------------------------------------------

test('removed or hidden opener falls back instead of stranding focus', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();
    const dlg = dialogWith(button());
    api.openDialog(dlg, { opener: trigger });

    trigger.remove();
    api.closeDialog(dlg);
    assert.equal(doc.activeElement, doc.body);
  } finally {
    restore();
  }
});

// --- Integration hook + listener hygiene ---------------------------------------

test('onClose runs for integration cleanup; helper never touches classes', () => {
  const { api, doc, restore } = install();
  try {
    let calls = 0;
    const dlg = dialogWith(button());
    dlg.className = 'modal active';

    api.openDialog(dlg, {
      background: [],
      onClose: () => {
        calls += 1;
      },
    });
    api.closeDialog(dlg);
    assert.equal(calls, 1);
    assert.equal(dlg.className, 'modal active');
  } finally {
    restore();
  }
});

test('focus is still restored when onClose throws', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();
    const dlg = dialogWith(button());
    api.openDialog(dlg, {
      opener: trigger,
      onClose: () => {
        throw new Error('cleanup boom');
      },
    });
    assert.throws(() => api.closeDialog(dlg), /cleanup boom/);
    assert.equal(doc.activeElement, trigger);
    assert.equal(doc.listenerCount('keydown'), 0);
  } finally {
    restore();
  }
});

test('reopening the same dialog never duplicates stack entries or listeners', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();
    const background = new FakeElement('main');
    const dlg = dialogWith(button());

    api.openDialog(dlg, { opener: trigger, background: [background] });
    api.openDialog(dlg, { opener: trigger, background: [background] });
    api.openDialog(dlg, {});

    assert.equal(doc.addCalls.filter((type) => type === 'keydown').length, 1);

    // A single close drains the one entry: isolation releases and the
    // opener regains focus. A duplicated entry would keep both.
    api.closeDialog(dlg);
    assert.equal(background.inert, false);
    assert.equal(doc.activeElement, trigger);
    assert.equal(doc.listenerCount('keydown'), 0);
  } finally {
    restore();
  }
});

test('closing an unknown or invalid element is a silent no-op', () => {
  const { api, doc, restore } = install();
  try {
    const dlg = dialogWith(button());
    api.openDialog(dlg, {});
    const before = doc.activeElement;

    api.closeDialog(dialogWith(button()));
    api.closeDialog(null);
    assert.equal(doc.activeElement, before);
    assert.equal(doc.listenerCount('keydown'), 1);

    api.closeDialog(dlg);
    assert.equal(doc.listenerCount('keydown'), 0);
  } finally {
    restore();
  }
});

test('closing the top dialog never restores focus into the inert background', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    const bgAction = button();
    doc.body.appendChild(trigger);
    doc.body.appendChild(bgAction);
    trigger.focus();

    const background = new FakeElement('main');
    const a1 = button();
    const a2 = button();
    const dlgA = dialogWith(a1, a2);
    const b1 = button();
    const dlgB = dialogWith(b1);

    api.openDialog(dlgA, { opener: trigger, background: [background] });
    // B opens from a background control while A still isolates the page.
    api.openDialog(dlgB, { opener: bgAction, background: [background] });
    assert.equal(doc.activeElement, b1);

    api.closeDialog(dlgB);
    // bgAction is visible and connected but sits in the still-inert
    // background: focus must land inside the surviving top dialog instead.
    assert.equal(doc.activeElement, a1);
    assert.equal(background.inert, true);

    api.closeDialog(dlgA);
    assert.equal(background.inert, false);
    assert.equal(doc.activeElement, trigger);
  } finally {
    restore();
  }
});

test('closing a covered dialog leaves focus untouched in the top dialog', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();

    const background = new FakeElement('main');
    const a1 = button();
    const dlgA = dialogWith(a1);
    const b1 = button();
    const b2 = button();
    const dlgB = dialogWith(b1, b2);

    api.openDialog(dlgA, { opener: trigger, background: [background] });
    api.openDialog(dlgB, { background: [background] });
    assert.equal(doc.activeElement, b1);

    // A is covered, not top: closing it must not yank focus to its opener.
    api.closeDialog(dlgA);
    assert.equal(doc.activeElement, b1);
    assert.equal(background.inert, true);

    // The surviving top dialog still owns Escape and the tab order.
    doc.keydown(b2, { key: 'Escape' });
    assert.equal(background.inert, false);
    assert.equal(doc.listenerCount('keydown'), 0);
  } finally {
    restore();
  }
});

test('focus escaping to the background is pulled back into the top dialog', () => {
  const { api, doc, restore } = install();
  try {
    const outside = button();
    doc.body.appendChild(outside);
    const first = button();
    const dlg = dialogWith(first, button());
    api.openDialog(dlg, {});

    doc.dispatch('focusin', outside);
    assert.equal(doc.activeElement, first);

    api.closeDialog(dlg);
  } finally {
    restore();
  }
});

test('optional fallbackFocus restores a connected storefront target when opener disappears', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    const fallback = new FakeElement('main', { tabindex: '-1' });
    doc.body.appendChild(trigger);
    doc.body.appendChild(fallback);
    trigger.focus();
    const dlg = dialogWith(button());
    api.openDialog(dlg, { opener: trigger, fallbackFocus: () => fallback, background: [fallback] });
    assert.equal(fallback.inert, true);
    trigger.remove();
    api.closeDialog(dlg);
    assert.equal(fallback.inert, false);
    assert.equal(doc.activeElement, fallback);
  } finally {
    restore();
  }
});

test('fallbackFocus is not called if an opener still receives focus, nor while another modal owns focus', () => {
  const { api, doc, restore } = install();
  try {
    const trigger = button();
    doc.body.appendChild(trigger);
    trigger.focus();
    let fallbackCalls = 0;
    const fallbackFocus = () => { fallbackCalls++; return doc.body; };
    const firstButton = button();
    const first = dialogWith(firstButton);
    const second = dialogWith(button());
    api.openDialog(first, { opener: trigger, fallbackFocus });
    api.openDialog(second, { opener: firstButton, fallbackFocus });
    api.closeDialog(second);
    assert.equal(doc.activeElement, firstButton);
    assert.equal(fallbackCalls, 0);
    api.closeDialog(first);
    assert.equal(doc.activeElement, trigger);
    assert.equal(fallbackCalls, 0);
  } finally {
    restore();
  }
});

test('storefront loader installs the shared focus primitive before all layouts', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js/store-landing.js'), 'utf8');
  const focusLoad = source.indexOf("'/js/ui-accessibility.js?");
  assert.ok(focusLoad > -1, 'the focus primitive is requested by the storefront loader');
  const layoutLoad = source.indexOf('loadScript, versioned(assets.js)');
  assert.ok(layoutLoad > -1, 'the layout script is loaded through loadScript');
  assert.ok(focusLoad < layoutLoad, 'the focus primitive loads before the layout script');
  const CACHE_TOKEN = /^(?=[A-Za-z0-9._-]{8,}$)(?=.*\d)[A-Za-z0-9._-]+$/;
  const jsTokens = [...source.matchAll(/js: '\/js\/layout[123]\.js\?v=([^']+)'/g)].map((m) => m[1]);
  assert.equal(jsTokens.length, 4);
  for (const token of jsTokens) assert.match(token, CACHE_TOKEN, `weak cache token: ${token}`);
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/landing.html'), 'utf8');
  const landingToken = (html.match(/store-landing\.js\?v=([A-Za-z0-9._-]+)/) || [])[1];
  assert.ok(landingToken, 'landing.html must version store-landing.js');
  assert.match(landingToken, CACHE_TOKEN, `weak cache token: ${landingToken}`);
});

for (const name of ['layout1', 'layout2', 'layout3']) {
  test(name + ' routes product modal opening and all close paths through the shared focus stack', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'public/js', name + '.js'), 'utf8');
    const modal = source.slice(source.indexOf('function showProduct('), source.indexOf('function render(ctx)'));
    assert.match(source, /if \(p && showProduct\(p, \{ store: ctx\.store, opener: viewBtn \}\)\)\{/);
    assert.match(source, /forceOptions: true, opener: addBtn/);
    assert.match(modal, /dialog\.setAttribute\('role', 'dialog'\)/);
    assert.match(modal, /dialog\.setAttribute\('aria-modal', 'true'\)/);
    assert.match(modal, /dialog\.setAttribute\('aria-labelledby', title\.id\)/);
    assert.match(modal, /focusApi\.openDialog\(dialog/);
    assert.match(modal, /if \(focusApi\) dialog\.setAttribute\('aria-modal', 'true'\)/);
    assert.match(modal, /initialFocus: dialog\.querySelector\('\.close'\)/);
    assert.match(modal, /fallbackFocus: resolveFallbackFocus/);
    assert.match(modal, /const onPop = \(\) => closeDetail\(false\)/);
    assert.match(modal, /window\.removeEventListener\('popstate', onPop\)/);
    assert.match(modal, /function closeDetail\(pop = true\)\{\s*if \(closed\) return;\s*updateUrlOnClose = pop;\s*if \(focusApi\)/);
    assert.match(modal, /focusApi\.closeDialog\(dialog\)/);
    assert.match(modal, /onClose: finishClose/);
    assert.equal((modal.match(/backdrop\.remove\(\)/g) || []).length, 1, 'only finishClose may remove a product backdrop');
    assert.match(modal, /closeDetail\(false\);\s*e\.preventDefault\(\)/);
  });
}

/* Execute the real showProduct bodies with a minimal synthetic DOM. No
 * browser, network, cart writes, orders, customer records or public stores. */
function storefrontModalFixture(name, focusApi) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/js', name + '.js'), 'utf8');
  // The real locale helpers (uiText/uiHtml on layouts 1-2, text/htmlText on layout 3) the modal calls.
  const helperStart = source.indexOf(name === 'layout3' ? 'function text(' : 'function uiText(');
  const helpers = source.slice(helperStart, source.indexOf('function productHref(', helperStart));
  const inkStart = source.indexOf('function detailButtonInk(');
  const ink = inkStart > -1 ? source.slice(inkStart, source.indexOf('function showProduct(', inkStart)) : '';
  const code = helpers + '\n' + ink + '\n' + source.slice(source.indexOf('function showProduct('), source.indexOf('function render(ctx)'));
  const localTarget = () => ({
    attrs: new Map(), handlers: new Map(), isConnected: true,
    style: { setProperty() {} },
    setAttribute(k, v) { this.attrs.set(k, v); },
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    hasAttribute(k) { return this.attrs.has(k); },
    addEventListener(k, fn) { this.handlers.set(k, fn); },
  });
  const storeApp = localTarget();
  const body = { children: [storeApp], appendChild(el) {
    this.children.push(el);
    el.isConnected = true;
  }};
  let openedBackdrop = null;
  const document = {
    body,
    querySelector(selector) {
      if (selector === '.product-detail-backdrop') return body.children.find(el => el.dialog && el.isConnected) || null;
      return null;
    },
    querySelectorAll() { return []; },
    getElementById() { return storeApp; },
    createElement(tag) {
      if (tag === 'canvas') return { width: 0, height: 0, getContext() { return null; } };
      const title = localTarget(), close = localTarget(), back = localTarget(), main = localTarget();
      const dialog = localTarget();
      dialog.querySelector = selector => selector === '.title' ? title : close;
      const backdrop = localTarget();
      backdrop.dialog = dialog;
      backdrop.close = close;
      backdrop.isConnected = false;
      backdrop.querySelector = selector => ({
        '.product-detail': dialog, '.close': close, '[data-close]': back, '.media .main img': main
      }[selector]);
      backdrop.querySelectorAll = () => [];
      backdrop.remove = () => {
        body.children = body.children.filter(el => el !== backdrop);
        backdrop.isConnected = false;
      };
      openedBackdrop = backdrop;
      return backdrop;
    },
  };
  const listeners = new Set();
  const window = {
    ZainBotA11y: focusApi,
    addEventListener(event, fn) { if (event === 'popstate') listeners.add(fn); },
    removeEventListener(event, fn) { if (event === 'popstate') listeners.delete(fn); },
  };
  const history = { writes: [], pushState(state, unused, url) { this.writes.push(url.toString()); }};
  const location = { href: 'https://example.test/store/qa/landing?other=keep&product=p1' };
  const safe = { esc: v => String(v ?? ''), img: v => v || '', outOfStock: () => false };
  const computedStyle = globalThis.getComputedStyle || (() => ({ display: 'block', visibility: 'visible', getPropertyValue: () => '' }));
  const create = new Function('document', 'window', 'history', 'location', 'URL', 'S', 'STORE_REF',
    'isFavorite', 'getComputedStyle', code + '\nreturn showProduct;');
  const showProduct = create(document, window, history, location, URL, safe,
    { adminConfig: { enableCart: false } }, () => false, computedStyle);
  const open = () => showProduct({ _id: 'p1', productName: 'Synthetic', price: 10, stock: 5 });
  return { open, current: () => openedBackdrop, listeners, history, body };
}

for (const name of ['layout1', 'layout2', 'layout3']) {
  test(name + ' survives a missing or partial focus helper with baseline close and pop cleanup', () => {
    for (const focusApi of [undefined, { openDialog() { assert.fail('partial API must not be invoked'); } }]) {
      const f = storefrontModalFixture(name, focusApi);
      assert.equal(f.open(), true);
      const modal = f.current();
      assert.equal(modal.dialog.getAttribute('role'), 'dialog');
      assert.equal(modal.dialog.getAttribute('aria-modal'), null);
      assert.equal(f.listeners.size, 1);
      const close = modal.close.handlers.get('click');
      close(); close();
      assert.equal(modal.isConnected, false);
      assert.equal(f.listeners.size, 0);
      assert.deepEqual(f.history.writes, ['https://example.test/store/qa/landing?other=keep']);
      assert.equal(f.open(), true);
      for (const pop of [...f.listeners]) pop();
      assert.equal(f.current().isConnected, false);
      assert.equal(f.listeners.size, 0);
      assert.equal(f.history.writes.length, 1, 'popstate must not push');
    }
  });

  test(name + ' delegates complete helper ownership once, then safely closes and restores URL policy', () => {
    let registered = null;
    let openCalls = 0;
    let closeCalls = 0;
    const focusApi = {
      openDialog(el, options) { openCalls++; registered = { el, options }; },
      closeDialog(el) { closeCalls++; assert.equal(el, registered.el); registered.options.onClose(); },
    };
    const f = storefrontModalFixture(name, focusApi);
    assert.equal(f.open(), true);
    const opened = f.current();
    assert.equal(opened.dialog.getAttribute('aria-modal'), 'true');
    assert.equal(registered.options.initialFocus, opened.close);
    assert.equal(registered.options.background.length, 1);
    assert.equal(f.open(), false, 'an existing product modal must not be stacked');
    assert.equal(openCalls, 1);
    assert.equal(f.listeners.size, 1);
    opened.close.handlers.get('click')();
    assert.equal(opened.isConnected, false);
    assert.equal(closeCalls, 1);
    assert.equal(f.listeners.size, 0);
    assert.deepEqual(f.history.writes, ['https://example.test/store/qa/landing?other=keep']);
  });

  test(name + ' unwinds partial focus setup on open failure without adding history', () => {
    let registered = null;
    let closeCalls = 0;
    const focusApi = {
      openDialog(el, options) { registered = options; throw new Error('synthetic setup failure'); },
      closeDialog() { closeCalls++; registered?.onClose(); },
    };
    const f = storefrontModalFixture(name, focusApi);
    assert.equal(f.open(), false);
    assert.equal(closeCalls, 1);
    assert.equal(f.current().isConnected, false);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.history.writes.length, 0);
    assert.equal(f.body.children.length, 1);
  });
}

// A3: execute the actual drawer body with the real helper and synthetic DOM.
function cartFixture(n, doc, api, {enabled=true, nonempty=false}={}){
  const source = fs.readFileSync(path.join(__dirname,'../public/js/layout'+n+'.js'),'utf8');
  // The real locale helpers (uiText/uiHtml on layouts 1-2, text/htmlText on layout 3) the drawer calls.
  const helperStart = source.indexOf(n===3 ? 'function text(' : 'function uiText(');
  const helpers = source.slice(helperStart, source.indexOf('function productHref(', helperStart));
  const code=helpers+'\n'+source.slice(source.indexOf('let closeActiveCartDrawer = null;'),source.indexOf('  function productCard('));
  const app=doc.body.appendChild(new FakeElement('main')), opener=app.appendChild(button());
  opener.getClientRects=()=>[{}]; opener.focus();
  let opened, renders=0;
  doc.querySelector=selector=>selector==='.cart-drawer-backdrop' ? doc.body.children.find(el=>el.className==='cart-drawer-backdrop')||null:null;
  doc.querySelectorAll=()=>[opener];
  doc.getElementById=()=>app;
  const target=(tag,attrs={})=>{
    const el=new FakeElement(tag,attrs);el.handlers=new Map();
    el.addEventListener=(k,fn)=>el.handlers.set(k,fn);
    return el;
  };
  doc.createElement=()=>{
    const outer=target('div'), dialog=outer.appendChild(target('aside',{role:'dialog','aria-labelledby':'storefront-cart-dialog-title'}));
    const close=dialog.appendChild(target('button',{'data-close':'',type:'button'}));
    const title=dialog.appendChild(target('span',{id:'storefront-cart-dialog-title'}));
    const list=dialog.appendChild(target('div')), total=dialog.appendChild(target('strong')), checkout=dialog.appendChild(target('div'));
    const controls=new Map();
    checkout.querySelector=k=>{
      if(!controls.has(k)) controls.set(k, target('button'));
      return controls.get(k);
    };
    if(nonempty) checkout.appendChild(checkout.querySelector('#coStart'));
    outer.dialog=dialog;outer.close=close;outer.checkout=checkout;outer.total=total;outer.title=title;
    outer.querySelector=k=>({'.cart-drawer':dialog,'[data-close]':close,'.cart-list':list,'.cart-total .t':total,'.checkout-area':checkout})[k];
    let markup='';
    Object.defineProperty(outer,'innerHTML',{get:()=>markup,set:v=>{
      assert.match(v,/<aside class="cart-drawer" role="dialog" aria-labelledby="storefront-cart-dialog-title">/);
      assert.match(v,/<span id="storefront-cart-dialog-title">سلة المشتريات<\/span>/);
      markup=v;
    }});
    opened=outer;return outer;
  };
  const store={_id:'synthetic',adminConfig:{enableCart:enabled}};
  const S={esc:String,img:String,url:(u)=>u||'#',digits:(v)=>String(v).replace(/\D/g,''),tel:(v)=>String(v),mail:(v)=>String(v),outOfStock:()=>false,inventoryNotice:()=>''};
  const computedStyle=globalThis.getComputedStyle||(()=>({display:'block',visibility:'visible',getPropertyValue:()=>''}));
  const funcs=new Function('document','window','STORE_REF','localStorage','readCart','writeCart','renderCartList','S','getComputedStyle',code+'\nreturn { openCartDrawer, toggle(){ if(closeActiveCartDrawer) closeActiveCartDrawer(); else openCartDrawer({currentTarget:document.activeElement}); } };')(
    doc,{ZainBotA11y:api},store,{getItem:()=>null},()=>({}),()=>assert.fail('fixture must not mutate cart'),()=>{renders++;return {items:nonempty?[{p:{_id:'demo'},qty:1}]:[],total:nonempty?20:0,currency:'EGP'};},S,computedStyle);
  return {app,opener,open:()=>funcs.openCartDrawer({currentTarget:opener}),toggle:funcs.toggle,current:()=>opened,renders:()=>renders};
}
for(const n of [1,2,3]){
  test('A3 layout'+n+' real drawer/helper: empty trap, duplicate, Escape, button/backdrop and toggle',()=>{
    const {doc,api,restore}=install();
    try{
      const f=cartFixture(n,doc,api); f.open(); let a=f.current();
      assert.equal(a.dialog.getAttribute('aria-modal'),'true');
      assert.equal(a.checkout.innerHTML,'');assert.equal(a.total.textContent,'0.00 EGP');
      assert.equal(doc.activeElement,a.close);assert.equal(f.app.inert,true);
      f.open();assert.equal(f.renders(),1);assert.equal(f.current(),a);
      assert.equal(doc.keydown(a.close,{key:'Tab'}).defaultPrevented,true);
      assert.equal(doc.keydown(a.close,{key:'Tab',shiftKey:true}).defaultPrevented,true);
      doc.keydown(a.close,{key:'Escape'});assert.equal(a.isConnected,false);assert.equal(doc.activeElement,f.opener);assert.equal(f.app.inert,false);
      for(const method of ['button','backdrop','toggle']){
        f.open();a=f.current();
        if(method==='button')a.close.handlers.get('click')();
        else if(method==='backdrop')a.handlers.get('click')({target:a});
        else f.toggle();
        assert.equal(a.isConnected,false);assert.equal(doc.activeElement,f.opener);
        assert.equal(doc.listenerCount('keydown'),0);
      }
    }finally{restore();}
  });
  test('A3 layout'+n+' nonempty: visible checkout, keyboard wrapping and no order',()=>{
    const {doc,api,restore}=install();
    try{
      const f=cartFixture(n,doc,api,{nonempty:true});f.open();const a=f.current(), checkout=a.checkout.querySelector('#coStart');
      assert.match(a.checkout.innerHTML,/إكمال الطلب/);assert.equal(a.total.textContent,'20.00 EGP');
      doc.keydown(a.close,{key:'Tab',shiftKey:true});assert.equal(doc.activeElement,checkout);
      doc.keydown(checkout,{key:'Tab'});assert.equal(doc.activeElement,a.close);
      doc.keydown(a.close,{key:'Escape'});assert.equal(doc.activeElement,f.opener);
    }finally{restore();}
  });
  test('A3 layout'+n+' mixed cache and disabled cart',()=>{
    const {doc,restore}=install();
    try{
      const off=cartFixture(n,doc,null,{enabled:false});off.open();assert.equal(off.renders(),0);
      const f=cartFixture(n,doc,{openDialog(){assert.fail('partial API');}});f.open();const a=f.current();
      assert.equal(a.dialog.getAttribute('aria-modal'),null);a.close.handlers.get('click')();
      assert.equal(a.isConnected,false);assert.equal(doc.activeElement,f.opener);
    }finally{restore();}
  });
}
test('A3 actual drawer with shared stack: covering dialog closes first, then restores cart opener',()=>{
  const {doc,api,restore}=install();
  try{
    const f=cartFixture(1,doc,api);f.open();const a=f.current();
    const product=doc.body.appendChild(dialogWith(button()));
    api.openDialog(product,{opener:a.close,background:[f.app,a],onClose:()=>product.remove()});
    doc.keydown(product.children[0],{key:'Escape'});
    assert.equal(product.isConnected,false);assert.equal(a.isConnected,true);assert.equal(doc.activeElement,a.close);assert.equal(f.app.inert,true);
    doc.keydown(a.close,{key:'Escape'});
    assert.equal(a.isConnected,false);assert.equal(doc.activeElement,f.opener);assert.equal(f.app.inert,false);
  }finally{restore();}
});
// A3 follow-up (30 Dec): the drawer hides its checkout form with a CSS class
// (`display:none`), not the `hidden` attribute. Those controls are not tab
// stops in the browser, so the trap must not count them either — otherwise
// `last` becomes a hidden control, Tab from the real last stop is not
// prevented, and focus escapes to the page behind the dialog.
test('controls inside a class-hidden ancestor are not tab stops and Tab wraps',()=>{
  const {doc,api,restore}=install();
  try{
    const dlg=new FakeElement('aside',{role:'dialog'});
    doc.body.appendChild(dlg);
    const first=dlg.appendChild(button());
    const last=dlg.appendChild(button());
    const hiddenForm=dlg.appendChild(new FakeElement('div',{'class':'checkout-form hidden'}));
    hiddenForm.style.display='none';
    const hiddenButton=hiddenForm.appendChild(button());
    hiddenButton.style.display='';
    api.openDialog(dlg,{initialFocus:first});
    last.focus();
    const forward=doc.keydown(last,{key:'Tab'});
    assert.equal(forward.defaultPrevented,true,'Tab on the last visible stop must be handled by the trap');
    assert.equal(doc.activeElement,first,'focus wraps to the first visible control');
    assert.notEqual(doc.activeElement,doc.body,'focus never escapes to body');
  }finally{restore();}
});

test('computed display:none on an ancestor counts as hidden even without inline style',()=>{
  const {doc,api,restore}=install();
  const previousComputedStyle=globalThis.getComputedStyle;
  try{
    globalThis.getComputedStyle=(el)=>{
      const cls=String((el&&el.className)||'');
      return {display:cls.includes('is-collapsed')?'none':'block',visibility:'visible'};
    };
    const dlg=new FakeElement('aside',{role:'dialog'});
    doc.body.appendChild(dlg);
    const first=dlg.appendChild(button());
    const last=dlg.appendChild(button());
    const collapsed=dlg.appendChild(new FakeElement('div',{'class':'checkout-form is-collapsed'}));
    collapsed.className='checkout-form is-collapsed';
    collapsed.appendChild(button());
    api.openDialog(dlg,{initialFocus:first});
    last.focus();
    const forward=doc.keydown(last,{key:'Tab'});
    assert.equal(forward.defaultPrevented,true);
    assert.equal(doc.activeElement,first);
    assert.notEqual(doc.activeElement,doc.body);
  }finally{
    if(previousComputedStyle===undefined){delete globalThis.getComputedStyle;}else{globalThis.getComputedStyle=previousComputedStyle;}
    restore();
  }
});

test('layout3 cart utility toggle shares drawer lifecycle, not raw removal',()=>{
  const s=fs.readFileSync(path.join(__dirname,'../public/js/layout3.js'),'utf8');
  assert.match(s,/goCartBtn\.addEventListener\('click', \(event\)=>\{\s*if \(closeActiveCartDrawer\)\{ closeActiveCartDrawer\(\); \}\s*else \{ openCartDrawer\(event\); \}/);
});
