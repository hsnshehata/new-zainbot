'use strict';

// Point 22 — the dashboard's on-demand loader.
//
// The loader exists so a feature's scripts are injected once, awaited before
// first use, and never injected twice by two fast clicks. These tests use a
// fake document, so they assert the injection contract rather than the DOM.

const test = require('node:test');
const assert = require('node:assert/strict');

const MODULE_PATH = require.resolve('../public/js/dashboard-lazy.js');

// The loader keeps one in-flight map for the life of the page, which is the
// point in a browser and the wrong thing to share between tests. Each test
// gets a fresh module instance so it starts with an empty map.
function fresh() {
  delete require.cache[MODULE_PATH];
  return require(MODULE_PATH);
}

function fakeDocument({ failOn = null } = {}) {
  const appended = [];
  return {
    appended,
    createElement(tag) {
      const el = { tag, src: null, async: false, onload: null, onerror: null };
      return el;
    },
    head: {
      appendChild(el) {
        appended.push(el.src);
        // Resolve asynchronously, like a real script element.
        setTimeout(() => {
          if (failOn && String(el.src).includes(failOn)) el.onerror();
          else if (el.onload) el.onload();
        }, 1);
        return el;
      },
    },
  };
}

test('the feature map names real files and the store is one feature', () => {
  const { FEATURES } = fresh();
  assert.ok(Array.isArray(FEATURES.store));
  assert.equal(new Set(FEATURES.store).size, FEATURES.store.length, 'no file is listed twice');
  for (const file of FEATURES.store) {
    assert.match(file, /^\/js\/[a-z0-9-]+\.js(\?v=[A-Za-z0-9._-]+)?$/, `${file} must be a /js path`);
  }
  const paths = FEATURES.store.map((f) => f.split('?')[0]).sort();
  assert.deepEqual(paths, [
    '/js/cloudinary-delivery.js',
    '/js/dashboard-store-coupons.js',
    '/js/dashboard-store-orders.js',
    '/js/dashboard-store-products.js',
    '/js/dashboard-store-template-preview.js',
    '/js/dashboard-store.js',
  ].sort(), 'the store feature loads exactly these files');
});

test('the version is appended once, and an explicit version wins', () => {
  const { scriptUrl, ASSET_VERSION } = fresh();
  assert.equal(scriptUrl('/js/a.js'), `/js/a.js?v=${ASSET_VERSION}`);
  assert.equal(scriptUrl('/js/a.js?v=custom'), '/js/a.js?v=custom');
  assert.equal(scriptUrl('/js/a.js?x=1'), `/js/a.js?x=1&v=${ASSET_VERSION}`);
  assert.throws(() => scriptUrl(''), /required/);
});

test('loading a feature injects each of its files exactly once', async () => {
  const { loadFeature, isLoaded, FEATURES, ASSET_VERSION } = fresh();
  const doc = fakeDocument();
  await loadFeature('store', { document: doc });
  assert.deepEqual(
    doc.appended.sort(),
    // Derive the expected URL from the contract and the feature data, not from
    // the implementation helper: an explicit ?v= wins, otherwise the asset version.
    FEATURES.store.map((f) => (f.includes('?v=') ? f : `${f}?v=${ASSET_VERSION}`)).sort()
  );
  assert.equal(isLoaded('store'), true);
});

test('two callers share one load and never inject a file twice', async () => {
  const { loadFeature, FEATURES } = fresh();
  const doc = fakeDocument();
  const [first, second] = await Promise.all([
    loadFeature('store', { document: doc }),
    loadFeature('store', { document: doc }),
  ]);
  assert.equal(first, second);
  assert.equal(doc.appended.length, FEATURES.store.length, 'no duplicate script tags');
});

test('a failed load rejects, and the next call retries instead of staying broken', async () => {
  const { loadFeature, isLoaded, FEATURES } = fresh();
  const failing = fakeDocument({ failOn: 'dashboard-store-coupons.js' });
  await assert.rejects(() => loadFeature('store', { document: failing }), /Failed to load/);
  assert.equal(isLoaded('store'), false, 'a failed feature must not look loaded');

  const working = fakeDocument();
  await loadFeature('store', { document: working });
  assert.equal(working.appended.length, FEATURES.store.length);
  assert.equal(isLoaded('store'), true);
});

test('an unknown feature is rejected rather than silently ignored', async () => {
  const { loadFeature } = fresh();
  await assert.rejects(() => loadFeature('nope'), /Unknown feature/);
});

test('a single script load resolves with its url and rejects on error', async () => {
  const { loadScript, ASSET_VERSION } = fresh();
  const doc = fakeDocument();
  const src = await loadScript('/js/x.js', { document: doc });
  assert.equal(src, `/js/x.js?v=${ASSET_VERSION}`);
  assert.deepEqual(doc.appended, [src]);

  const broken = fakeDocument({ failOn: 'x.js' });
  await assert.rejects(() => loadScript('/js/x.js', { document: broken }), /Failed to load/);
});
