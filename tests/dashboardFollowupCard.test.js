'use strict';
// P2-04: the overview's "Sales Pipeline" card was a dead shell — literal zeros
// and a fixed 100% bar, fed by nothing. It is replaced by a follow-up card whose
// two buttons open the screens that own the work. No counts in the card: the real
// numbers live on those screens, and a copy would be misleading.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(root, 'public/dashboard.html'), 'utf8');
const JS = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8');
const CSS = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
const TR = fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8');

const CARD_START = HTML.indexOf('<!-- Follow-up & results.');
const CARD_END = HTML.indexOf('</div>', HTML.indexOf('overview-followup-actions', CARD_START));
const CARD = HTML.slice(CARD_START, CARD_END);

test('the dead sales-pipeline card is gone', () => {
  for (const id of ['funnelLeads', 'funnelQualified', 'funnelClosed', 'funnelQualifiedFill', 'funnelClosedFill']) {
    assert.equal(HTML.includes(id), false, id + ' must be gone from the markup');
  }
  assert.equal(HTML.includes('Sales Pipeline'), false);
  assert.equal(HTML.includes('قمع المبيعات'), false);
  // its dictionary entries went with it, in both languages
  assert.equal(TR.includes('funnel_title'), false);
  assert.equal(TR.includes('funnel_leads'), false);
  assert.equal(TR.includes('funnel_qualified'), false);
  assert.equal(TR.includes('funnel_closed'), false);
  // and nothing still writes to the old ids
  for (const id of ['funnelLeads', 'funnelQualified', 'funnelClosed']) {
    assert.equal(JS.includes(id), false, id + ' must not be written by the dashboard');
  }
});

test('the card is two native buttons that open the inbox and the orders screens', () => {
  assert.ok(CARD_START > 0, 'the card must exist in the overview');
  const buttons = [...CARD.matchAll(/<button type="button" class="overview-followup-action" data-followup-link="([a-z-]+)">/g)];
  assert.deepEqual(buttons.map((m) => m[1]), ['page-inbox', 'page-orders']);
  assert.equal((CARD.match(/<a\b/g) || []).length, 0, 'no anchors: these are buttons');
  assert.equal((CARD.match(/<button\b/g) || []).length, 2, 'exactly two buttons');
  // each button carries a label and a short description
  assert.match(CARD, /data-i18n="followup_inbox_label"[\s\S]*data-i18n="followup_inbox_desc"/);
  assert.match(CARD, /data-i18n="followup_orders_label"[\s\S]*data-i18n="followup_orders_desc"/);
});

