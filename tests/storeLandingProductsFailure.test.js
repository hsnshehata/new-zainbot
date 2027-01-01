'use strict';
// A failed products request must never look like an empty catalog.
// The storefront renders a translated temporary error state with a retry
// button instead of a template, and only a successful empty page may reach
// the template's "no matching products" state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/js/store-landing.js'), 'utf8');

function makeNode(tag){
  return {
    tagName: String(tag || '').toUpperCase(), children: [], style: { cssText: '' },
    attrs: {}, handlers: {},
    setAttribute(k, v){ this.attrs[k] = v; }, removeAttribute(){}, remove(){ this.removed = true; },
    appendChild(child){ this.children.push(child); return child; },
    prepend(child){ this.children.unshift(child); return child; },
    replaceChildren(...nodes){ this.children = nodes.slice(); }, after(){}, focus(){},
    querySelector(){ return null; }, querySelectorAll(){ return []; },
    classList: { add(){}, remove(){}, contains(){ return false; } },
    addEventListener(type, fn){ this.handlers[type] = fn; },
    innerHTML: '', textContent: ''
  };
}

function findById(node, id){
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children || []) {
    const hit = findById(child, id);
    if (hit) return hit;
  }
  return null;
}

function textOf(node){
  if (!node) return '';
  let text = node.textContent || '';
  for (const child of node.children || []) text += ' ' + textOf(child);
  return text;
}

async function waitFor(fn, waitMs = 2000){
  const started = Date.now();
  while (!fn() && Date.now() - started < waitMs) await new Promise((r) => setTimeout(r, 20));
  return fn();
}

