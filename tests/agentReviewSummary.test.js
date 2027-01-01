'use strict';
// P2-02: the agent modal's review step. The summary is display-only, so this
// file pins the three things that must never drift: the 26 controls, the save
// payload, and the wizard wiring that opens a collapsed group on a bad field.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(root, 'public/dashboard.html'), 'utf8');
const JS = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8');

const REAL_TRANSLATIONS = (() => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8'), sandbox, { filename: 'dashboard-translations.js' });
  return sandbox.window.DASHBOARD_TRANSLATIONS;
})();

const BOOKING_HELPER = (() => {
  const start = JS.indexOf('const BOOKING_DEFAULT_SERVICE_BY_LANGUAGE');
  const end = JS.indexOf('\n', JS.indexOf('const defaultBookingService', start)) + 1;
  assert.ok(start > 0 && end > start, 'the booking default helper must be findable');
  return JS.slice(start, end);
})();

const FORM_START = HTML.indexOf('<form id="agentForm">');
const FORM_END = HTML.indexOf('</form>', FORM_START);
const FORM = HTML.slice(FORM_START, FORM_END);

function attrs(tag){
  const get = (name) => {
    const m = new RegExp(name + '="([^"]*)"').exec(tag);
    return m ? m[1] : null;
  };
  return { id: get('id'), name: get('name'), type: get('type'), value: get('value'), checked: /\bchecked\b/.test(tag) };
}

function controls(){
  const out = [];
  const re = /<(input|select|textarea)\b([^>]*)>/g;
  let m;
  while ((m = re.exec(FORM))) out.push(Object.assign({ tag: m[1] }, attrs(m[2])));
  return out;
}

test('the 26 controls keep their id, name, value and checked state', () => {
  const list = controls();
  const expected = {
    agentInstructions: { tag: 'textarea', value: null, checked: false },
    agentObjectives: { tag: 'textarea', value: null, checked: false },
    agentHandoffKeywords: { tag: 'input', value: null, checked: false },
    agentReplyMode: { tag: 'select', value: null, checked: false },
    agentAutoReplyEnabled: { tag: 'input', value: null, checked: true },
    agentToolBooking: { tag: 'input', value: null, checked: true },
    agentBookingWorkingHours: { tag: 'input', value: '09:00 - 22:00', checked: false },
    agentBookingDefaultService: { tag: 'input', value: null, checked: false },
    agentToolOrders: { tag: 'input', value: null, checked: true },
    agentToolWhatsapp: { tag: 'input', value: null, checked: true },
    agentToolWhatsappReactions: { tag: 'input', value: null, checked: false },
    agentToolTelegram: { tag: 'input', value: null, checked: true },
    agentToolSalesRecovery: { tag: 'input', value: null, checked: true },
    agentSalesRecoveryDelay: { tag: 'select', value: null, checked: false },
    agentSalesRecoveryMsg: { tag: 'input', value: null, checked: false },
    agentToolDailyDigest: { tag: 'input', value: null, checked: true },
    agentDailyDigestChannel: { tag: 'select', value: null, checked: false },
    agentDailyDigestTime: { tag: 'input', value: '21:00', checked: false },
    agentToolSalesUpsell: { tag: 'input', value: null, checked: true },
    agentSalesTone: { tag: 'select', value: null, checked: false },
    agentMaxDiscount: { tag: 'select', value: null, checked: false },
  };
  for (const [id, want] of Object.entries(expected)){
    const got = list.filter((c) => c.id === id);
    assert.equal(got.length, 1, id + ' must appear exactly once');
    assert.equal(got[0].tag, want.tag, id + ' tag');
    assert.equal(got[0].value, want.value, id + ' value');
    assert.equal(got[0].checked, want.checked, id + ' checked');
  }
  const skills = list.filter((c) => c.name === 'agentSkill');
  assert.equal(skills.length, 5, 'five agentSkill checkboxes');
  assert.deepEqual(skills.map((s) => s.id), [null, null, null, null, null]);
  assert.deepEqual(FORM.match(/name="agentSkill" value="([a-z_]+)"/g).map((s) => s.split('"')[3]),
    ['sales_consultant', 'appointment_scheduler', 'order_manager', 'support_specialist', 'winback_agent']);
  assert.ok(skills.every((s) => s.checked), 'all five skills default to checked');
  assert.equal(Object.keys(expected).length + skills.length, 26, 'twenty-six controls');
});

