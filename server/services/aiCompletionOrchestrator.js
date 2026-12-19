// server/services/aiCompletionOrchestrator.js
// Executes the policy-driven "Auto" completion route:
//   resolveAiPolicy -> bounded attempts per candidate -> AiUsageEvent per try
// Candidates whose credential is cooling down in the circuit breaker are
// skipped without a dispatch or usage event; availability failures recorded
// by the classifier open the breaker so dead providers are not hammered on
// every request. Every dependency is injectable so the orchestration rules
// are unit testable without a database or network access.
const crypto = require('crypto');

const logger = require('../logger');
const {
  classifyAiProviderError,
  resolveAiPolicy,
} = require('./AiPolicyResolver');
const {
  buildCredentialContext,
  decryptCredentialSecret,
} = require('./AiCredentialCrypto');
const {
  AI_CIRCUIT_BREAKER_CATEGORIES,
  createAiCircuitBreaker,
} = require('./aiCircuitBreaker');

class AiAutoRouteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AiAutoRouteError';
    this.code = code;
  }
}

function tokenUsageFrom(response) {
  const usage = response?.usage;
  if (!usage) return { inputTokens: 0, outputTokens: 0 };
  // OpenAI-style first, Anthropic-style second.
  return {
    inputTokens: Number(usage.prompt_tokens ?? usage.input_tokens ?? 0),
    outputTokens: Number(usage.completion_tokens ?? usage.output_tokens ?? 0),
  };
}

// Point 12: a retry is never immediate. The delay grows exponentially with
// every retry in the run (same candidate or the next one) and carries jitter,
// so requests that failed together do not retry together. Half of the window
// is fixed, half is random: a retry always waits at least half its ceiling,
// which is what stops a provider that just failed from being hit again in the
// same millisecond. The run's total backoff is capped so a merchant's reply
// never waits on backoff alone.
const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 2000;
const RETRY_TOTAL_BUDGET_MS = 3000;

function computeRetryDelayMs(retryIndex, random = Math.random) {
  if (!(retryIndex >= 1)) return 0;
  const ceiling = Math.min(
    RETRY_MAX_DELAY_MS,
    RETRY_BASE_DELAY_MS * 2 ** (retryIndex - 1)
  );
  const fixed = ceiling / 2;
  return Math.round(fixed + random() * fixed);
}

/** Resolves after `ms`, or early when `signal` aborts (the caller decides what
 *  an abort means). Never rejects: a cancelled wait is not a failure here. */
function waitFor(ms, signal) {
  if (!(ms > 0)) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      if (timer !== null) clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', finish);
      }
      resolve();
    };
    if (signal && signal.aborted) {
      resolve();
      return;
    }
    timer = setTimeout(finish, ms);
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', finish, { once: true });
    }
  });
}

