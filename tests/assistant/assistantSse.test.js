'use strict';

// tests/assistant/assistantSse.test.js
// Covers:
// 1. Real provider streaming (OpenAI SDK stream:true & Anthropic SSE stream)
// 2. SSE HTTP contract on POST /api/assistant/chat/stream (headers, flush,
//    delta...done sequence, error event, quota-exceeded 429 parity)
// 3. Existing JSON route POST /api/assistant/chat response shape unchanged
// 4. Client (public/js/dashboard-assistant.js) ReadableStream rendering,
//    typing-indicator handoff, and automatic fallback to JSON on stream errors
// 5. Isolation guard asserting no customer-messaging modules were touched

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Readable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const express = require('express');

const WORKSPACE = path.resolve(__dirname, '..', '..');

function parseSseTranscript(raw) {
  const events = [];
  const blocks = String(raw || '').replace(/\r\n/g, '\n').split('\n\n');
  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const idx = line.indexOf(':');
      const field = idx === -1 ? line : line.slice(0, idx);
      let value = idx === -1 ? '' : line.slice(idx + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') dataLines.push(value);
    }
    if (dataLines.length) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

function stubModule(resolvedPath, exportsObject) {
  require.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports: exportsObject,
  };
}

function withIsolatedRequireCache(fn) {
  const snapshot = new Map();
  for (const key of Object.keys(require.cache)) {
    snapshot.set(key, require.cache[key]);
  }
  const restore = () => {
    for (const key of Object.keys(require.cache)) {
      if (!snapshot.has(key)) {
        delete require.cache[key];
      }
    }
    for (const [key, mod] of snapshot.entries()) {
      require.cache[key] = mod;
    }
  };
  return Promise.resolve()
    .then(fn)
    .finally(restore);
}

// =========================================================================
// 1. Real provider streaming (aiFailover.getAiCompletionStream & assistantService)
// =========================================================================

test('aiFailover.getAiCompletionStream streams real OpenAI SDK chunks via stream:true', async () => {
  await withIsolatedRequireCache(async () => {
    const createPayloads = [];
    const globalKeys = [{
      source: 'provider_key',
      refId: 'k1',
      name: 'k1',
      provider: 'openai',
      baseUrl: '',
      defaultModel: 'gpt-4o-mini',
      apiKey: 'sk-test-stream-1',
      markSuccess: async () => {},
      markFailure: async () => {},
    }];

    class FakeOpenAI {
      constructor() {
        this.chat = {
          completions: {
            create: async (payload) => {
              createPayloads.push(payload);
              assert.equal(payload.stream, true, 'must pass stream:true to OpenAI SDK');
              return (async function* () {
                yield { choices: [{ delta: { content: 'مبيعاتك ' } }] };
                yield { choices: [{ delta: { content: 'النهارده ' } }] };
                yield { choices: [{ delta: { content: '500 جنيه' } }], usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 } };
              })();
            },
          },
        };
      }
    }

    delete require.cache[require.resolve('../../server/services/aiFailover')];
    stubModule(require.resolve('openai'), FakeOpenAI);
    stubModule(require.resolve('../../server/logger'), { info() {}, warn() {}, error() {} });
    stubModule(require.resolve('../../server/services/aiKeyResolver'), {
      createAiKeyResolver: () => ({ listGlobalAiKeys: async () => globalKeys }),
    });
    stubModule(require.resolve('../../server/services/aiCompletionOrchestrator'), {
      createAiCompletionOrchestrator: () => ({
        runAutoCompletion: async () => {
          const err = new Error('auto disabled');
          err.code = 'AI_AUTO_NOT_CONFIGURED';
          throw err;
        },
      }),
    });
    stubModule(require.resolve('../../server/models/AiUsageEvent'), { create: async () => ({}) });

    const { getAiCompletionStream } = require('../../server/services/aiFailover');
    const received = [];
    const res = await getAiCompletionStream({
      messages: [{ role: 'user', content: 'كام المبيعات؟' }],
      max_tokens: 900,
      onDelta: (chunk) => received.push(chunk),
    });

    assert.equal(createPayloads.length, 1);
    assert.equal(createPayloads[0].stream, true);
    assert.deepEqual(received, ['مبيعاتك ', 'النهارده ', '500 جنيه']);
    assert.equal(res.choices[0].message.content, 'مبيعاتك النهارده 500 جنيه');
    assert.equal(res.usage.total_tokens, 16);
  });
});

