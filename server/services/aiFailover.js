// server/services/aiFailover.js
const OpenAI = require('openai');
const axios = require('axios');
const crypto = require('crypto');
const logger = require('../logger');
const { describeCaughtError } = require('./metaSendErrors');
const User = require('../models/User');
const AiRoutingPolicy = require('../models/AiRoutingPolicy');
const AiTierEntitlement = require('../models/AiTierEntitlement');
const AiUserOverride = require('../models/AiUserOverride');
const AiModelCatalog = require('../models/AiModelCatalog');
const AiCredential = require('../models/AiCredential');
const ProviderKey = require('../models/ProviderKey');
const AiUsageEvent = require('../models/AiUsageEvent');
const aiKeyResolverModule = require('./aiKeyResolver');
const { createAiKeyResolver } = aiKeyResolverModule;
const normalizeProvider = aiKeyResolverModule.normalizeProvider || ((provider) => {
  const value = String(provider || '').toLowerCase();
  return value === 'google' ? 'gemini' : value;
});
const {
  createAiCompletionOrchestrator,
} = require('./aiCompletionOrchestrator');

const keyResolver = createAiKeyResolver({ AiCredential, ProviderKey });

const autoOrchestrator = createAiCompletionOrchestrator({
  models: {
    AiRoutingPolicy,
    AiTierEntitlement,
    AiUserOverride,
    AiModelCatalog,
    AiCredential,
    AiUsageEvent,
  },
  userLoader: (userId) => User.findById(userId).select('subscriptionTier').lean(),
  sendCompletion: async ({ provider, apiKey, baseUrl, modelId, options }) => {
    const normalizedProvider = normalizeProvider(provider);
    if (options?._stream) {
      if (normalizedProvider === 'anthropic') {
        return callAnthropicStream(
          apiKey,
          modelId,
          options.messages,
          options.max_tokens,
          options.response_format,
          options.onDelta,
          options.signal
        );
      }
      const client = getClient(normalizedProvider, apiKey, baseUrl);
      return callOpenAiStream(client, modelId, options);
    }
    if (normalizedProvider === 'anthropic') {
      return callAnthropicDirect(
        apiKey,
        modelId,
        options.messages,
        options.max_tokens,
        options.response_format
      );
    }
    const client = getClient(normalizedProvider, apiKey, baseUrl);
    return client.chat.completions.create(adaptChatParamsForModel(modelId, {
      model: modelId,
      messages: options.messages,
      max_tokens: options.max_tokens,
      response_format: options.response_format
    }));
  },
});

// Newer OpenAI families (o-series reasoning models, gpt-5+, gpt-6+, and the
// chat-latest alias) reject the legacy max_tokens parameter with a 400
// ('Unsupported parameter: max_tokens ... Use max_completion_tokens'). Older
// chat models (gpt-4o, gpt-4.1, chatgpt-4o-latest) still accept max_tokens, so
// the param is translated only for the families that require it.
const REQUIRES_MAX_COMPLETION_TOKENS = /^(o\d|chat-latest|gpt-([5-9]|[1-9]\d))/;

function adaptChatParamsForModel(model, params) {
  const modelId = String(model || '').toLowerCase();
  if (params && params.max_tokens != null && REQUIRES_MAX_COMPLETION_TOKENS.test(modelId)) {
    const { max_tokens, ...rest } = params;
    return { ...rest, max_completion_tokens: max_tokens };
  }
  return params;
}

// Per-request HTTP timeout for AI provider calls (all OpenAI SDK clients and
// direct Anthropic axios calls). Override via AI_REQUEST_TIMEOUT_MS (positive
// integer milliseconds). Defaults to 18000 ms: safely above observed
// production latency (p99 ~8.2s, max ~9.7s) while staying under botEngine's
// 20000 ms outer Promise.race so a hung provider aborts cleanly and triggers
// failover instead of leaking sockets.
const DEFAULT_AI_REQUEST_TIMEOUT_MS = 18000;

function getAiRequestTimeoutMs(env = process.env) {
  const raw = env?.AI_REQUEST_TIMEOUT_MS;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_AI_REQUEST_TIMEOUT_MS;
  }
  const parsed = Number(String(raw).trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_AI_REQUEST_TIMEOUT_MS;
}