function createAiCompletionOrchestrator(deps = {}) {
  const models = deps.models || {};
  const sendCompletion = deps.sendCompletion;
  const decryptSecret = deps.decryptCredentialSecret || decryptCredentialSecret;
  const environment = deps.environment || process.env;
  const userLoader = deps.userLoader || (async () => null);
  const log = deps.logger || logger;
  // Injected in tests so backoff is asserted without real waiting.
  const random = typeof deps.random === 'function' ? deps.random : Math.random;
  const wait = typeof deps.wait === 'function' ? deps.wait : waitFor;
  // One breaker per orchestrator instance; aiFailover builds this module once,
  // so cooldowns persist across requests within the process.
  const breaker = deps.breaker
    || createAiCircuitBreaker({ environment, logger: log });

  async function recordUsage(event) {
    if (!models.AiUsageEvent) return;
    try {
      await models.AiUsageEvent.create(event);
    } catch (error) {
      log.warn('ai_usage_event_write_failed', { error: error.message });
    }
  }

  function credentialById(credentials, credentialId) {
    return (credentials || []).find(
      (credential) => String(credential._id) === String(credentialId)
    ) || null;
  }

  function decryptCandidateKey(candidate, credential) {
    return decryptSecret(
      {
        secretCiphertext: credential.secretCiphertext,
        secretIv: credential.secretIv,
        secretAuthTag: credential.secretAuthTag,
        encryptionKeyId: credential.encryptionKeyId,
        encryptionVersion: credential.encryptionVersion,
      },
      {
        context: buildCredentialContext(credential._id, credential.provider),
        environment,
      }
    );
  }

  async function runAutoCompletion({ user = null, bot = null, options = {} }) {
    if (
      !models.AiRoutingPolicy
      || !models.AiTierEntitlement
      || !models.AiUserOverride
      || !models.AiModelCatalog
      || !models.AiCredential
      || typeof sendCompletion !== 'function'
    ) {
      throw new AiAutoRouteError('AI_AUTO_NOT_CONFIGURED', 'Auto routing is not configured');
    }

    const [policies, entitlements, overrides, catalog, credentials, resolvedUser] =
      await Promise.all([
        models.AiRoutingPolicy.find({}).lean(),
        models.AiTierEntitlement.find({}).lean(),
        models.AiUserOverride.find({}).lean(),
        models.AiModelCatalog.find({}).lean(),
        models.AiCredential.find({}).select(
          '+secretCiphertext +secretIv +secretAuthTag +encryptionKeyId'
        ).lean(),
        user || (bot?.userId ? userLoader(bot.userId) : Promise.resolve(null)),
      ]);

    const effectiveUser = user || resolvedUser;
    if (!effectiveUser) {
      throw new AiAutoRouteError('AI_AUTO_NOT_CONFIGURED', 'No owning user for this bot');
    }

    let resolution;
    try {
      resolution = resolveAiPolicy({
        userId: effectiveUser._id || effectiveUser.userId,
        botId: bot?._id,
        tier: effectiveUser.subscriptionTier,
        useCase: options.useCase || 'general',
        policies,
        entitlements,
        overrides,
        catalog,
        credentials,
      });
    } catch (error) {
      // Configuration gaps degrade to the legacy completion path.
      throw new AiAutoRouteError('AI_AUTO_NOT_CONFIGURED', error.message);
    }

    const requestId = crypto.randomUUID();
    let runningAttempt = 0;
    let lastError = null;
    let breakerSkips = 0;
    let retries = 0;
    let backoffSpentMs = 0;

    // Counts every retry in the run, whatever candidate it lands on, and
    // waits before the next dispatch. Budget-capped and abort-aware.
    async function backoffBeforeRetry() {
      retries += 1;
      const remainingBudget = RETRY_TOTAL_BUDGET_MS - backoffSpentMs;
      if (remainingBudget <= 0) return;
      const delayMs = Math.min(computeRetryDelayMs(retries, random), remainingBudget);
      if (delayMs <= 0) return;
      backoffSpentMs += delayMs;
      log.warn('ai_auto_retry_backoff', {
        requestId,
        retry: retries,
        delayMs,
        backoffSpentMs,
      });
      await wait(delayMs, options?.signal);
    }

    for (let index = 0; index < resolution.candidates.length; index += 1) {
      const candidate = resolution.candidates[index];
      const credential = credentialById(credentials, candidate.credentialId);
      if (!credential) continue;

      let apiKey;
      try {
        apiKey = decryptCandidateKey(candidate, credential);
      } catch (error) {
        runningAttempt += 1;
        await recordUsage({
          requestId,
          userId: effectiveUser._id || effectiveUser.userId,
          botId: bot?._id || null,
          policyId: resolution.policyId || null,
          credentialId: candidate.credentialId,
          modelCatalogId: candidate.modelCatalogId,
          provider: candidate.provider,
          modelId: candidate.modelId,
          tier: resolution.tier,
          useCase: resolution.useCase,
          attempt: runningAttempt,
          success: false,
          latencyMs: 0,
          errorClass: 'authentication',
          retryable: false,
          fallbackUsed: index > 0,
        });
        continue;
      }

      if (breaker.isOpen({ credentialId: candidate.credentialId })) {
        // Skip silently from the usage ledger: no dispatch happened, so there
        // is nothing to bill or audit beyond this log line.
        breakerSkips += 1;
        log.warn('ai_auto_candidate_skipped_circuit_open', {
          requestId,
          credentialId: candidate.credentialId,
          provider: candidate.provider,
          modelId: candidate.modelId,
          cooldownRemainingMs: breaker.cooldownRemainingMs({ credentialId: candidate.credentialId }),
        });
        continue;
      }

      let retryableFailure = false;
      for (let attemptInCandidate = 1; attemptInCandidate <= candidate.maxAttempts; attemptInCandidate += 1) {
        runningAttempt += 1;
        const startedAt = Date.now();
        try {
          const response = await sendCompletion({
            provider: candidate.provider,
            apiKey,
            baseUrl: credential.baseUrl || '',
            modelId: candidate.modelId,
            options,
          });
          breaker.recordSuccess({ credentialId: candidate.credentialId });
          const latencyMs = Date.now() - startedAt;
          const usage = tokenUsageFrom(response);

          await recordUsage({
            requestId,
            userId: effectiveUser._id || effectiveUser.userId,
            botId: bot?._id || null,
            policyId: resolution.policyId || null,
            credentialId: candidate.credentialId,
            modelCatalogId: candidate.modelCatalogId,
            provider: candidate.provider,
            modelId: candidate.modelId,
            tier: resolution.tier,
            useCase: resolution.useCase,
            attempt: runningAttempt,
            success: true,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            latencyMs,
            fallbackUsed: index > 0,
            feature: options.feature || null,
            operationId: options.operationId || null,
            stage: options.stage || null,
            agentRole: options.agentRole || null,
            searchCalls: Number(options.searchCalls || 0),
          });

          return { response, resolution };
        } catch (error) {
          const latencyMs = Date.now() - startedAt;
          const classification = classifyAiProviderError(error);

          // Availability failures open the breaker so later requests skip
          // this credential; config-style failures never cool it down.
          if (
            classification.canFallback
            && AI_CIRCUIT_BREAKER_CATEGORIES.has(classification.category)
          ) {
            breaker.recordFailure({
              credentialId: candidate.credentialId,
              category: classification.category,
            });
          }

          await recordUsage({
            requestId,
            userId: effectiveUser._id || effectiveUser.userId,
            botId: bot?._id || null,
            policyId: resolution.policyId || null,
            credentialId: candidate.credentialId,
            modelCatalogId: candidate.modelCatalogId,
            provider: candidate.provider,
            modelId: candidate.modelId,
            tier: resolution.tier,
            useCase: resolution.useCase,
            attempt: runningAttempt,
            success: false,
            latencyMs,
            errorClass: classification.category,
            retryable: classification.retryable,
            fallbackUsed: index > 0,
            feature: options.feature || null,
            operationId: options.operationId || null,
            stage: options.stage || null,
            agentRole: options.agentRole || null,
            searchCalls: Number(options.searchCalls || 0),
          });

          if (error?.streamPartial || options?.signal?.aborted) {
            throw error;
          }

          if (!classification.retryable || attemptInCandidate >= candidate.maxAttempts) {
            retryableFailure = Boolean(classification.retryable);
            lastError = error;
            break;
          }
          log.warn('ai_auto_candidate_retrying', {
            requestId,
            provider: candidate.provider,
            modelId: candidate.modelId,
            attemptInCandidate,
            category: classification.category,
          });
          await backoffBeforeRetry();
          if (options?.signal?.aborted) throw error;
        }
      }

      if (retryableFailure && index < resolution.candidates.length - 1) {
        await backoffBeforeRetry();
        if (options?.signal?.aborted && lastError) throw lastError;
      }
    }

    if (breakerSkips > 0 && runningAttempt === 0) {
      throw new AiAutoRouteError(
        'AI_ROUTE_CIRCUIT_OPEN',
        'Every routed AI credential is cooling down in the circuit breaker'
      );
    }

    throw new AiAutoRouteError('AI_ROUTE_EXHAUSTED', 'Every routed AI candidate failed');
  }

  return {
    runAutoCompletion,
    _internals: { tokenUsageFrom, computeRetryDelayMs },
  };
}

module.exports = {
  AiAutoRouteError,
  createAiCompletionOrchestrator,
};
