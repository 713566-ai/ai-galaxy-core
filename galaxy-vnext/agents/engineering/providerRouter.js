'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const HISTORY_LIMIT = 512;
const ERROR_CLASSES = Object.freeze([
  'quota_exhausted', 'rate_limited', 'timeout', 'unavailable',
  'auth_expired', 'invalid_request', 'response_too_large', 'provider_error', 'uncertain_submission',
]);
const COOLDOWN_MS = Object.freeze({
  quota_exhausted: 15 * 60 * 1000,
  rate_limited: 60 * 1000,
  timeout: 15 * 1000,
  unavailable: 30 * 1000,
  auth_expired: 10 * 60 * 1000,
  invalid_request: 5 * 60 * 1000,
  response_too_large: 60 * 1000,
  provider_error: 15 * 1000,
});

function classifyProviderError(error) {
  if (!error) return 'provider_error';
  const code = String(error.code || '');
  if (code.includes('uncertain_submission')) return 'uncertain_submission';
  const status = Number(error.status);
  if (code.includes('quota') || status === 402) return 'quota_exhausted';
  if (code.includes('rate_limit') || status === 429) return 'rate_limited';
  if (code.includes('auth_expired') || code.includes('unauthorized') ||
      code.includes('authentication') || status === 401 || status === 403) return 'auth_expired';
  if (code.includes('timeout') || status === 408 || status === 504 ||
      error.name === 'AbortError') return 'timeout';
  if (code.includes('unavailable') || code.includes('ECONNREFUSED') ||
      code.includes('ENOTFOUND')) return 'unavailable';
  if (code.includes('invalid_request') || status === 400) return 'invalid_request';
  if (code.includes('too_large')) return 'response_too_large';
  return 'provider_error';
}

function complexity(task) {
  const files = Array.isArray(task.allowedFileScope) ? task.allowedFileScope.length : 0;
  const criteria = Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria.length : 0;
  const textSize = `${task.title || ''} ${task.description || ''}`.length;
  if (files > 8 || criteria > 12 || textSize > 8000) return 'high';
  if (files > 2 || criteria > 4 || textSize > 2000) return 'medium';
  return 'low';
}