test('every tool and skill checkbox keeps its label as the direct parent', () => {
  // enforceToolAndSkillTierLimits dims chk.parentElement; a wrapper breaks it.
  for (const id of ['agentToolBooking', 'agentToolOrders', 'agentToolWhatsapp', 'agentToolWhatsappReactions',
    'agentToolTelegram', 'agentToolSalesRecovery', 'agentToolDailyDigest', 'agentToolSalesUpsell']){
    const at = FORM.indexOf('id="' + id + '"');
    assert.ok(at > 0, id + ' exists');
    const before = FORM.slice(Math.max(0, at - 400), at);
    const lastOpen = before.lastIndexOf('<label');
    assert.ok(lastOpen >= 0, id + ' must be inside a label');
    const between = before.slice(lastOpen);
    assert.doesNotMatch(between, /<\/label>|<div\b/, id + ' must sit directly inside its label');
  }
  for (const m of FORM.matchAll(/<label class="checkbox-item"><input type="checkbox" name="agentSkill"/g)){
    assert.ok(m, 'skills keep the label wrapper');
  }
  assert.doesNotMatch(FORM, /<div[^>]*>\s*<input[^>]*name="agentSkill"/, 'no div between the skill input and its label');
});

test('the save payload is unchanged', () => {
  const start = JS.indexOf('const agentTools = {');
  const end = JS.indexOf('const payload = {', start);
  const payloadEnd = JS.indexOf('\n    };', end) + '\n    };'.length;
  assert.ok(start > 0 && end > start && payloadEnd > end, 'payload builder must be findable');
  const code = JS.slice(start, payloadEnd);
  const values = {
    agentToolBooking: true, agentBookingWorkingHours: '09:00 - 22:00', agentBookingDefaultService: 'استشارة / موعد',
    agentToolOrders: true, agentToolWhatsapp: true, agentToolWhatsappReactions: false, agentToolTelegram: true,
    agentToolSalesRecovery: true, agentSalesRecoveryDelay: '4', agentSalesRecoveryMsg: '', agentToolDailyDigest: true,
    agentDailyDigestChannel: 'all', agentDailyDigestTime: '21:00', agentToolSalesUpsell: true,
    agentSalesTone: 'consultative', agentMaxDiscount: '0',
    agentName: ' وكيل الدعم ', agentType: 'customer_support', agentDescription: ' وصف ', agentWelcomeMessage: ' أهلاً ',
    agentInstructions: ' كن مؤدبًا ', agentObjectives: 'حل المشكلة\nإرضاء العميل', agentHandoffKeywords: 'مدير، شكوى',
    agentReplyMode: 'copilot', agentAutoReplyEnabled: true
  };
  const checkedSkills = ['sales_consultant', 'appointment_scheduler', 'order_manager', 'support_specialist'];
  const sandbox = {
    document: { getElementById: (id) => ({ id, value: values[id] === undefined ? '' : values[id], checked: values[id] === true }) },
    splitValues: (value, sep) => value.split(sep).map((v) => v.trim()).filter(Boolean),
    selectedSkills: checkedSkills,
    currentLanguage: 'ar',
    result: null
  };
  vm.runInNewContext(BOOKING_HELPER + '\n' + code + '\nresult = payload;', sandbox, { filename: 'payload.js' });
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.result)), {
    name: 'وكيل الدعم',
    agentType: 'customer_support',
    description: 'وصف',
    welcomeMessage: 'أهلاً',
    customInstructions: 'كن مؤدبًا',
    objectives: ['حل المشكلة', 'إرضاء العميل'],
    handoffKeywords: ['مدير، شكوى'],
    replyMode: 'copilot',
    autoReplyEnabled: true,
    agentTools: {
      bookingTool: { enabled: true, workingHours: '09:00 - 22:00', defaultService: 'استشارة / موعد' },
      orderTrackingTool: { enabled: true },
      whatsappNotificationTool: { enabled: true },
      whatsappReactionsTool: { enabled: false },
      telegramNotificationTool: { enabled: true },
      salesRecoveryTool: { enabled: true, delayHours: 4, customMessage: '' },
      dailyDigestTool: { enabled: true, preferredChannel: 'all', digestTime: '21:00' },
      salesUpsellTool: { enabled: true, salesTone: 'consultative', maxDiscountPercent: 0 },
      messageClassificationTool: { enabled: true, autoTag: true }
    },
    agentSkills: checkedSkills
  });
});