test('aiFailover.getAiCompletionStream streams real Anthropic SSE text_delta frames', async () => {
  await withIsolatedRequireCache(async () => {
    const axiosCalls = [];
    const globalKeys = [{
      source: 'provider_key',
      refId: 'a1',
      name: 'a1',
      provider: 'anthropic',
      baseUrl: '',
      defaultModel: 'claude-3-5-sonnet-20241022',
      apiKey: 'sk-ant-test',
      markSuccess: async () => {},
      markFailure: async () => {},
    }];

    delete require.cache[require.resolve('../../server/services/aiFailover')];
    stubModule(require.resolve('axios'), {
      post: async (url, payload, config) => {
        axiosCalls.push({ url, payload, config });
        const sseChunks = [
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello "}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"merchant!"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
        ];
        return { data: Readable.from(sseChunks) };
      },
    });
    stubModule(require.resolve('../../server/logger'), { info() {}, warn() {}, error() {} });
    stubModule(require.resolve('../../server/services/aiKeyResolver'), {
      createAiKeyResolver: () => ({ listGlobalAiKeys: async () => globalKeys }),
    });
    stubModule(require.resolve('../../server/services/aiCompletionOrchestrator'), {
      createAiCompletionOrchestrator: () => ({
        runAutoCompletion: async () => {
          const err = new Error('auto disabled');
          err.code = 'AI_AUTO_NOT_CONFIGURED';
          throw err;
        },
      }),
    });
    stubModule(require.resolve('../../server/models/AiUsageEvent'), { create: async () => ({}) });

    const { getAiCompletionStream } = require('../../server/services/aiFailover');
    const received = [];
    const res = await getAiCompletionStream({
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
      ],
      max_tokens: 900,
      onDelta: (chunk) => received.push(chunk),
    });

    assert.equal(axiosCalls.length, 1);
    assert.equal(axiosCalls[0].payload.stream, true);
    assert.equal(axiosCalls[0].config.responseType, 'stream');
    assert.deepEqual(received, ['Hello ', 'merchant!']);
    assert.equal(res.choices[0].message.content, 'Hello merchant!');
    assert.deepEqual(res.usage, { input_tokens: 12, output_tokens: 4 });
  });
});

test('aiFailover.getAiCompletionStream does NOT fail over after emitting partial deltas', async () => {
  await withIsolatedRequireCache(async () => {
    let calls = 0;
    const globalKeys = [
      {
        source: 'provider_key',
        refId: 'k1',
        name: 'k1',
        provider: 'openai',
        baseUrl: '',
        defaultModel: 'gpt-4o-mini',
        apiKey: 'sk-partial',
        markSuccess: async () => {},
        markFailure: async () => {},
      },
      {
        source: 'provider_key',
        refId: 'k2',
        name: 'k2',
        provider: 'openai',
        baseUrl: '',
        defaultModel: 'gpt-4o-mini',
        apiKey: 'sk-backup',
        markSuccess: async () => {},
        markFailure: async () => {},
      },
    ];

    class FakeOpenAI {
      constructor() {
        this.chat = {
          completions: {
            create: async () => {
              calls += 1;
              return (async function* () {
                yield { choices: [{ delta: { content: 'partial ' } }] };
                throw new Error('socket hang up');
              })();
            },
          },
        };
      }
    }

    delete require.cache[require.resolve('../../server/services/aiFailover')];
    stubModule(require.resolve('openai'), FakeOpenAI);
    stubModule(require.resolve('../../server/logger'), { info() {}, warn() {}, error() {} });
    stubModule(require.resolve('../../server/services/aiKeyResolver'), {
      createAiKeyResolver: () => ({ listGlobalAiKeys: async () => globalKeys }),
    });
    stubModule(require.resolve('../../server/services/aiCompletionOrchestrator'), {
      createAiCompletionOrchestrator: () => ({
        runAutoCompletion: async () => {
          const err = new Error('auto disabled');
          err.code = 'AI_AUTO_NOT_CONFIGURED';
          throw err;
        },
      }),
    });
    stubModule(require.resolve('../../server/models/AiUsageEvent'), { create: async () => ({}) });

    const { getAiCompletionStream } = require('../../server/services/aiFailover');
    const received = [];
    await assert.rejects(
      getAiCompletionStream({
        messages: [{ role: 'user', content: 'hi' }],
        onDelta: (chunk) => received.push(chunk),
      }),
      (err) => err.message === 'socket hang up' && err.streamPartial === true
    );
    assert.equal(calls, 1, 'must not try second key after partial deltas were already streamed');
    assert.deepEqual(received, ['partial ']);
  });
});

