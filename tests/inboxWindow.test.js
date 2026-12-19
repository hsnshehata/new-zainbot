'use strict';

// Point 23 — the arithmetic behind windowing the conversation list.

const test = require('node:test');
const assert = require('node:assert/strict');

const { computeWindow, DEFAULTS } = require('../public/js/inbox-window.js');

test('an empty list yields an empty window', () => {
  assert.deepEqual(computeWindow({ total: 0 }), {
    start: 0, end: 0, padTop: 0, padBottom: 0, windowSize: 0,
  });
});

test('at the top the window starts at zero and reserves space below', () => {
  const w = computeWindow({ total: 500, rowHeight: 72, viewportHeight: 720, scrollTop: 0, overscan: 4 });
  assert.equal(w.start, 0);
  assert.equal(w.end, 10 + 4, 'ten visible rows plus the overscan');
  assert.equal(w.padTop, 0);
  assert.equal(w.padBottom, (500 - 14) * 72, 'the rest of the list is reserved as empty space');
});

test('scrolling moves the window and keeps the total height constant', () => {
  const total = 500;
  const rowHeight = 72;
  const a = computeWindow({ total, rowHeight, viewportHeight: 720, scrollTop: 0 });
  const b = computeWindow({ total, rowHeight, viewportHeight: 720, scrollTop: 72 * 100 });
  assert.ok(b.start > a.start, 'the window follows the scroll');
  assert.equal(
    b.padTop + b.windowSize * rowHeight + b.padBottom,
    a.padTop + a.windowSize * rowHeight + a.padBottom,
    'reserved space plus rendered rows must equal the full list height'
  );
});

test('the window never runs past the end of the list', () => {
  const w = computeWindow({ total: 40, rowHeight: 72, viewportHeight: 720, scrollTop: 72 * 38, overscan: 8 });
  assert.equal(w.end, 40);
  assert.equal(w.padBottom, 0);
  assert.ok(w.start <= 40);
});

test('a very short list is rendered whole', () => {
  const w = computeWindow({ total: 5, rowHeight: 72, viewportHeight: 720, scrollTop: 0 });
  assert.equal(w.start, 0);
  assert.equal(w.end, 5);
  assert.equal(w.padTop + w.padBottom, 0);
});

test('a tall row still yields at least one row', () => {
  const w = computeWindow({ total: 30, rowHeight: 900, viewportHeight: 300, scrollTop: 0, overscan: 0, minWindow: 1 });
  assert.equal(w.windowSize, 1);
  assert.equal(w.start, 0);
  assert.equal(w.end, 1);
});

test('an unmeasured viewport shows the whole list instead of hiding rows', () => {
  const noHeight = computeWindow({ total: 25, rowHeight: 0, viewportHeight: 600 });
  assert.equal(noHeight.windowSize, 25);
  const noViewport = computeWindow({ total: 25, rowHeight: 72, viewportHeight: 0 });
  assert.equal(noViewport.windowSize, 25);
});

test('garbage input is treated as an empty list, not a crash', () => {
  assert.equal(computeWindow({ total: -5 }).windowSize, 0);
  assert.equal(computeWindow({ total: 'nope' }).windowSize, 0);
  assert.equal(computeWindow().windowSize, 0);
});

test('the defaults are the ones the list will render with', () => {
  assert.equal(DEFAULTS.rowHeight, 72);
  assert.equal(DEFAULTS.overscan, 4);
  assert.equal(DEFAULTS.minWindow, 12);
});

// Wiring: the list must render a window, not everything, and the patch path
// must still be the one that updates a row in place.
const fs = require('node:fs');
const path = require('node:path');
const dashboardSource = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dashboard_new.js'), 'utf8');

test('the conversation list renders only the window slice', () => {
  assert.match(dashboardSource, /const windowed = inboxWindow\(\)/);
  assert.match(dashboardSource, /sortedConversations\.slice\(windowed\.start, windowed\.end\)/);
  assert.doesNotMatch(dashboardSource, /sortedConversations\.forEach\(/, 'the full list must not be rendered');
});

test('reserved space keeps the scroll height and the scrollbar honest', () => {
  assert.match(dashboardSource, /inboxSpacer\('inboxTopSpacer', windowed\.padTop\)/);
  assert.match(dashboardSource, /inboxSpacer\('inboxBottomSpacer', windowed\.padBottom\)/);
});

test('scrolling recomputes the window and re-renders only when the slice changed', () => {
  assert.match(dashboardSource, /addEventListener\('scroll', onInboxScroll/);
  assert.match(dashboardSource, /if \(key !== inboxWindowKey\) renderChatList\(\)/);
});

test('a windowed re-render gives keyboard focus back to the same conversation', () => {
  assert.match(dashboardSource, /focusedConvId/);
  assert.match(dashboardSource, /focus\(\{ preventScroll: true \}\)/);
});

test('the patch path is unchanged: no rendered-row cache exists to go stale', () => {
  assert.match(dashboardSource, /function patchChatRow/);
  assert.doesNotMatch(dashboardSource, /rowCache|renderCache|inboxCache/, 'a cached row could come back stale after a scroll');
});

test('windowing is switched off until the scroll position survives a re-render', () => {
  assert.match(dashboardSource, /const INBOX_WINDOWING_ENABLED = false;/, 'the live gate found the list snapping back to the top; this switch keeps the known-good rendering');
  assert.match(dashboardSource, /if \(!INBOX_WINDOWING_ENABLED \|\| !win/, 'the disabled path must fall through to rendering the whole list');
});