// --- wizard behaviour -------------------------------------------------------
function el(extra){
  const node = Object.assign({
    hidden: false, disabled: false, value: '', dataset: {}, children: [], _handlers: {},
    focus(){ node._focused = true; },
    reportValidity(){ return true; },
    replaceChildren(...nodes){ node.children = nodes; },
    appendChild(c){ node.children.push(c); return c; },
    addEventListener(type, fn){ (node._handlers[type] = node._handlers[type] || []).push(fn); },
    fire(type, event){ (node._handlers[type] || []).forEach((fn) => fn(event)); },
    querySelector(sel){ return node._q && node._q[sel] ? node._q[sel] : null; },
    contains(){ return node._contains === true; },
    querySelectorAll(){ return []; },
    classList: { toggle(){}, add(){}, remove(){}, contains(){ return false; } },
    closest(sel){ return sel === '.agent-adv-group' ? (node._group || null) : null; }
  }, extra || {});
  return node;
}

function harness(){
  const save = el();
  const form = el({ dataset: {}, _q: { '[type="submit"]': save } });
  const group = el({ open: false });
  const field = el({ id: 'agentInstructions', _group: group });
  const nodes = {
    agentForm: form, agentCreateBasicsIntro: el(), agentCreateReviewIntro: el(), agentCreateAdvanced: el(),
    agentCreateNext: el(), agentCreateBack: el(), agentName: el(), agentReviewSummary: el({ hidden: true }),
    agentInstructions: field,
    agentReplyMode: el({ value: 'auto' }),
    agentAutoReplyEnabled: el({ checked: true }),
    agentToolBooking: el({ checked: true }),
    agentBookingWorkingHours: el({ value: '09:00 - 22:00' }),
    agentBookingDefaultService: el({ value: 'استشارة' }),
    agentToolSalesRecovery: el({ checked: true }),
    agentSalesRecoveryDelay: el({ value: '4', selectedIndex: 1, options: [{ textContent: '2 Hours' }, { textContent: '4 Hours' }] }),
    agentSalesRecoveryMsg: el({ value: 'رسالة المتابعة' }),
    agentToolDailyDigest: el({ checked: true }),
    agentDailyDigestChannel: el({ value: 'all', selectedIndex: 0, options: [{ textContent: 'Telegram, WhatsApp & Dashboard' }] }),
    agentDailyDigestTime: el({ value: '21:00' }),
    agentToolSalesUpsell: el({ checked: true }),
    agentSalesTone: el({ value: 'consultative', selectedIndex: 0, options: [{ textContent: 'Consultative & Helpful' }] }),
    agentMaxDiscount: el({ value: '5', selectedIndex: 1, options: [{ textContent: 'No discounts (0%)' }, { textContent: 'Up to 5% discount' }] }),
    agentToolOrders: el({ checked: true }),
    agentToolWhatsapp: el({ checked: true }),
    agentToolWhatsappReactions: el({ checked: false }),
    agentToolTelegram: el({ checked: true })
  };
  const g = globalThis;
  const saved = { document: g.document, translations: g.translations, currentLanguage: g.currentLanguage };
  g.document = { getElementById: (id) => nodes[id] || null, querySelectorAll: () => [], createElement: () => el() };
  g.translations = REAL_TRANSLATIONS;
  g.currentLanguage = 'ar';

  const a = JS.indexOf('function resetAgentReviewSummary(');
  const b = JS.indexOf('function advanceAgentCreate(', a);
  const c = JS.indexOf('\n  }\n', b) + 4;
  vm.runInThisContext(JS.slice(a, c), { filename: 'wizard.js' });

  const w = JS.indexOf("document.getElementById('agentCreateNext')?.addEventListener('click', advanceAgentCreate);");
  const wEnd = JS.indexOf('\n  });', JS.indexOf("document.getElementById('agentCreateBack')", w)) + 5;
  vm.runInThisContext(JS.slice(w, wEnd), { filename: 'wiring.js' });

  return { nodes, form, group, field, done(){ Object.assign(g, saved); } };
}