// Cache helper to store clients and save overhead
const clientCache = {};

function getClient(provider, apiKey, baseUrl) {
  const normalizedProvider = normalizeProvider(provider);
  const timeout = getAiRequestTimeoutMs();
  const cacheKey = `${normalizedProvider}_${apiKey}_${baseUrl || ''}_${timeout}`;
  if (clientCache[cacheKey]) {
    return clientCache[cacheKey];
  }

  let client;
  if (normalizedProvider === 'openai') {
    client = new OpenAI({
      apiKey,
      timeout,
      maxRetries: 0,
    });
  } else if (normalizedProvider === 'gemini') {
    // Gemini supports OpenAI compatibility endpoint
    client = new OpenAI({
      apiKey,
      baseURL: baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai/',
      timeout,
      maxRetries: 0,
    });
  } else if (normalizedProvider === 'openrouter') {
    client = new OpenAI({
      apiKey,
      baseURL: baseUrl || 'https://openrouter.ai/api/v1',
      timeout,
      maxRetries: 0,
    });
  } else if (normalizedProvider === 'custom') {
    client = new OpenAI({
      apiKey,
      baseURL: baseUrl,
      timeout,
      maxRetries: 0,
    });
  } else {
    // Fallback standard OpenAI
    client = new OpenAI({
      apiKey,
      timeout,
      maxRetries: 0,
    });
  }

  clientCache[cacheKey] = client;
  return client;
}

// Anthropic direct API fetch helper since it is not OpenAI-compatible by default
async function callAnthropicDirect(apiKey, model, messages, maxTokens, responseFormat) {
  // Convert messages to Anthropic format (system prompt is separate)
  const systemMessage = messages.find(m => m.role === 'system');
  const userAssistantMessages = messages.filter(m => m.role !== 'system').map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content
  }));

  const payload = {
    model: model || 'claude-3-5-sonnet-20241022',
    max_tokens: maxTokens || 1000,
    messages: userAssistantMessages
  };

  if (systemMessage) {
    payload.system = systemMessage.content;
  }

  const response = await axios.post('https://api.anthropic.com/v1/messages', payload, {
    timeout: getAiRequestTimeoutMs(),
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    }
  });

  const text = response.data.content?.[0]?.text || '';
  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: text
        }
      }
    ],
    // Real token usage for the metrics ledger (input_tokens/output_tokens).
    usage: response.data?.usage,
  };
}

async function callOpenAiStream(client, modelId, options) {
  const onDelta = typeof options?.onDelta === 'function' ? options.onDelta : null;
  const params = adaptChatParamsForModel(modelId, {
    model: modelId,
    messages: options.messages,
    max_tokens: options.max_tokens,
    response_format: options.response_format,
    stream: true,
  });
  const stream = options?.signal
    ? await client.chat.completions.create(params, { signal: options.signal })
    : await client.chat.completions.create(params);

  let fullText = '';
  let usage = null;
  let emittedAny = false;
  try {
    for await (const chunk of stream) {
      if (chunk?.usage) usage = chunk.usage;
      const delta = chunk?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        fullText += delta;
        emittedAny = true;
        if (onDelta) onDelta(delta);
      }
    }
  } catch (err) {
    if (emittedAny) err.streamPartial = true;
    throw err;
  }

  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: fullText,
        },
      },
    ],
    usage,
  };
}