// productsStatus: a number, or (callNumber) => number.
function start({ productsStatus = 200, storeStatus = 200, primaryColor = null, categoriesMode = 'ok', bestsellersMode = 'ok', lang = 'ar' } = {}){
  const rendered = { called: 0 };
  const body = makeNode('body');
  const head = makeNode('head');
  const container = makeNode('div');
  const loader = makeNode('div');
  const app = {};
  let productsCalls = 0;
  let storeCalls = 0;

  const g = globalThis;
  const saved = {
    document: g.document, fetch: g.fetch, location: g.location,
    getComputedStyle: g.getComputedStyle, window: g.window,
    StoreLandingTemplates: g.StoreLandingTemplates
  };

  g.document = {
    title: 'landing',
    documentElement: {
      style: {
        values: {},
        setProperty(name, value){ this.values[name] = value; },
        getPropertyValue(name){ return this.values[name] || ''; }
      },
      lang: 'ar', dir: 'rtl'
    },
    head, body,
    getElementById: (id) => (id === 'store-app' ? container : id === 'landing-loader' ? loader : null),
    createElement: (tag) => makeNode(tag),
    querySelector: () => null,
    addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') app.start = fn; }
  };

  const search = lang === 'en' ? '?lang=en' : '';
  g.location = { pathname: '/store/demo/landing', search, href: 'https://zainbot.com/store/demo/landing' + search };

  g.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/api/stores/store/')) {
      storeCalls += 1;
      const status = typeof storeStatus === 'function' ? storeStatus(storeCalls) : storeStatus;
      if (status !== 200) return { ok: false, status, json: async () => ({}) };
      const store = { _id: 's1', storeName: 'Demo', adminConfig: { landingLayout: 'layout1' } };
      if (primaryColor) store.primaryColor = primaryColor;
      return { ok: true, json: async () => store };
    }
    if (target.includes('/categories') || target.includes('/bestsellers')) {
      const mode = target.includes('/categories') ? categoriesMode : bestsellersMode;
      if (mode === 'reject') throw new TypeError('Failed to fetch');
      if (mode === 'invalidjson') return { ok: true, json: async () => { throw new SyntaxError('Unexpected token < in JSON'); } };
      return { ok: true, json: async () => [] };
    }
    if (target.includes('/products')) {
      productsCalls += 1;
      const status = typeof productsStatus === 'function' ? productsStatus(productsCalls) : productsStatus;
      if (status !== 200) return { ok: false, status, json: async () => ({}) };
      return { ok: true, json: async () => ({ products: [], total: 0 }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.StoreLandingTemplates = {
    layout1: { render(){ rendered.called += 1; } },
    layout2: { render(){} },
    layout3: { render(){} }
  };
  g.window = g;

  head.appendChild = (child) => {
    head.children.push(child);
    if (child && child.tagName === 'LINK') setTimeout(() => child.onload && child.onload(), 0);
    return child;
  };
  body.appendChild = (child) => {
    body.children.push(child);
    if (child && child.tagName === 'SCRIPT') setTimeout(() => child.onload && child.onload(), 0);
    return child;
  };

  vm.runInThisContext(SOURCE, { filename: 'store-landing.js' });
  assert.equal(typeof app.start, 'function', 'bootstrap must register on DOMContentLoaded');
  app.start();

  return {
    rendered,
    container,
    loader,
    productsCalls: () => productsCalls,
    errorNode: () => findById(container, 'store-temporary-error'),
    errorText: () => textOf(findById(container, 'store-temporary-error')),
    retryNode: () => findById(container, 'store-temporary-error-retry'),
    focusRule: () => {
      const box = findById(container, 'store-temporary-error');
      const style = (box ? box.children : []).find((child) => child.tagName === 'STYLE');
      return style ? style.textContent : null;
    },
    retry: () => {
      const button = findById(container, 'store-temporary-error-retry');
      assert.ok(button && button.handlers.click, 'the temporary error state must offer a retry button');
      button.handlers.click();
    },
    waitFor,
    done: () => Object.assign(g, saved)
  };
}

test('products 503: no template render, translated error state, retry recovers', async () => {
  const run = start({ productsStatus: (n) => (n === 1 ? 503 : 200), lang: 'ar' });
  try {
    await run.waitFor(() => Boolean(run.errorNode()));
    assert.equal(run.rendered.called, 0, 'a failed products request must not render a template');
    const text = run.errorText();
    assert.match(text, /تعذر تحميل المتجر/, 'Arabic page gets the Arabic heading');
    assert.match(text, /حاول تاني/, 'Arabic page gets the Arabic retry label');
    assert.equal(run.loader.removed, true, 'the loading placeholder must not stay behind');
    run.retry();
    await run.waitFor(() => run.rendered.called > 0);
    assert.equal(run.rendered.called, 1, 'retry re-runs bootstrap and renders once the request succeeds');
    assert.equal(run.errorNode(), null, 'the error state is gone after a successful retry');
  } finally { run.done(); }
});

test('products 503 on an English page: English error text and ltr', async () => {
  const run = start({ productsStatus: 503, lang: 'en' });
  try {
    await run.waitFor(() => Boolean(run.errorNode()));
    assert.equal(run.rendered.called, 0);
    const text = run.errorText();
    assert.match(text, /did not load/, 'English page gets the English heading');
    assert.match(text, /Try again/, 'English page gets the English retry label');
    assert.equal(globalThis.document.documentElement.dir, 'ltr', 'English error state is ltr');
  } finally { run.done(); }
});

test('a successful empty page still reaches the template', async () => {
  const run = start({ productsStatus: 200, lang: 'ar' });
  try {
    await run.waitFor(() => run.rendered.called > 0);
    assert.equal(run.rendered.called, 1, 'an empty catalog that loaded fine is the template\'s business');
    assert.equal(run.errorNode(), null, 'no temporary error state on a successful request');
  } finally { run.done(); }
});

test('a full bootstrap failure lands on the same temporary state and recovers', async () => {
  // The store request itself fails, so the throw lands in bootstrap's catch
  // rather than in the products guard. The visitor still gets the translated
  // temporary state and a working retry instead of a dead red box.
  const run = start({ storeStatus: (n) => (n === 1 ? 500 : 200), lang: 'ar' });
  try {
    await run.waitFor(() => Boolean(run.errorNode()));
    assert.equal(run.rendered.called, 0, 'a failed bootstrap must not render a template');
    assert.match(run.errorText(), /تعذر تحميل المتجر/, 'the catch path uses the translated state');
    assert.match(run.errorText(), /حاول تاني/, 'the catch path offers the retry button');
    assert.equal(run.loader.removed, true, 'the loading placeholder must not stay behind');
    run.retry();
    await run.waitFor(() => run.rendered.called > 0);
    assert.equal(run.rendered.called, 1, 'retry re-runs bootstrap and renders once the store loads');
    assert.equal(run.errorNode(), null, 'the temporary state is gone after a successful retry');
  } finally { run.done(); }
});

// WCAG 2.x relative luminance and contrast ratio, computed here so the test
// measures the real numbers instead of trusting a comment.
function relativeLuminance(hex){
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  assert.ok(match, 'expected a hex colour, got ' + hex);
  const value = parseInt(match[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function contrastRatio(a, b){
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

for (const lang of ['ar', 'en']){
  test(`the retry button keeps its own contrast on any brand colour (${lang})`, async () => {
    for (const brand of ['#ffffff', '#f3f4f6', '#4f46e5', '#111827']){
      const run = start({ productsStatus: 503, primaryColor: brand, lang });
      try {
        await run.waitFor(() => Boolean(run.errorNode()));
        const button = run.retryNode();
        assert.ok(button, 'the retry button must exist');
        const css = button.style.cssText;
        const background = (/background:\s*([^;]+)/.exec(css) || [])[1];
        assert.ok(background, 'the retry button must set its own background');
        assert.doesNotMatch(background, /var\(/, 'the background must not follow the brand variable');
        assert.notEqual(background.trim().toLowerCase(), String(brand).toLowerCase(), 'the background must not be the brand colour');
        assert.equal(background.trim().toLowerCase(), '#3730a3', 'the retry background is the fixed dark indigo');
        const ratio = contrastRatio(background, '#ffffff');
        assert.ok(ratio >= 4.5, `white text on ${background} must reach 4.5:1, got ${ratio.toFixed(2)}`);
        assert.match(css, /font-weight:\s*600/, 'the retry label carries weight 600');
        assert.equal(globalThis.document.documentElement.style.getPropertyValue('--primary-color'), brand, 'the brand colour still reaches the page palette');
      } finally { run.done(); }
    }
  });
}

test('the temporary error state ships a visible focus ring for the retry button', async () => {
  const run = start({ productsStatus: 503, lang: 'ar' });
  try {
    await run.waitFor(() => Boolean(run.errorNode()));
    const rule = run.focusRule();
    assert.ok(rule, 'a <style> element must live inside the error state');
    assert.match(rule, /#store-temporary-error-retry:focus-visible\{outline:3px solid #1f2937;outline-offset:2px\}/);
  } finally { run.done(); }
});

// The categories and bestsellers requests are optional decoration: a dead
// network or a bad payload there must not take the whole storefront down.
for (const lang of ['ar', 'en']){
  const cases = [
    ['categories network rejection', { categoriesMode: 'reject' }],
    ['bestsellers network rejection', { bestsellersMode: 'reject' }],
    ['both optional requests rejected', { categoriesMode: 'reject', bestsellersMode: 'reject' }],
    ['both optional payloads invalid JSON', { categoriesMode: 'invalidjson', bestsellersMode: 'invalidjson' }],
  ];
  for (const [label, options] of cases){
    test(`optional bundle parts: ${label} still renders the store (${lang})`, async () => {
      const run = start(Object.assign({ lang }, options));
      try {
        await run.waitFor(() => run.rendered.called > 0 || Boolean(run.errorNode()));
        assert.equal(run.rendered.called, 1, 'the storefront must render without the optional parts');
        assert.equal(run.errorNode(), null, 'no temporary error state for an optional part');
      } finally { run.done(); }
    });
  }
}

for (const lang of ['ar', 'en']){
  test(`optional bundle parts: the products request stays fatal (${lang})`, async () => {
    const run = start({ productsStatus: 500, lang });
    try {
      await run.waitFor(() => Boolean(run.errorNode()) || run.rendered.called > 0);
      assert.equal(run.rendered.called, 0, 'a failed products request still stops the template');
      assert.ok(run.errorNode(), 'the temporary error state is still shown for products');
    } finally { run.done(); }
  });

  test(`optional bundle parts: a healthy store still renders (${lang})`, async () => {
    const run = start({ lang });
    try {
      await run.waitFor(() => run.rendered.called > 0);
      assert.equal(run.rendered.called, 1);
      assert.equal(run.errorNode(), null);
    } finally { run.done(); }
  });
}