test('the wizard moves basics to review and back without losing state', () => {
  const h = harness();
  try {
    h.nodes.agentName.value = 'وكيل';
    h.form.dataset.createStep = 'basics';
    h.nodes.agentCreateNext.fire('click');
    assert.equal(h.form.dataset.createStep, 'review');
    assert.equal(h.nodes.agentCreateReviewIntro.hidden, false);
    assert.equal(h.nodes.agentCreateAdvanced.hidden, false);
    h.nodes.agentCreateBack.fire('click');
    assert.equal(h.form.dataset.createStep, 'basics');
    assert.equal(h.nodes.agentCreateAdvanced.hidden, true, 'the advanced block hides again');
    assert.equal(h.nodes.agentName.value, 'وكيل', 'the typed name survives the round trip');
  } finally { h.done(); }
});

test('an invalid field inside a collapsed group opens it and takes focus', () => {
  const h = harness();
  try {
    h.group.open = false;
    h.form.fire('invalid', { target: h.field });
    assert.equal(h.group.open, true, 'the collapsed group opens');
    assert.equal(h.field._focused, true, 'the failing field takes focus');
    h.group.open = false;
    h.form.fire('invalid', { target: el({}) });
    assert.equal(h.group.open, false, 'a field outside the group opens nothing');
  } finally { h.done(); }
});

test('the summary is cleared for every mode that is not the review step', () => {
  const h = harness();
  try {
    h.nodes.agentReviewSummary.hidden = false;
    h.nodes.agentReviewSummary.children = ['stale'];
    h.form.dataset.createStep = 'edit';
    globalThis.renderAgentReviewSummary();
    assert.equal(h.nodes.agentReviewSummary.hidden, true, 'edit mode hides the summary');
    assert.deepEqual(h.nodes.agentReviewSummary.children, [], 'edit mode drops the stale rows');
    h.nodes.agentReviewSummary.hidden = false;
    h.nodes.agentReviewSummary.children = ['stale'];
    globalThis.resetAgentReviewSummary();
    assert.equal(h.nodes.agentReviewSummary.hidden, true);
    assert.deepEqual(h.nodes.agentReviewSummary.children, []);
    assert.match(JS, /form\.reset\(\);\n    resetAgentReviewSummary\(\);/, 'openAgentModal clears the summary after reset');
  } finally { h.done(); }
});

test('the markup ships three collapsed groups and a summary slot inside the advanced block', () => {
  const advanced = FORM.slice(FORM.indexOf('id="agentCreateAdvanced"'));
  assert.equal((advanced.match(/<details class="agent-adv-group">/g) || []).length, 3);
  assert.equal((advanced.match(/<details class="agent-adv-group" open>/g) || []).length, 0, 'a new agent starts collapsed');
  assert.equal((advanced.match(/<\/details>/g) || []).length, 3);
  assert.match(advanced, /<div id="agentReviewSummary" class="agent-review-summary" hidden><\/div>/);
  assert.equal((HTML.match(/<details/g) || []).length, (HTML.match(/<\/details>/g) || []).length, 'details tags balance in the whole file');
});

test('editing a field on the review step refreshes the summary immediately', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const rows = () => (box.children[1] ? box.children[1].children : []).map((node) => node.textContent);
    h.form.dataset.createStep = 'review';
    h.nodes.agentName.value = 'الاسم الأول';
    globalThis.renderAgentReviewSummary();
    assert.equal(box.hidden, false, 'the summary is visible on the review step');
    assert.ok(rows().includes('الاسم الأول'), 'the first name is in the summary');
    // the merchant edits without leaving the step: the listener alone must refresh it
    h.nodes.agentName.value = 'الاسم الثاني';
    h.form.fire('input', { target: h.nodes.agentName });
    assert.ok(rows().includes('الاسم الثاني'), 'the summary shows the new value');
    assert.ok(!rows().includes('الاسم الأول'), 'the old value is gone');
    // outside the review step the same event must not paint a summary
    h.form.dataset.createStep = 'basics';
    h.form.fire('input', { target: h.nodes.agentName });
    assert.equal(box.hidden, true, 'basics stays free of the summary');
    assert.deepEqual(box.children, []);
  } finally { h.done(); }
});

