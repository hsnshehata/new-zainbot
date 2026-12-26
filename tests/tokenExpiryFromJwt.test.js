'use strict';
// The stored session expiry must come from the token itself. The front end
// used to fall back to a one-hour default when it could not read the JWT, so a
// 12-hour token was treated as a one-hour session and the merchant was logged
// out an hour after signing in. These checks pin the rule: expiry is read from
// the token, a readable 12-hour token keeps a 12-hour expiry, and an
// unreadable token stores no expiry at all instead of inventing one.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const UTILS = path.join(__dirname, '..', 'public', 'js', 'utils.js');
const DASHBOARD = path.join(__dirname, '..', 'public', 'js', 'dashboard_new.js');
const AUTH = path.join(__dirname, '..', 'public', 'js', 'auth.js');

function makeEnv(items = {}) {
  const store = new Map(Object.entries(items));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const win = { localStorage, location: { href: '' }, atob: (s) => Buffer.from(s, 'base64').toString('binary') };
  const ctx = vm.createContext({
    window: win,
    localStorage,
    atob: win.atob,
    alert() {},
    document: {},
    console,
    Date,
    parseInt,
    JSON,
    String,
    Number,
  });
  vm.runInContext(fs.readFileSync(UTILS, 'utf8'), ctx);
  return { win, store };
}

// A JWT-shaped token: header.payload.signature, payload base64url without padding.
function tokenWithExp(exp) {
  const payload = Buffer.from(JSON.stringify({ userId: 'u1', exp })).toString('base64url');
  return `h.${payload}.s`;
}

const now = Math.floor(Date.now() / 1000);

// 1) A 12-hour token stores a 12-hour expiry, not now + 1 hour.
{
  const exp = now + 12 * 60 * 60;
  const env = makeEnv();
  env.win.saveAuthSession({ token: tokenWithExp(exp), role: 'user', userId: 'u1' });
  assert.strictEqual(env.store.get('tokenExpiry'), `${exp * 1000}`, 'tokenExpiry is the JWT exp, in ms');
  const storedMs = Number(env.store.get('tokenExpiry'));
  assert.ok(storedMs - Date.now() > 11 * 60 * 60 * 1000, 'stored expiry is ~12h away, not ~1h');
}

// 2) A caller-supplied expiry still wins, so login can pass one explicitly.
{
  const env = makeEnv();
  const explicit = Date.now() + 5 * 60 * 1000;
  env.win.saveAuthSession({ token: tokenWithExp(now + 3600), expiryMs: explicit });
  assert.strictEqual(env.store.get('tokenExpiry'), `${explicit}`);
}

// 3) An unreadable token stores no expiry and clears a stale one.
{
  const env = makeEnv({ tokenExpiry: '1' });
  env.win.saveAuthSession({ token: 'not-a-jwt' });
  assert.strictEqual(env.store.get('token'), 'not-a-jwt');
  assert.strictEqual(env.store.has('tokenExpiry'), false, 'stale expiry removed, none invented');
}

// 4) Unpadded base64url payloads decode, whatever their length mod 4 is.
{
  const seen = new Set();
  for (let pad = 0; pad < 12; pad += 1) {
    const exp = now + 3600;
    const payload = Buffer.from(JSON.stringify({ userId: 'u1', pad: 'x'.repeat(pad), exp })).toString('base64url');
    assert.ok(!payload.endsWith('='), 'the fixture is unpadded, like a real JWT');
    seen.add(payload.length % 4);
    const env = makeEnv();
    assert.strictEqual(env.win.getJwtExpiryMs(`h.${payload}.s`), exp * 1000, `decodes at length mod 4 = ${payload.length % 4}`);
  }
  assert.ok(seen.has(2) && seen.has(3), 'both unpadded remainders are covered');
}

// 5) A valid 12-hour session survives getAuthToken, which is what actually
//    decides whether the dashboard stays open.
{
  const exp = now + 12 * 60 * 60;
  const token = tokenWithExp(exp);
  const env = makeEnv({ token, tokenExpiry: `${exp * 1000}` });
  assert.strictEqual(env.win.getAuthToken(), token, 'a live 12h session is kept');
}

// 6) Source contract: nothing writes a token without going through the helper,
//    so no page can leave a stale expiry behind.
{
  const dashboardLines = fs.readFileSync(DASHBOARD, 'utf8').split('\n');
  const writes = dashboardLines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /localStorage\.setItem\(\s*'token'/.test(line));
  assert.ok(writes.length >= 1, 'dashboard_new.js still stores an impersonation token somewhere');
  for (const { line, index } of writes) {
    const context = dashboardLines.slice(Math.max(0, index - 3), index + 1).join('\n');
    assert.ok(
      /saveAuthSession/.test(context) || /else\s*\{?\s*$/.test(dashboardLines[index - 1] || ''),
      `direct token write at line ${index + 1} must be the fallback branch of saveAuthSession`
    );
  }
  const auth = fs.readFileSync(AUTH, 'utf8');
  assert.ok(!/DEFAULT_TOKEN_TTL_MS/.test(fs.readFileSync(UTILS, 'utf8')), 'the one-hour default is gone from utils.js');
  assert.ok(/window\.saveAuthSession/.test(auth), 'auth.js still stores sessions through the helper');
}

console.log('token expiry from jwt tests passed');
