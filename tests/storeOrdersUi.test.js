'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path'); const vm = require('node:vm');
test('orders module: AR/EN parity and wired in', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'dashboard-store-orders.js'), 'utf8');
  const win = {}; vm.runInNewContext(code, { window: win, globalThis: win });
  const t = win.ZainBotStoreOrders._text;
  assert.deepEqual(Object.keys(t.en).sort(), Object.keys(t.ar).sort());
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8'), /dashboard-store-orders\.js/);
});
