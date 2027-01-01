'use strict';
// Merchant catalog paging: every product the server reports must be reachable
// in the dashboard, not only the first page. Synthetic fixtures only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const pub = path.join(__dirname, '..', 'public');

function makeRoot() {
  const handlers = {};
  const root = {
    innerHTML: '',
    querySelector(sel) {
      if (!handlers[sel]) handlers[sel] = { listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } };
      return handlers[sel];
    },
    querySelectorAll() { return []; },
    click(sel) { const h = handlers[sel]; assert.ok(h && h.listeners.click, 'no click handler for ' + sel); return h.listeners.click(); },
    has(sel) { return Boolean(handlers[sel] && handlers[sel].listeners.click); },
    reset() { for (const k of Object.keys(handlers)) delete handlers[k]; },
  };
  return root;
}

const SAME_MS = '2026-12-20T10:00:00.000Z';

function catalog(n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push({ _id: 'p' + String(i).padStart(3, '0'), productName: 'منتج ' + i, price: 10, currency: 'EGP', stock: 5, imageUrl: '', createdAt: SAME_MS });
  }
  return out;
}

// Ordering the server promises in cursor mode: createdAt desc, then _id desc.
function afterCursor(all, cursor) {
  const sep = cursor.lastIndexOf('_');
  const c = cursor.slice(0, sep);
  const id = cursor.slice(sep + 1);
  return all.filter((p) => p.createdAt < c || (p.createdAt === c && p._id < id));
}

// Mirrors the server contract: page + limit + total, ordered by date-desc.
function makeRequest(all, opts = {}) {
  const calls = [];
  const failAfter = opts.failAfter || null;
  let served = 0;
  const request = (url) => {
    calls.push(url);
    if (url.indexOf('/categories') !== -1) return Promise.resolve([]);
    const m = /[?&]after=([^&]*)/.exec(url);
    const cursor = m ? decodeURIComponent(m[1]) : null;
    served += 1;
    if (failAfter !== null && served === failAfter) return Promise.reject(new Error('synthetic page failure'));
    const ordered = all.slice().sort((a, b) => (a.createdAt === b.createdAt ? (a._id < b._id ? 1 : -1) : (a.createdAt < b.createdAt ? 1 : -1)));
    const rest = cursor ? afterCursor(ordered, cursor) : ordered;
    return Promise.resolve({ products: rest.slice(0, 100).map((p) => Object.assign({}, p)), total: all.length });
  };
  return { request, calls };
}

function mount(lang, root, request) {
  const code = fs.readFileSync(path.join(pub, 'js', 'dashboard-store-products.js'), 'utf8');
  const win = { confirm: () => true };
  vm.runInNewContext(code, { window: win, globalThis: win, FormData: class { append() {} } }, { filename: 'p.js' });
  win.ZainBotStoreProducts.mount({ root, store: { _id: 'abc' }, request, lang });
  return win;
}

const settle = () => new Promise((r) => setTimeout(r, 20));
const gatedRequest = (request) => (url) => request(url);
const rows = (html) => (html.match(/data-p-edit="/g) || []).length;

for (const lang of ['en', 'ar']) {
  test(`paging ${lang}: 0 products shows the empty state and no paging control`, async () => {
    const root = makeRoot(); const { request } = makeRequest([]);
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 0);
    assert.ok(!/data-p-more/.test(root.innerHTML));
  });

  test(`paging ${lang}: 1 product shows one row and no paging control`, async () => {
    const root = makeRoot(); const { request } = makeRequest(catalog(1));
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 1);
    assert.ok(!/data-p-more/.test(root.innerHTML));
  });

  test(`paging ${lang}: exactly 100 products needs no paging control`, async () => {
    const root = makeRoot(); const { request } = makeRequest(catalog(100));
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 100);
    assert.ok(!/data-p-more/.test(root.innerHTML));
  });

  test(`paging ${lang}: 101 products reach the 101st row through Load more`, async () => {
    const root = makeRoot(); const { request, calls } = makeRequest(catalog(101));
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 100, 'first page renders 100 rows');
    assert.match(root.innerHTML, /data-p-more/);
    assert.match(root.innerHTML, /101/, 'the total is shown');
    assert.ok(/sort=date-desc/.test(calls[1]), 'page 1 asks for a stable order');
    root.click('[data-p-more]'); await settle();
    assert.equal(rows(root.innerHTML), 101);
    assert.ok(!/data-p-more/.test(root.innerHTML), 'no control left once everything is loaded');
    const lastCall = calls[calls.length - 1];
    assert.ok(/after=[^&]+/.test(lastCall), 'the next request carries the last row as its cursor');
    assert.ok(lastCall.indexOf('after=&') === -1, 'the cursor is no longer empty');
  });

  test(`paging ${lang}: 201 products need two pages and never duplicate a row`, async () => {
    const root = makeRoot(); const { request, calls } = makeRequest(catalog(201));
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 100);
    root.click('[data-p-more]'); await settle();
    assert.equal(rows(root.innerHTML), 200);
    assert.match(root.innerHTML, /data-p-more/);
    root.click('[data-p-more]'); await settle();
    assert.equal(rows(root.innerHTML), 201);
    const ids = root.innerHTML.match(/data-p-edit="([^"]+)"/g) || [];
    assert.equal(new Set(ids).size, ids.length, 'no product row appears twice');
    const cursors = calls.filter((u) => /\/products\?/.test(u)).map((u) => /after=([^&]*)/.exec(u)[1]);
    assert.equal(cursors.length, 3, 'three requests: first page plus two cursor pages');
    assert.equal(cursors[0], '', 'the first request starts from the beginning');
    assert.ok(cursors[1] && cursors[2], 'each later request carries a cursor');
  });

  test(`paging ${lang}: a failed page keeps the loaded list and offers a retry`, async () => {
    const all = catalog(101);
    const root = makeRoot(); const { request } = makeRequest(all, { failAfter: 2 });
    mount(lang, root, request); await settle();
    assert.equal(rows(root.innerHTML), 100);
    root.click('[data-p-more]'); await settle();
    assert.equal(rows(root.innerHTML), 100, 'a failed page must not wipe the list');
    assert.match(root.innerHTML, /data-p-more-retry/);
  });
}

