'use strict';

// tests/aiFailover.test.js
// getAiCompletion global-key failover contract with fully synthetic fixtures:
// a failing key is marked failed and skipped, the next candidate answers, and
// when every candidate fails the operator-facing error is thrown. No network,
// no real keys: the OpenAI client factory and key resolver are stubbed.

const test = require('node:test');
const assert = require('node:assert/strict');

function stubModule(relativePath, exportsObject) {
  const resolved = require.resolve(relativePath);
  require.cache[resolved] = {
    id: resolved,
    filename: resolved,
    loaded: true,
    exports: exportsObject,
  };
  return resolved;
}

const state = {
  keys: [],
  createImpl: async () => ({ choices: [{ message: { content: 'ok' } }] }),
  clientConfigs: [],
  axiosCalls: [],
  axiosImpl: async () => ({
    data: {
      content: [{ text: 'anthropic-ok' }],
      usage: { input_tokens: 5, output_tokens: 3 },
    },
  }),
  usageEvents: [],
};

class FakeOpenAI {
  constructor(config) {
    state.clientConfigs.push(config);
    this.chat = {
      completions: {
        create: (payload) => state.createImpl(config, payload),
      },
    };
  }
}

stubModule('openai', FakeOpenAI);
stubModule('axios', {
  post: async (url, payload, config) => {
    state.axiosCalls.push({ url, payload, config });
    return state.axiosImpl(url, payload, config);
  },
});
stubModule('../server/logger', { info() {}, warn() {}, error() {} });
stubModule('../server/services/aiKeyResolver', {
  createAiKeyResolver: () => ({
    listGlobalAiKeys: async () => state.keys,
  }),
});
stubModule('../server/services/aiCompletionOrchestrator', {
  createAiCompletionOrchestrator: () => ({
    runAutoCompletion: async () => {
      const err = new Error('auto not configured in tests');
      err.code = 'AI_AUTO_NOT_CONFIGURED';
      throw err;
    },
  }),
});
stubModule('../server/models/AiUsageEvent', {
  create: async (doc) => {
    state.usageEvents.push(doc);
    return doc;
  },
});

const {
  DEFAULT_AI_REQUEST_TIMEOUT_MS,
  getAiRequestTimeoutMs,
  getAiCompletion,
  classifyLegacyError,
} = require('../server/services/aiFailover');
const { classifyAiProviderError } = require('../server/services/AiPolicyResolver');

function fakeKey(name, overrides = {}) {
  return {
    source: 'provider_key',
    refId: name,
    name,
    provider: 'openai',
    baseUrl: '',
    defaultModel: '',
    apiKey: `key-${name}`,
    markSuccess: async () => {
      state.keys.find((k) => k.name === name).successMarked = true;
    },
    markFailure: async (code) => {
      state.keys.find((k) => k.name === name).failureMarkedWith = String(code);
    },
    ...overrides,
  };
}

function reset() {
  state.keys = [];
  state.clientConfigs = [];
  state.axiosCalls = [];
  state.usageEvents = [];
  state.createImpl = async () => ({ choices: [{ message: { content: 'ok' } }] });
  state.axiosImpl = async () => ({
    data: {
      content: [{ text: 'anthropic-ok' }],
      usage: { input_tokens: 5, output_tokens: 3 },
    },
  });
}

const BOT = { _id: '507f191e810c19729de86021', userId: '507f191e810c19729de86001' };

const OPTIONS = { messages: [{ role: 'user', content: 'ping' }] };

test('a failing key is marked failed and the next candidate answers', async () => {
  reset();
  state.keys = [fakeKey('bad'), fakeKey('good')];
  state.createImpl = async (config) => {
    if (config.apiKey === 'key-bad') {
      const err = new Error('invalid api key');
      err.code = 'invalid_api_key';
      throw err;
    }
    return { choices: [{ message: { content: 'pong' } }] };
  };

  const res = await getAiCompletion(OPTIONS, null);
  assert.equal(res.choices[0].message.content, 'pong');
  assert.equal(state.keys[0].failureMarkedWith, 'invalid_api_key');
  assert.equal(state.keys[0].successMarked, undefined);
  assert.equal(state.keys[1].successMarked, true);
});

