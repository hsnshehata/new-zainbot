'use strict';
// Store setup: a language switch re-renders the screen. These tests drive the
// real module (open -> type -> refreshLanguage) against a fake DOM that
// rebuilds input/select/textarea values from the HTML the module generates,
// and check that nothing typed but unsaved is thrown away.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dashboard-store.js'), 'utf8');

function attr(attrs, name) {
  const m = new RegExp('\\b' + name + '="([^"]*)"').exec(attrs);
  return m ? m[1] : '';
}

function unescapeHtml(value) {
  return String(value)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function makeField(tag, id, type, value, checked) {
  return {
    tagName: tag,
    id: id,
    type: type,
    value: value,
    checked: !!checked,
    handlers: {},
    addEventListener: function (ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); },
    fire: function (ev) {
      (this.handlers[ev] || []).forEach(function (fn) { fn({ preventDefault: function () {} }); });
    },
    setAttribute: function () {},
    focus: function () {}
  };
}

// The module writes the form with innerHTML, so the fake reads the fields back
// out of that HTML: what the visitor sees after a render is what the test sees.
function makeRoot() {
  const root = {
    dir: null,
    fields: [],
    formHandlers: {},
    _html: '',
    setAttribute: function (k, v) { if (k === 'dir') this.dir = v; },
    get innerHTML() { return this._html; },
    set innerHTML(html) { this._html = html; this.parse(); }
  };

  root.parse = function () {
    const html = this._html;
    const fields = [];
    let m;
    const inputRe = /<input\b([^>]*)>/g;
    while ((m = inputRe.exec(html))) {
      const id = attr(m[1], 'id');
      if (!id) continue;
      fields.push(makeField('input', id, attr(m[1], 'type') || 'text', unescapeHtml(attr(m[1], 'value')), /\bchecked\b/.test(m[1])));
    }
    const areaRe = /<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g;
    while ((m = areaRe.exec(html))) {
      const id = attr(m[1], 'id');
      if (!id) continue;
      fields.push(makeField('textarea', id, 'textarea', unescapeHtml(m[2]), false));
    }
    const selectRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/g;
    while ((m = selectRe.exec(html))) {
      const id = attr(m[1], 'id');
      if (!id) continue;
      let first = null;
      let chosen = null;
      const optionRe = /<option value="([^"]*)"([^>]*)>/g;
      let o;
      while ((o = optionRe.exec(m[2]))) {
        if (first === null) first = o[1];
        if (/\bselected\b/.test(o[2])) chosen = o[1];
      }
      fields.push(makeField('select', id, 'select', chosen || first || '', false));
    }
    this.fields = fields;
    this.formHandlers = {};
  };

  root.field = function (id) {
    return this.fields.filter(function (f) { return f.id === id; })[0] || null;
  };

  root.querySelector = function (sel) {
    if (sel === '[data-store-form]') {
      return {
        querySelectorAll: function () { return root.fields; },
        addEventListener: function (ev, fn) { (root.formHandlers[ev] = root.formHandlers[ev] || []).push(fn); }
      };
    }
    if (sel === '[data-store-preview]') return root.preview || (root.preview = { textContent: '' });
    if (sel === '[data-store-msg]') return root.msg || (root.msg = { textContent: '', style: {}, setAttribute: function () {} });
    if (sel === '[data-store-submit]') return root.submit || (root.submit = { disabled: false, textContent: '' });
    if (sel === '[data-store-url]') return root.url || (root.url = { textContent: '' });
    if (sel === '[data-store-copy]' || sel === '[data-store-retry]') {
      return { addEventListener: function () {}, focus: function () {} };
    }
    if (sel.charAt(0) === '#') return root.field(sel.slice(1));
    return null;
  };
  root.querySelectorAll = function () { return []; };
  return root;
}