test('assistantService.answer forwards real streaming deltas and refuses to mix fallback after partial delta', async () => {
  const { createAssistantService } = require('../../server/services/assistantService');
  const fakeModels = {
    Store: { find: () => ({ select: () => ({ lean: async () => [{ _id: 's1' }] }) }) },
    Bot: { find: () => ({ select: () => ({ lean: async () => [{ _id: 'b1' }] }) }) },
  };
  const fakeTools = {
    selectTools: () => [{ id: 'business_snapshot', always: true, keywords: [] }],
    runTools: async () => ({ business_snapshot: { salesToday: { total: 100 } } }),
    renderFallback: () => 'ملخص ثابت',
  };
  const silentLog = { info() {}, warn() {}, error() {} };

  // Happy path streaming
  const streamed = [];
  const svcOk = createAssistantService({
    models: fakeModels,
    dataTools: fakeTools,
    logger: silentLog,
    hasAiKey: async () => true,
    complete: async ({ onDelta }) => {
      onDelta('أول ');
      onDelta('ثاني');
      return { choices: [{ message: { content: 'أول ثاني' } }] };
    },
  });
  const okRes = await svcOk.answer({
    userId: '507f191e810c19729de86001',
    question: 'كام المبيعات؟',
    onDelta: (c) => streamed.push(c),
  });
  assert.deepEqual(streamed, ['أول ', 'ثاني']);
  assert.equal(okRes.answer, 'أول ثاني');
  assert.equal(okRes.fallback, false);

  // Pre-delta failure -> deterministic fallback emitted as one clean delta
  const preFailChunks = [];
  const svcPreFail = createAssistantService({
    models: fakeModels,
    dataTools: fakeTools,
    logger: silentLog,
    hasAiKey: async () => true,
    complete: async () => { throw new Error('provider unreachable'); },
  });
  const fbRes = await svcPreFail.answer({
    userId: '507f191e810c19729de86001',
    question: 'كام المبيعات؟',
    onDelta: (c) => preFailChunks.push(c),
  });
  assert.equal(fbRes.fallback, true);
  assert.deepEqual(preFailChunks, ['ملخص ثابت']);

  // Post-delta failure -> throws instead of appending fallback to broken partial reply
  const postFailChunks = [];
  const svcPostFail = createAssistantService({
    models: fakeModels,
    dataTools: fakeTools,
    logger: silentLog,
    hasAiKey: async () => true,
    complete: async ({ onDelta }) => {
      onDelta('بداية ');
      const err = new Error('mid-stream drop');
      err.streamPartial = true;
      throw err;
    },
  });
  await assert.rejects(
    svcPostFail.answer({
      userId: '507f191e810c19729de86001',
      question: 'كام المبيعات؟',
      onDelta: (c) => postFailChunks.push(c),
    }),
    /mid-stream drop/
  );
  assert.deepEqual(postFailChunks, ['بداية ']);
});