test('the card shows no numbers at all', () => {
  // No count element, no id to fill, no stats field, no digits in the copy.
  assert.doesNotMatch(CARD, /id="followup[A-Z]/);
  // style attributes carry font sizes, so look at the text a merchant would read
  const visible = CARD.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.doesNotMatch(visible, /[0-9]/, 'the card must not print a number');
  assert.doesNotMatch(visible, /%/, 'and no percentage');
  assert.doesNotMatch(CARD, /stats\.|conversationsCount|chatOrdersCount/);
  assert.doesNotMatch(JS, /followupConversations|followupOrders|putFollowupCount/);
  assert.doesNotMatch(JS, /getElementById\('followup/);
  // no funnel bar either
  assert.doesNotMatch(CARD, /height:8px/);
});

test('a follow-up button navigates exactly like the sidebar, focus included', () => {
  assert.match(JS, /document\.querySelectorAll\('\[data-followup-link\]'\)\.forEach\(\(button\) => \{/);
  assert.match(JS, /switchTab\(button\.getAttribute\('data-followup-link'\), \{ focusHeading: true \}\);/);
  // switchTab is the one that loads the destination's data
  assert.match(JS, /} else if \(tabId === 'page-inbox'\) \{[\s\S]{0,400}loadInboxData\(\);/);
  assert.match(JS, /} else if \(tabId === 'page-orders'\) \{[\s\S]{0,200}loadOrdersData\(\);/);
  // no request of its own: the button only switches screens
  const handler = JS.slice(JS.indexOf("[data-followup-link]"), JS.indexOf("[data-followup-link]") + 400);
  assert.doesNotMatch(handler, /dashboardRequest|fetch\(/);
});

test('the four new strings exist in Arabic and English and nothing else changed', () => {
  const keys = ['followup_title', 'followup_desc', 'followup_inbox_label', 'followup_inbox_desc', 'followup_orders_label', 'followup_orders_desc'];
  for (const key of keys) {
    const hits = [...TR.matchAll(new RegExp('^\\s+' + key + ": '", 'gm'))];
    assert.equal(hits.length, 2, key + ' must be defined once per language');
  }
  assert.match(TR, /followup_title: 'Follow-up & results'/);
  assert.match(TR, /followup_title: 'المتابعة والنتائج'/);
  assert.match(TR, /followup_desc: 'Go straight to conversations or orders and bookings\.'/);
  assert.match(TR, /followup_desc: 'انتقل مباشرة للمحادثات أو الطلبات والحجوزات\.'/);
  assert.match(TR, /followup_inbox_label: 'Conversations'/);
  assert.match(TR, /followup_inbox_label: 'المحادثات'/);
  assert.match(TR, /followup_inbox_desc: 'Review customer conversations and follow up on replies\.'/);
  assert.match(TR, /followup_inbox_desc: 'راجع محادثات العملاء وتابع الردود\.'/);
  assert.match(TR, /followup_orders_label: 'Orders & bookings'/);
  assert.match(TR, /followup_orders_label: 'الطلبات والحجوزات'/);
  assert.match(TR, /followup_orders_desc: 'Review orders from chats and your store, and bookings\.'/);
  assert.match(TR, /followup_orders_desc: 'راجع الطلبات من المحادثات والمتجر، والحجوزات\.'/);
  // The orders screen also holds store orders, so the copy must not say chats only.
  assert.doesNotMatch(TR, /followup_orders_desc: 'اللي العملاء طلبوه أو حجزوه من الشات\.'/);
  assert.doesNotMatch(TR, /followup_inbox_desc: 'كل محادثة عميل، واللي مستني رد\.'/);
  assert.doesNotMatch(TR, /طريقين سريعين للشغل اللي مساحة الشغل دي بتنتجه/);
  // the card's own copy is translated, not hardcoded English only
  assert.match(CARD, /data-i18n="followup_title"/);
  assert.match(CARD, /data-i18n="followup_desc"/);
});

// --- contrast ---------------------------------------------------------------
function srgb(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function luminance(rgb) {
  return 0.2126 * srgb(rgb[0]) + 0.7152 * srgb(rgb[1]) + 0.0722 * srgb(rgb[2]);
}
function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function over(fg, alpha, bg) {
  return [0, 1, 2].map((i) => Math.round(fg[i] * alpha + bg[i] * (1 - alpha)));
}
function hex(value) {
  return [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16)];
}
function token(name) {
  const m = new RegExp('\\' + name + ':\\s*(#[0-9a-fA-F]{6})').exec(CSS);
  assert.ok(m, name + ' must be a hex token');
  return hex(m[1]);
}

test('the card text clears 4.5:1 on every background it can sit on', () => {
  const text = token('--text');
  const muted = token('--text-muted');
  const page = token('--bg-2');
  const card = over([255, 255, 255], 0.04, page); // .glass-card background
  const row = over([255, 255, 255], 0.03, card); // the button's own background
  const hover = over(token('--cyan'), 0.08, card); // hover / focus tint
  for (const [name, bg] of [['card', card], ['row', row], ['hover', hover]]) {
    assert.ok(contrast(text, bg) >= 4.5, 'the label on ' + name + ' is ' + contrast(text, bg).toFixed(2));
    assert.ok(contrast(muted, bg) >= 4.5, 'the description on ' + name + ' is ' + contrast(muted, bg).toFixed(2));
  }
  // the button keeps a visible keyboard focus ring
  assert.match(HTML, /\.overview-followup-action:focus-visible \{ outline: 2px solid var\(--cyan\); outline-offset: 2px; \}/);
  assert.match(HTML, /\.overview-followup-action \{[\s\S]{0,400}font: inherit; cursor: pointer;/);
});
