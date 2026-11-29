// tests/metaLinkValidator.test.js
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
  createMetaLinkValidator,
} = require('../server/services/metaLinkValidator');
const botsRouter = require('../server/routes/bots');

function makeLogger() {
  return {
    info() {},
    warn() {},
    error() {},
  };
}

function fakeHttpGet(respond) {
  const calls = [];
  const httpGet = async (url) => {
    calls.push(url);
    return respond(calls.length, url);
  };
  return { httpGet, calls };
}

function graphAuthError() {
  const error = new Error('Request failed with status code 400');
  error.response = {
    status: 400,
    data: {
      error: {
        message: 'Invalid OAuth access token - Cannot parse access token',
        type: 'OAuthException',
        code: 190,
      },
    },
  };
  return error;
}

function networkError() {
  const error = new Error('getaddrinfo ENOTFOUND graph.facebook.com');
  error.code = 'ENOTFOUND';
  return error;
}

describe('metaLinkValidator facebook', () => {
  test('happy path hits the page endpoint and reports ok', async () => {
    const { httpGet, calls } = fakeHttpGet(() => ({ data: { id: '111', name: 'My Page' } }));
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateFacebook({ accessToken: 'EAAtoken|part', pageId: '111' });

    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0],
      'https://graph.facebook.com/v22.0/111?fields=id,name&access_token=EAAtoken|part'
    );
  });

  test('falls back to v22.0 when no version is configured', async () => {
    const { httpGet, calls } = fakeHttpGet(() => ({ data: { id: '111' } }));
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger() });

    await validator.validateFacebook({ accessToken: 'tok', pageId: '111' });

    assert.match(calls[0], /https:\/\/graph\.facebook\.com\/v22\.0\/111\?/);
  });

  test('id mismatch maps to META_PAGE_NOT_FOUND', async () => {
    const { httpGet } = fakeHttpGet(() => ({ data: { id: '999', name: 'Other Page' } }));
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateFacebook({ accessToken: 'tok', pageId: '111' });

    assert.deepEqual(result, { ok: false, errorCode: 'META_PAGE_NOT_FOUND' });
  });

  test('graph auth error body maps to META_TOKEN_INVALID', async () => {
    const { httpGet } = fakeHttpGet(() => {
      throw graphAuthError();
    });
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateFacebook({ accessToken: 'tok', pageId: '111' });

    assert.deepEqual(result, { ok: false, errorCode: 'META_TOKEN_INVALID' });
  });

  test('404 response maps to META_PAGE_NOT_FOUND', async () => {
    const error = new Error('Request failed with status code 404');
    error.response = { status: 404, data: {} };
    const { httpGet } = fakeHttpGet(() => {
      throw error;
    });
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateFacebook({ accessToken: 'tok', pageId: '111' });

    assert.deepEqual(result, { ok: false, errorCode: 'META_PAGE_NOT_FOUND' });
  });

  test('network throw maps to META_NETWORK', async () => {
    const { httpGet } = fakeHttpGet(() => {
      throw networkError();
    });
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateFacebook({ accessToken: 'tok', pageId: '111' });

    assert.deepEqual(result, { ok: false, errorCode: 'META_NETWORK' });
  });
});

describe('metaLinkValidator instagram', () => {
  test('happy path hits the account endpoint through the Facebook Graph host', async () => {
    const { httpGet, calls } = fakeHttpGet(() => ({ data: { id: '17841400000000', username: 'brand.account' } }));
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v23.0' });

    const result = await validator.validateInstagram({
      accessToken: 'IGQVJtoken',
      accountId: '17841400000000',
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0],
      'https://graph.facebook.com/v23.0/17841400000000?fields=id,username&access_token=IGQVJtoken'
    );
  });

  test('id mismatch maps to IG_ACCOUNT_NOT_FOUND', async () => {
    const { httpGet } = fakeHttpGet(() => ({ data: { id: '1', username: 'other' } }));
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateInstagram({ accessToken: 'tok', accountId: '2' });

    assert.deepEqual(result, { ok: false, errorCode: 'IG_ACCOUNT_NOT_FOUND' });
  });

  test('graph auth error body maps to IG_TOKEN_INVALID', async () => {
    const { httpGet } = fakeHttpGet(() => {
      throw graphAuthError();
    });
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateInstagram({ accessToken: 'tok', accountId: '2' });

    assert.deepEqual(result, { ok: false, errorCode: 'IG_TOKEN_INVALID' });
  });

  test('network throw maps to IG_NETWORK', async () => {
    const { httpGet } = fakeHttpGet(() => {
      throw networkError();
    });
    const validator = createMetaLinkValidator({ httpGet, logger: makeLogger(), graphVersion: 'v22.0' });

    const result = await validator.validateInstagram({ accessToken: 'tok', accountId: '2' });

    assert.deepEqual(result, { ok: false, errorCode: 'IG_NETWORK' });
  });
});