// =========================================================================
// 2 & 3. HTTP SSE Contract + JSON Route Unchanged + Quota 429 Parity
// =========================================================================

async function withAssistantHttpApp(fn) {
  await withIsolatedRequireCache(async () => {
    const OWNER = '507f191e810c19729de86001';
    const CONV_ID = '507f191e810c19729de86033';

    const state = {
      quotaResult: { allowed: true },
      savedEvents: [],
      saveOrder: [],
      answerImpl: async ({ onDelta }) => {
        const chunks = ['أهلاً ', 'يا تاجر! ', 'مبيعاتك 250 جنيه.'];
        for (const chunk of chunks) {
          if (typeof onDelta === 'function') onDelta(chunk);
        }
        return {
          answer: chunks.join(''),
          usedTools: ['business_snapshot'],
          fallback: false,
          language: 'ar',
        };
      },
      convFindOneResult: null,
    };

    class FakeAssistantConversation {
      constructor(doc) {
        this.user = doc.user;
        this.title = doc.title;
        this.messages = doc.messages || [];
        this._id = CONV_ID;
        this.updatedAt = new Date();
      }

      async save() {
        state.saveOrder.push('saved');
        if (typeof state.onSave === 'function') state.onSave();
        state.savedEvents.push({
          id: String(this._id),
          user: String(this.user),
          messages: this.messages.map((m) => ({ ...m })),
        });
        return this;
      }

      static async findOne() {
        return state.convFindOneResult;
      }
    }

    delete require.cache[require.resolve('../../server/routes/assistant')];
    delete require.cache[require.resolve('../../server/controllers/assistantController')];

    stubModule(require.resolve('../../server/middleware/authenticate'), (req, _res, next) => {
      req.user = { userId: OWNER, role: 'user', subscriptionTier: 'pro' };
      next();
    });
    stubModule(require.resolve('../../server/models/AssistantConversation'), FakeAssistantConversation);
    stubModule(require.resolve('../../server/models/Bot'), { findOne: async () => null });
    stubModule(require.resolve('../../server/services/freePlanLimits'), {
      reserveAssistantMessage: async () => state.quotaResult,
    });
    stubModule(require.resolve('../../server/services/aiFailover'), {
      getAiCompletion: async () => { throw new Error('unexpected'); },
      getAiCompletionStream: async () => { throw new Error('unexpected'); },
    });
    stubModule(require.resolve('../../server/services/aiKeyResolver'), {
      createAiKeyResolver: () => ({ listGlobalAiKeys: async () => [] }),
    });
    stubModule(require.resolve('../../server/logger'), { info() {}, warn() {}, error() {} });
    stubModule(require.resolve('../../server/services/assistantService'), {
      createAssistantService: () => ({
        answer: (input) => state.answerImpl(input),
      }),
    });

    const assistantRouter = require('../../server/routes/assistant');
    const assistantController = require('../../server/controllers/assistantController');
    const errorHandler = require('../../server/middleware/errorHandler');

    const app = express();
    app.use(express.json());
    app.use('/api/assistant', assistantRouter);
    app.use(errorHandler);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      await fn({ baseUrl, state, assistantRouter, assistantController, OWNER, CONV_ID });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

test('SSE contract: POST /api/assistant/chat/stream returns SSE headers, delta...done sequence, and persists before done', async () => {
  await withAssistantHttpApp(async ({ baseUrl, state, CONV_ID }) => {
    const res = await fetch(`${baseUrl}/api/assistant/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ message: 'كام مبيعات النهارده؟' }),
    });

    assert.equal(res.status, 200);
    assert.ok(String(res.headers.get('content-type') || '').includes('text/event-stream'));
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.equal(res.headers.get('connection'), 'keep-alive');
    assert.equal(res.headers.get('x-accel-buffering'), 'no');

    const rawBody = await res.text();
    const events = parseSseTranscript(rawBody);

    assert.equal(events.length, 4, '3 delta events + 1 done event');
    assert.deepEqual(events.map((e) => e.event), ['delta', 'delta', 'delta', 'done']);
    assert.deepEqual(events.slice(0, 3).map((e) => e.data), [
      { text: 'أهلاً ' },
      { text: 'يا تاجر! ' },
      { text: 'مبيعاتك 250 جنيه.' },
    ]);
    assert.deepEqual(events[3].data, {
      conversationId: CONV_ID,
      fallback: false,
      pendingAction: null,
    });

    assert.equal(state.savedEvents.length, 1);
    assert.deepEqual(state.savedEvents[0].messages, [
      { role: 'user', content: 'كام مبيعات النهارده؟' },
      { role: 'assistant', content: 'أهلاً يا تاجر! مبيعاتك 250 جنيه.' },
    ]);
  });
});

test('SSE contract: chatStream flushes after each SSE event and emits done only after conversation.save()', async () => {
  await withAssistantHttpApp(async ({ state, assistantController, OWNER, CONV_ID }) => {
    const timeline = [];
    state.onSave = () => timeline.push('saved');
    state.answerImpl = async ({ onDelta }) => {
      timeline.push('delta1');
      onDelta('chunk-1');
      timeline.push('delta2');
      onDelta('chunk-2');
      return { answer: 'chunk-1chunk-2', usedTools: ['business_snapshot'], fallback: false, language: 'en' };
    };

    const headers = {};
    const writes = [];
    let flushHeadersCount = 0;
    let flushCount = 0;
    let ended = false;
    const res = {
      statusCode: 200,
      writableEnded: false,
      destroyed: false,
      status(code) { this.statusCode = code; return this; },
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      flushHeaders() { flushHeadersCount += 1; },
      write(chunk) {
        if (String(chunk).includes('event: done')) {
          timeline.push('done_written');
        }
        writes.push(String(chunk));
      },
      flush() { flushCount += 1; },
      end() { ended = true; this.writableEnded = true; },
      on() {},
      off() {},
    };

    await assistantController.chatStream(
      { user: { userId: OWNER, subscriptionTier: 'pro' }, body: { message: 'hello' } },
      res,
      (err) => { throw err; }
    );

    assert.equal(flushHeadersCount, 1);
    assert.equal(flushCount, 3, 'flush called after each of 2 deltas + 1 done');
    assert.equal(ended, true);
    assert.equal(headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.equal(headers['cache-control'], 'no-cache');
    assert.equal(headers.connection, 'keep-alive');
    assert.equal(headers['x-accel-buffering'], 'no');

    const events = parseSseTranscript(writes.join(''));
    assert.deepEqual(events.map((e) => e.event), ['delta', 'delta', 'done']);
    assert.deepEqual(events[2].data, { conversationId: CONV_ID, fallback: false, pendingAction: null });
    assert.equal(state.savedEvents.length, 1);
    assert.deepEqual(timeline, ['delta1', 'delta2', 'saved', 'done_written']);
  });
});

test('SSE contract: mid-stream failure emits event: error { message } and does not persist partial turn', async () => {
  await withAssistantHttpApp(async ({ baseUrl, state }) => {
    state.answerImpl = async ({ onDelta }) => {
      onDelta('partial text');
      const err = new Error('upstream stream broken');
      err.streamPartial = true;
      throw err;
    };

    const res = await fetch(`${baseUrl}/api/assistant/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'sales?' }),
    });

    assert.equal(res.status, 200);
    const events = parseSseTranscript(await res.text());
    assert.deepEqual(events.map((e) => e.event), ['delta', 'error']);
    assert.deepEqual(events[0].data, { text: 'partial text' });
    assert.equal(typeof events[1].data.message, 'string');
    assert.ok(events[1].data.message.length > 0);
    assert.equal(state.savedEvents.length, 0, 'broken partial turn must not be saved');
  });
});