async function callAnthropicStream(apiKey, model, messages, maxTokens, _responseFormat, onDelta, signal) {
  const systemMessage = messages.find((m) => m.role === 'system');
  const userAssistantMessages = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
    }));

  const payload = {
    model: model || 'claude-3-5-sonnet-20241022',
    max_tokens: maxTokens || 1000,
    messages: userAssistantMessages,
    stream: true,
  };

  if (systemMessage) {
    payload.system = systemMessage.content;
  }

  const axiosConfig = {
    timeout: getAiRequestTimeoutMs(),
    responseType: 'stream',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
  };
  if (signal) {
    axiosConfig.signal = signal;
  }

  const response = await axios.post('https://api.anthropic.com/v1/messages', payload, axiosConfig);
  const stream = response.data;

  let fullText = '';
  let emittedAny = false;
  let buffer = '';
  const usage = {};

  function processEventBlock(block) {
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        const value = line.slice(5);
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
      }
    }
    if (!dataLines.length) return;
    const rawData = dataLines.join('\n').trim();
    if (!rawData || rawData === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (parsed.type === 'message_start' && parsed.message?.usage) {
      if (parsed.message.usage.input_tokens != null) {
        usage.input_tokens = parsed.message.usage.input_tokens;
      }
    } else if (
      parsed.type === 'content_block_delta'
      && parsed.delta?.type === 'text_delta'
      && typeof parsed.delta.text === 'string'
      && parsed.delta.text.length > 0
    ) {
      fullText += parsed.delta.text;
      emittedAny = true;
      if (typeof onDelta === 'function') onDelta(parsed.delta.text);
    } else if (parsed.type === 'message_delta' && parsed.usage) {
      if (parsed.usage.output_tokens != null) {
        usage.output_tokens = parsed.usage.output_tokens;
      }
    } else if (parsed.type === 'error') {
      const err = new Error(parsed.error?.message || 'Anthropic stream error');
      if (emittedAny) err.streamPartial = true;
      throw err;
    }
  }

  try {
    for await (const rawChunk of stream) {
      buffer += (Buffer.isBuffer(rawChunk) ? rawChunk.toString('utf8') : String(rawChunk)).replace(/\r\n/g, '\n');
      let sepIdx;
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        processEventBlock(block);
      }
    }
    if (buffer.trim()) {
      processEventBlock(buffer);
    }
  } catch (err) {
    if (emittedAny) err.streamPartial = true;
    throw err;
  }

  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: fullText,
        },
      },
    ],
    usage: Object.keys(usage).length ? usage : undefined,
  };
}

/**
 * Core AI Completion dispatcher with failover
 * @param {Object} options - API options (messages, model, max_tokens, response_format, onDelta?, signal?)
 * @param {Object} bot - The current Bot document (for user-specific keys)
 * @param {Boolean} useBackup - Whether to force usage of user backup key
 * @param {Object} [internalOpts] - { stream: boolean }
 */
