'use strict';
// Issue #51: on the overview, #overviewAutoReply and #billingQuotaText are
// painted once by loadOverviewData() and carry no data-i18n, so the language
// pass never touches them: switching language left them in the language they
// were loaded in. They are now re-rendered from the value the load actually
// displayed — same numbers, new words, no request — and a placeholder (nothing
// loaded yet, a failed load, no bot selected) is never overwritten.
//
// The tests below run the real functions out of public/js/dashboard_new.js
// (renderOverviewLocalizedStrings, quotaLimitForTier and the real
// loadOverviewData) against the real dictionaries, with a DOM stub and a
// request counter. Nothing here talks to a server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const JS = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8').replace(/\r\n/g, '\n');
const TRANSLATIONS = (() => {
  const sandbox = { window: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8'),
    sandbox,
    { filename: 'dashboard-translations.js' },
  );
  return sandbox.window.DASHBOARD_TRANSLATIONS;
})();

// Bodies of IIFE-level (2-space indent) function declarations. For duplicated
// names, `last: true` selects the hoisting winner (the live definition).
function functionBody(name, { last = false } = {}) {
  const lines = JS.split('\n');
  const defs = [];
  lines.forEach((line, i) => {
    if (new RegExp(`^ {2}(async )?function ${name}\\(`).test(line)) defs.push(i);
  });
  assert.ok(defs.length > 0, `no definition found for ${name}`);
  const from = last ? defs[defs.length - 1] : defs[0];
  let end = lines.length;
  for (let i = from + 1; i < lines.length; i++) {
    if (/^ {2}\}/.test(lines[i])) { end = i + 1; break; }
  }
  return { body: lines.slice(from, end).join('\n'), definitions: defs.length };
}

const RENDER = functionBody('renderOverviewLocalizedStrings');
const APPLY_FN = functionBody('applyLanguage');
const LOADER = functionBody('loadOverviewData');
const QUOTA = functionBody('quotaLimitForTier');
const APPLY = functionBody('applyLanguage');

function makeHarness({ lang = 'ar', bot = { _id: 'bot-1', autoReplyEnabled: true }, user = null } = {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { id, textContent: '', innerHTML: '', hidden: true, style: {}, dataset: {} });
    return nodes.get(id);
  };
  const calls = { requests: 0, urls: [] };
  let analyticsFails = false;

  const langToggleBtn = { textContent: '' };
  const sandbox = {
    console: { error() {}, log() {}, warn() {} },
    window: {
      ZainbotLangPersistence: { writeStoredLanguage: (value) => value },
      ZainBotDashboardI18n: { refreshLanguageRenderers() {} },
      __zainbotRenderSettingsSummary() {},
    },
    langToggleBtn,
    storeModule: null,
    renderFaqs() {}, renderGeneralInstructions() {}, renderOrders() {}, renderBookings() {},
    renderApiKeys() {}, renderWebhookLogs() {}, renderAdminKeys() {}, paintSelectedPlan() {},
    // applyLanguage also refreshes the orders/bookings count badges; this file
    // only owns the two overview strings, so it stubs that renderer like the
    // rest of the section renderers above.
    renderOrdersAndBookingsCountBadges() {},
    refreshSubscriptionMeta() {}, renderChannelStatuses() {}, renderOnboarding() {},
    renderAgentReviewSummary() {}, renderCatalogStatus() {},
    translations: TRANSLATIONS,
    currentLanguage: lang,
    currentBot: bot,
    currentUser: user || { username: 'u', email: 'u@example.com', subscriptionTier: 'unlimited', monthlyMessagesUsed: 7 },
    channelStatusSnapshot: null,
    overviewRun: 0,
    overviewLocalizedSnapshot: null,
    document: {
      getElementById: (id) => node(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      documentElement: { setAttribute() {} },
    },
    dashboardRequest: async (url) => {
      calls.requests++;
      calls.urls.push(url);
      if (url.includes('/api/analytics/summary')) {
        if (analyticsFails) throw new Error('stats down');
        return { success: true, data: { conversationsCount: 1, messagesCount: 2, activeRules: 3, chatOrdersCount: 4 } };
      }
      return { success: false };
    },
    refreshChannelStatuses: async () => {},
    loadOnboarding() {},
    setOverviewStatsLoading() {},
    clearOverviewStatSnapshots() {},
    restoreOverviewStatSnapshots() {},
    renderAccountMenu() {},
    notifyDashboard() {},
    quotaLimitForTier: null,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [QUOTA.body, RENDER.body, LOADER.body, APPLY_FN.body,
      'this.__load = loadOverviewData; this.__render = renderOverviewLocalizedStrings; this.__applyLanguage = applyLanguage;'].join('\n\n'),
    sandbox,
    { filename: 'dashboard-overview-i18n.js' },
  );
  return {
    sandbox,
    nodes,
    node,
    calls,
    load: () => sandbox.__load(),
    render: () => sandbox.__render(),
    applyLanguage: (langCode) => sandbox.__applyLanguage(langCode),
    setLanguage(langCode) { sandbox.currentLanguage = langCode; },
    setAnalyticsFails(on) { analyticsFails = on; },
  };
}