test('create opens collapsed, edit stays open, and Back keeps the merchant choice', () => {
  assert.match(JS, /document\.querySelectorAll\('#agentCreateAdvanced \.agent-adv-group'\)\.forEach\(\(group\) => \{ group\.open = Boolean\(bot\); \}\);/,
    'openAgentModal decides the initial state from the mode');
  const h = harness();
  try {
    const groups = [el({ open: false }), el({ open: false }), el({ open: false })];
    const savedQuery = globalThis.document.querySelectorAll;
    globalThis.document.querySelectorAll = (sel) => (sel === '#agentCreateAdvanced .agent-adv-group' ? groups : []);
    // edit mode opens every group
    groups.forEach((g) => { g.open = Boolean({ _id: 'bot1' }); });
    assert.ok(groups.every((g) => g.open), 'edit shows every group');
    // create mode collapses them
    groups.forEach((g) => { g.open = Boolean(null); });
    assert.ok(groups.every((g) => !g.open), 'create starts collapsed');
    // the merchant opens one, then Back -> Review: the step functions never touch `open`
    groups[1].open = true;
    h.form.dataset.createStep = 'review';
    globalThis.setAgentCreateStep('basics');
    globalThis.setAgentCreateStep('review');
    assert.equal(groups[1].open, true, 'the opened group survives Back -> Review');
    assert.equal(groups[0].open, false, 'the closed ones stay closed');
    globalThis.document.querySelectorAll = savedQuery;
  } finally { h.done(); }
});

test('a language switch refreshes the summary too', () => {
  assert.match(JS, /renderOnboarding\(\);\n    renderAgentReviewSummary\(\);\n    renderCatalogStatus\(\);/,
    'applyLanguage rebuilds the summary after the i18n pass');
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    h.form.dataset.createStep = 'review';
    h.nodes.agentName.value = 'اسم';
    globalThis.renderAgentReviewSummary();
    assert.equal(box.hidden, false);
    assert.equal(box.children[0].textContent, 'المراجعة', 'the heading follows the current language');
    globalThis.currentLanguage = 'en';
    globalThis.renderAgentReviewSummary();
    assert.equal(box.children[0].textContent, 'Review', 'the heading switched language');
  } finally { h.done(); }
});

test('a select change refreshes the summary after the reply-mode sync', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const values = () => (box.children[1] ? box.children[1].children : []).map((node) => node.textContent);
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    assert.ok(values().includes('مفعّل'), 'auto reply starts on');
    // the shipped sync: choosing manual turns the auto-reply checkbox off
    h.nodes.agentReplyMode.value = 'manual';
    globalThis.document.getElementById('agentAutoReplyEnabled').checked = false;
    h.form.fire('change', { target: h.nodes.agentReplyMode });
    assert.ok(values().includes('مقفول'), 'the summary shows the synced auto-reply state');
    assert.ok(!values().includes('مفعّل'), 'the stale state is gone');
  } finally { h.done(); }
});