async function runAiCompletion(options, bot = null, useBackup = false, { stream = false } = {}) {
  // Scenario 1: Using User's own Backup/Private Key (e.g. Growth quota reached or Free custom key)
  if (bot && (useBackup || (bot.userApiKey && !useBackup))) {
    const keyToUse = useBackup ? bot.backupApiKey : bot.userApiKey;
    const providerToUse = useBackup ? bot.backupProvider : bot.userProvider;
    const modelToUse = useBackup ? bot.backupModel : bot.userModel;
    const baseUrlToUse = useBackup ? bot.backupBaseUrl : bot.userBaseUrl;

    if (keyToUse) {
      logger.info(`🔑 Using user key for completion (useBackup: ${useBackup}, provider: ${providerToUse})`);
      const requestId = crypto.randomUUID();
      const startedAt = Date.now();
      const usageKeyDoc = { provider: providerToUse, defaultModel: modelToUse };
      try {
        let response;
        if (normalizeProvider(providerToUse) === 'anthropic') {
          response = stream
            ? await callAnthropicStream(keyToUse, modelToUse, options.messages, options.max_tokens, options.response_format, options.onDelta, options.signal)
            : await callAnthropicDirect(keyToUse, modelToUse, options.messages, options.max_tokens, options.response_format);
        } else {
          const client = getClient(providerToUse, keyToUse, baseUrlToUse);
          const resolvedModel = modelToUse || options.model || 'gpt-4o-mini';
          response = stream
            ? await callOpenAiStream(client, resolvedModel, options)
            : await client.chat.completions.create(adaptChatParamsForModel(resolvedModel, {
              model: resolvedModel,
              messages: options.messages,
              max_tokens: options.max_tokens,
              response_format: options.response_format
            }));
        }
        recordLegacyUsage({
          requestId,
          bot,
          keyDoc: usageKeyDoc,
          options,
          response,
          attempt: 1,
          success: true,
          latencyMs: Date.now() - startedAt,
          errorClass: 'none',
          fallbackUsed: false,
          source: 'user-key',
        });
        return response;
      } catch (err) {
        recordLegacyUsage({
          requestId,
          bot,
          keyDoc: usageKeyDoc,
          options,
          response: null,
          attempt: 1,
          success: false,
          latencyMs: Date.now() - startedAt,
          errorClass: classifyLegacyError(err),
          fallbackUsed: false,
          source: 'user-key',
        });
        // Provider error text can echo the submitted key (OpenAI 401s embed a
        // truncated copy): fixed metadata in logs, fixed text to the caller.
        logger.error('ai_user_key_failed', { err: describeCaughtError(err) });
        const userKeyErr = new Error('تعذر استخدام مفتاحك الخاص. تحقق من المفتاح وحاول مرة أخرى.');
        if (err?.streamPartial) userKeyErr.streamPartial = true;
        throw userKeyErr;
      }
    }
  }

  // Scenario 1b: Policy-driven Auto routing through the encrypted control
  // plane. Engages only for pure-Auto bots (no user key, no manual model).
  // Any failure here degrades to the legacy paths below (unless partial stream
  // deltas were already emitted or the request was aborted).
  const wantsUserKey = Boolean(bot && (useBackup ? bot.backupApiKey : bot.userApiKey));
  if (!wantsUserKey && !String(bot?.userModel || '').trim() && bot?.userId) {
    try {
      const autoOptions = stream ? { ...options, _stream: true } : options;
      const auto = await autoOrchestrator.runAutoCompletion({ bot, options: autoOptions });
      return auto.response;
    } catch (err) {
      if (err?.streamPartial || options?.signal?.aborted) {
        throw err;
      }
      if (err?.code !== 'AI_AUTO_NOT_CONFIGURED') {
        logger.warn('ai_auto_path_failed_falling_back', {
          code: err?.code,
          message: err?.message,
        });
      }
    }
  }

  // Scenario 2: Global keys with priority & failover.
  // Source order (see aiKeyResolver): encrypted AiCredential control plane
  // first, then legacy plaintext ProviderKey documents, then the env key.
  const globalKeys = await keyResolver.listGlobalAiKeys();

  if (globalKeys.length === 0) {
    logger.error('❌ No AI keys available from any source (control plane, legacy provider keys, or env).');
    throw new Error('لا توجد مفاتيح تشغيل نشطة في النظام');
  }

  // Iterate over global admin keys and failover if they encounter errors
  const requestId = crypto.randomUUID();
  let runningAttempt = 0;
  for (let keyIndex = 0; keyIndex < globalKeys.length; keyIndex += 1) {
    const keyDoc = globalKeys[keyIndex];
    runningAttempt += 1;
    const startedAt = Date.now();
    try {
      logger.info(`🤖 Attempting completion using ${keyDoc.source} key: ${keyDoc.name} (${keyDoc.provider})`);
      let response;

      if (normalizeProvider(keyDoc.provider) === 'anthropic') {
        response = stream
          ? await callAnthropicStream(
            keyDoc.apiKey,
            keyDoc.defaultModel || options.model,
            options.messages,
            options.max_tokens,
            options.response_format,
            options.onDelta,
            options.signal
          )
          : await callAnthropicDirect(
            keyDoc.apiKey,
            keyDoc.defaultModel || options.model,
            options.messages,
            options.max_tokens,
            options.response_format
          );
      } else {
        const client = getClient(keyDoc.provider, keyDoc.apiKey, keyDoc.baseUrl);
        const resolvedModel = keyDoc.defaultModel || options.model || 'gpt-4o-mini';
        response = stream
          ? await callOpenAiStream(client, resolvedModel, options)
          : await client.chat.completions.create(adaptChatParamsForModel(resolvedModel, {
            model: resolvedModel,
            messages: options.messages,
            max_tokens: options.max_tokens,
            response_format: options.response_format
          }));
      }

      await keyDoc.markSuccess();
      recordLegacyUsage({
        requestId,
        bot,
        keyDoc,
        options,
        response,
        attempt: runningAttempt,
        success: true,
        latencyMs: Date.now() - startedAt,
        errorClass: 'none',
        fallbackUsed: keyIndex > 0,
      });

      return response;
    } catch (err) {
      logger.error('ai_provider_key_failed', { source: keyDoc.source, keyName: keyDoc.name, err: describeCaughtError(err) });

      // Record the failure and proceed to the next key in the loop
      await keyDoc.markFailure(err.code || err.message);
      recordLegacyUsage({
        requestId,
        bot,
        keyDoc,
        options,
        response: null,
        attempt: runningAttempt,
        success: false,
        latencyMs: Date.now() - startedAt,
        errorClass: classifyLegacyError(err),
        fallbackUsed: keyIndex > 0,
      });

      if (err?.streamPartial || options?.signal?.aborted) {
        throw err;
      }
    }
  }

  // If all keys fail
  logger.error('❌ All active global provider keys have failed.');
  throw new Error('جميع مفاتيح التشغيل معطلة حالياً، يرجى المحاولة لاحقاً');
}

