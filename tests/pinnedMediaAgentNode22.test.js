'use strict';

// Regression: the pinned DNS lookup used the legacy (err, address, family) callback only.
// Node 20+ (autoSelectFamily) calls lookup with { all: true } and needs an array, so every
// media download failed with ERR_INVALID_IP_ADDRESS. This test uses real axios and a real
// local server (no stubs) to exercise the agent end to end.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const axios = require('axios');
const { buildPinnedMediaAgent } = require('../server/botEngine');

test('pinned media agent connects through the vetted address (modern Node lookup contract)', async () => {
  const server = http.createServer((req, res) => { res.end('pixels'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const agent = buildPinnedMediaAgent('http:', 'media.example.test', [{ address: '127.0.0.1', family: 4 }]);
    const res = await axios.get(`http://media.example.test:${port}/img.jpg`, { httpAgent: agent, responseType: 'arraybuffer', timeout: 5000 });
    assert.equal(Buffer.from(res.data).toString(), 'pixels');
  } finally {
    server.close();
  }
});

test('pinned lookup supports both callback shapes', async () => {
  const agent = buildPinnedMediaAgent('https:', 'h.example.test', [{ address: '203.0.113.5', family: 4 }]);
  const lookup = agent.options.lookup;
  await new Promise((resolve) => lookup('h.example.test', { all: true }, (err, list) => {
    assert.equal(err, null); assert.deepEqual(list, [{ address: '203.0.113.5', family: 4 }]); resolve();
  }));
  await new Promise((resolve) => lookup('h.example.test', {}, (err, addr, fam) => {
    assert.equal(err, null); assert.equal(addr, '203.0.113.5'); assert.equal(fam, 4); resolve();
  }));
});
