'use strict';

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_MODELS = 64;
const CAPABILITIES = new Set(['text-generation', 'completion', 'tools', 'thinking', 'coding']);
const { createProviderAdapterSurface } = require('./providerAdapterContract');

function validateLoopbackUrl(value) {
  const url = new URL(value || 'http://127.0.0.1:11434');
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) {
    throw new TypeError('Ollama endpoint must be an unauthenticated local loopback HTTP URL');
  }
  return url.origin;
}

function createOllamaProvider(options = {}) {
  const baseUrl = validateLoopbackUrl(options.baseUrl);
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const modelPriorities = options.modelPriorities || {};
  const serviceLifecycle = options.serviceLifecycle || null;
  const defaultOptions = options.defaultOptions === undefined ? {} : options.defaultOptions;
  const disableThinking = options.think === false;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 120000) throw new TypeError('timeoutMs is invalid');
  if (!defaultOptions || typeof defaultOptions !== 'object' || Array.isArray(defaultOptions)) {
    throw new TypeError('defaultOptions must be an object');
  }
  if (!modelPriorities || typeof modelPriorities !== 'object' || Array.isArray(modelPriorities) ||
      Object.entries(modelPriorities).some(([model, priority]) =>
        !model.startsWith('ollama-local/') || !Number.isFinite(priority) || priority < 0 || priority > 10000)) {
    throw new TypeError('Ollama model priority map is invalid');
  }

  async function request(path, init = {}) {
    const controller = new AbortController();
    const upstreamSignal = init.signal;
    const abortUpstream = () => controller.abort(upstreamSignal.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) abortUpstream();
      else upstreamSignal.addEventListener('abort', abortUpstream, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new Error('provider timeout')), timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}${path}`, { ...init, signal: controller.signal });
      const contentLength = Number(response.headers && response.headers.get &&
        response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
        throw Object.assign(new Error('provider response too large'), { code: 'provider.response_too_large' });
      }
      const raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) {
        throw Object.assign(new Error('provider response too large'), { code: 'provider.response_too_large' });
      }
      if (!response.ok) {
        const error = new Error(`Ollama HTTP ${response.status}`);
        error.status = response.status;
        error.code = response.status === 429 ? 'provider.rate_limit' :
          response.status === 408 || response.status === 504 ? 'provider.timeout' : 'provider.http_error';
        throw error;
      }
      try { return JSON.parse(raw); }
      catch (_) { throw Object.assign(new Error('Ollama returned invalid JSON'), { code: 'provider.invalid_response' }); }
    } catch (error) {
      if (controller.signal.aborted || error.name === 'AbortError') {
        throw Object.assign(new Error('Ollama request timed out'), { code: 'provider.timeout' });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (upstreamSignal) upstreamSignal.removeEventListener('abort', abortUpstream);
    }
  }

  async function execute(model, prompt, context = {}) {
    if (serviceLifecycle) {
      const health = await serviceLifecycle.ensureAvailable();
      if (health.health !== 'available') {
        throw Object.assign(new Error('Ollama service is unavailable'), { code: 'provider.unavailable' });
      }
    }
    if (!model || typeof model.id !== 'string') throw new TypeError('discovered Ollama model is required');
    if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt, 'utf8') > 32768) {
      throw new TypeError('prompt must be non-empty and at most 32 KiB');
    }
    const result = await request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model.id,
        stream: false,
        ...(disableThinking ? { think: false } : {}),
        messages: [{ role: 'user', content: prompt }],
        options: { ...defaultOptions, ...(context.options || {}) },
      }),
    });
    const content = result && result.message && result.message.content;
    if (typeof content !== 'string') {
      throw Object.assign(new Error('Ollama response has no message content'), { code: 'provider.invalid_response' });
    }
    return { providerId: 'ollama-local', modelId: model.id, content };
  }
  const adapterSurface = createProviderAdapterSurface({
    providerId: 'ollama-local',
    legacyExecution: execute,
    features: {
      requestSubmission: true,
      responseProcessing: true,
      clientAbort: true,
      backendOperationIdentity: false,
      exactOperationLookup: false,
      exactOperationCancellation: false,
      authoritativeTerminalEvidence: false,
    },
  });
  return Object.freeze({
    id: 'ollama-local',
    async discover() {
      if (serviceLifecycle) {
        const health = await serviceLifecycle.ensureAvailable();
        if (health.health !== 'available') {
          throw Object.assign(new Error('Ollama service is unavailable'), { code: 'provider.unavailable' });
        }
      }
      const tags = await request('/api/tags');
      if (!tags || !Array.isArray(tags.models) || tags.models.length > MAX_MODELS) {
        throw Object.assign(new Error('Ollama model inventory is invalid or too large'), { code: 'provider.invalid_response' });
      }
      const discovered = [];
      for (const item of tags.models) {
        if (!item || typeof item.name !== 'string' || !item.name.trim()) {
          throw Object.assign(new Error('Ollama model entry is invalid'), { code: 'provider.invalid_response' });
        }
        const details = await request('/api/show', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: item.name }),
        });
        const reported = Array.isArray(details.capabilities)
          ? details.capabilities.filter((name) => CAPABILITIES.has(name))
          : ['text-generation'];
        const contextEntry = details.model_info && Object.entries(details.model_info)
          .find(([key, value]) => /(?:^|\.)context_length$/.test(key) &&
            Number.isSafeInteger(value) && value > 0);
        discovered.push({
          id: item.name,
          capabilities: Array.from(new Set(reported)),
          source: 'ollama-api',
          endpointAvailable: true,
          authRequired: false,
          authStatus: 'not_required',
          freeStatus: 'not_applicable',
          quotaStatus: null,
          inferenceVerified: null,
          ...(contextEntry ? { maxContextTokens: contextEntry[1] } : {}),
          ...(Object.prototype.hasOwnProperty.call(modelPriorities, `ollama-local/${item.name}`)
            ? { priority: modelPriorities[`ollama-local/${item.name}`] } : {}),
        });
      }
      return discovered;
    },
    execute,
    ...adapterSurface,
  });
}

module.exports = {
  createOllamaProvider,
  validateLoopbackUrl,
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  MAX_MODELS,
};
