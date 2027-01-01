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
function start({ productsStatus = 200, storeStatus = 200, lang = 'ar' } = {}){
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
    documentElement: { style: { setProperty(){} }, lang: 'ar', dir: 'rtl' },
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
      return { ok: true, json: async () => ({ _id: 's1', storeName: 'Demo', adminConfig: { landingLayout: 'layout1' } }) };
    }
    if (target.includes('/categories')) return { ok: true, json: async () => [] };
    if (target.includes('/bestsellers')) return { ok: true, json: async () => [] };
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