test('when every key fails, each is marked failed and the operator error is thrown', async () => {
  reset();
  state.keys = [fakeKey('k1'), fakeKey('k2')];
  state.createImpl = async () => {
    throw new Error('upstream down');
  };

  await assert.rejects(getAiCompletion(OPTIONS, null), /جميع مفاتيح التشغيل معطلة/);
  assert.equal(state.keys[0].failureMarkedWith, 'upstream down');
  assert.equal(state.keys[1].failureMarkedWith, 'upstream down');
});

test('with no configured keys it fails fast before any provider call', async () => {
  reset();
  let called = false;
  state.createImpl = async () => {
    called = true;
    return {};
  };
  await assert.rejects(getAiCompletion(OPTIONS, null), /لا توجد مفاتيح تشغيل نشطة/);
  assert.equal(called, false);
});

test('adaptChatParamsForModel translates max_tokens only for families that require it', () => {
  const { adaptChatParamsForModel } = require('../server/services/aiFailover');
  const base = { model: 'x', messages: [], max_tokens: 100, response_format: null };
  for (const id of ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-astra', 'gpt-5.6-luna', 'o3', 'o4-mini', 'chat-latest', 'gpt-10-future']) {
    const adapted = adaptChatParamsForModel(id, { ...base, model: id });
    assert.equal(adapted.max_completion_tokens, 100, `expected translation for ${id}`);
    assert.equal('max_tokens' in adapted, false, `max_tokens must be dropped for ${id}`);
  }
  for (const id of ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1-nano-2025-04-14', 'chatgpt-4o-latest']) {
    const adapted = adaptChatParamsForModel(id, { ...base, model: id });
    assert.equal(adapted.max_tokens, 100, `legacy param must stay for ${id}`);
    assert.equal('max_completion_tokens' in adapted, false, `no new param for ${id}`);
  }
});

test('all five OpenAI client constructor sites receive default 18000ms timeout and maxRetries 0', async () => {
  const prev = process.env.AI_REQUEST_TIMEOUT_MS;
  delete process.env.AI_REQUEST_TIMEOUT_MS;
  try {
    reset();
    const cases = [
      { name: 'site-openai', provider: 'openai', baseUrl: '' },
      { name: 'site-gemini', provider: 'gemini', baseUrl: '' },
      { name: 'site-openrouter', provider: 'openrouter', baseUrl: '' },
      { name: 'site-custom', provider: 'custom', baseUrl: 'https://llm.example.test/v1' },
      { name: 'site-fallback', provider: 'unknown-provider', baseUrl: '' },
    ];

    for (const c of cases) {
      state.keys = [fakeKey(c.name, { provider: c.provider, baseUrl: c.baseUrl })];
      await getAiCompletion(OPTIONS, null);
    }

    assert.equal(state.clientConfigs.length, 5);
    for (const cfg of state.clientConfigs) {
      assert.equal(cfg.timeout, 18000);
      assert.equal(cfg.timeout, DEFAULT_AI_REQUEST_TIMEOUT_MS);
      assert.equal(cfg.maxRetries, 0);
    }
    assert.equal(state.clientConfigs[1].baseURL, 'https://generativelanguage.googleapis.com/v1beta/openai/');
    assert.equal(state.clientConfigs[2].baseURL, 'https://openrouter.ai/api/v1');
    assert.equal(state.clientConfigs[3].baseURL, 'https://llm.example.test/v1');
  } finally {
    if (prev === undefined) delete process.env.AI_REQUEST_TIMEOUT_MS;
    else process.env.AI_REQUEST_TIMEOUT_MS = prev;
  }
});