function boot() {
  const root = makeRoot();
  const win = {
    location: { origin: 'https://zainbot.com' },
    document: { getElementById: function (id) { return id === 'storePageRoot' ? root : null; } }
  };
  const sandbox = { window: win, globalThis: win, setTimeout: setTimeout, clearTimeout: clearTimeout };
  vm.runInNewContext(code, sandbox, { filename: 'dashboard-store.js' });
  return { win: win, root: root };
}

function readForm(root, ids) {
  const out = {};
  ids.forEach(function (id) {
    const field = root.field(id);
    out[id] = field && field.type === 'checkbox' ? field.checked : (field ? field.value : undefined);
  });
  return out;
}

const CREATE_IDS = ['storeName', 'storeLinkInput', 'storeWhatsapp', 'storeLayout'];
const SETTINGS_IDS = [
  'storeName', 'storeLinkInput', 'storeWhatsapp', 'storeDescription', 'storeLogo', 'storeColor',
  'storeLayout', 'storeCart', 'storeFacebook', 'storeInstagram', 'storeAddress', 'storeFooter'
];

function fixtureStore(overrides) {
  return Object.assign({
    _id: 'store-1',
    storeName: 'Night Shop',
    storeLink: 'night-shop',
    whatsapp: '201000000000',
    storeDescription: 'Saved description',
    storeLogoUrl: 'https://cdn.example.com/logo.png',
    primaryColor: '#00c4b4',
    adminConfig: { landingLayout: 'layout1', enableCart: true },
    socialLinks: { facebook: 'https://facebook.com/saved', instagram: 'https://instagram.com/saved' },
    address: 'Saved address',
    footerText: 'Saved footer'
  }, overrides || {});
}

