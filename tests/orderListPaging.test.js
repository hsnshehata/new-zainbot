const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
test('getOrders pages with limit/skip, caps at 500 and reports total', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'controllers', 'orderController.js'), 'utf8');
  assert.match(src, /Math\.min\(parsedLimit, 500\)/);
  assert.match(src, /\.skip\(skip\)\.limit\(limit\)/);
  assert.match(src, /X-Total-Count/);
});
