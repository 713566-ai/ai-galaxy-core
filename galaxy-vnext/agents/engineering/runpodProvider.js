'use strict';

const DEFAULT_TIMEOUT_MS = 300000;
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
  const firstOutput = Array.isArray(output) ? output[0] : null;
  const candidates = [
    typeof firstOutput === 'string' ? firstOutput : null,
    firstOutput && typeof firstOutput.response === 'string' ? firstOutput.response : null,
    firstOutput && typeof firstOutput.text === 'string' ? firstOutput.text : null,
    firstOutput && firstOutput.message && typeof firstOutput.message.content === 'string'
      ? firstOutput.message.content : null,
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

function httpError(response) {
  const error = new Error(`RunPod HTTP ${response.status}`);
  error.status = response.status;
  error.code = response.status === 429 ? 'provider.rate_limit' :
    response.status === 401 || response.status === 403 ? 'provider.auth_expired' :
    response.status === 408 || response.status === 504 ? 'provider.timeout' :
    response.status >= 500 ? 'provider.unavailable' : 'provider.http_error';
  return error;
}

async function parseJsonResponse(response, operation) {
  const raw = await readBoundedResponseText(response);
  if (!response.ok) throw httpError(response);
  let payload;
  try { payload = JSON.parse(raw); }
  catch (_) {
    throw Object.assign(new Error(`RunPod ${operation} returned invalid JSON`), {
      code: 'provider.invalid_response',
    });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw Object.assign(new Error(`RunPod ${operation} response must be an object`), {
      code: 'provider.invalid_response',
    });
  }
  return payload;
}

function waitForPoll(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(Object.assign(new Error('RunPod polling was aborted'), { name: 'AbortError' }));
      return;
    }
    let timer;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      reject(Object.assign(new Error('RunPod polling was aborted'), { name: 'AbortError' }));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
  });
}

