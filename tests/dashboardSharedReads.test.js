'use strict';

// Point 3 — a repeated API request is sent once and shared.
//
// Two halves:
//   (a) behavioural contract of `shareRead` in the request core: concurrent
//       identical reads share one request, every caller gets its own copy,
//       and NOTHING is cached once the read settles.
//   (b) wiring contract in the dashboard bundle: reads are shareable, writes
//       and caller-aborted requests are not.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { requestJson, shareRead } = require('../public/js/dashboard-request.js');

const workspace = path.resolve(__dirname, '..');
const coreSource = fs
  .readFileSync(path.join(workspace, 'public', 'js', 'dashboard-request.js'), 'utf8')
  .replace(/\r\n/g, '\n');
const dashboardScript = fs
  .readFileSync(path.join(workspace, 'public', 'js', 'dashboard_new.js'), 'utf8')
  .replace(/\r\n/g, '\n');

const KEY = 'read:read:default:token-a:/api/messages/conversations';
const URL = '/api/messages/conversations';

function fakeResponse({ status = 200, body = '' } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    text: async () => body,
  };
}

function withFetch(stub, fn) {
  const previous = globalThis.fetch;
  globalThis.fetch = stub;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = previous;
    });
}

function sliceFunction(name) {
  const start = coreSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name}`);
  return coreSource.slice(start, coreSource.indexOf('\n}\n', start) + 3);
}

/** fetch stub that counts calls and answers after a short delay. */
function countingFetch(payload, counter) {
  return async () => {
    counter.calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return fakeResponse(payload);
  };
}

// ---------- (a) behavioural contract ----------

test('concurrent identical reads share one request', () => {
  const counter = { calls: 0 };
  const body = JSON.stringify({
    success: true,
    conversations: [{ id: 'a', tags: ['vip'] }],
  });
  return withFetch(countingFetch({ body }, counter), async () => {
    const run = () => requestJson(URL);
    const [first, second, third] = await Promise.all([
      shareRead(KEY, run),
      shareRead(KEY, run),
      shareRead(KEY, run),
    ]);

    assert.equal(counter.calls, 1, 'three concurrent identical reads must produce one request');
    assert.deepEqual(first, second);
    assert.deepEqual(first, third);
  });
});

test('each extra caller gets its own copy, so a mutation cannot leak', () => {
  const counter = { calls: 0 };
  const body = JSON.stringify({ success: true, conversations: [{ id: 'a', tags: ['vip'] }] });
  return withFetch(countingFetch({ body }, counter), async () => {
    const run = () => requestJson(URL);
    const [first, second] = await Promise.all([shareRead(KEY, run), shareRead(KEY, run)]);
    assert.equal(counter.calls, 1);

    assert.notEqual(first, second, 'callers must not share one object');
    assert.notEqual(
      first.conversations, second.conversations,
      'nested objects must be copied too, not aliased'
    );

    first.conversations[0].tags.push('mutated');
    first.conversations.push({ id: 'injected' });
    assert.deepEqual(second.conversations, [{ id: 'a', tags: ['vip'] }]);
  });
});

test('nothing is cached: a settled read is not reused', () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    return fakeResponse({ body: JSON.stringify({ success: true, n: calls }) });
  };
  return withFetch(stub, async () => {
    const run = () => requestJson(URL);
    const first = await shareRead(KEY, run);
    const second = await shareRead(KEY, run);

    assert.equal(calls, 2, 'a second read after the first settled must hit the network again');
    assert.deepEqual(first, { success: true, n: 1 });
    assert.deepEqual(second, { success: true, n: 2 }, 'no stale body may be served');
  });
});

test('a failure is shared, and the entry is released so the next call retries', () => {
  let calls = 0;
  const stub = async () => {
    calls += 1;
    throw new Error('network down');
  };
  return withFetch(stub, async () => {
    const run = () => requestJson(URL);
    const results = await Promise.allSettled([shareRead(KEY, run), shareRead(KEY, run)]);

    assert.equal(calls, 1, 'concurrent callers must share one failed request');
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'rejected');
    assert.equal(results[0].reason, results[1].reason, 'both callers see the same error');

    await assert.rejects(shareRead(KEY, run));
    assert.equal(calls, 2, 'the lock must be released after a failure');
  });
});

test('different keys never share a request', () => {
  const counter = { calls: 0 };
  const body = JSON.stringify({ success: true });
  return withFetch(countingFetch({ body }, counter), async () => {
    await Promise.all([
      shareRead('read:read:default:token-a:/api/bots', () => requestJson('/api/bots')),
      shareRead('read:read:default:token-b:/api/bots', () => requestJson('/api/bots')),
    ]);
    assert.equal(counter.calls, 2, "a different session must not reuse another session's request");
  });
});

test('an empty body shared across callers resolves to null for each', () => {
  const counter = { calls: 0 };
  return withFetch(countingFetch({ status: 204, body: '' }, counter), async () => {
    const run = () => requestJson(URL);
    const [a, b] = await Promise.all([shareRead(KEY, run), shareRead(KEY, run)]);
    assert.equal(counter.calls, 1);
    assert.equal(a, null);
    assert.equal(b, null);
  });
});

// ---------- the boundary: coalesce, never cache ----------

test('shareRead holds no timer and no cache of its own', () => {
  const body = sliceFunction('shareRead');
  assert.doesNotMatch(body, /setTimeout|setInterval/, 'a coalescer must not schedule anything');
  assert.doesNotMatch(body, /\bcache\b/i, 'shareRead must not introduce a response cache');
  assert.doesNotMatch(
    coreSource, /module\.exports\s*=\s*\{[^}]*\bcache/i,
    'the request core must not export a cache API'
  );
});

// ---------- (b) dashboard wiring ----------

test('apiFetch sends a shareable read through shareRead', () => {
  const start = dashboardScript.indexOf('async function apiFetch(');
  assert.notEqual(start, -1, 'apiFetch must stay a named function');
  const body = dashboardScript.slice(start, dashboardScript.indexOf('async function apiFetchOnce('));
  assert.match(body, /shareReadWhenPossible\(/, 'apiFetch must go through the coalescer');
  assert.match(body, /sharedReadKey\(url, options, 'read', null\)/, 'apiFetch reads are reads');

  const onceStart = dashboardScript.indexOf('async function apiFetchOnce(');
  const once = dashboardScript.slice(onceStart, dashboardScript.indexOf('\n  }\n', onceStart));
  assert.match(once, /response\.status === 401/, 'the 401 redirect must survive the split');
  assert.match(once, /window\.location\.href = '\/login'/);
  assert.match(once, /return response\.json\(\)/);
});

test('only a plain GET is shareable: writes, bodies, signals and headers opt out', () => {
  const start = dashboardScript.indexOf('function sharedReadKey(');
  const end = dashboardScript.indexOf('function shareReadWhenPossible(');
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const body = dashboardScript.slice(start, end);

  assert.match(body, /if \(operation === 'mutation'\) return null;/);
  assert.match(body, /if \(method !== 'GET'\) return null;/);
  assert.match(body, /if \(opts\.body !== undefined && opts\.body !== null\) return null;/);
  assert.match(body, /if \(opts\.signal\) return null;/, 'an aborted-by-caller request keeps its own lifecycle');
  assert.match(body, /Object\.keys\(opts\.headers\)\.length > 0\) return null;/);
  assert.match(body, /getToken\(\)/, 'the key must be scoped to the session token');
});

test('dashboardRequest shares reads only and keeps the 401-only callback', () => {
  const start = dashboardScript.indexOf('function dashboardRequest(');
  const end = dashboardScript.indexOf('\n  }\n', start);
  const body = dashboardScript.slice(start, end);
  assert.match(body, /const operation = \(policy && policy\.operation\) \|\| 'read';/);
  assert.match(body, /shareReadWhenPossible\(sharedReadKey\(url, options, operation, timeoutMs\), run\)/);
  assert.match(body, /onUnauthorized: \(\) => \{ clearSessionKeys\(\); window\.location\.href = '\/login'; \}/);
});

test('the dashboard page loads the request core before the bundle that uses it', () => {
  const html = fs.readFileSync(path.join(workspace, 'public', 'dashboard.html'), 'utf8');
  const coreAt = html.indexOf('js/dashboard-request.js');
  const bundleAt = html.indexOf('js/dashboard_new.js');
  assert.ok(coreAt !== -1 && bundleAt !== -1);
  assert.ok(coreAt < bundleAt, 'dashboard-request.js must load before dashboard_new.js');
});
