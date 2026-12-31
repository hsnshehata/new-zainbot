'use strict';

/**
 * Point 22 — code splitting for the dashboard.
 *
 * The dashboard loads thirteen scripts before first paint, and most of them
 * are only needed on one tab. This module loads a feature's scripts the first
 * time that feature is used, and returns the same promise to every caller so
 * two fast clicks cannot inject a file twice.
 *
 * Contract:
 *   loadFeature(name) -> Promise<void>   rejects if a file fails to load
 *   isLoaded(name)    -> boolean
 *   FEATURES          -> the map of feature name to files
 *
 * Rules:
 * - A script is injected once. A second call for a loaded or in-flight
 *   feature returns the same promise, never a second <script>.
 * - A failed load clears its entry, so a retry after a network blip works.
 * - Nothing here is deferred past first paint for the shell itself: the
 *   caller awaits before using the feature's globals.
 */

/** Bumped whenever a file in the map changes, so browsers refetch it. */
const ASSET_VERSION = '20261219-lazy';

const FEATURES = {
  // The Store tab: its own module, the Cloudinary URL helper it calls, and the
  // products / coupons / orders panels.
  store: [
    '/js/dashboard-store-template-preview.js?v=20261231-template-preview',
    '/js/dashboard-store.js?v=20261231-template-preview',
    '/js/cloudinary-delivery.js',
    '/js/dashboard-store-products.js',
    '/js/dashboard-store-coupons.js',
    '/js/dashboard-store-orders.js',
  ],
};

/** feature name -> Promise<void> for a load in flight or already done. */
const pending = new Map();

function scriptUrl(filePath, version) {
  if (typeof filePath !== 'string' || filePath === '') {
    throw new Error('A script path is required');
  }
  if (/[?&]v=/.test(filePath)) return filePath;
  const separator = filePath.includes('?') ? '&' : '?';
  return `${filePath}${separator}v=${encodeURIComponent(version || ASSET_VERSION)}`;
}

function loadScript(filePath, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') {
    return Promise.reject(new Error('No document available to load a script'));
  }
  const src = scriptUrl(filePath, options.version);
  return new Promise((resolve, reject) => {
    const element = doc.createElement('script');
    element.src = src;
    element.async = true;
    element.onload = () => resolve(src);
    element.onerror = () => reject(new Error(`Failed to load ${src}`));
    const parent = doc.head || doc.body || doc.documentElement;
    if (!parent || typeof parent.appendChild !== 'function') {
      reject(new Error('No place to attach the script'));
      return;
    }
    parent.appendChild(element);
  });
}

function loadFeature(name, options = {}) {
  const files = FEATURES[name];
  if (!files) return Promise.reject(new Error(`Unknown feature: ${name}`));
  if (pending.has(name)) return pending.get(name);
  const load = Promise.all(files.map((file) => loadScript(file, options)))
    .then(() => undefined)
    .catch((error) => {
      // A failed load must not poison the feature: the next call retries.
      if (pending.get(name) === load) pending.delete(name);
      throw error;
    });
  pending.set(name, load);
  return load;
}

function isLoaded(name) {
  return pending.has(name);
}

const ZainBotLazy = { loadFeature, loadScript, isLoaded, scriptUrl, FEATURES, ASSET_VERSION };

if (typeof window !== 'undefined') {
  window.ZainBotLazy = ZainBotLazy;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ZainBotLazy;
}