function makeRequest(store) {
  const calls = [];
  const request = function (url) {
    calls.push(url);
    if (/^\/api\/stores\/mine/.test(url)) return Promise.resolve({ store: store });
    if (/^\/api\/stores\/check-link\//.test(url)) return Promise.resolve({ available: true });
    return Promise.resolve({});
  };
  request.calls = calls;
  return request;
}

test('create form: unsaved values survive a language switch and the manual link stays manual', async () => {
  const { win, root } = boot();
  const request = makeRequest(null);
  const mod = win.ZainBotStore.create({ request: request });

  await mod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  assert.equal(root.field('storeLayout').value, 'layout1', 'a fresh create form starts on the default template');

  root.field('storeName').value = 'متجر الليل';
  root.field('storeName').fire('input');
  assert.equal(root.field('storeLinkInput').value, '', 'the link stays empty until the visitor edits it');

  root.field('storeLinkInput').value = 'my-own-link';
  root.field('storeLinkInput').fire('input');
  root.field('storeWhatsapp').value = '201234567890';
  root.field('storeWhatsapp').fire('input');
  root.field('storeLayout').value = 'layout5';
  root.field('storeWhatsapp').value = '';

  const typed = readForm(root, CREATE_IDS);
  assert.deepEqual(typed, {
    storeName: 'متجر الليل', storeLinkInput: 'my-own-link', storeWhatsapp: '', storeLayout: 'layout5'
  }, 'a cleared WhatsApp field is part of the draft, not a missing value');

  mod.refreshLanguage('en');

  assert.deepEqual(readForm(root, CREATE_IDS), typed, 'all four create fields keep their unsaved values');
  assert.equal(root.dir, 'ltr', 'the screen really re-rendered in the other language');
  assert.match(root.innerHTML, /Store name/, 'and the labels are in the new language');
  assert.match(root.preview.textContent, /zainbot\.com\/store\/my-own-link/, 'the link preview follows the kept value');

  // The link was edited by hand before the switch, so a later name change must
  // not take it back.
  root.field('storeName').value = 'اسم تاني';
  root.field('storeName').fire('input');
  assert.equal(root.field('storeLinkInput').value, 'my-own-link', 'the manual link is still manual after the switch');

  mod.refreshLanguage('ar');
  assert.deepEqual(readForm(root, CREATE_IDS), {
    storeName: 'اسم تاني', storeLinkInput: 'my-own-link', storeWhatsapp: '', storeLayout: 'layout5'
  }, 'switching back keeps the values too, including the emptied field');
});

test('settings form: all twelve unsaved fields survive repeated switches in both directions', async () => {
  const { win, root } = boot();
  const request = makeRequest(fixtureStore());
  const mod = win.ZainBotStore.create({ request: request });

  await mod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  assert.deepEqual(readForm(root, SETTINGS_IDS), {
    storeName: 'Night Shop',
    storeLinkInput: 'night-shop',
    storeWhatsapp: '201000000000',
    storeDescription: 'Saved description',
    storeLogo: 'https://cdn.example.com/logo.png',
    storeColor: '#00c4b4',
    storeLayout: 'layout1',
    storeCart: true,
    storeFacebook: 'https://facebook.com/saved',
    storeInstagram: 'https://instagram.com/saved',
    storeAddress: 'Saved address',
    storeFooter: 'Saved footer'
  }, 'the settings screen starts from the saved store');

  root.field('storeName').value = 'اسم مسودة';
  root.field('storeLinkInput').value = 'draft-link';
  root.field('storeWhatsapp').value = '201111111111';
  root.field('storeDescription').value = 'وصف غير محفوظ';
  root.field('storeLogo').value = 'https://cdn.example.com/new.png';
  root.field('storeColor').value = '#123456';
  root.field('storeLayout').value = 'layout6';
  root.field('storeCart').checked = false;
  root.field('storeFacebook').value = 'https://facebook.com/draft';
  root.field('storeInstagram').value = 'https://instagram.com/draft';
  root.field('storeAddress').value = 'عنوان مسودة';
  root.field('storeFooter').value = 'تذييل مسودة';

  // A field the visitor deliberately emptied is a draft value too: it must not
  // come back as the saved text on the next render.
  root.field('storeAddress').value = '';
  root.field('storeInstagram').value = '';

  const draft = readForm(root, SETTINGS_IDS);
  assert.equal(draft.storeCart, false, 'the unchecked box is part of the draft');
  assert.equal(draft.storeAddress, '', 'a deliberately cleared field stays cleared in the draft');

  mod.refreshLanguage('en');
  assert.deepEqual(readForm(root, SETTINGS_IDS), draft, 'AR -> EN keeps all twelve fields');
  assert.equal(root.dir, 'ltr');

  mod.refreshLanguage('ar');
  assert.deepEqual(readForm(root, SETTINGS_IDS), draft, 'EN -> AR keeps all twelve fields');
  assert.equal(root.dir, 'rtl');

  mod.refreshLanguage('en');
  assert.deepEqual(readForm(root, SETTINGS_IDS), draft, 'a third switch keeps them again');
});

test('an untouched form shows the server values after a switch, not a made-up draft', async () => {
  const { win, root } = boot();
  const request = makeRequest(null);
  const mod = win.ZainBotStore.create({ request: request });

  await mod.open({ bot: { _id: 'bot-1' }, lang: 'en' });
  assert.deepEqual(readForm(root, CREATE_IDS), {
    storeName: '', storeLinkInput: '', storeWhatsapp: '', storeLayout: 'layout1'
  });

  mod.refreshLanguage('ar');
  assert.deepEqual(readForm(root, CREATE_IDS), {
    storeName: '', storeLinkInput: '', storeWhatsapp: '', storeLayout: 'layout1'
  }, 'an untouched create form stays empty');

  // And an untouched settings form still paints the saved store.
  const saved = makeRequest(fixtureStore());
  const mod2 = win.ZainBotStore.create({ request: saved });
  await mod2.open({ bot: { _id: 'bot-1' }, lang: 'en' });
  mod2.refreshLanguage('ar');
  assert.deepEqual(readForm(root, SETTINGS_IDS), {
    storeName: 'Night Shop',
    storeLinkInput: 'night-shop',
    storeWhatsapp: '201000000000',
    storeDescription: 'Saved description',
    storeLogo: 'https://cdn.example.com/logo.png',
    storeColor: '#00c4b4',
    storeLayout: 'layout1',
    storeCart: true,
    storeFacebook: 'https://facebook.com/saved',
    storeInstagram: 'https://instagram.com/saved',
    storeAddress: 'Saved address',
    storeFooter: 'Saved footer'
  }, 'the saved snapshot is what the switch shows when nothing was typed');
});

test('a language switch sends no request at all', async () => {
  const { win, root } = boot();
  const request = makeRequest(fixtureStore());
  const mod = win.ZainBotStore.create({ request: request });

  await mod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  const before = request.calls.length;
  root.field('storeName').value = 'draft';
  mod.refreshLanguage('en');
  mod.refreshLanguage('ar');
  mod.refreshLanguage('en');
  assert.equal(request.calls.length, before, 'switching language is a re-render, not a read or a write');
  assert.deepEqual(request.calls, ['/api/stores/mine?botId=bot-1'], 'one read per open and nothing else');

  // The create screen has a debounced link check on typing; make sure the
  // switch did not add one of those either.
  const create = boot();
  const createRequest = makeRequest(null);
  const createMod = create.win.ZainBotStore.create({ request: createRequest });
  await createMod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  create.root.field('storeLinkInput').value = 'typed-link';
  create.root.field('storeLinkInput').fire('input');
  const checks = function () { return createRequest.calls.filter(function (u) { return /check-link/.test(u); }).length; };
  createMod.refreshLanguage('en');
  createMod.refreshLanguage('ar');
  await new Promise(function (r) { setTimeout(r, 500); });
  assert.equal(checks(), 1, 'the restored link does not re-run the availability check');
});

test('a new agent or store starts fresh: drafts do not follow the visitor', async () => {
  const { win, root } = boot();
  let current = fixtureStore();
  const calls = [];
  const request = function (url) {
    calls.push(url);
    if (/^\/api\/stores\/mine/.test(url)) return Promise.resolve({ store: current });
    return Promise.resolve({ available: true });
  };
  const mod = win.ZainBotStore.create({ request: request });

  await mod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  root.field('storeName').value = 'مسودة قديمة';
  mod.refreshLanguage('en');
  assert.equal(root.field('storeName').value, 'مسودة قديمة');

  // Same agent, reopened: the screen goes back to the saved store.
  await mod.open({ bot: { _id: 'bot-1' }, lang: 'en' });
  assert.equal(root.field('storeName').value, 'Night Shop', 'reopening the tab drops the draft');

  // Another agent with its own store.
  current = fixtureStore({ _id: 'store-2', storeName: 'Other Store', storeLink: 'other-store' });
  await mod.open({ bot: { _id: 'bot-2' }, lang: 'en' });
  assert.equal(root.field('storeName').value, 'Other Store', 'another agent paints its own store, not the old draft');
});

test('the loading state still renders no form, so a switch during load keeps the loading line', async () => {
  const { win, root } = boot();
  let release;
  const pending = new Promise(function (resolve) { release = resolve; });
  const request = function () { return pending; };
  const mod = win.ZainBotStore.create({ request: request });

  const opening = mod.open({ bot: { _id: 'bot-1' }, lang: 'ar' });
  assert.match(root.innerHTML, /جارٍ تحميل متجرك/, 'the loading line is on screen while the read is in flight');
  const loadingHtml = root.innerHTML;

  mod.refreshLanguage('en');
  assert.equal(root.innerHTML, loadingHtml, 'refreshLanguage does not repaint the loading state');

  release({ store: null });
  await opening;
  assert.match(root.innerHTML, /Create your store|أنشئ متجرك|Store name|اسم المتجر/, 'the form arrives after the read');
});
