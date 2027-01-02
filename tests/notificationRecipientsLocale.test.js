'use strict';
// Issue #54: the notification-channels table mixed its states up when the
// language changed while a read was in flight or after it failed. The loader
// painted "loading" and "error" with the dictionary captured before the await,
// and the renderer only knew two states (rows / empty), so a switch either
// showed a misleading "empty" or kept the old language.
//
// The fix gives the table an explicit state (idle | loading | error | ready)
// that the renderer paints, so a language switch repaints whatever is on screen.
// These tests run the real loader, retry entry point and renderer against
// deferred request fixtures and the real dictionaries.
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

const LIST_DECL = (JS.match(/^ {2}let notificationRecipientsList = \[\];$/m) || [])[0];
// Optional on purpose: without it the table has no explicit state, which is the
// defect these tests describe. They must fail on the behaviour, not on a
// missing declaration.
const STATE_DECL = (JS.match(/^ {2}let notificationRecipientsState = '[a-z]+';.*$/m) || [])[0] || '';
assert.ok(LIST_DECL, 'the recipients list declaration must be findable');

const SECTION_START = '  // ==================== NOTIFICATION RECIPIENTS SECTION ====================';
const SECTION_END = '  // E02e: recipientModal runs';
const startAt = JS.indexOf(SECTION_START);
const endAt = JS.indexOf(SECTION_END, startAt);
assert.ok(startAt > 0 && endAt > startAt, 'the recipients section must be findable');
const SECTION = JS.slice(startAt, endAt);

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A node that behaves like the real one where it matters: setting innerHTML
// drops the children, appendChild adds a row, and reading innerHTML shows both.
function makeNode(id) {
  const node = { id, _html: '', children: [] };
  Object.defineProperty(node, 'innerHTML', {
    get() { return node._html + node.children.map((child) => child.innerHTML).join(''); },
    set(value) { node._html = String(value); node.children.length = 0; },
  });
  node.appendChild = (child) => { node.children.push(child); return child; };
  return node;
}

function makeHarness({ lang = 'en', botId = 'bot-1' } = {}) {
  const nodes = new Map();
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode(id));
    return nodes.get(id);
  };
  const pending = [];
  const calls = [];
  const sandbox = {
    console: { error() {}, log() {}, warn() {} },
    translations: TRANSLATIONS,
    currentLanguage: lang,
    currentBot: { _id: botId },
    window: {},
    document: { getElementById: (id) => node(id), createElement: (tag) => makeNode(tag) },
    escapeHtml: (value) => String(value == null ? '' : value),
    dashboardRequest: (url) => {
      calls.push(url);
      return new Promise((resolve, reject) => pending.push({ url, resolve, reject }));
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [LIST_DECL, STATE_DECL, SECTION,
      'this.__load = loadNotificationRecipients; this.__render = renderNotificationRecipients;',
      'this.__state = () => (typeof notificationRecipientsState === "undefined" ? "idle" : notificationRecipientsState);'].join('\n\n'),
    sandbox,
    { filename: 'dashboard-recipients-section.js' },
  );
  const tbody = node('notificationRecipientsTableBody');
  return {
    sandbox,
    tbody,
    calls,
    state: () => sandbox.__state(),
    load: () => sandbox.__load(),
    render: () => sandbox.__render(),
    retry: () => sandbox.window.retryRecipientsList(),
    setLanguage(next) { sandbox.currentLanguage = next; },
    resolve(index, value) {
      assert.ok(pending[index], `request ${index} must be pending`);
      pending[index].resolve(value);
    },
    reject(index, error) {
      assert.ok(pending[index], `request ${index} must be pending`);
      pending[index].reject(error || new Error('down'));
    },
    pendingCount: () => pending.length,
  };
}

const t = (lang, key) => TRANSLATIONS[lang][key];
const recipientRow = (over = {}) => ({
  _id: 'r1', channel: 'telegram', target: '@shop_owner', label: 'Owner',
  events: ['order'], isActive: true, ...over,
});