test('the loader records exactly what it displayed for the two localized strings', async () => {
  const h = makeHarness({ lang: 'ar' });
  await h.load();
  assert.equal(h.node('overviewAutoReply').textContent, 'مفعّل', 'loader paints the enabled word in AR');
  assert.equal(h.node('billingQuotaText').textContent, '7 / غير محدود', 'loader paints used / unlimited in AR');
  const snapshot = h.sandbox.overviewLocalizedSnapshot;
  assert.ok(snapshot, 'the loader records a snapshot');
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), {
    botId: 'bot-1',
    autoReplyEnabled: true,
    quotaUnlimited: true,
    quotaUsed: 7,
    quotaMax: 999999,
  }, 'the snapshot holds the displayed state, not a fresh calculation');
});

test('AR -> EN -> AR switches the words and keeps the numbers', async () => {
  const h = makeHarness({ lang: 'ar' });
  await h.load();
  h.setLanguage('en');
  h.render();
  assert.equal(h.node('overviewAutoReply').textContent, 'Enabled');
  assert.equal(h.node('billingQuotaText').textContent, '7 / Unlimited');
  h.setLanguage('ar');
  h.render();
  assert.equal(h.node('overviewAutoReply').textContent, 'مفعّل');
  assert.equal(h.node('billingQuotaText').textContent, '7 / غير محدود');
});

test('EN -> AR -> EN keeps a finite tier and a disabled bot straight', async () => {
  const h = makeHarness({
    lang: 'en',
    bot: { _id: 'bot-1', autoReplyEnabled: false },
    user: { username: 'u', email: 'u@example.com', subscriptionTier: 'growth_1k', monthlyMessagesUsed: 42 },
  });
  await h.load();
  assert.equal(h.node('overviewAutoReply').textContent, 'Disabled');
  assert.equal(h.node('billingQuotaText').textContent, '42 / 1000');
  h.setLanguage('ar');
  h.render();
  assert.equal(h.node('overviewAutoReply').textContent, 'متوقف');
  assert.equal(h.node('billingQuotaText').textContent, '42 / 1000', 'a finite quota carries no translated word');
  h.setLanguage('en');
  h.render();
  assert.equal(h.node('overviewAutoReply').textContent, 'Disabled');
  assert.equal(h.node('billingQuotaText').textContent, '42 / 1000');
});

