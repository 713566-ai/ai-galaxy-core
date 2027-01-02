'use strict';

const assert = require('node:assert/strict');
const { createRunPodProvider, normalizeContent, registerRunPodProvider } = require('../agents/engineering/runpodProvider');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { resolveModelRoute, RUNPOD_PROVIDER_ID } = require('../agents/engineering/engineeringRuntimeFactory');

function response(body, status = 200) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, async text() { return raw; } };
}

async function main() {
  assert.equal(normalizeContent({ output: 'plain output' }), 'plain output');
  assert.equal(normalizeContent({ output: { response: 'response output' } }), 'response output');
  assert.equal(normalizeContent({ output: { choices: [{ message: { content: 'chat output' } }] } }), 'chat output');
  assert.equal(normalizeContent({ choices: [{ text: 'completion output' }] }), 'completion output');
  assert.equal(normalizeContent({ output: { status: 'empty' } }), null);

  const calls = [];
  const provider = createRunPodProvider({
    endpointId: 'endpoint_123', apiKey: 'test-secret', modelId: 'galaxy-model',
    timeoutMs: 1000,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return response({ id: 'job-1', status: 'COMPLETED', output: { response: 'GPU inference result' } });
    },
  });
  const models = await provider.discover();
  assert.deepEqual(models.map((model) => model.id), ['galaxy-model']);
  assert.equal(models[0].inferenceVerified, null);
  const router = createProviderRouter();
  router.register(provider, 10);
  await router.discover();
  const result = await router.run({ taskId: 'runpod-test', title: 'test inference' }, 'bounded test prompt', ['completion']);
  assert.equal(result.status, 'SUCCEEDED');
  assert.equal(result.providerId, 'runpod');
  assert.equal(result.content, 'GPU inference result');
  assert.equal(router.status()[0].models[0].inferenceVerified, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.runpod.ai/v2/endpoint_123/runsync');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-secret');
  assert.equal(JSON.parse(calls[0].init.body).input.prompt, 'bounded test prompt');

  const route = resolveModelRoute({ taskId: 'route-test', workflowState: {} }, [
    { providerId: 'runpod', modelId: 'galaxy-model', priority: 50, inferenceVerified: true },
  ]);
  assert.equal(RUNPOD_PROVIDER_ID, 'runpod');
  assert.equal(route.providerId, 'runpod');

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

  assert.throws(() => createRunPodProvider({ endpointId: '../bad', apiKey: 'secret', modelId: 'm' }), /endpointId format/);
  const registrationRouter = createProviderRouter();
  assert.equal(registerRunPodProvider(registrationRouter, {}), null, 'RunPod stays disabled without explicit configuration');
  assert.throws(() => registerRunPodProvider(registrationRouter, {
    apiKey: 'secret', endpointId: 'endpoint_123',
  }), /RUNPOD_MODEL_ID/);
  const registered = registerRunPodProvider(registrationRouter, {
    apiKey: 'secret', endpointId: 'endpoint_123', modelId: 'galaxy-model',
    fetch: async () => response({ status: 'COMPLETED', output: 'registered' }),
  });
  assert.equal(registered.id, 'runpod');
  assert.equal(registrationRouter.status()[0].providerId, 'runpod');
  await registrationRouter.discover();
  const registeredCandidates = registrationRouter.candidates(['completion']);
  assert.equal(registeredCandidates.some((candidate) =>
    candidate.providerId === 'runpod' && candidate.modelId === 'galaxy-model'), true);

  assert.throws(() => createRunPodProvider({ endpointId: 'valid', apiKey: 'secret', modelId: 'm', timeoutMs: 10 }), /timeoutMs/);
  console.log('RunPod provider: ok (mocked HTTP; no paid endpoint invoked)');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
