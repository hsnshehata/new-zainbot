'use strict';
// A6 follow-up: the storefront must render even when an optional script
// (storefront-locale.js / storefront-safe.js) never finishes loading.
// Isolated: no network, no real browser. The real store-landing.js bootstrap
// runs against a small fake DOM and a script loader whose behaviour we control.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/js/store-landing.js'), 'utf8');
const LOCALE = '/js/storefront-locale.js';

function makeNode(tag){
  return {
    tagName: String(tag || '').toUpperCase(), children: [], style: { cssText: '' },
    setAttribute(){}, removeAttribute(){}, remove(){ this.removed = true; },
    appendChild(child){ this.children.push(child); return child; },
    prepend(child){ this.children.unshift(child); return child; },
    replaceChildren(){ this.children = []; }, after(){}, focus(){},
    querySelector(){ return null; }, querySelectorAll(){ return []; },
    classList: { add(){}, remove(){}, contains(){ return false; } },
    addEventListener(){}, innerHTML: '', textContent: ''
  };
}

// policy(src) -> 'load' | 'error' | 'hang'
async function runLanding({ policy, waitMs = 9000 }){
  const requested = [];
  const rendered = { called: false };
  const body = makeNode('body');
  const head = makeNode('head');
  const container = makeNode('div');
  const loaderMessage = makeNode('p');
  const loader = makeNode('div');
  loader.querySelector = sel => (sel === '.loader-message' ? loaderMessage : null);
  const app = {};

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
    getElementById: id => (id === 'store-app' ? container : id === 'landing-loader' ? loader : null),
    createElement: tag => makeNode(tag),
    querySelector: () => null,
    addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') app.start = fn; }
  };

  g.fetch = async (url) => {
    if (url.includes('/api/stores/store/')) {
      return { ok: true, json: async () => ({ _id: 's1', storeName: 'Demo', adminConfig: { landingLayout: 'layout1' } }) };
    }
    if (url.includes('/categories')) return { ok: true, json: async () => [] };
    if (url.includes('/bestsellers')) return { ok: true, json: async () => [] };
    if (url.includes('/products')) return { ok: true, json: async () => ({ products: [], total: 0 }) };
    return { ok: false, json: async () => ({}) };
  };
  g.location = { pathname: '/store/demo/landing', search: '', href: 'https://zainbot.com/store/demo/landing' };
  g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.StoreLandingTemplates = {
    layout1: { render(){ rendered.called = true; } },
    layout2: { render(){} },
    layout3: { render(){} }
  };
  g.window = g;

  // Stylesheet links resolve immediately; scripts follow the policy.
  const headAppend = head.appendChild.bind(head);
  head.appendChild = child => {
    if (child && child.tagName === 'LINK') setTimeout(() => child.onload && child.onload(), 0);
    return headAppend(child);
  };
  const bodyAppend = body.appendChild.bind(body);
  body.appendChild = child => {
    if (child && child.tagName === 'SCRIPT'){
      const src = child.src || '';
      requested.push(src);
      const mode = policy(src);
      if (mode === 'load') setTimeout(() => child.onload && child.onload(), 0);
      else if (mode === 'error') setTimeout(() => child.onerror && child.onerror(new Error('boom')), 0);
      // 'hang': never settles, exactly like a stalled request.
      return child;
    }
    return bodyAppend(child);
  };

  try {
    vm.runInThisContext(SOURCE, { filename: 'store-landing.js' });
    assert.equal(typeof app.start, 'function', 'bootstrap must register on DOMContentLoaded');
    app.start();
    const started = Date.now();
    while (!(rendered.called || loader.removed) && Date.now() - started < waitMs){
      await new Promise(r => setTimeout(r, 25));
    }
    return { requested, rendered: rendered.called, loaderRemoved: !!loader.removed };
  } finally {
    Object.assign(g, saved);
  }
}

const layoutRequested = r => r.requested.some(src => src.startsWith('/js/layout1.js'));

test('locale script hangs: layout1.js is still requested and the storefront renders', async () => {
  const result = await runLanding({ policy: src => (src.startsWith(LOCALE) ? 'hang' : 'load') });
  assert.equal(layoutRequested(result), true, 'layout1.js must be requested even when the locale script hangs');
  assert.equal(result.rendered, true, 'the storefront must render even when the locale script hangs');
  assert.equal(result.loaderRemoved, true, 'the loading placeholder must be removed');
});

test('locale script fails: layout1.js is still requested and the storefront renders', async () => {
  const result = await runLanding({ policy: src => (src.startsWith(LOCALE) ? 'error' : 'load') });
  assert.equal(layoutRequested(result), true);
  assert.equal(result.rendered, true);
});

test('locale script loads normally: the storefront still renders', async () => {
  const result = await runLanding({ policy: () => 'load' });
  assert.equal(layoutRequested(result), true);
  assert.equal(result.rendered, true);
});