async function getAiCompletion(options, bot = null, useBackup = false) {
  return runAiCompletion(options, bot, useBackup, { stream: false });
}

async function getAiCompletionStream(options, bot = null, useBackup = false) {
  return runAiCompletion(options, bot, useBackup, { stream: true });
}

// Real-usage ledger for the legacy global-key path (metrics only; never
// blocks or alters the completion). Skips silently when no owning tenant is
// known or the write itself fails.
function legacyTokenUsage(response) {
  const usage = response?.usage || {};
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens) || 0;
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens) || 0;
  const totalTokens = Number(usage.total_tokens) || (inputTokens + outputTokens);
  return { inputTokens, outputTokens, totalTokens };
}

function classifyLegacyError(err) {
  const status = Number(err?.status || err?.statusCode || err?.response?.status) || 0;
  const code = String(err?.code || '');
  const name = String(err?.name || '').toLowerCase();
  const ctorName = String(err?.constructor?.name || '').toLowerCase();
  if (status === 429 || code === 'rate_limit_exceeded') return 'rate_limit';
  if (status === 401 || status === 403) return 'authentication';
  if (status === 402 || code === 'insufficient_quota') return 'quota_exhausted';
  if (status >= 500) return 'provider_unavailable';
  if (
    status === 408
    || code === 'ETIMEDOUT'
    || code === 'ECONNABORTED'
    || code === 'ABORT_ERR'
    || name === 'aborterror'
    || name.includes('timeout')
    || ctorName.includes('timeout')
    || /time(?:d\s*)?out/i.test(String(err?.message || ''))
  ) return 'timeout';
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ECONNRESET') return 'network';
  return 'unknown';
}

async function recordLegacyUsage({ requestId, bot, keyDoc, options, response, attempt, success, latencyMs, errorClass, fallbackUsed, source = 'legacy-global-key' }) {
  try {
    const userId = bot?.userId;
    if (!userId) return;
    const { inputTokens, outputTokens, totalTokens } = legacyTokenUsage(response);
    await AiUsageEvent.create({
      requestId,
      userId,
      botId: bot?._id || null,
      credentialId: null,
      modelCatalogId: null,
      provider: ['openai', 'google', 'gemini', 'anthropic', 'openrouter', 'custom'].includes(keyDoc.provider)
        ? keyDoc.provider
        : 'custom',
      modelId: String(keyDoc.defaultModel || options?.model || 'unknown'),
      tier: 'legacy',
      useCase: options?.useCase || 'general',
      attempt,
      success,
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs,
      errorClass,
      retryable: !success,
      fallbackUsed,
      source,
      feature: options?.feature || null,
      operationId: options?.operationId || null,
      stage: options?.stage || null,
      agentRole: options?.agentRole || null,
    });
  } catch (err) {
    logger.warn('ai_legacy_usage_record_failed', { err: err.message });
  }
}

module.exports = {
  DEFAULT_AI_REQUEST_TIMEOUT_MS,
  getAiRequestTimeoutMs,
  getAiCompletion,
  getAiCompletionStream,
  adaptChatParamsForModel,
  classifyLegacyError,
};