test('a placeholder is never overwritten: no load yet, a failed load, or no bot', async () => {
  // nothing loaded yet: the markup's own values stay put
  const fresh = makeHarness({ lang: 'ar' });
  fresh.node('overviewAutoReply').textContent = '—';
  fresh.node('billingQuotaText').textContent = '0 / 250';
  fresh.setLanguage('en');
  fresh.render();
  assert.equal(fresh.node('overviewAutoReply').textContent, '—', 'the unloaded placeholder stays');
  assert.equal(fresh.node('billingQuotaText').textContent, '0 / 250', 'the static default is not replaced with a fake zero or a translation');

  // a failed load leaves no snapshot and does not touch the two values
  const failed = makeHarness({ lang: 'ar' });
  failed.setAnalyticsFails(true);
  failed.node('overviewAutoReply').textContent = '—';
  failed.node('billingQuotaText').textContent = '0 / 250';
  await failed.load();
  assert.equal(failed.sandbox.overviewLocalizedSnapshot, null, 'a failed load records nothing');
  failed.setLanguage('en');
  failed.render();
  assert.equal(failed.node('overviewAutoReply').textContent, '—');
  assert.equal(failed.node('billingQuotaText').textContent, '0 / 250');

  // no bot selected: the snapshot of the bot that was loaded is not repainted
  const noBot = makeHarness({ lang: 'ar' });
  await noBot.load();
  noBot.sandbox.currentBot = null;
  noBot.setLanguage('en');
  noBot.render();
  assert.equal(noBot.node('overviewAutoReply').textContent, 'مفعّل', 'another selection is not repainted from the old bot');
  assert.equal(noBot.node('billingQuotaText').textContent, '7 / غير محدود');
});

test('switching to another bot drops the previous snapshot instead of repainting it', async () => {
  const h = makeHarness({ lang: 'ar' });
  await h.load();
  h.sandbox.currentBot = { _id: 'bot-2', autoReplyEnabled: true };
  h.setAnalyticsFails(true);
  await h.load(); // bot-2's load fails: nothing new is displayed
  assert.equal(h.sandbox.overviewLocalizedSnapshot, null, 'the old bot snapshot is gone');
  const before = h.node('billingQuotaText').textContent;
  h.setLanguage('en');
  h.render();
  assert.equal(h.node('billingQuotaText').textContent, before, 'the failed load leaves the previous text alone');
});

test('a language switch makes no request and reads no network helper', async () => {
  const h = makeHarness({ lang: 'ar' });
  await h.load();
  const afterLoad = h.calls.requests;
  h.setLanguage('en');
  h.render();
  h.setLanguage('ar');
  h.render();
  assert.equal(h.calls.requests, afterLoad, 're-rendering issues no request');
  assert.doesNotMatch(RENDER.body, /dashboardRequest|fetch\(|await|loadOverviewData/, 'the re-render is pure in-memory rendering');
});

test('the real applyLanguage switches both values with no request', async () => {
  const h = makeHarness({ lang: 'ar' });
  await h.load();
  const afterLoad = h.calls.requests;
  h.applyLanguage('en');
  assert.equal(h.sandbox.currentLanguage, 'en', 'applyLanguage switched the language');
  assert.equal(h.node('overviewAutoReply').textContent, 'Enabled', 'the real switch rewrites the auto-reply word');
  assert.equal(h.node('billingQuotaText').textContent, '7 / Unlimited', 'and the quota word, keeping the count');
  assert.equal(h.calls.requests, afterLoad, 'the real switch made no request');
  h.applyLanguage('ar');
  assert.equal(h.node('overviewAutoReply').textContent, 'مفعّل');
  assert.equal(h.node('billingQuotaText').textContent, '7 / غير محدود');
});

test('applyLanguage re-renders these two after the i18n pass', () => {
  const i18nPass = APPLY.body.indexOf("document.querySelectorAll('[data-i18n]')");
  const renderCall = APPLY.body.indexOf('renderOverviewLocalizedStrings();');
  assert.ok(i18nPass > 0, 'applyLanguage still runs the data-i18n pass');
  assert.ok(renderCall > 0, 'applyLanguage calls the overview re-render');
  assert.ok(renderCall > i18nPass, 'the re-render runs after the dictionary pass, so it wins');
  assert.ok(renderCall < APPLY.body.indexOf('renderOnboarding();'), 'and before the section renderers');
  assert.equal(RENDER.definitions, 1, 'exactly one definition of the re-render');
  assert.doesNotMatch(JS, /overviewLocalizedSnapshot\s*=\s*null;[\s\S]{0,200}?loadOverviewData\(\)/, 'a language switch never calls the loader');
});