test('AI_REQUEST_TIMEOUT_MS env override is honoured for OpenAI and Anthropic and invalid values fall back', async () => {
  const prev = process.env.AI_REQUEST_TIMEOUT_MS;
  try {
    reset();
    process.env.AI_REQUEST_TIMEOUT_MS = '9500';
    assert.equal(getAiRequestTimeoutMs(), 9500);

    state.keys = [fakeKey('env-openai', { provider: 'openai' })];
    await getAiCompletion(OPTIONS, null);
    assert.equal(state.clientConfigs.length, 1);
    assert.equal(state.clientConfigs[0].timeout, 9500);
    assert.equal(state.clientConfigs[0].maxRetries, 0);

    state.keys = [fakeKey('env-claude', { provider: 'anthropic', defaultModel: 'claude-3-5-sonnet-20241022' })];
    await getAiCompletion(OPTIONS, null);
    assert.equal(state.axiosCalls.length, 1);
    assert.equal(state.axiosCalls[0].config.timeout, 9500);

    for (const bad of ['', '0', '-100', 'abc', '12.5']) {
      assert.equal(getAiRequestTimeoutMs({ AI_REQUEST_TIMEOUT_MS: bad }), 18000, `expected fallback for ${JSON.stringify(bad)}`);
    }
  } finally {
    if (prev === undefined) delete process.env.AI_REQUEST_TIMEOUT_MS;
    else process.env.AI_REQUEST_TIMEOUT_MS = prev;
  }
});

test('Anthropic axios.post passes the default request timeout alongside headers', async () => {
  const prev = process.env.AI_REQUEST_TIMEOUT_MS;
  delete process.env.AI_REQUEST_TIMEOUT_MS;
  try {
    reset();
    state.keys = [fakeKey('claude-default', { provider: 'anthropic', defaultModel: 'claude-3-5-sonnet-20241022' })];
    const res = await getAiCompletion(OPTIONS, null);

    assert.equal(res.choices[0].message.content, 'anthropic-ok');
    assert.equal(state.axiosCalls.length, 1);
    assert.equal(state.axiosCalls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(state.axiosCalls[0].config.timeout, 18000);
    assert.equal(state.axiosCalls[0].config.headers['x-api-key'], 'key-claude-default');
  } finally {
    if (prev === undefined) delete process.env.AI_REQUEST_TIMEOUT_MS;
    else process.env.AI_REQUEST_TIMEOUT_MS = prev;
  }
});

test('AbortError and provider timeouts classify as timeout and trigger failover', async () => {
  reset();
  state.keys = [fakeKey('abort-primary'), fakeKey('healthy-backup')];
  state.createImpl = async (config) => {
    if (config.apiKey === 'key-abort-primary') {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    }
    return { choices: [{ message: { content: 'recovered' } }] };
  };

  const res = await getAiCompletion(OPTIONS, BOT);
  assert.equal(res.choices[0].message.content, 'recovered');
  assert.equal(state.keys[0].failureMarkedWith, 'The operation was aborted');
  assert.equal(state.keys[1].successMarked, true);

  assert.equal(state.usageEvents.length, 2);
  assert.equal(state.usageEvents[0].success, false);
  assert.equal(state.usageEvents[0].errorClass, 'timeout');
  assert.equal(state.usageEvents[1].success, true);
  assert.equal(state.usageEvents[1].fallbackUsed, true);

  // Anthropic axios ECONNABORTED timeout also classifies as timeout and fails over
  reset();
  state.keys = [
    fakeKey('claude-slow', { provider: 'anthropic', defaultModel: 'claude-3-5-sonnet-20241022' }),
    fakeKey('openai-backup', { provider: 'openai' }),
  ];
  state.axiosImpl = async () => {
    const err = new Error('timeout of 18000ms exceeded');
    err.code = 'ECONNABORTED';
    throw err;
  };
  state.createImpl = async () => ({ choices: [{ message: { content: 'openai-saved' } }] });

  const res2 = await getAiCompletion(OPTIONS, BOT);
  assert.equal(res2.choices[0].message.content, 'openai-saved');
  assert.equal(state.keys[0].failureMarkedWith, 'ECONNABORTED');
  assert.equal(state.usageEvents.length, 2);
  assert.equal(state.usageEvents[0].errorClass, 'timeout');
  assert.equal(state.usageEvents[1].fallbackUsed, true);

  // Confirm AbortError and OpenAI APIConnectionTimeoutError shapes classify as timeout
  const abortErr = new Error('The operation was aborted');
  abortErr.name = 'AbortError';
  assert.equal(classifyLegacyError(abortErr), 'timeout');
  assert.equal(classifyAiProviderError(abortErr).category, 'timeout');
  assert.equal(classifyAiProviderError(abortErr).canFallback, true);

  class APIConnectionTimeoutError extends Error {}
  const sdkTimeoutErr = new APIConnectionTimeoutError('Request timed out.');
  assert.equal(classifyLegacyError(sdkTimeoutErr), 'timeout');
});