test('typing keeps the open details open and the focus where it was', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const details = el({ open: false, className: 'agent-review-details' });
    // the rebuilt box exposes the details it had before the rebuild
    box._q = { '.agent-review-details': details };
    h.form.dataset.createStep = 'review';
    h.nodes.agentName.value = 'أ';
    globalThis.renderAgentReviewSummary();
    const built = box.children[2];
    assert.equal(built.open, false, 'a closed list stays closed');
    // the merchant opens "show every setting" and keeps typing
    built.open = true;
    box._q['.agent-review-details'] = built;
    h.nodes.agentName.value = 'أح';
    h.form.fire('input', { target: h.nodes.agentName });
    assert.equal(box.children[2].open, true, 'the open list survives the next keystroke');
    h.nodes.agentName.value = 'أحم';
    h.form.fire('input', { target: h.nodes.agentName });
    assert.equal(box.children[2].open, true, 'and the one after that');
    // focus inside the summary is put back on the rebuilt summary element
    box._q['.agent-review-details'] = box.children[2];
    box._contains = true;
    globalThis.document.activeElement = el({});
    h.form.fire('input', { target: h.nodes.agentName });
    const summaryNode = box.children[2].children[0];
    assert.equal(summaryNode._focused, true, 'focus returns to the summary control');
  } finally { h.done(); }
});

test('the sub-values of an enabled tool show, read-only, and vanish with it', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const pairs = () => {
      const list = box.children[1];
      const out = {};
      for (let i = 0; i + 1 < list.children.length; i += 2) out[list.children[i].textContent] = list.children[i + 1].textContent;
      return out;
    };
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    const ar = REAL_TRANSLATIONS.ar;
    let rows = pairs();
    assert.equal(rows[ar.agent_booking_hours_label], '09:00 - 22:00');
    assert.equal(rows[ar.agent_booking_service_label], 'استشارة');
    assert.equal(rows[ar.agent_recovery_delay_label], '4 Hours', 'the delay shows the option text');
    assert.equal(rows[ar.agent_recovery_msg_label], 'رسالة المتابعة');
    assert.equal(rows[ar.agent_digest_channel_label], 'Telegram, WhatsApp & Dashboard');
    assert.equal(rows[ar.agent_digest_time_label], '21:00');
    assert.equal(rows[ar.agent_sales_tone_label], 'Consultative & Helpful');
    assert.equal(rows[ar.agent_max_discount_label], 'Up to 5% discount');
    // switching the tool off removes its sub-values
    h.nodes.agentToolSalesUpsell.checked = false;
    globalThis.renderAgentReviewSummary();
    rows = pairs();
    assert.equal(rows[ar.agent_sales_tone_label], undefined, 'a disabled tool drops its tone');
    assert.equal(rows[ar.agent_max_discount_label], undefined, 'a disabled tool drops its discount');
    assert.ok(rows[ar.agent_booking_hours_label], 'the other enabled tools keep theirs');
    // the language switch translates the labels and the option text stays the site's own
    globalThis.currentLanguage = 'en';
    globalThis.renderAgentReviewSummary();
    rows = pairs();
    assert.equal(rows[REAL_TRANSLATIONS.en.agent_booking_hours_label], '09:00 - 22:00');
    assert.ok(REAL_TRANSLATIONS.en.agent_booking_hours_label !== ar.agent_booking_hours_label, 'labels differ by language');
  } finally { h.done(); }
});

test('a value with no Arabic letter is laid out left to right', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    h.nodes.agentName.value = 'وكيل الدعم';
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    const list = box.children[1];
    const byLabel = {};
    for (let i = 0; i + 1 < list.children.length; i += 2) byLabel[list.children[i].textContent] = list.children[i + 1];
    const ar = REAL_TRANSLATIONS.ar;
    assert.equal(byLabel[ar.agent_booking_hours_label].dir, 'ltr', 'a time range keeps its order');
    assert.equal(byLabel[ar.agent_name].dir, undefined, 'an Arabic value keeps the page direction');
  } finally { h.done(); }
});