describe('link-social route validation hook', () => {
  function findLinkSocialHandler(router) {
    const layer = router.stack.find((entry) => entry.route && entry.route.path === '/:id/link-social');
    assert.ok(layer, 'link-social route must exist');
    return layer.route.stack[layer.route.stack.length - 1].handle;
  }

  function createResponse() {
    return {
      statusCode: 200,
      body: undefined,
      status(value) {
        this.statusCode = value;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };
  }

  test('setter swaps the validator and failing facebook credentials are rejected before save', async () => {
    const handler = findLinkSocialHandler(botsRouter);
    let validateCalls = 0;
    botsRouter._setMetaLinkValidatorForTests({
      validateFacebook: async (input) => {
        validateCalls += 1;
        assert.equal(input.pageId, '111');
        return { ok: false, errorCode: 'META_TOKEN_INVALID' };
      },
      validateInstagram: async () => ({ ok: false, errorCode: 'IG_ACCOUNT_NOT_FOUND' }),
    });

    try {
      const req = {
        params: { id: '507f1f77bcf86cd799439011' },
        body: { facebookApiKey: 'garbage-token', facebookPageId: '111' },
        requestId: 'request-link-social-1',
        auth: { actorUserId: 'user-1' },
        bot: {},
      };
      const res = createResponse();
      let nextCalled = false;

      await handler(req, res, () => {
        nextCalled = true;
      });

      assert.equal(validateCalls, 1);
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'META_TOKEN_INVALID');
    } finally {
      botsRouter._setMetaLinkValidatorForTests();
    }
  });

  test('webhook subscribe failure returns 502 and the bot is never saved', async () => {
    const handler = findLinkSocialHandler(botsRouter);
    const Bot = require('../server/models/Bot');
    const originalFindByIdAndUpdate = Bot.findByIdAndUpdate;
    let saveCalls = 0;
    Bot.findByIdAndUpdate = async () => {
      saveCalls += 1;
      return null;
    };

    botsRouter._setMetaLinkValidatorForTests({
      validateFacebook: async () => ({ ok: true }),
      validateInstagram: async () => ({ ok: true }),
    });
    botsRouter._setFacebookWebhookSubscriberForTests(async () => {
      const error = new Error('nope');
      error.code = 'FACEBOOK_SUBSCRIBE_FAILED';
      throw error;
    });

    try {
      const req = {
        params: { id: '507f1f77bcf86cd799439011' },
        body: { facebookApiKey: 'token', facebookPageId: '111' },
        requestId: 'request-link-social-2',
        auth: { actorUserId: 'user-1' },
        bot: {},
      };
      const res = createResponse();
      await handler(req, res, () => {});

      assert.equal(res.statusCode, 502);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'FACEBOOK_SUBSCRIBE_FAILED');
      assert.equal(saveCalls, 0);
    } finally {
      Bot.findByIdAndUpdate = originalFindByIdAndUpdate;
      botsRouter._setMetaLinkValidatorForTests();
      botsRouter._setFacebookWebhookSubscriberForTests();
    }
  });

  test('validation runs before webhook subscribe, then the bot is saved', async () => {
    const handler = findLinkSocialHandler(botsRouter);
    const Bot = require('../server/models/Bot');
    const originalFindByIdAndUpdate = Bot.findByIdAndUpdate;
    const order = [];
    Bot.findByIdAndUpdate = async () => {
      order.push('save');
      return { _id: '507f1f77bcf86cd799439011' };
    };

    botsRouter._setMetaLinkValidatorForTests({
      validateFacebook: async () => {
        order.push('validate');
        return { ok: true };
      },
      validateInstagram: async () => ({ ok: true }),
    });
    botsRouter._setFacebookWebhookSubscriberForTests(async ({ pageId, accessToken }) => {
      order.push('subscribe');
      assert.equal(pageId, '111');
      assert.equal(accessToken, 'token');
    });

    try {
      const req = {
        params: { id: '507f1f77bcf86cd799439011' },
        body: { facebookApiKey: 'token', facebookPageId: '111' },
        requestId: 'request-link-social-3',
        auth: { actorUserId: 'user-1' },
        bot: {},
      };
      const res = createResponse();
      await handler(req, res, () => {});

      assert.deepEqual(order, ['validate', 'subscribe', 'save']);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
    } finally {
      Bot.findByIdAndUpdate = originalFindByIdAndUpdate;
      botsRouter._setMetaLinkValidatorForTests();
      botsRouter._setFacebookWebhookSubscriberForTests();
    }
  });
});