test('SSE contract: quota-exceeded path returns the exact same 429 JSON as POST /api/assistant/chat', async () => {
  await withAssistantHttpApp(async ({ baseUrl, state }) => {
    state.quotaResult = {
      allowed: false,
      error: 'FreePlanLimitReached',
      kind: 'assistant_messages',
      limit: 20,
      message: 'وصلت للحد الشهري لرسائل المساعد',
    };

    const jsonRes = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hi' }),
    });
    const streamRes = await fetch(`${baseUrl}/api/assistant/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ message: 'hi' }),
    });

    assert.equal(jsonRes.status, 429);
    assert.equal(streamRes.status, 429);
    const jsonBody = await jsonRes.json();
    const streamBody = await streamRes.json();
    assert.deepEqual(streamBody, jsonBody);
    assert.deepEqual(streamBody, {
      success: false,
      error: 'FreePlanLimitReached',
      kind: 'assistant_messages',
      limit: 20,
      message: 'وصلت للحد الشهري لرسائل المساعد',
    });
  });
});

test('JSON route regression: POST /api/assistant/chat response shape is unchanged and shares limiter with /chat/stream', async () => {
  await withAssistantHttpApp(async ({ baseUrl, state, assistantRouter, CONV_ID }) => {
    const res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'كام مبيعات النهارده؟' }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, {
      success: true,
      conversationId: CONV_ID,
      reply: 'أهلاً يا تاجر! مبيعاتك 250 جنيه.',
      usedTools: ['business_snapshot'],
      fallback: false,
      language: 'ar',
    });
    assert.equal(state.savedEvents.length, 1);

    // Verify both /chat and /chat/stream mount the exact same rate-limiter middleware reference
    const chatLayer = assistantRouter.stack.find((l) => l.route && l.route.path === '/chat');
    const streamLayer = assistantRouter.stack.find((l) => l.route && l.route.path === '/chat/stream');
    assert.ok(chatLayer && streamLayer, 'both /chat and /chat/stream routes must exist');
    assert.equal(
      chatLayer.route.stack[0].handle,
      streamLayer.route.stack[0].handle,
      '/chat/stream must share the exact same assistantChatLimiter middleware as /chat'
    );
  });
});

// =========================================================================
// 4. Client tests (public/js/dashboard-assistant.js): streaming + fallback
// =========================================================================

const clientSource = fs.readFileSync(
  path.join(WORKSPACE, 'public', 'js', 'dashboard-assistant.js'),
  'utf8'
);

function createFakeDom() {
  const byId = new Map();

  function makeNode(tag = 'div', id = null) {
    const listeners = {};
    const node = {
      tagName: tag.toUpperCase(),
      id,
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      innerHTML: '',
      scrollTop: 0,
      scrollHeight: 100,
      className: '',
      style: { cssText: '' },
      children: [],
      parentNode: null,
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, refNode) {
        child.parentNode = this;
        const idx = this.children.indexOf(refNode);
        if (idx === -1) this.children.push(child);
        else this.children.splice(idx, 0, child);
        return child;
      },
      remove() {
        if (this.parentNode) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx !== -1) this.parentNode.children.splice(idx, 1);
          this.parentNode = null;
        }
        if (this.id && byId.get(this.id) === this) {
          byId.delete(this.id);
        }
      },
      setAttribute() {},
      addEventListener(type, fn) {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      _listeners: listeners,
    };
    return node;
  }

  for (const id of ['assistantMessages', 'assistantTyping', 'assistantInput', 'assistantSendBtn', 'assistantChatsList', 'assistantForm']) {
    byId.set(id, makeNode('div', id));
  }
  byId.get('assistantTyping').hidden = true;

  const doc = {
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return makeNode(tag);
    },
  };
  return { doc, byId };
}

function loadClientModule(doc, extras = {}) {
  const sandboxWindow = {
    document: doc,
    TextDecoder,
    localStorage: {
      getItem: (k) => (k === 'token' ? 'jwt-test-token' : null),
    },
    ...extras,
  };
  const run = new Function('window', 'document', `${clientSource}; return window.ZainBotAssistant;`);
  return run(sandboxWindow, doc);
}

function makeByteStream(chunks) {
  const encoder = new TextEncoder();
  let idx = 0;
  return {
    getReader() {
      return {
        async read() {
          if (idx >= chunks.length) return { value: undefined, done: true };
          const item = chunks[idx++];
          if (typeof item === 'function') return item();
          return { value: encoder.encode(item), done: false };
        },
        async cancel() {},
        releaseLock() {},
      };
    },
  };
}

test('client: sendMessage prefers fetch + ReadableStream SSE, hides typing on first delta, renders chunks incrementally', async () => {
  assert.ok(!clientSource.includes('EventSource'), 'client must not use EventSource');

  const { doc, byId } = createFakeDom();
  const api = loadClientModule(doc);
  const fetchCalls = [];
  const jsonCalls = [];
  const snapshotsAfterRead = [];

  const assistant = api.create({
    t: (k) => k,
    getLanguage: () => 'ar',
    feedback: { notify() { throw new Error('must not notify error on success'); } },
    requestJson: async (url) => {
      jsonCalls.push(url);
      if (url === '/api/assistant/conversations') return { conversations: [] };
      throw new Error(`unexpected requestJson call: ${url}`);
    },
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      // Before any delta arrives, typing indicator MUST still be visible
      assert.equal(byId.get('assistantTyping').hidden, false);
      assert.equal(byId.get('assistantInput').disabled, true);
      assert.equal(byId.get('assistantSendBtn').disabled, true);

      const encoder = new TextEncoder();
      const rawFrames = [
        'event: delta\ndata: {"text":"أهلاً "}\n\n',
        'event: delta\ndata: {"te',
        'xt":"بك!"}\n\n',
        'event: done\ndata: {"conversationId":"conv-42","fallback":true,"pendingAction":null}\n\n',
      ];
      let i = 0;
      return {
        ok: true,
        status: 200,
        headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
        body: {
          getReader() {
            return {
              async read() {
                if (i > 0) {
                  const rows = byId.get('assistantMessages').children;
                  const lastRow = rows[rows.length - 1];
                  snapshotsAfterRead.push({
                    step: i,
                    typingHidden: byId.get('assistantTyping').hidden,
                    bubbleText: lastRow ? lastRow.children[0].textContent : '',
                  });
                }
                if (i >= rawFrames.length) return { value: undefined, done: true };
                return { value: encoder.encode(rawFrames[i++]), done: false };
              },
              async cancel() {},
              releaseLock() {},
            };
          },
        },
      };
    },
  });

  await assistant.sendMessage('كام مبيعات النهارده؟');

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, '/api/assistant/chat/stream');
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.headers.Authorization, 'Bearer jwt-test-token');
  assert.equal(fetchCalls[0].init.headers.Accept, 'text/event-stream');
  assert.deepEqual(jsonCalls, ['/api/assistant/conversations'], 'JSON /chat route must NOT be called when stream succeeds');

  // After first delta: typing indicator hidden and first chunk rendered
  assert.equal(snapshotsAfterRead[0].typingHidden, true);
  assert.equal(snapshotsAfterRead[0].bubbleText, 'أهلاً ');
  // After split second delta completes: full text rendered
  assert.equal(snapshotsAfterRead[2].bubbleText, 'أهلاً بك!');

  // Final DOM: user bubble + 1 assistant bubble with fallback badge
  const rows = byId.get('assistantMessages').children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].textContent, 'كام مبيعات النهارده؟');
  assert.equal(rows[1].children[0].textContent, 'أهلاً بك!');
  assert.ok(rows[1].children.some((c) => c.textContent === 'assistant_fallback_badge'));
  assert.equal(byId.get('assistantTyping').hidden, true);
  assert.equal(byId.get('assistantInput').disabled, false);
  assert.equal(byId.get('assistantSendBtn').disabled, false);
});

test('client: falls back cleanly to POST /api/assistant/chat when stream returns HTTP error or mid-stream error event', async () => {
  const { doc, byId } = createFakeDom();
  const api = loadClientModule(doc);
  const jsonCalls = [];
  const notifications = [];

  // Case A: stream emits a partial delta then event:error -> partial bubble removed, JSON fallback succeeds
  const assistant = api.create({
    t: (k) => k,
    getLanguage: () => 'en',
    feedback: { notify: (payload) => notifications.push(payload) },
    requestJson: async (url, init) => {
      jsonCalls.push({ url, init });
      if (url === '/api/assistant/chat') {
        return {
          success: true,
          conversationId: 'conv-fallback-1',
          reply: 'Fallback JSON answer',
          fallback: false,
          pendingAction: null,
        };
      }
      if (url === '/api/assistant/conversations') return { conversations: [] };
      return null;
    },
    fetch: async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
      body: makeByteStream([
        'event: delta\ndata: {"text":"broken partial..."}\n\n',
        'event: error\ndata: {"message":"upstream failed"}\n\n',
      ]),
    }),
  });

  await assistant.sendMessage('hello');

  assert.equal(jsonCalls.filter((c) => c.url === '/api/assistant/chat').length, 1);
  assert.equal(notifications.length, 0, 'no error toast when fallback succeeds');
  const rows = byId.get('assistantMessages').children;
  assert.equal(rows.length, 2, 'partial stream bubble must be removed before rendering fallback');
  assert.equal(rows[1].children[0].textContent, 'Fallback JSON answer');
  assert.equal(byId.get('assistantTyping').hidden, true);
  assert.equal(byId.get('assistantInput').disabled, false);

  // Case B: both stream AND fallback fail -> existing notify('error', 'assistant_error') path fires
  const assistantBothFail = api.create({
    t: (k) => k,
    getLanguage: () => 'en',
    feedback: { notify: (payload) => notifications.push(payload) },
    requestJson: async () => { throw new Error('json route failed'); },
    fetch: async () => { throw new Error('network down'); },
  });

  await assistantBothFail.sendMessage('hello again');
  assert.equal(notifications.length, 1);
  assert.deepEqual(notifications[0], { level: 'error', key: 'assistant_error' });
});

// =========================================================================
// 5. Isolation guard: no customer-messaging module was touched
// =========================================================================

test('guard: no customer-messaging modules were touched by this change', () => {
  const diffOutput = execFileSync('git', ['diff', '--name-only', 'master'], {
    cwd: WORKSPACE,
    encoding: 'utf8',
  });
  const untrackedOutput = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: WORKSPACE,
    encoding: 'utf8',
  });
  const changedFiles = [
    ...diffOutput.split('\n'),
    ...untrackedOutput.split('\n'),
  ].map((s) => s.trim()).filter(Boolean);

  const forbiddenPatterns = [
    /^server\/services\/meta/i,
    /^server\/services\/whatsapp/i,
    /^server\/controllers\/messagesController/i,
    /^server\/controllers\/webhookController/i,
    /^server\/routes\/messages/i,
    /^server\/routes\/webhook/i,
    /^server\/routes\/whatsapp/i,
    /^server\/routes\/telegram/i,
    /^server\/routes\/facebook/i,
    /^server\/services\/botEngine/i,
  ];

  for (const file of changedFiles) {
    for (const pattern of forbiddenPatterns) {
      assert.ok(
        !pattern.test(file),
        `Forbidden customer-messaging file modified by assistant SSE change: ${file}`
      );
    }
  }

  // Also verify assistant SSE route/client never reference customer inbox/message routes
  const routeSrc = fs.readFileSync(path.join(WORKSPACE, 'server', 'routes', 'assistant.js'), 'utf8');
  assert.ok(!routeSrc.includes('messagesController'));
  assert.ok(!clientSource.includes('/api/messages'));
});