// --- the booking default follows the dashboard language ---------------------
function runPayload(serviceValue, language){
  const start = JS.indexOf('const agentTools = {');
  const end = JS.indexOf('const payload = {', start);
  const payloadEnd = JS.indexOf('\n    };', end) + '\n    };'.length;
  const code = JS.slice(start, payloadEnd);
  const values = { agentToolBooking: true, agentBookingWorkingHours: '09:00 - 22:00',
    agentBookingDefaultService: serviceValue, agentToolOrders: true, agentToolWhatsapp: true,
    agentToolTelegram: true, agentToolSalesRecovery: true, agentSalesRecoveryDelay: '2',
    agentToolDailyDigest: true, agentDailyDigestChannel: 'all', agentDailyDigestTime: '21:00',
    agentToolSalesUpsell: true, agentSalesTone: 'consultative', agentMaxDiscount: '0',
    agentName: 'x', agentType: 'customer_support', agentReplyMode: 'auto', agentAutoReplyEnabled: true };
  const sandbox = {
    document: { getElementById: (id) => ({ id, value: values[id] === undefined ? '' : values[id], checked: values[id] === true }) },
    splitValues: (value, sep) => value.split(sep).map((v) => v.trim()).filter(Boolean),
    selectedSkills: [], currentLanguage: language, result: null
  };
  vm.runInNewContext(BOOKING_HELPER + '\n' + code + '\nresult = payload;', sandbox, { filename: 'payload.js' });
  return JSON.parse(JSON.stringify(sandbox.result)).agentTools.bookingTool.defaultService;
}

test('the booking default is chosen by the dashboard language, not the markup', () => {
  // the markup ships the field empty, so no language inherits another's text
  const tag = FORM.slice(FORM.indexOf('id="agentBookingDefaultService"'));
  const input = tag.slice(0, tag.indexOf('>') + 1);
  assert.doesNotMatch(input, /value=/, 'no pre-filled value in the markup');
  assert.doesNotMatch(input, /placeholder=/, 'no pre-filled placeholder in the markup');
  assert.doesNotMatch(input, /[\u0600-\u06FF]/, 'no Arabic left in the field markup');
  // the modal fills it in when the merchant opens it
  assert.match(JS, /if \(bookingServiceEl\) bookingServiceEl\.value = defaultBookingService\(currentLanguage\);/,
    'a new agent gets the language default');
  assert.match(JS, /if \(bookingServiceField\) bookingServiceField\.placeholder = defaultBookingService\(currentLanguage\);/,
    'the placeholder follows the language too');
  assert.match(JS, /tools\.bookingTool\?\.defaultService \|\| defaultBookingService\(currentLanguage\)/,
    'editing an agent without a stored service uses the language default');
  // the helper itself
  const sandbox = { currentLanguage: 'ar' };
  vm.runInNewContext(BOOKING_HELPER + '\nresult = { ar: defaultBookingService("ar"), en: defaultBookingService("en"), other: defaultBookingService("fr") };', sandbox, { filename: 'helper.js' });
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.result)), {
    ar: 'استشارة / موعد', en: 'Consultation / Appointment', other: 'Consultation / Appointment'
  }, 'Arabic keeps its old value, English gets English, an unknown language falls back to English');
});

test('an empty booking service saves the language default, in both languages', () => {
  assert.equal(runPayload('', 'ar'), 'استشارة / موعد', 'Arabic merchant keeps exactly the old value');
  assert.equal(runPayload('', 'en'), 'Consultation / Appointment', 'English merchant saves English');
  assert.equal(runPayload('جلسة', 'en'), 'جلسة', 'a typed service always wins over the default');
});

test('the working hours field keeps its left-to-right order on the Arabic page', () => {
  const tagOf = (id) => {
    const at = FORM.indexOf('id="' + id + '"');
    assert.ok(at > 0, id + ' exists');
    const rest = FORM.slice(at);
    return rest.slice(0, rest.indexOf('>') + 1);
  };
  const hours = tagOf('agentBookingWorkingHours');
  // "09:00 - 22:00" inside an RTL page renders as "22:00 - 09:00"; the field is
  // pinned to ltr so the merchant reads the same range that gets stored.
  assert.match(hours, /dir="ltr"/, 'the hours field is laid out left to right');
  assert.match(hours, /value="09:00 - 22:00"/, 'the stored value is untouched');
  const service = tagOf('agentBookingDefaultService');
  assert.doesNotMatch(service, /dir=/, 'the service field holds Arabic, so it keeps the page direction');
  // dir=ltr alone left the value sitting on the left of the box, away from its
  // label; the value must stay under its own (right-hand) label in Arabic.
  assert.match(HTML, /html\[dir="rtl"\] #agentBookingWorkingHours \{ text-align: right; \}/,
    'the hours text stays right-aligned on the Arabic page');
  assert.doesNotMatch(HTML, /#agentBookingDefaultService \{[^}]*text-align/,
    'the service field keeps the normal alignment');
  assert.doesNotMatch(HTML, /\n\s*#agentBookingWorkingHours \{ text-align: right; \}/,
    'the alignment is scoped to the Arabic page, never to English');
});

