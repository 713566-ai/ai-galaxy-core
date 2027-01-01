'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createProviderRouter, classifyProviderError } = require('../agents/engineering/providerRouter');
const { createOllamaProvider } = require('../agents/engineering/ollamaProvider');

function response(body, status = 200, headers = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get(name) { return headers[name.toLowerCase()] || null; } },
    async text() { return raw; },
  };
}

async function main() {
  const router = createProviderRouter({ timeoutMs: 80, maxAttempts: 3 });
  router.register({
    id: 'first',
    async discover() { return [{ id: 'model-low', capabilities: ['text-generation'] }]; },
    async execute() { throw Object.assign(new Error('secret must not be logged'), { code: 'provider.quota_exhausted' }); },
  }, 1);
  router.register({
    id: 'second',
    async discover() { return [{ id: 'model-code', capabilities: ['text-generation', 'coding'] }]; },
    async execute(model) { return { content: `result from ${model.id}` }; },
  }, 2);
  await router.discover();
  assert.equal(router.candidates(['coding']).length, 1);
  const succeeded = await router.run({
    taskId: 'provider-task', title: 'small code task', description: 'edit one file',
    allowedFileScope: ['agents/engineering/a.js'], acceptanceCriteria: ['focused test'],
  }, 'bounded task context', ['text-generation']);
  assert.equal(succeeded.status, 'SUCCEEDED');
  assert.equal(succeeded.providerId, 'second');
  assert.equal(succeeded.attempted, 2, 'second provider is used only after the first fails');

  const unavailableRouter = createProviderRouter({ timeoutMs: 80, maxAttempts: 2 });
  unavailableRouter.register({
    id: 'quota',
    async discover() { return [{ id: 'q', capabilities: ['coding'] }]; },
    async execute() { throw Object.assign(new Error('hidden detail'), { code: 'provider.quota_exhausted' }); },
  });
  unavailableRouter.register({
    id: 'timeout',
    async discover() { return [{ id: 't', capabilities: ['coding'] }]; },
    async execute() { return new Promise(() => {}); },
  });
  await unavailableRouter.discover();
  const retry = await unavailableRouter.run({ title: 'task' }, 'task prompt', ['coding']);
  assert.equal(retry.status, 'RETRY_WAIT');
  assert.equal(retry.checkpointRequired, true);
  assert.deepEqual(retry.errors.map((entry) => entry.errorClass), ['quota_exhausted', 'timeout']);
  assert.equal(JSON.stringify(unavailableRouter.history()).includes('hidden detail'), false);
  assert.equal(classifyProviderError({ code: 'provider.rate_limit' }), 'rate_limited');
  assert.equal(classifyProviderError({ code: 'provider.timeout' }), 'timeout');

  const accountAware = createProviderRouter();
  accountAware.register({
    id: 'isolated-provider',
    async discover() {
      return [
        { id: 'model', capabilities: ['completion'], accountRef: 'acctref_0123456789abcdef0123456789abcdef', serviceProfileId: 'profile-a', accountStatus: 'connected' },
        { id: 'model', capabilities: ['completion'], accountRef: 'acctref_fedcba9876543210fedcba9876543210', serviceProfileId: 'profile-b', accountStatus: 'disconnected' },
      ];
    },
    async execute() { return { content: 'unused' }; },
  });
  await accountAware.discover();
  assert.deepEqual(accountAware.candidates(['completion']).map((candidate) => candidate.accountRef), [
    'acctref_0123456789abcdef0123456789abcdef',
  ], 'disconnected account bindings are unavailable to routing');

  const calls = [];
  const ollama = createOllamaProvider({
    timeoutMs: 1000,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/api/tags')) return response({ models: [{ name: 'qwen3:4b' }] });
      if (url.endsWith('/api/show')) return response({ capabilities: ['completion', 'tools', 'thinking', 'unknown'] });
      if (url.endsWith('/api/chat')) return response({ message: { content: 'mocked local response' } });
      return response({}, 404);
    },
  });
  const models = await ollama.discover();
  assert.deepEqual(models, [{
    id: 'qwen3:4b',
    capabilities: ['completion', 'tools', 'thinking'],
    source: 'ollama-api',
    endpointAvailable: true,
    authRequired: false,
    authStatus: 'not_required',
    freeStatus: 'not_applicable',
    quotaStatus: null,
    inferenceVerified: null,
  }]);
  const ollamaRouter = createProviderRouter();
  ollamaRouter.register(ollama);
  await ollamaRouter.discover();
  const discoveredLocalModel = ollamaRouter.status()[0].models[0];
  assert.equal(discoveredLocalModel.endpointAvailable, true);
  assert.equal(discoveredLocalModel.inferenceVerified, null,
    'discovery alone must not claim inference has been verified');
  assert.equal(discoveredLocalModel.freeStatus, 'not_applicable');
  const localResult = await ollamaRouter.run({ title: 'local task' }, 'short bounded prompt', ['tools']);
  assert.equal(localResult.status, 'SUCCEEDED');
  assert.equal(localResult.modelId, 'qwen3:4b');
  assert.equal(ollamaRouter.status()[0].models[0].inferenceVerified, true);
  assert.equal(calls.filter((call) => call.url.endsWith('/api/chat')).length, 1);
  assert.throws(() => createOllamaProvider({ baseUrl: 'http://example.com:11434', fetch: async () => response({}) }), /loopback/);

  const failed = createProviderRouter();
  failed.register({
    id: 'bad-request',
    async discover() { return [{ id: 'm', capabilities: ['x'] }]; },
    async execute() { throw Object.assign(new Error('bad request'), { status: 400 }); },
  });
  await failed.discover();
  assert.equal((await failed.run({ title: 'task' }, 'prompt', ['x'])).status, 'FAILED');
  const stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-provider-router-'));
  try {
    const statePath = path.join(stateRoot, 'router.json');
    const durable = createProviderRouter({ statePath });
    durable.register({
      id: 'durable-provider',
      async discover() { return [{ id: 'durable-model', capabilities: ['completion'] }]; },
      async execute() { return { content: 'real-shaped nonempty provider result' }; },
    });
    await durable.discover();
    assert.equal((await durable.run({ title: 'durable' }, 'bounded prompt')).status, 'SUCCEEDED');
    const recovered = createProviderRouter({ statePath });
    recovered.register({
      id: 'durable-provider',
      async discover() { return [{ id: 'durable-model', capabilities: ['completion'] }]; },
      async execute() { return { content: 'unused' }; },
    });
    await recovered.discover();
    assert.equal(recovered.candidates()[0].inferenceVerified, true,
      'verified inference state survives a router process restart');
    assert.equal(recovered.history()[0].outcome, 'succeeded');
  } finally { fs.rmSync(stateRoot, { recursive: true, force: true }); }
  console.log('engineering provider router: ok (provider execution mocked)');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