function createRunPodProvider(options = {}) {
  const endpointId = requiredString(options.endpointId, 'endpointId', 128);
  const apiKey = requiredString(options.apiKey, 'apiKey', 4096);
  const modelId = requiredString(options.modelId, 'modelId', 256);
  if (!/^[A-Za-z0-9_-]+$/.test(endpointId)) throw new TypeError('endpointId format is invalid');
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  const pollIntervalMs = options.pollIntervalMs === undefined ? 1000 : options.pollIntervalMs;
  const cancelTimeoutMs = options.cancelTimeoutMs === undefined ? 3000 : options.cancelTimeoutMs;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600000) {
    throw new TypeError('timeoutMs is invalid');
  }
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 50 || pollIntervalMs > 30000) {
    throw new TypeError('pollIntervalMs is invalid');
  }
  if (!Number.isInteger(cancelTimeoutMs) || cancelTimeoutMs < 100 || cancelTimeoutMs > 10000) {
    throw new TypeError('cancelTimeoutMs is invalid');
  }

  async function cancelBackendJob(jobId) {
    const cancelController = new AbortController();
    const timer = setTimeout(() => cancelController.abort(), cancelTimeoutMs);
    try {
      const response = await fetchImpl(`https://api.runpod.ai/v2/${endpointId}/cancel/${jobId}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}` },
        signal: cancelController.signal,
      });
      if (!response.ok) return false;
      const payload = await parseJsonResponse(response, 'cancel');
      return payload.id === jobId && payload.status === 'CANCELLED';
    } catch (_) {
      return false;
    } finally {
      clearTimeout(timer);
    }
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
    let jobId = null;
    let submissionStarted = false;
    let terminalObserved = false;
    let lastHttpStatus = null;
    try {
      if (controller.signal.aborted) {
        throw Object.assign(new Error('RunPod inference was cancelled before submission'), {
          code: 'provider.cancelled',
        });
      }
      submissionStarted = true;
      const submittedResponse = await fetchImpl(`https://api.runpod.ai/v2/${endpointId}/run`, {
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
      lastHttpStatus = submittedResponse.status;
      let payload = await parseJsonResponse(submittedResponse, 'run');
      if (typeof payload.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(payload.id)) {
        throw Object.assign(new Error('RunPod /run response did not contain a valid job ID'), {
          code: 'provider.invalid_response',
        });
      }
      jobId = payload.id;
      let status = payload.status;
      if (typeof status !== 'string') {
        throw Object.assign(new Error('RunPod /run response did not contain a job status'), {
          code: 'provider.invalid_response',
        });
      }

      while (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
        let pollFailureCount = 0;
        while (true) {
          await waitForPoll(
            pollFailureCount === 0
              ? pollIntervalMs
              : Math.min(5000, pollIntervalMs * (2 ** pollFailureCount)),
            controller.signal,
          );
          try {
            const statusResponse = await fetchImpl(
              `https://api.runpod.ai/v2/${endpointId}/status/${jobId}`,
              {
                method: 'GET',
                headers: { authorization: `Bearer ${apiKey}` },
                signal: controller.signal,
              },
            );
            lastHttpStatus = statusResponse.status;
            payload = await parseJsonResponse(statusResponse, 'status');
            if (payload.id !== jobId) {
              throw Object.assign(new Error('RunPod status response job ID mismatch or missing ID'), {
                code: 'provider.invalid_response',
              });
            }
            if (typeof payload.status !== 'string') {
              throw Object.assign(new Error('RunPod status response did not contain a job status'), {
                code: 'provider.invalid_response',
              });
            }
            status = payload.status;
            break;
          } catch (error) {
            const transient = !controller.signal.aborted && (
              error && (error.status === 429 || error.status >= 500 ||
                error.code === 'provider.unavailable' || error.code === 'provider.rate_limit' ||
                error.name === 'TypeError')
            );
            if (!transient || pollFailureCount >= 3) throw error;
            pollFailureCount += 1;
          }
        }
      }

      if (!['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(status)) {
        throw Object.assign(new Error(`RunPod returned unsupported terminal status: ${status}`), {
          code: 'provider.invalid_response',
        });
      }
      terminalObserved = true;
      if (status === 'FAILED') {
        throw Object.assign(new Error(String(payload.error || 'RunPod inference job failed').slice(0, 2048)), {
          code: 'provider.provider_error',
          details: { jobId, status },
        });
      }
      if (status === 'CANCELLED') {
        throw Object.assign(new Error('RunPod inference job was cancelled'), {
          code: 'provider.cancelled',
          details: { jobId, status },
        });
      }
      if (status === 'TIMED_OUT') {
        throw Object.assign(new Error('RunPod inference job exceeded its execution timeout'), {
          code: 'provider.timeout',
          details: { jobId, status },
        });
      }
      const content = normalizeContent(payload);
      if (!content) {
        throw Object.assign(new Error('RunPod response did not contain recognized text output'), {
          code: 'provider.invalid_response',
          details: { jobId, status },
        });
      }
      return {
        providerId: 'runpod',
        modelId,
        content,
        backendJobId: jobId,
        backendJobStatus: status,
        jobId,
        jobStatus: status,
        endpointUrl: `https://api.runpod.ai/v2/${endpointId}/run`,
        httpStatus: lastHttpStatus,
      };
    } catch (error) {
      if (!jobId && submissionStarted && (
        controller.signal.aborted || error && (
          error.name === 'TypeError' || error.status >= 500 ||
          error.code === 'provider.unavailable'
        )
      )) {
        throw Object.assign(new Error(
          'RunPod submission outcome is unknown; automatic resubmission is unsafe',
        ), {
          code: 'provider.uncertain_submission',
          details: {
            requestOutcome: 'unknown',
            endpointId,
            backendCancellationConfirmed: false,
          },
        });
      }
      if (jobId && !terminalObserved) {
        const cancellationConfirmed = await cancelBackendJob(jobId);
        if (!error.details || typeof error.details !== 'object') error.details = {};
        error.details.jobId = jobId;
        error.details.backendCancellationConfirmed = cancellationConfirmed;
      }
      if (controller.signal.aborted || error && error.name === 'AbortError') {
        const abortReason = upstreamSignal && upstreamSignal.reason;
        const cancelledByCaller = Boolean(upstreamSignal && upstreamSignal.aborted &&
          !(abortReason && abortReason.code === 'provider.timeout'));
        throw Object.assign(new Error(cancelledByCaller
          ? 'RunPod inference was cancelled by the caller'
          : 'RunPod inference timed out'), {
          code: cancelledByCaller ? 'provider.cancelled' : 'provider.timeout',
          details: {
            jobId,
            backendCancellationConfirmed: error && error.details
              ? error.details.backendCancellationConfirmed === true : false,
          },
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
      backendJobIdReturned: true,
      statusPolling: true,
      backendCancellationAttempted: true,
      trustedTerminalEvidence: false,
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
