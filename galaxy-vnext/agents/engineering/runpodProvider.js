'use strict';

const DEFAULT_TIMEOUT_MS = 60000;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_PROMPT_BYTES = 128 * 1024;
const { createProviderAdapterSurface } = require('./providerAdapterContract');

function requiredString(value, name, maxLength = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string of at most ${maxLength} characters`);
  }
  return value.trim();
}

function normalizeContent(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const output = payload.output;
  const candidates = [
    typeof output === 'string' ? output : null,
    output && typeof output.response === 'string' ? output.response : null,
    output && typeof output.text === 'string' ? output.text : null,
    output && output.message && typeof output.message.content === 'string' ? output.message.content : null,
    output && Array.isArray(output.choices) && output.choices[0]
      ? (typeof output.choices[0].text === 'string' ? output.choices[0].text :
        output.choices[0].message && typeof output.choices[0].message.content === 'string'
          ? output.choices[0].message.content : null)
      : null,
    typeof payload.response === 'string' ? payload.response : null,
    typeof payload.text === 'string' ? payload.text : null,
    payload.message && typeof payload.message.content === 'string' ? payload.message.content : null,
    Array.isArray(payload.choices) && payload.choices[0]
      ? (typeof payload.choices[0].text === 'string' ? payload.choices[0].text :
        payload.choices[0].message && typeof payload.choices[0].message.content === 'string'
          ? payload.choices[0].message.content : null)
      : null,
  ];
  return candidates.find((value) => typeof value === 'string' && value.trim()) || null;
}

async function readBoundedResponseText(response) {
  if (!response || !response.body || typeof response.body.getReader !== 'function') {
    const raw = await response.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) {
      throw Object.assign(new Error('RunPod response exceeded the configured limit'), {
        code: 'provider.response_too_large',
      });
    }
    return raw;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      const chunk = Buffer.from(item.value);
      totalBytes += chunk.length;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        try { await reader.cancel(); } catch (_) { /* preserve the size-limit failure */ }
        throw Object.assign(new Error('RunPod response exceeded the configured limit'), {
          code: 'provider.response_too_large',
        });
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } finally {
    if (typeof reader.releaseLock === 'function') reader.releaseLock();
  }
}

function createRunPodProvider(options = {}) {
  const endpointId = requiredString(options.endpointId, 'endpointId', 128);
  const apiKey = requiredString(options.apiKey, 'apiKey', 4096);
  const modelId = requiredString(options.modelId, 'modelId', 256);
  if (!/^[A-Za-z0-9_-]+$/.test(endpointId)) throw new TypeError('endpointId format is invalid');
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600000) {
    throw new TypeError('timeoutMs is invalid');
  }

  async function execute(model, prompt, context = {}) {
    if (!model || model.id !== modelId) throw new TypeError('discovered RunPod model is required');
    if (typeof prompt !== 'string' || !prompt.trim() ||
        Buffer.byteLength(prompt, 'utf8') > MAX_PROMPT_BYTES) {
      throw new TypeError('prompt must be non-empty and at most 128 KiB');
    }
    const controller = new AbortController();
    const upstreamSignal = context.signal;
    const abortUpstream = () => controller.abort(upstreamSignal.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) abortUpstream();
      else upstreamSignal.addEventListener('abort', abortUpstream, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new Error('RunPod request timed out')), timeoutMs);
    try {
      const response = await fetchImpl(`https://api.runpod.ai/v2/${endpointId}/runsync`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          input: {
            prompt,
            model: modelId,
            taskId: context.task && context.task.taskId || null,
            attemptId: context.attemptId || null,
          },
        }),
        signal: controller.signal,
      });
      const raw = await readBoundedResponseText(response);
      if (!response.ok) {
        const error = new Error(`RunPod HTTP ${response.status}`);
        error.status = response.status;
        error.code = response.status === 429 ? 'provider.rate_limit' :
          response.status === 401 || response.status === 403 ? 'provider.auth_expired' :
          response.status === 408 || response.status === 504 ? 'provider.timeout' :
          response.status >= 500 ? 'provider.unavailable' : 'provider.http_error';
        throw error;
      }
      let payload;
      try { payload = JSON.parse(raw); }
      catch (_) {
        throw Object.assign(new Error('RunPod returned invalid JSON'), { code: 'provider.invalid_response' });
      }
      if (payload.status && !['COMPLETED', 'SUCCESS'].includes(payload.status)) {
        const error = new Error('RunPod job did not complete synchronously');
        error.code = ['IN_QUEUE', 'IN_PROGRESS'].includes(payload.status)
          ? 'provider.unavailable' : 'provider.provider_error';
        throw error;
      }
      const content = normalizeContent(payload);
      if (!content) {
        throw Object.assign(new Error('RunPod response did not contain recognized text output'), {
          code: 'provider.invalid_response',
        });
      }
      return {
        providerId: 'runpod',
        modelId,
        content,
        endpointUrl: `https://api.runpod.ai/v2/${endpointId}/runsync`,
        httpStatus: response.status,
      };
    } catch (error) {
      if (controller.signal.aborted || error && error.name === 'AbortError') {
        throw Object.assign(new Error('RunPod request timed out or was cancelled'), {
          code: 'provider.timeout',
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (upstreamSignal) upstreamSignal.removeEventListener('abort', abortUpstream);
    }
  }

  const adapterSurface = createProviderAdapterSurface({
    providerId: 'runpod',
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
    id: 'runpod',
    async discover() {
      return [{
        id: modelId,
        capabilities: ['completion', 'text-generation'],
        source: 'runpod-serverless-config',
        endpointAvailable: true,
        authRequired: true,
        authStatus: 'unknown',
        freeStatus: 'paid',
        quotaStatus: 'unknown',
        inferenceVerified: null,
      }];
    },
    execute,
    ...adapterSurface,
  });
}

module.exports = {
  createRunPodProvider,
  normalizeContent,
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  MAX_PROMPT_BYTES,
};