describe('link-social token exchange fallback', () => {
  function findHandler(router) {
    const layer = router.stack.find((entry) => entry.route && entry.route.path === '/:id/link-social');
    return layer.route.stack[layer.route.stack.length - 1].handle;
  }
  function res() { return { statusCode: 200, body: undefined, status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } }; }
  const mkReq = () => ({
    params: { id: '507f1f77bcf86cd799439011' },
    body: { facebookApiKey: 'page-token-value', facebookPageId: '111', convertToLongLived: true },
    requestId: 'r', auth: { actorUserId: 'u' }, bot: {},
  });
  async function run(converterError, validateOk) {
    const Bot = require('../server/models/Bot');
    const orig = Bot.findByIdAndUpdate;
    let saved;
    Bot.findByIdAndUpdate = async (id, upd) => { saved = upd.$set; return { _id: id }; };
    botsRouter._setTokenConverterForTests(async () => { throw converterError; });
    botsRouter._setMetaLinkValidatorForTests({
      validateFacebook: async () => (validateOk ? { ok: true } : { ok: false, errorCode: 'META_TOKEN_INVALID' }),
      validateInstagram: async () => ({ ok: true }),
    });
    botsRouter._setFacebookWebhookSubscriberForTests(async () => {});
    const r = res();
    try { await findHandler(botsRouter)(mkReq(), r, () => {}); } finally {
      Bot.findByIdAndUpdate = orig;
      botsRouter._setTokenConverterForTests();
      botsRouter._setMetaLinkValidatorForTests();
      botsRouter._setFacebookWebhookSubscriberForTests();
    }
    return { r, saved };
  }
  const graph400 = () => Object.assign(new Error('bad'), { response: { status: 400, data: { error: { code: 190 } } } });

  test('Graph 400 on exchange (page token) falls back to the token as sent when it validates', async () => {
    const { r, saved } = await run(graph400(), true);
    assert.equal(r.statusCode, 200);
    assert.equal(saved.facebookApiKey, 'page-token-value');
  });

  test('Graph 400 on exchange with a token that does not validate returns 400 (not 502)', async () => {
    const { r, saved } = await run(graph400(), false);
    assert.equal(r.statusCode, 400);
    assert.equal(r.body.error, 'META_TOKEN_INVALID');
    assert.equal(saved, undefined);
  });

  test('network/5xx on exchange still returns 502', async () => {
    const { r } = await run(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }), true);
    assert.equal(r.statusCode, 502);
  });
});

describe('link-social derives the page token from a user token', () => {
  function findHandler(router) {
    const layer = router.stack.find((entry) => entry.route && entry.route.path === '/:id/link-social');
    return layer.route.stack[layer.route.stack.length - 1].handle;
  }
  async function run({ convert, derived }) {
    const Bot = require('../server/models/Bot');
    const orig = Bot.findByIdAndUpdate;
    let saved; let validatedWith; let subscribedWith;
    Bot.findByIdAndUpdate = async (id, upd) => { saved = upd.$set; return { _id: id }; };
    botsRouter._setTokenConverterForTests(async () => 'long-user-token');
    botsRouter._setPageTokenDeriverForTests(async (tok, pid) => { assert.equal(pid, '111'); return derived; });
    botsRouter._setMetaLinkValidatorForTests({
      validateFacebook: async ({ accessToken }) => { validatedWith = accessToken; return { ok: true }; },
      validateInstagram: async () => ({ ok: true }),
    });
    botsRouter._setFacebookWebhookSubscriberForTests(async ({ accessToken }) => { subscribedWith = accessToken; });
    const r = { statusCode: 200, status(v) { this.statusCode = v; return this; }, json(v) { this.body = v; return this; } };
    const req = { params: { id: '507f1f77bcf86cd799439011' }, body: { facebookApiKey: 'user-token', facebookPageId: '111', convertToLongLived: convert }, requestId: 'r', auth: { actorUserId: 'u' }, bot: {} };
    try { await findHandler(botsRouter)(req, r, () => {}); } finally {
      Bot.findByIdAndUpdate = orig;
      botsRouter._setTokenConverterForTests(); botsRouter._setPageTokenDeriverForTests();
      botsRouter._setMetaLinkValidatorForTests(); botsRouter._setFacebookWebhookSubscriberForTests();
    }
    return { r, saved, validatedWith, subscribedWith };
  }
  test('user token + convert: exchanged, then the matching page token is stored, validated and subscribed', async () => {
    const o = await run({ convert: true, derived: 'page-token' });
    assert.equal(o.r.statusCode, 200);
    assert.equal(o.saved.facebookApiKey, 'page-token');
    assert.equal(o.validatedWith, 'page-token');
    assert.equal(o.subscribedWith, 'page-token');
  });
  test('token that is not a user token (no page match) is stored as sent/converted', async () => {
    const o = await run({ convert: false, derived: null });
    assert.equal(o.saved.facebookApiKey, 'user-token');
  });
});