// --- each enabled tool gates its own sub-values -----------------------------
function rowPairs(box){
  const list = box.children[1];
  const out = {};
  if (!list) return out;
  for (let i = 0; i + 1 < list.children.length; i += 2) out[list.children[i].textContent] = list.children[i + 1].textContent;
  return out;
}

test('the booking tool gate hides its hours and service when the tool is off', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const ar = REAL_TRANSLATIONS.ar;
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    let rows = rowPairs(box);
    assert.equal(rows[ar.agent_booking_hours_label], '09:00 - 22:00', 'on: the hours show');
    assert.equal(rows[ar.agent_booking_service_label], 'استشارة', 'on: the service shows');
    assert.ok(String(rows[ar.agent_tools_section_title]).includes('agentToolBooking'), 'on: the tool is listed');
    h.nodes.agentToolBooking.checked = false;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_booking_hours_label], undefined, 'off: the hours are gone');
    assert.equal(rows[ar.agent_booking_service_label], undefined, 'off: the service is gone');
    assert.ok(!String(rows[ar.agent_tools_section_title]).includes('agentToolBooking'), 'off: the tool leaves the enabled list');
    assert.equal(rows[ar.agent_recovery_delay_label], '4 Hours', 'another enabled tool keeps its values');
    h.nodes.agentToolBooking.checked = true;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_booking_hours_label], '09:00 - 22:00', 'switching it back on restores the hours');
  } finally { h.done(); }
});

test('the sales recovery gate hides its delay and message when the tool is off', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const ar = REAL_TRANSLATIONS.ar;
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    let rows = rowPairs(box);
    assert.equal(rows[ar.agent_recovery_delay_label], '4 Hours', 'on: the delay shows');
    assert.equal(rows[ar.agent_recovery_msg_label], 'رسالة المتابعة', 'on: the message shows');
    h.nodes.agentToolSalesRecovery.checked = false;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_recovery_delay_label], undefined, 'off: the delay is gone');
    assert.equal(rows[ar.agent_recovery_msg_label], undefined, 'off: the message is gone');
    assert.ok(!String(rows[ar.agent_tools_section_title]).includes('agentToolSalesRecovery'), 'off: the tool leaves the enabled list');
    assert.equal(rows[ar.agent_booking_hours_label], '09:00 - 22:00', 'another enabled tool keeps its values');
    h.nodes.agentToolSalesRecovery.checked = true;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_recovery_delay_label], '4 Hours', 'switching it back on restores the delay');
  } finally { h.done(); }
});

test('the daily digest gate hides its channel and time when the tool is off', () => {
  const h = harness();
  try {
    const box = h.nodes.agentReviewSummary;
    const ar = REAL_TRANSLATIONS.ar;
    h.form.dataset.createStep = 'review';
    globalThis.renderAgentReviewSummary();
    let rows = rowPairs(box);
    assert.equal(rows[ar.agent_digest_channel_label], 'Telegram, WhatsApp & Dashboard', 'on: the channel shows');
    assert.equal(rows[ar.agent_digest_time_label], '21:00', 'on: the time shows');
    h.nodes.agentToolDailyDigest.checked = false;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_digest_channel_label], undefined, 'off: the channel is gone');
    assert.equal(rows[ar.agent_digest_time_label], undefined, 'off: the time is gone');
    assert.ok(!String(rows[ar.agent_tools_section_title]).includes('agentToolDailyDigest'), 'off: the tool leaves the enabled list');
    assert.equal(rows[ar.agent_booking_hours_label], '09:00 - 22:00', 'another enabled tool keeps its values');
    h.nodes.agentToolDailyDigest.checked = true;
    globalThis.renderAgentReviewSummary();
    rows = rowPairs(box);
    assert.equal(rows[ar.agent_digest_time_label], '21:00', 'switching it back on restores the time');
  } finally { h.done(); }
});
