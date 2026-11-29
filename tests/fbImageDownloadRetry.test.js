'use strict';

// A Messenger attachment URL is already signed. If the CDN rejects the platform
// bearer token, the image download must retry once without it (the photo-only DM
// path otherwise dead-ends). SSRF blocks must not be retried.

const test = require('node:test');
const assert = require('node:assert/strict');

function stubModule(relativePath, exportsObject) {
  const resolved = require.resolve(relativePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsObject };
}

const calls = [];
let impl = async () => ({ status: 200, data: Buffer.from('img'), headers: {} });
stubModule('axios', {
  get: async (url, config) => { calls.push({ url, config }); return impl(url, config); },
  post: async () => ({ data: {} }),
});
stubModule('../server/logger', { info() {}, warn() {}, error() {} });
const { fetchImageAsBase64 } = require('../server/botEngine');
const publicResolve = async () => [{ address: '157.240.22.35', family: 4 }];

test('facebook image download retries once without the platform token when the CDN rejects it', async () => {
  const prev = process.env.FACEBOOK_ACCESS_TOKEN;
  process.env.FACEBOOK_ACCESS_TOKEN = 'FB_TOKEN_SENTINEL';
  try {
    calls.length = 0;
    impl = async (url, config) => {
      if (config.headers.Authorization) { const e = new Error('Request failed with status code 400'); e.status = 400; throw e; }
      return { status: 200, data: Buffer.from('img'), headers: {} };
    };
    const out = await fetchImageAsBase64('https://scontent.xx.fbcdn.net/v/t1/photo.jpg?sig=1', 'facebook', { resolve: publicResolve });
    assert.ok(out.startsWith('data:image/jpeg;base64,'));
    assert.equal(calls.length, 2);
    assert.equal(calls[0].config.headers.Authorization, 'Bearer FB_TOKEN_SENTINEL');
    assert.equal(calls[1].config.headers.Authorization, undefined);
  } finally {
    if (prev === undefined) delete process.env.FACEBOOK_ACCESS_TOKEN; else process.env.FACEBOOK_ACCESS_TOKEN = prev;
  }
});

test('failure without any token is not retried and SSRF blocks never reach axios', async () => {
  delete process.env.FACEBOOK_ACCESS_TOKEN;
  calls.length = 0;
  impl = async () => { throw new Error('boom'); };
  await assert.rejects(() => fetchImageAsBase64('https://scontent.xx.fbcdn.net/p.jpg', 'facebook', { resolve: publicResolve }));
  assert.equal(calls.length, 1);
  calls.length = 0;
  await assert.rejects(() => fetchImageAsBase64('http://169.254.169.254/x', 'facebook', { resolve: publicResolve }));
  assert.equal(calls.length, 0);
});
