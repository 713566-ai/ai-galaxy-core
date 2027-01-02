'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRunPodProvider, normalizeContent, MAX_RESPONSE_BYTES } = require('../agents/engineering/runpodProvider');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { resolveModelRoute, RUNPOD_PROVIDER_ID } = require('../agents/engineering/engineeringRuntimeFactory');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');

function response(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return raw; },
  };
}

async function main() {
  assert.equal(normalizeContent({ output: 'plain output' }), 'plain output');
  assert.equal(normalizeContent({ output: { response: 'response output' } }), 'response output');
  assert.equal(normalizeContent({ output: { choices: [{ message: { content: 'chat output' } }] } }), 'chat output');
  assert.equal(normalizeContent({ choices: [{ text: 'completion output' }] }), 'completion output');
  assert.equal(normalizeContent({ output: { status: 'empty' } }), null);
  assert.equal(normalizeContent({ output: [{ text: 'array output' }] }), 'array output');

  const calls = [];
  const provider = createRunPodProvider({
    endpointId: 'endpoint_123',
    apiKey: 'test-secret',
    modelId: 'galaxy-model',
    timeoutMs: 1000,
    pollIntervalMs: 50,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/run')) return response({ id: 'job-1', status: 'IN_QUEUE' });
      if (url.endsWith('/status/job-1')) {
        return response({ id: 'job-1', status: 'COMPLETED', output: { response: 'GPU inference result' } });
      }
      throw new Error(`unexpected RunPod URL: ${url}`);
    },
  });
  const models = await provider.discover();
  assert.deepEqual(models.map((model) => model.id), ['galaxy-model']);
  assert.equal(models[0].inferenceVerified, null, 'discovery is not inference evidence');
  const resultStorePath = path.join(os.tmpdir(), `runpod-provider-results-${process.pid}-${Date.now()}.json`);
  const resultStore = createInferenceResultStore(resultStorePath);
  const router = createProviderRouter({ inferenceResultStore: resultStore });
  router.register(provider, 10);
  await router.discover();
  const result = await router.run({ taskId: 'runpod-test', title: 'test inference' }, 'bounded test prompt', ['completion']);
  assert.equal(result.status, 'SUCCEEDED');
  assert.equal(result.providerId, 'runpod');
  assert.equal(result.content, 'GPU inference result');
  assert.equal(router.status()[0].models[0].inferenceVerified, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.runpod.ai/v2/endpoint_123/run');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-secret');
  assert.equal(calls[1].url, 'https://api.runpod.ai/v2/endpoint_123/status/job-1');
  assert.equal(calls[1].init.method, 'GET');
  assert.equal(router.history().at(-1).backendJobId, 'job-1');
  assert.equal(router.history().at(-1).backendJobStatus, 'COMPLETED');
  assert.equal(resultStore.get(result.attemptId).backendJobId, 'job-1');
  assert.equal(resultStore.get(result.attemptId).backendJobStatus, 'COMPLETED');
  const route = resolveModelRoute({ taskId: 'route-test', workflowState: {} }, [
    { providerId: 'runpod', modelId: 'galaxy-model', priority: 50, inferenceVerified: true },
  ]);
  assert.equal(RUNPOD_PROVIDER_ID, 'runpod');
  assert.equal(route.providerId, 'runpod', 'configured RunPod is a default fallback when the GPT primary is unavailable');

  assert.equal(JSON.parse(calls[0].init.body).input.prompt, 'bounded test prompt');

  let timeoutCancelConfirmed = false;
  const timeoutProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    timeoutMs: 180, pollIntervalMs: 50, cancelTimeoutMs: 500,
    fetch: async (url, init) => {
      if (url.endsWith('/run')) return response({ id: 'slow-job', status: 'IN_QUEUE' });
      if (url.endsWith('/status/slow-job')) {
        return response({ id: 'slow-job', status: 'IN_PROGRESS' });
      }
      if (url.endsWith('/cancel/slow-job')) {
        timeoutCancelConfirmed = init.method === 'POST';
        return response({ id: 'slow-job', status: 'CANCELLED' });
      }
      throw new Error(`unexpected timeout-test URL: ${url}`);
    },
  });
  await assert.rejects(
    () => timeoutProvider.execute({ id: 'm' }, 'slow prompt'),
    (error) => error && error.code === 'provider.timeout' &&
      error.details.jobId === 'slow-job' &&
      error.details.backendCancellationConfirmed === true,
  );
  assert.equal(timeoutCancelConfirmed, true, 'timed-out RunPod jobs must receive a backend cancellation request');

  let transientStatusReads = 0;
  const transientStatusProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm', pollIntervalMs: 50,
    fetch: async (url) => {
      if (url.endsWith('/run')) return response({ id: 'transient-job', status: 'IN_QUEUE' });
      transientStatusReads += 1;
      if (transientStatusReads === 1) return response({ error: 'temporary gateway failure' }, 503);
      return response({ id: 'transient-job', status: 'COMPLETED', output: { response: 'recovered after transient read failure' } });
    },
  });
  const transientStatusResult = await transientStatusProvider.execute({ id: 'm' }, 'prompt');
  assert.equal(transientStatusResult.content, 'recovered after transient read failure');
  assert.equal(transientStatusReads, 2,
    'transient status failures retry the same job rather than resubmitting inference');

  const mismatchedStatusProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm', pollIntervalMs: 50,
    fetch: async (url) => url.endsWith('/run')
      ? response({ id: 'expected-job', status: 'IN_QUEUE' })
      : response({ id: 'different-job', status: 'COMPLETED', output: { response: 'must not be accepted' } }),
  });
  await assert.rejects(
    () => mismatchedStatusProvider.execute({ id: 'm' }, 'prompt'),
    (error) => error && error.code === 'provider.invalid_response' &&
      error.details.jobId === 'expected-job',
    'status results must be bound to the exact submitted job ID',
  );

  let mismatchedCancellationWasRejected = false;
  const mismatchedCancellationProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    timeoutMs: 180, pollIntervalMs: 50, cancelTimeoutMs: 500,
    fetch: async (url) => {
      if (url.endsWith('/run')) return response({ id: 'cancel-expected', status: 'IN_QUEUE' });
      if (url.endsWith('/status/cancel-expected')) {
        return response({ id: 'cancel-expected', status: 'IN_PROGRESS' });
      }
      if (url.endsWith('/cancel/cancel-expected')) {
        mismatchedCancellationWasRejected = true;
        return response({ id: 'other-job', status: 'CANCELLED' });
      }
      throw new Error(`unexpected mismatched-cancel URL: ${url}`);
    },
  });
  await assert.rejects(
    () => mismatchedCancellationProvider.execute({ id: 'm' }, 'prompt'),
    (error) => error && error.code === 'provider.timeout' &&
      error.details.backendCancellationConfirmed === false,
  );
  assert.equal(mismatchedCancellationWasRejected, true,
    'a cancellation response for a different job must never be trusted');

  const failedJobProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    pollIntervalMs: 50,
    fetch: async (url) => url.endsWith('/run')
      ? response({ id: 'failed-job', status: 'IN_QUEUE' })
      : response({ id: 'failed-job', status: 'FAILED', error: 'worker failed' }),
  });
  await assert.rejects(
    () => failedJobProvider.execute({ id: 'm' }, 'failing prompt'),
    (error) => error && error.code === 'provider.provider_error' &&
      error.details.jobId === 'failed-job',
  );

  const invalidJobIdProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    fetch: async () => response({ id: '../escape', status: 'IN_QUEUE' }),
  });
  await assert.rejects(
    () => invalidJobIdProvider.execute({ id: 'm' }, 'prompt'),
    (error) => error && error.code === 'provider.invalid_response',
  );

  let oversizedBodyCancelled = false;
  const oversized = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    fetch: async () => ({
      ok: true,
      status: 200,
      body: {
        getReader() {
          let read = false;
          return {
            async read() {
              if (read) return { done: true };
              read = true;
              return { done: false, value: Buffer.alloc(MAX_RESPONSE_BYTES + 1) };
            },
            async cancel() { oversizedBodyCancelled = true; },
            releaseLock() {},
          };
        },
      },
      async text() { throw new Error('streaming response must not fall back to text()'); },
    }),
  });
  await assert.rejects(
    () => oversized.execute({ id: 'm' }, 'prompt'),
    (error) => error && error.code === 'provider.response_too_large',
  );
  assert.equal(oversizedBodyCancelled, true, 'oversized response stream must be cancelled');

  let routerTimeoutCancellationConfirmed = false;
  const routerTimeoutProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    timeoutMs: 1000, pollIntervalMs: 50, cancelTimeoutMs: 500,
    fetch: async (url) => {
      if (url.endsWith('/run')) return response({ id: 'router-timeout-job', status: 'IN_QUEUE' });
      if (url.endsWith('/status/router-timeout-job')) {
        return response({ id: 'router-timeout-job', status: 'IN_PROGRESS' });
      }
      if (url.endsWith('/cancel/router-timeout-job')) {
        routerTimeoutCancellationConfirmed = true;
        return response({ id: 'router-timeout-job', status: 'CANCELLED' });
      }
      throw new Error(`unexpected router-timeout URL: ${url}`);
    },
  });
  const routerTimeout = createProviderRouter({
    timeoutMs: 60000, providerTimeouts: { runpod: 150 }, abortGraceMs: 1000,
  });
  routerTimeout.register(routerTimeoutProvider);
  await routerTimeout.discover();
  const routerTimeoutResult = await routerTimeout.run(
    { title: 'outer timeout cancellation' }, 'prompt', ['completion'],
  );
  assert.equal(routerTimeoutResult.status, 'RETRY_WAIT');
  assert.equal(routerTimeoutResult.errors[0].errorClass, 'timeout');
  assert.equal(routerTimeoutResult.errors[0].details.jobId, 'router-timeout-job');
  assert.equal(routerTimeoutResult.errors[0].details.backendCancellationConfirmed, true);
  assert.equal(routerTimeoutCancellationConfirmed, true,
    'Provider Router must await adapter abort cleanup before recording timeout');

  let fallbackProviderCalls = 0;
  const uncertainSubmissionProvider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'uncertain-model',
    fetch: async (url) => {
      if (url.endsWith('/run')) throw new TypeError('socket closed after request dispatch');
      throw new Error(`unexpected uncertain-submission URL: ${url}`);
    },
  });
  const fallbackProvider = {
    id: 'fallback',
    async discover() {
      return [{ id: 'fallback-model', capabilities: ['completion'], endpointAvailable: true }];
    },
    async execute() {
      fallbackProviderCalls += 1;
      return { content: 'must not execute after ambiguous submission' };
    },
  };
  const uncertainRouter = createProviderRouter({ maxAttempts: 3 });
  uncertainRouter.register(uncertainSubmissionProvider, 1);
  uncertainRouter.register(fallbackProvider, 2);
  await uncertainRouter.discover();
  await assert.rejects(
    () => uncertainRouter.run({ taskId: 'uncertain-task', title: 'ambiguous submit' }, 'prompt', ['completion']),
    (error) => error && error.code === 'provider.uncertain_submission' &&
      error.details.taskId === 'uncertain-task' &&
      error.details.providerId === 'runpod',
    'an ambiguous RunPod submission must surface as an uncertain attempt',
  );
  assert.equal(fallbackProviderCalls, 0,
    'provider failover must not duplicate an inference whose submission outcome is unknown');
  assert.equal(uncertainRouter.history().at(-1).outcome, 'uncertain_submission');

  let timedOutFallbackCalls = 0;
  const hungProvider = {
    id: 'hung-provider',
    async discover() {
      return [{ id: 'hung-model', capabilities: ['completion'], endpointAvailable: true }];
    },
    async execute() {
      return new Promise(() => {});
    },
  };
  const timedOutFallback = {
    id: 'timed-out-fallback',
    async discover() {
      return [{ id: 'fallback-model', capabilities: ['completion'], endpointAvailable: true }];
    },
    async execute() {
      timedOutFallbackCalls += 1;
      return { content: 'must not run after unresolved abort' };
    },
  };
  const timedOutRouter = createProviderRouter({
    providerTimeouts: { 'hung-provider': 100 },
    abortGraceMs: 50,
    maxAttempts: 3,
  });
  timedOutRouter.register(hungProvider, 1);
  timedOutRouter.register(timedOutFallback, 2);
  await timedOutRouter.discover();
  await assert.rejects(
    () => timedOutRouter.run({ taskId: 'hung-task', title: 'unresolved timeout' }, 'prompt', ['completion']),
    (error) => error && error.code === 'provider.uncertain_submission',
    'an adapter that does not settle after abort must be treated as uncertain',
  );
  assert.equal(timedOutFallbackCalls, 0,
    'an unconfirmed timeout must not trigger duplicate provider failover');

  let abortErrorFallbackCalls = 0;
  const abortErrorProvider = {
    id: 'abort-error-provider',
    async discover() {
      return [{ id: 'abort-error-model', capabilities: ['completion'], endpointAvailable: true }];
    },
    async execute(_model, _prompt, context) {
      return new Promise((resolve, reject) => {
        context.signal.addEventListener('abort', () => {
          const error = new Error('remote request aborted locally');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      });
    },
  };
  const abortErrorFallback = {
    id: 'abort-error-fallback',
    async discover() {
      return [{ id: 'abort-error-fallback-model', capabilities: ['completion'], endpointAvailable: true }];
    },
    async execute() {
      abortErrorFallbackCalls += 1;
      return { content: 'must not execute after unconfirmed abort' };
    },
  };
  const abortErrorRouter = createProviderRouter({
    providerTimeouts: { 'abort-error-provider': 100 },
    abortGraceMs: 500,
    maxAttempts: 3,
  });
  abortErrorRouter.register(abortErrorProvider, 1);
  abortErrorRouter.register(abortErrorFallback, 2);
  await abortErrorRouter.discover();
  await assert.rejects(
    () => abortErrorRouter.run({ taskId: 'abort-error-task', title: 'abort without terminal proof' }, 'prompt', ['completion']),
    (error) => error && error.code === 'provider.uncertain_submission',
    'an abort error without backend cancellation evidence must remain uncertain',
  );
  assert.equal(abortErrorFallbackCalls, 0,
    'a local AbortError is not proof that the remote inference stopped');

  const rateLimited = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'secret', modelId: 'm',
    fetch: async () => response({ error: 'rate limited' }, 429),
  });
  const failedRouter = createProviderRouter();
  failedRouter.register(rateLimited);
  await failedRouter.discover();
  const failed = await failedRouter.run({ title: 'rate limit' }, 'prompt', ['completion']);
  assert.equal(failed.status, 'RETRY_WAIT');
  assert.equal(failed.errorClass, 'rate_limited');

  assert.throws(() => createRunPodProvider({
    endpointId: '../bad', apiKey: 'secret', modelId: 'm',
  }), /endpointId format/);
  assert.throws(() => createRunPodProvider({
    endpointId: 'valid', apiKey: 'secret', modelId: 'm', timeoutMs: 10,
  }), /timeoutMs/);
  fs.rmSync(resultStorePath, { force: true });
  console.log('RunPod provider: ok (mocked HTTP; no paid endpoint invoked)');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