test('low-stock banner states that it counts loaded items only', async () => {
  const root = makeRoot(); const { request } = makeRequest(catalog(101));
  mount('en', root, request); await settle();
  assert.match(root.innerHTML, /loaded items only/);
});

test('edit and delete controls still render on every loaded row', async () => {
  const root = makeRoot(); const { request } = makeRequest(catalog(3));
  mount('ar', root, request); await settle();
  assert.equal((root.innerHTML.match(/data-p-del="/g) || []).length, 3);
  assert.ok(/data-p-add/.test(root.innerHTML));
});

test('a delayed next page does not repaint over an open edit form', async () => {
  const root = makeRoot();
  let release;
  const gate = new Promise((r) => { release = r; });
  const all = catalog(101);
  const { request } = makeRequest(all);
  const gated = (url) => (/after=[^&]+/.test(url) ? gate.then(() => request(url)) : request(url));
  mount('ar', root, gated); await settle();
  assert.equal(rows(root.innerHTML), 100);
  root.click('[data-p-add]');            // merchant opens the add form
  root.click('[data-p-more]');           // then a next page arrives late
  const snapshot = root.innerHTML;
  release();
  await settle();
  assert.equal(root.innerHTML, snapshot, 'the open form must not be repainted by a late page');
});

test('a page that lands after a reload is ignored', async () => {
  const root = makeRoot();
  let release;
  const gate = new Promise((r) => { release = r; });
  const all = catalog(201);
  const { request } = makeRequest(all);
  let gatedOnce = false;
  const gated = (url) => {
    if (!gatedOnce && /after=[^&]+/.test(url)) { gatedOnce = true; return gate.then(() => request(url)); }
    return request(url);
  };
  mount('en', root, gated); await settle();
  root.click('[data-p-more]');            // slow page in flight
  root.click('[data-p-retry]');           // a reload resets the list meanwhile
  await settle();
  release();
  await settle();
  assert.equal(rows(root.innerHTML), 100, 'the stale page must not be appended after the reload');
});

test('opening the form first hides the paging controls and blocks paging', async () => {
  const root = makeRoot();
  const all = catalog(201);
  const { request, calls } = makeRequest(all);
  mount('ar', root, gatedRequest(request));
  await settle();
  assert.equal(rows(root.innerHTML), 100);
  root.click('[data-p-add]');                 // merchant opens the add form first
  assert.ok(!/data-p-more/.test(root.innerHTML), 'no Load more while a form is open');
  const before = root.innerHTML;
  const callsBefore = calls.length;
  root.click('[data-p-more]');                // even a stray click must not repaint the form
  await settle();
  assert.equal(root.innerHTML, before, 'the open form is untouched');
  assert.equal(calls.length, callsBefore, 'no page request is made while the form is open');
});

test('after cancelling the form the paging control comes back and works', async () => {
  const root = makeRoot();
  const all = catalog(201);
  const { request } = makeRequest(all);
  mount('en', root, request); await settle();
  root.click('[data-p-add]');
  assert.ok(!/data-p-more/.test(root.innerHTML));
  root.click('[data-p-cancel]');              // merchant cancels
  assert.ok(/data-p-more/.test(root.innerHTML), 'Load more returns after cancel');
  root.click('[data-p-more]'); await settle();
  assert.equal(rows(root.innerHTML), 200, 'paging still works after the form closes');
});

test('a page that adds nothing hides the paging control instead of leaving it dead', async () => {
  const root = makeRoot();
  const all = catalog(201);
  const first = all.slice(0, 100);
  let served = 0;
  const request = (url) => {
    if (url.indexOf('/categories') !== -1) return Promise.resolve([]);
    served += 1;
    if (served === 1) return Promise.resolve({ products: first.map((p) => Object.assign({}, p)), total: 201 });
    // The catalog shrank while paging: the server still reports more rows than
    // we hold, but the page after our cursor is empty.
    return Promise.resolve({ products: [], total: 150 });
  };
  mount('ar', root, request);
  await settle();
  assert.equal(rows(root.innerHTML), 100);
  assert.ok(/data-p-more/.test(root.innerHTML), 'Load more is offered while pages remain');
  root.click('[data-p-more]');
  await settle();
  assert.equal(rows(root.innerHTML), 100, 'nothing new is appended');
  assert.ok(!/data-p-more/.test(root.innerHTML), 'no dead Load more when the server has nothing left');
});
