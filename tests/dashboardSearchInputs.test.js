'use strict';

// Point 4 — search inputs are debounced, and a superseded request is aborted.
//
// (a) behavioural contract of `debounce` and `createRequestGate` in the
//     request core;
// (b) wiring contract in the dashboard bundle: both search boxes are
//     debounced, and the fetched one cancels its previous request.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { debounce, createRequestGate } = require('../public/js/dashboard-request.js');

const workspace = path.resolve(__dirname, '..');
const dashboardScript = fs
  .readFileSync(path.join(workspace, 'public', 'js', 'dashboard_new.js'), 'utf8')
  .replace(/\r\n/g, '\n');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------- (a) behavioural contract ----------

test('a burst of keystrokes becomes one call, and only after the pause', async () => {
  const calls = [];
  const run = debounce((value) => calls.push(value), 30);

  for (const value of ['a', 'ab', 'abc', 'abcd']) run(value);
  assert.deepEqual(calls, [], 'nothing is sent while the user is still typing');

  await sleep(60);
  assert.deepEqual(calls, ['abcd'], 'exactly one call, with the last value');
});

test('separate bursts are separate calls', async () => {
  const calls = [];
  const run = debounce((value) => calls.push(value), 20);

  run('a');
  await sleep(50);
  run('b');
  await sleep(50);

  assert.deepEqual(calls, ['a', 'b']);
});

test('cancel drops a pending call', async () => {
  const calls = [];
  const run = debounce((value) => calls.push(value), 20);

  run('a');
  run.cancel();
  await sleep(50);

  assert.deepEqual(calls, [], 'a cancelled burst must not fire');
});

test('the gate aborts the previous request and hands back a fresh signal', () => {
  const gate = createRequestGate();

  const first = gate.begin();
  assert.equal(first.aborted, false);
  assert.equal(gate.isCurrent(first), true);

  const second = gate.begin();
  assert.equal(first.aborted, true, 'the superseded request must be cancelled');
  assert.equal(second.aborted, false);
  assert.equal(gate.isCurrent(first), false, 'the superseded caller must see it is stale');
  assert.equal(gate.isCurrent(second), true);
});

test('the gate never reports a cancelled request as current, and clears only its own', () => {
  const gate = createRequestGate();
  const first = gate.begin();
  const second = gate.begin();

  gate.clear(first);
  assert.equal(gate.isCurrent(second), true, 'clearing a stale signal must not drop the live one');

  gate.clear(second);
  assert.equal(gate.isCurrent(second), false);
  assert.equal(second.aborted, false, 'clearing is not cancelling');
});

// ---------- (b) dashboard wiring ----------

test('the orders search re-filters after a pause instead of on every keystroke', () => {
  const start = dashboardScript.indexOf("addEventListener('input', applyOrdersSearch)");
  assert.notEqual(start, -1, 'the orders search input must stay bound');
  const block = dashboardScript.slice(start - 600, start + 100);
  assert.match(block, /\.debounce\(\(\) => \{ renderOrders\(\); renderBookings\(\); \}, 200\)/);
  assert.match(block, /const ordersSearchCore = window\.ZainBotRequest;/, 'the debounce comes from the request core');
  assert.doesNotMatch(
    block, /addEventListener\('input', \(\) => \{ renderOrders\(\); renderBookings\(\); \}\)/,
    'the raw per-keystroke listener must be gone'
  );
});

test('the admin search box is wired, debounced, and resets to the first page', () => {
  const start = dashboardScript.indexOf('const adminUserSearchInput = document.getElementById');
  assert.notEqual(start, -1, 'the admin search box must have a listener at all');
  const block = dashboardScript.slice(start, start + 600);
  assert.match(block, /core\.debounce\(\(\) => \{ loadAdminUsers\(1\); \}, 300\)/);
  assert.match(block, /adminUserSearchInput\.addEventListener\('input', runAdminSearch\)/);
});

test('the admin users load cancels its previous request and ignores a superseded answer', () => {
  const start = dashboardScript.indexOf('async function loadAdminUsers(page = adminUsersPageState.page)');
  assert.notEqual(start, -1);
  const end = dashboardScript.indexOf('function renderAdminUsers(', start);
  assert.notEqual(end, -1);
  const body = dashboardScript.slice(start, end);

  assert.match(body, /const signal = adminUsersGate \? adminUsersGate\.begin\(\) : undefined;/);
  assert.match(body, /dashboardRequest\(`\/api\/users\?\$\{params\.toString\(\)\}`, signal \? \{ signal \} : undefined\)/);
  assert.match(body, /if \(superseded\(\)\) return;/, 'a stale answer must not touch the table');
  assert.match(
    body, /catch \(error\) \{\s*\/\/ A cancelled search is not a failure[\s\S]{0,120}if \(superseded\(\)\) return;/,
    'a cancelled search must not raise the failure alert'
  );
  assert.match(body, /finally \{\s*if \(adminUsersGate\) adminUsersGate\.clear\(signal\);/);
});

test('the gate exists before anything can call the loader', () => {
  const gateAt = dashboardScript.indexOf('const adminUsersGate =');
  assert.notEqual(gateAt, -1);
  const firstCallAt = dashboardScript.indexOf('loadAdminUsers(');
  assert.ok(gateAt < firstCallAt, 'the gate must be declared before the first call site');
  assert.ok(
    gateAt < dashboardScript.indexOf('async function loadAdminUsers'),
    'the gate must exist by the time the loader can run'
  );
});