test('nothing is painted before the first read', () => {
  // The markup ships an empty table body; a switch before the first read must
  // not fill it with "no channels connected", which is the same misleading
  // empty state as a switch during loading.
  const h = makeHarness({ lang: 'en' });
  h.render();
  assert.equal(h.tbody.innerHTML, '', 'idle paints nothing');
  h.setLanguage('ar');
  h.render();
  assert.equal(h.tbody.innerHTML, '', 'still nothing in the other language');
  assert.equal(h.calls.length, 0, 'and it never asks');
});

test('a language switch during loading repaints the loading line, not an empty table', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  assert.equal(h.state(), 'loading');
  assert.match(h.tbody.innerHTML, new RegExp(t('en', 'recipients_loading').slice(0, 20)), 'loading line in EN');

  h.setLanguage('ar');
  h.render();
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'recipients_loading').slice(0, 20)), 'the loading line follows the switch');
  assert.ok(!h.tbody.innerHTML.includes(t('ar', 'recipients_empty')), 'and it is not mistaken for an empty list');
  assert.ok(!h.tbody.innerHTML.includes(t('en', 'recipients_loading')), 'the old language is gone');

  h.resolve(0, { success: true, data: [] });
  await load;
});

test('a failure that lands after a switch paints the error in the language on screen', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  h.setLanguage('ar');
  h.render();

  h.reject(0);
  const result = await load;
  assert.equal(result, false);
  assert.equal(h.state(), 'error');
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'recipients_load_error').slice(0, 20)), 'the error line is in AR');
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'feedback_retry')), 'with the retry label in AR');
  assert.ok(!h.tbody.innerHTML.includes(t('en', 'recipients_load_error')), 'never the language the request started in');
});

test('a switch after a failure keeps the error line instead of showing an empty table', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  h.reject(0);
  await load;
  assert.equal(h.state(), 'error');

  h.setLanguage('ar');
  h.render();
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'recipients_load_error').slice(0, 20)));
  assert.ok(!h.tbody.innerHTML.includes(t('ar', 'recipients_empty')), 'a failed read is not an empty list');

  h.setLanguage('en');
  h.render();
  assert.match(h.tbody.innerHTML, new RegExp(t('en', 'recipients_load_error').slice(0, 20)));
});

test('a genuinely empty list still reads empty in both languages', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  h.resolve(0, { success: true, data: [] });
  await load;
  assert.match(h.tbody.innerHTML, new RegExp(t('en', 'recipients_empty').slice(0, 20)));

  h.setLanguage('ar');
  h.render();
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'recipients_empty').slice(0, 20)));
  assert.ok(!h.tbody.innerHTML.includes(t('ar', 'recipients_loading')), 'empty is not loading');
});

test('loaded rows repaint in the new language, keeping the target and status', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  h.resolve(0, { success: true, data: [recipientRow(), recipientRow({ _id: 'r2', isActive: false, target: '@second' })] });
  await load;
  assert.match(h.tbody.innerHTML, /@shop_owner/);
  assert.match(h.tbody.innerHTML, new RegExp(t('en', 'admin_active')));

  h.setLanguage('ar');
  h.render();
  assert.match(h.tbody.innerHTML, /@shop_owner/, 'the target survives the switch');
  assert.match(h.tbody.innerHTML, /@second/);
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'admin_active')), 'the status word follows the language');
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'admin_suspended')));
  assert.match(h.tbody.innerHTML, new RegExp(t('ar', 'action_test')), 'row actions follow the language too');
});

test('a switch makes no request and a retry makes exactly one', async () => {
  const h = makeHarness({ lang: 'en' });
  const load = h.load();
  await tick();
  assert.equal(h.calls.length, 1, 'the load makes one request');
  h.resolve(0, { success: true, data: [recipientRow()] });
  await load;

  h.setLanguage('ar');
  h.render();
  assert.equal(h.calls.length, 1, 'a language switch never asks again');

  const retry = h.retry();
  await tick();
  assert.equal(h.calls.length, 2, 'the retry asks exactly once');
  h.resolve(1, { success: true, data: [] });
  await retry;
  assert.equal(h.calls.length, 2);
});