function createProviderRouter(options = {}) {
  const timeoutMs = options.timeoutMs === undefined ? 60000 : options.timeoutMs;
  const abortGraceMs = options.abortGraceMs === undefined ? 5000 : options.abortGraceMs;
  const maxAttempts = options.maxAttempts === undefined ? 3 : options.maxAttempts;
  const providerTimeouts = options.providerTimeouts === undefined ? {} : options.providerTimeouts;
  if (!providerTimeouts || typeof providerTimeouts !== 'object' || Array.isArray(providerTimeouts)) {
    throw new TypeError('providerTimeouts must be an object');
  }
  for (const [providerId, value] of Object.entries(providerTimeouts)) {
    if (!providerId.trim() || !Number.isInteger(value) || value < 50 || value > 600000) {
      throw new TypeError('provider timeout entry is invalid');
    }
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 600000) throw new TypeError('timeoutMs is invalid');
  if (!Number.isInteger(abortGraceMs) || abortGraceMs < 0 || abortGraceMs > 30000) throw new TypeError('abortGraceMs is invalid');
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 16) throw new TypeError('maxAttempts is invalid');
  const providers = new Map();
  const history = [];
  const health = new Map();
  const statePath = options.statePath || null;
  if (statePath !== null && (typeof statePath !== 'string' || !path.isAbsolute(statePath))) {
    throw new TypeError('provider router statePath must be absolute');
  }
  const durableModels = new Map();
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceResultStore !== null && typeof inferenceResultStore.record !== 'function') {
    throw new TypeError('inferenceResultStore.record is required when configured');
  }

  function canonical(value) { return JSON.stringify(value); }
  function checksum(value) {
    return crypto.createHash('sha256').update(canonical(value)).digest('hex');
  }
  function modelKey(providerId, modelId, accountRef, serviceProfileId) {
    return `${providerId}\0${modelId}\0${accountRef || ''}\0${serviceProfileId || ''}`;
  }
  function persist() {
    if (!statePath) return;
    const body = {
      version: 1,
      history: history.slice(-HISTORY_LIMIT),
      models: Array.from(durableModels.values()).slice(-2048),
      savedAt: new Date().toISOString(),
    };
    const record = { ...body, checksum: checksum(body) };
    const directory = path.dirname(statePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temp = `${statePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const fd = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(fd, canonical(record)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, statePath);
  }
  if (statePath) {
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      const { checksum: savedChecksum, ...body } = saved || {};
      if (!saved || saved.version !== 1 || !Array.isArray(saved.history) ||
          saved.history.length > HISTORY_LIMIT || !Array.isArray(saved.models) ||
          saved.models.length > 2048 || savedChecksum !== checksum(body)) {
        throw new Error('provider router durable state is invalid');
      }
      history.push(...saved.history);
      for (const item of saved.models) {
        if (!item || typeof item.providerId !== 'string' || typeof item.modelId !== 'string' ||
            (item.accountRef !== null && typeof item.accountRef !== 'string') ||
            (item.serviceProfileId !== null && typeof item.serviceProfileId !== 'string') ||
            !['succeeded', ...ERROR_CLASSES, null].includes(item.lastInferenceOutcome) ||
            (item.inferenceVerified !== null && typeof item.inferenceVerified !== 'boolean') ||
            (item.cooldownUntil !== null && !Number.isFinite(Date.parse(item.cooldownUntil))) ||
            (item.quotaStatus !== null &&
              !['available', 'exhausted', 'unknown'].includes(item.quotaStatus))) {
          throw new Error('provider router durable model state is invalid');
        }
        durableModels.set(modelKey(item.providerId, item.modelId, item.accountRef, item.serviceProfileId), item);
      }
    } catch (error) {
      if (error && error.code !== 'ENOENT') throw error;
    }
  }

  function addHistory(item) {
    history.push({ at: new Date().toISOString(), ...item });
    if (history.length > HISTORY_LIMIT) history.splice(0, history.length - HISTORY_LIMIT);
  }
  function register(provider, priority = 100) {
    if (!provider || typeof provider.id !== 'string' || !provider.id.trim() ||
        typeof provider.discover !== 'function' || typeof provider.execute !== 'function') {
      throw new TypeError('provider must expose id, discover(), and execute()');
    }
    if (!Number.isFinite(priority) || priority < 0 || priority > 10000) throw new TypeError('provider priority is invalid');
    if (providers.has(provider.id)) throw new Error(`duplicate provider: ${provider.id}`);
    providers.set(provider.id, {
      adapter: provider, priority, models: [], checkedAt: null, errorClass: null,
      runtimeAvailable: null, inferenceVerified: null, lastRuntimeOutcome: null,
    });
    health.set(provider.id, 'unknown');
  }
  async function discover() {
    const results = [];
    for (const [providerId, entry] of providers) {
      try {
        const models = await entry.adapter.discover();
        if (!Array.isArray(models) || models.length > 256) throw new Error('provider model inventory invalid');
        const seen = new Set();
        entry.models = models.map((model) => {
          if (!model || typeof model.id !== 'string' || !model.id.trim() ||
              !Array.isArray(model.capabilities) ||
              (model.priority !== undefined &&
               (!Number.isFinite(model.priority) || model.priority < 0 || model.priority > 10000))) {
            throw new Error('provider model record invalid');
          }
          const normalized = {
            id: model.id,
            capabilities: Array.from(new Set(model.capabilities.filter((cap) => typeof cap === 'string'))),
            ...(model.priority === undefined ? {} : { priority: model.priority }),
            ...(model.accountRef === undefined ? {} : { accountRef: model.accountRef }),
            ...(model.serviceProfileId === undefined ? {} : { serviceProfileId: model.serviceProfileId }),
            ...(model.accountStatus === undefined ? {} : { accountStatus: model.accountStatus }),
            endpointAvailable: model.endpointAvailable === true,
            authRequired: typeof model.authRequired === 'boolean' ? model.authRequired : null,
            authStatus: typeof model.authStatus === 'string' ? model.authStatus : 'unknown',
            freeStatus: ['confirmed_free', 'not_applicable', 'paid', 'unknown'].includes(model.freeStatus)
              ? model.freeStatus : 'unknown',
            quotaStatus: ['available', 'exhausted', 'unknown', null].includes(model.quotaStatus)
              ? model.quotaStatus : 'unknown',
            inferenceVerified: null,
            lastInferenceOutcome: null,
            cooldownUntil: null,
            latencyEwmaMs: null,
            maxContextTokens: Number.isSafeInteger(model.maxContextTokens) && model.maxContextTokens > 0
              ? model.maxContextTokens : null,
            costPerMillionTokens: Number.isFinite(model.costPerMillionTokens) &&
              model.costPerMillionTokens >= 0 ? model.costPerMillionTokens : null,
          };
          const previous = entry.models.find((item) =>
            item.id === model.id && item.accountRef === model.accountRef &&
            item.serviceProfileId === model.serviceProfileId);
          if (previous) {
            normalized.inferenceVerified = previous.inferenceVerified;
            normalized.lastInferenceOutcome = previous.lastInferenceOutcome;
            normalized.cooldownUntil = previous.cooldownUntil;
            normalized.latencyEwmaMs = previous.latencyEwmaMs;
          }
          const durable = durableModels.get(modelKey(providerId, model.id, model.accountRef, model.serviceProfileId));
          if (durable) {
            normalized.inferenceVerified = durable.inferenceVerified;
            normalized.lastInferenceOutcome = durable.lastInferenceOutcome;
            normalized.cooldownUntil = durable.cooldownUntil;
            normalized.latencyEwmaMs = durable.latencyEwmaMs;
            if (durable.quotaStatus === 'exhausted' &&
                durable.cooldownUntil && Date.parse(durable.cooldownUntil) <= Date.now()) {
              normalized.quotaStatus = model.quotaStatus === 'available' ? 'available' : 'unknown';
              normalized.inferenceVerified = false;
              normalized.lastInferenceOutcome = null;
              normalized.cooldownUntil = null;
            } else if (durable.quotaStatus !== null) {
              normalized.quotaStatus = durable.quotaStatus;
            }
            if (durable.lastInferenceOutcome === 'auth_expired' &&
                normalized.authStatus === 'connected') {
              normalized.lastInferenceOutcome = null;
              normalized.cooldownUntil = null;
              normalized.inferenceVerified = false;
            }
          }
          const key = `${normalized.id}\0${normalized.accountRef || ''}\0${normalized.serviceProfileId || ''}`;
          if (seen.has(key)) throw new Error('provider model record invalid');
          seen.add(key);
          return normalized;
        });
        entry.checkedAt = new Date().toISOString();
        entry.errorClass = null;
        health.set(providerId, entry.models.length ? 'available' : 'unavailable');
        results.push({ providerId, status: health.get(providerId), models: entry.models.length });
      } catch (error) {
        entry.models = [];
        entry.checkedAt = new Date().toISOString();
        entry.errorClass = classifyProviderError(error);
        health.set(providerId, 'unavailable');
        addHistory({ providerId, modelId: null, outcome: entry.errorClass });
        results.push({ providerId, status: 'unavailable', errorClass: entry.errorClass });
      }
    }
    persist();
    return results;
  }
  function candidates(requiredCapabilities = [], constraints = {}) {
    if (!Array.isArray(requiredCapabilities) || requiredCapabilities.some((cap) => typeof cap !== 'string')) {
      throw new TypeError('requiredCapabilities must be strings');
    }
    if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints) ||
        (constraints.contextTokens !== undefined &&
         (!Number.isSafeInteger(constraints.contextTokens) || constraints.contextTokens < 0))) {
      throw new TypeError('candidate constraints are invalid');
    }
    const required = new Set(requiredCapabilities);
    const result = [];
    for (const [providerId, entry] of providers) {
      if (health.get(providerId) !== 'available') continue;
      for (const model of entry.models) {
        const supported = new Set(model.capabilities);
        if (constraints.contextTokens && model.maxContextTokens !== null &&
            constraints.contextTokens > model.maxContextTokens) continue;
        if (Array.from(required).every((capability) => supported.has(capability))) {
          if ((model.accountRef !== undefined || model.serviceProfileId !== undefined) &&
              (!model.accountRef || !model.serviceProfileId || model.accountStatus !== 'connected')) continue;
          if (model.quotaStatus === 'exhausted' || model.authStatus === 'expired' ||
              model.authStatus === 'disconnected' ||
              model.lastInferenceOutcome === 'auth_expired' ||
              model.cooldownUntil && Date.parse(model.cooldownUntil) > Date.now()) continue;
          result.push({
              providerId, modelId: model.id, capabilities: model.capabilities.slice(),
              priority: model.priority === undefined ? entry.priority : model.priority,
              endpointAvailable: model.endpointAvailable,
              inferenceVerified: model.inferenceVerified,
              freeStatus: model.freeStatus,
              authStatus: model.authStatus,
              latencyEwmaMs: model.latencyEwmaMs,
              maxContextTokens: model.maxContextTokens,
              costPerMillionTokens: model.costPerMillionTokens,
              ...(model.accountRef === undefined ? {} : {
                accountRef: model.accountRef,
                serviceProfileId: model.serviceProfileId,
              }),
            });
        }
      }
    }
    return result.sort((a, b) =>
      Number(b.inferenceVerified === true) - Number(a.inferenceVerified === true) ||
      (a.latencyEwmaMs === null ? Infinity : a.latencyEwmaMs) -
        (b.latencyEwmaMs === null ? Infinity : b.latencyEwmaMs) ||
      a.priority - b.priority ||
      (a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0) ||
      (a.modelId < b.modelId ? -1 : a.modelId > b.modelId ? 1 : 0));
  }
  function recordExecution(input) {
    if (!input || typeof input !== 'object' || typeof input.providerId !== 'string' ||
        typeof input.modelId !== 'string' || typeof input.outcome !== 'string') {
      throw new TypeError('execution record is invalid');
    }
    const entry = providers.get(input.providerId);
    if (!entry || !entry.models.some((model) => model.id === input.modelId &&
        (input.accountRef === undefined || model.accountRef === input.accountRef) &&
        (input.serviceProfileId === undefined || model.serviceProfileId === input.serviceProfileId))) {
      throw new Error('execution record refers to an undiscovered provider model');
    }
    const outcome = input.outcome === 'succeeded' ? 'succeeded' : input.outcome;
    entry.runtimeAvailable = outcome === 'succeeded';
    entry.inferenceVerified = outcome === 'succeeded';
    entry.lastRuntimeOutcome = outcome;
    if (outcome !== 'succeeded' && !ERROR_CLASSES.includes(outcome)) throw new TypeError('execution outcome is invalid');
    if (outcome === 'succeeded') {
      entry.errorClass = null;
      health.set(input.providerId, 'available');
    } else {
      entry.errorClass = outcome;
      if (outcome === 'unavailable') health.set(input.providerId, 'unavailable');
    }
    const modelEntry = entry.models.find((model) => model.id === input.modelId &&
      (input.accountRef === undefined || model.accountRef === input.accountRef) &&
      (input.serviceProfileId === undefined || model.serviceProfileId === input.serviceProfileId));
    if (modelEntry) {
      modelEntry.inferenceVerified = outcome === 'succeeded';
      modelEntry.lastInferenceOutcome = outcome;
      if (outcome === 'quota_exhausted') modelEntry.quotaStatus = 'exhausted';
      else if (outcome === 'auth_expired') modelEntry.authStatus = 'expired';
      else if (outcome === 'succeeded') modelEntry.quotaStatus = null;
      modelEntry.cooldownUntil = outcome === 'succeeded'
        ? null : new Date(Date.now() + (COOLDOWN_MS[outcome] || COOLDOWN_MS.provider_error)).toISOString();
      if (Number.isFinite(input.durationMs) && input.durationMs >= 0) {
        modelEntry.latencyEwmaMs = modelEntry.latencyEwmaMs === null
          ? input.durationMs : modelEntry.latencyEwmaMs * 0.7 + input.durationMs * 0.3;
      }
      durableModels.set(modelKey(
        input.providerId, input.modelId, modelEntry.accountRef, modelEntry.serviceProfileId,
      ), {
        providerId: input.providerId,
        modelId: input.modelId,
        accountRef: modelEntry.accountRef || null,
        serviceProfileId: modelEntry.serviceProfileId || null,
        inferenceVerified: modelEntry.inferenceVerified,
        lastInferenceOutcome: modelEntry.lastInferenceOutcome,
        cooldownUntil: modelEntry.cooldownUntil,
        latencyEwmaMs: modelEntry.latencyEwmaMs,
        quotaStatus: modelEntry.quotaStatus,
      });
    }
    const record = {
      providerId: input.providerId,
      modelId: input.modelId,
      ...(input.accountRef === undefined ? {} : { accountRef: input.accountRef }),
      ...(input.serviceProfileId === undefined ? {} : { serviceProfileId: input.serviceProfileId }),
      ...(typeof input.backendJobId === 'string' ? { backendJobId: input.backendJobId } : {}),
      ...(typeof input.backendJobStatus === 'string' ? { backendJobStatus: input.backendJobStatus } : {}),
      outcome,
      complexity: input.task ? complexity(input.task) : undefined,
    };
    let inferenceResult = null;
    if (inferenceResultStore && typeof input.attemptId === 'string') {
      inferenceResult = inferenceResultStore.record({
        attemptId: input.attemptId,
        taskId: input.task && input.task.taskId || null,
        sessionId: input.sessionId || input.task && input.task.sessionId || null,
        providerId: input.providerId,
        modelId: input.modelId,
        accountRef: input.accountRef || null,
        endpointUrl: input.endpointUrl || null,
        requestTimestamp: input.requestTimestamp || null,
        latencyMs: input.durationMs,
        httpStatus: input.httpStatus,
        backendJobId: input.backendJobId,
        backendJobStatus: input.backendJobStatus,
        responseText: input.responseText,
        finishReason: input.finishReason,
        inputTokenUsage: input.inputTokenUsage,
        outputTokenUsage: input.outputTokenUsage,
        errorCode: input.errorCode || (outcome === 'succeeded' ? null : outcome),
        errorDetails: input.errorDetails,
        executionStatus: outcome === 'succeeded' ? 'SUCCEEDED' :
          ['timeout', 'unavailable', 'rate_limited', 'quota_exhausted', 'auth_expired'].includes(outcome)
            ? 'RETRY_WAIT' : 'FAILED',
      });
      record.responseRef = inferenceResult ? inferenceResult.attemptId : null;
      record.responseHash = inferenceResult ? inferenceResult.responseHash : null;
    }
    addHistory(record);
    persist();
    return { ...record };
  }
  async function run(task, prompt, requiredCapabilities = [], requestContext = {}) {
    if (!task || typeof task !== 'object') throw new TypeError('task is required');
    if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('prompt is required');
    if (!requestContext || typeof requestContext !== 'object' || Array.isArray(requestContext)) {
      throw new TypeError('inference request context is invalid');
    }
    const available = candidates(requiredCapabilities).slice(0, maxAttempts);
    const required = new Set(requiredCapabilities);
    const errors = [];
    for (const candidate of available) {
      const entry = providers.get(candidate.providerId);
      const model = entry.models.find((item) => item.id === candidate.modelId);
      const attemptId = `${typeof task.taskId === 'string' ? task.taskId : 'inference'}:${crypto.randomUUID()}`;
      const requestTimestamp = new Date().toISOString();
      const startedAt = Date.now();
      const controller = new AbortController();
      let timer;
      try {
        const executionPromise = Promise.resolve().then(() => entry.adapter.execute(model, prompt, {
          signal: controller.signal, task, requiredCapabilities: Array.from(required),
          attemptId,
          sessionId: typeof requestContext.sessionId === 'string' ? requestContext.sessionId : null,
          accountRef: candidate.accountRef || null,
          serviceProfileId: candidate.serviceProfileId || null,
          routingPolicy: requestContext.routingPolicy || null,
        }));
        let abortRequested = false;
        let abortOutcome = null;
        let resolveAbortOutcome = null;
        const executionOutcome = executionPromise.then(
          (result) => {
            const outcome = { result };
            if (abortRequested) {
              abortOutcome = outcome;
              if (resolveAbortOutcome) resolveAbortOutcome(outcome);
            }
            return outcome;
          },
          (error) => {
            const outcome = { error };
            if (abortRequested) {
              abortOutcome = outcome;
              if (resolveAbortOutcome) resolveAbortOutcome(outcome);
              return new Promise(() => {});
            }
            return outcome;
          },
        );
        const timedOut = new Promise((resolve, reject) => {
          timer = setTimeout(async () => {
            abortRequested = true;
            controller.abort(Object.assign(new Error('provider execution timed out'), {
              code: 'provider.timeout',
            }));
            let graceTimer;
            const cleanup = await Promise.race([
              new Promise((resolve) => {
                resolveAbortOutcome = resolve;
                if (abortOutcome) resolve(abortOutcome);
              }),
              new Promise((resolve) => {
                graceTimer = setTimeout(() => resolve(null), abortGraceMs);
              }),
            ]);
            if (graceTimer) clearTimeout(graceTimer);
            if (cleanup && cleanup.error) {
              const details = cleanup.error.details || {};
              if (cleanup.error.code === 'provider.uncertain_submission' ||
                  details.backendCancellationConfirmed === true ||
                  details.terminalObserved === true) {
                reject(cleanup.error);
              } else {
                reject(Object.assign(new Error(
                  'Provider aborted without authoritative evidence that the remote operation stopped',
                ), {
                  code: 'provider.uncertain_submission',
                  details: {
                    requestOutcome: 'unknown',
                    taskId: typeof task.taskId === 'string' ? task.taskId : null,
                    attemptId,
                    providerId: candidate.providerId,
                    modelId: candidate.modelId,
                    underlyingErrorCode: cleanup.error.code || null,
                  },
                }));
              }
            } else if (cleanup && cleanup.result) resolve(cleanup.result);
            else reject(Object.assign(new Error(
              'Provider execution did not confirm its terminal outcome after abort; automatic failover is unsafe',
            ), {
              code: 'provider.uncertain_submission',
              details: {
                requestOutcome: 'unknown',
                taskId: typeof task.taskId === 'string' ? task.taskId : null,
                attemptId,
                providerId: candidate.providerId,
                modelId: candidate.modelId,
              },
            }));
          }, providerTimeouts[candidate.providerId] || timeoutMs);
        });
        const execution = await Promise.race([executionOutcome, timedOut]);
        if (execution && execution.error) throw execution.error;
        const result = execution && execution.result;
        if (!result || typeof result !== 'object' || typeof result.content !== 'string' ||
            !result.content.trim()) {
          throw Object.assign(new Error('provider returned invalid result'), { code: 'provider.invalid_response' });
        }
        const recorded = recordExecution({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          ...(candidate.accountRef ? {
            accountRef: candidate.accountRef,
            serviceProfileId: candidate.serviceProfileId,
          } : {}),
          outcome: 'succeeded',
          task, attemptId,
          sessionId: requestContext.sessionId,
          requestTimestamp,
          durationMs: Date.now() - startedAt,
          endpointUrl: result.endpointUrl,
          httpStatus: result.httpStatus,
          backendJobId: result.backendJobId || result.jobId,
          backendJobStatus: result.backendJobStatus || result.jobStatus,
          responseText: result.content,
          finishReason: result.finishReason,
          inputTokenUsage: result.inputTokenUsage,
          outputTokenUsage: result.outputTokenUsage,
        });
        return {
          status: 'SUCCEEDED',
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          complexity: complexity(task),
          content: result.content,
          attempted: errors.length + 1,
          attemptId,
          sessionId: typeof requestContext.sessionId === 'string' ? requestContext.sessionId : null,
          accountRef: candidate.accountRef || null,
          responseRef: recorded.responseRef || null,
          responseHash: recorded.responseHash || null,
          backendJobId: recorded.backendJobId || result.backendJobId || result.jobId || null,
          backendJobStatus: recorded.backendJobStatus || result.backendJobStatus || result.jobStatus || null,
          usage: {
            inputTokens: Number.isFinite(result.inputTokenUsage) ? result.inputTokenUsage : null,
            outputTokens: Number.isFinite(result.outputTokenUsage) ? result.outputTokenUsage : null,
          },
        };
      } catch (error) {
        const errorClass = classifyProviderError(error);
        errors.push({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          errorClass,
          ...(Number.isInteger(error && error.status) ? { protocolStatus: error.status } : {}),
          ...(error && typeof error.code === 'string' ? { code: error.code } : {}),
          ...(error && typeof error.message === 'string' ? { message: error.message.slice(0, 2048) } : {}),
          ...(error && error.details ? { details: JSON.parse(JSON.stringify(error.details)) } : {}),
        });
        recordExecution({
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          ...(candidate.accountRef ? {
            accountRef: candidate.accountRef,
            serviceProfileId: candidate.serviceProfileId,
          } : {}),
          outcome: errorClass,
          task,
          attemptId,
          sessionId: requestContext.sessionId,
          requestTimestamp,
          durationMs: Date.now() - startedAt,
          httpStatus: Number.isInteger(error && error.status) ? error.status : null,
          backendJobId: error && error.details && error.details.jobId || null,
          backendJobStatus: error && error.details && error.details.status || null,
          errorCode: error && typeof error.code === 'string' ? error.code : errorClass,
          errorDetails: error && typeof error.message === 'string'
            ? JSON.stringify({ message: error.message, details: error.details || null }) : errorClass,
        });
        if (error && error.code === 'provider.uncertain_submission') {
          throw Object.assign(new Error(error.message || 'Provider submission outcome is uncertain'), {
            code: 'provider.uncertain_submission',
            details: {
              ...(error.details || {}),
              taskId: typeof task.taskId === 'string' ? task.taskId : null,
              attemptId,
              providerId: candidate.providerId,
              modelId: candidate.modelId,
            },
          });
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    const retryable = new Set(['quota_exhausted', 'rate_limited', 'timeout', 'unavailable']);
    const retryWait = available.length === 0 || (errors.length > 0 &&
      errors.every((item) => retryable.has(item.errorClass)));
    return {
      status: retryWait ? 'RETRY_WAIT' : 'FAILED',
      errorClass: errors.length ? errors[errors.length - 1].errorClass : 'unavailable',
      errors: errors.map((item) => ({ ...item,
        ...(item.details ? { details: item.details } : {}),
      })),
      attempted: errors.length,
      checkpointRequired: retryWait,
    };
  }
  return Object.freeze({
    register,
    discover,
    candidates,
    recordExecution,
    run,
    status() {
      return Array.from(providers, ([providerId, entry]) => ({
        providerId, health: health.get(providerId), modelCount: entry.models.length,
        checkedAt: entry.checkedAt, lastErrorClass: entry.errorClass,
        capabilityCompatibleModelCount: entry.models.filter((model) =>
          model.capabilities.includes('completion')).length,
        runtimeAvailable: entry.runtimeAvailable,
         inferenceVerified: entry.inferenceVerified,
         lastRuntimeOutcome: entry.lastRuntimeOutcome,
         models: entry.models.map((model) => ({
           id: model.id,
           endpointAvailable: model.endpointAvailable,
           authRequired: model.authRequired,
           authStatus: model.authStatus,
           freeStatus: model.freeStatus,
           quotaStatus: model.quotaStatus,
           inferenceVerified: model.inferenceVerified,
           lastInferenceOutcome: model.lastInferenceOutcome,
           cooldownUntil: model.cooldownUntil,
           latencyEwmaMs: model.latencyEwmaMs,
           maxContextTokens: model.maxContextTokens,
           costPerMillionTokens: model.costPerMillionTokens,
           ...(model.accountRef ? {
             accountRef: model.accountRef,
             serviceProfileId: model.serviceProfileId,
           } : {}),
         })),
        ...(typeof entry.adapter.routingStatus === 'function'
          ? entry.adapter.routingStatus() : {
            configured: true,
            discoveredModelCount: entry.models.length,
            authenticated: null,
            authMetadataAvailable: false,
          }),
      }));
    },
    history() { return history.map((entry) => ({ ...entry })); },
  });
}

module.exports = { createProviderRouter, classifyProviderError, complexity, ERROR_CLASSES, HISTORY_LIMIT };
