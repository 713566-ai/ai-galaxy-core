'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createEngineeringRuntime, OPENCODE_AGENT_ID, OLLAMA_PROVIDER_ID, resolveModelRoute,
  DEFAULT_PRIMARY_MODEL, parseReviewOutput,
} = require('../agents/engineering/engineeringRuntimeFactory');
const { createAgentFactory } = require('../agents/factory/agentFactory');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');

async function main() {
  const routeCandidates = [
    { providerId: 'openai', modelId: 'gpt-primary', capabilities: ['completion'], priority: 1 },
    { providerId: OLLAMA_PROVIDER_ID, modelId: 'qwen-local', capabilities: ['completion'], priority: 10 },
  ];
  const firstRoute = resolveModelRoute({ workflowState: {} }, routeCandidates, {
    primaryModel: 'openai/gpt-primary',
    gptFallbackModels: [],
    allowSecondaryProviders: true,
  });
  assert.equal(firstRoute.model, 'openai/gpt-primary');
  const recoveredRoute = resolveModelRoute({
    workflowState: { modelRoute: firstRoute.routing },
  }, routeCandidates.slice(1));
  assert.equal(recoveredRoute.model, 'ollama/qwen-local');
  assert.equal(recoveredRoute.routing.fallbackReason, 'saved_model_unavailable');
  const gptPolicy = {
    primaryModel: DEFAULT_PRIMARY_MODEL,
    gptFallbackModels: ['openai/gpt-6-astra', 'openai/gpt-6-sol'],
    allowSecondaryProviders: false,
  };
  const gptCandidates = [
    { providerId: 'openai', modelId: 'gpt-6-luna', capabilities: ['completion'], priority: 20 },
    { providerId: 'openai', modelId: 'gpt-6-astra', capabilities: ['completion'], priority: 20 },
    { providerId: OLLAMA_PROVIDER_ID, modelId: 'qwen3:4b', capabilities: ['completion'], priority: 10 },
  ];
  const gptPrimary = resolveModelRoute({ workflowState: {} }, gptCandidates, gptPolicy);
  assert.equal(gptPrimary.model, 'openai/gpt-6-luna');
  assert.deepEqual(gptPrimary.routing.fallbackOrder.map(({ providerId, modelId }) => `${providerId}/${modelId}`), [
    'openai/gpt-6-luna', 'openai/gpt-6-astra', 'ollama-local/qwen3:4b',
  ]);
  const gptFallback = resolveModelRoute({ workflowState: {} }, gptCandidates.slice(1), gptPolicy);
  assert.equal(gptFallback.model, 'openai/gpt-6-astra');
  assert.equal(gptFallback.routing.fallbackReason, 'primary_model_unavailable');
  const recoveredPrimary = resolveModelRoute({
    workflowState: { modelRoute: gptFallback.routing },
  }, gptCandidates, gptPolicy);
  assert.equal(recoveredPrimary.model, 'openai/gpt-6-luna');
  assert.equal(recoveredPrimary.routing.selectionReason, 'recovered_primary_policy');
  const recoveredGpt = resolveModelRoute({
    workflowState: { modelRoute: gptPrimary.routing },
  }, gptCandidates.slice(1), gptPolicy);
  assert.equal(recoveredGpt.model, 'openai/gpt-6-astra');
  assert.equal(recoveredGpt.routing.fallbackOrder.some((item) => item.providerId === OLLAMA_PROVIDER_ID), true,
    'local Ollama is automatically available as a fallback without cloud policy authorization');
  const accountA = 'acctref_0123456789abcdef0123456789abcdef';
  const accountB = 'acctref_fedcba9876543210fedcba9876543210';
  const profileA = 'ocp_0123456789abcdef01234567';
  const profileB = 'ocp_fedcba9876543210fedcba98';
  const accountCandidates = [
    { providerId: 'openai', modelId: 'gpt-6-luna', priority: 1, accountRef: accountA, serviceProfileId: profileA },
    { providerId: 'openai', modelId: 'gpt-6-luna', priority: 1, accountRef: accountB, serviceProfileId: profileB },
  ];
  const accountRoute = resolveModelRoute({ workflowState: {} }, accountCandidates, {
    primaryModel: 'openai/gpt-6-luna', gptFallbackModels: [], allowSecondaryProviders: false,
  });
  assert.equal(accountRoute.executionBinding.accountRef, accountA);
  assert.equal(accountRoute.routing.fallbackOrder.length, 2);
  const recoveryWithDifferentAccountOnly = resolveModelRoute({
    workflowState: { modelRoute: accountRoute.routing },
  }, [accountCandidates[1]], {
    primaryModel: 'openai/gpt-6-luna', gptFallbackModels: [], allowSecondaryProviders: false,
  });
  assert.equal(recoveryWithDifferentAccountOnly, null, 'recovery cannot silently switch account bindings');
  const composedProviderRoute = resolveModelRoute({ workflowState: {} }, [
    { providerId: 'openai', modelId: 'gpt-6-luna', capabilities: ['completion'], priority: 1 },
    { providerId: 'openrouter', modelId: 'openai/gpt-6-luna', capabilities: ['completion'], priority: 2 },
  ], {
    primaryModel: DEFAULT_PRIMARY_MODEL,
    gptFallbackModels: ['openrouter/openai/gpt-6-luna'],
    allowSecondaryProviders: false,
  });
  assert.deepEqual(composedProviderRoute.routing.fallbackOrder.map(({ providerId, modelId }) =>
    `${providerId}/${modelId}`), [
    'openai/gpt-6-luna', 'openrouter/openai/gpt-6-luna',
  ], 'Router policy must preserve provider IDs containing nested model IDs');
  const composedProviderFallback = resolveModelRoute({ workflowState: {} }, [
    { providerId: 'openrouter', modelId: 'openai/gpt-6-luna', capabilities: ['completion'], priority: 2 },
  ], {
    primaryModel: DEFAULT_PRIMARY_MODEL,
    gptFallbackModels: ['openrouter/openai/gpt-6-luna'],
    allowSecondaryProviders: false,
  });
  assert.equal(composedProviderFallback.model, 'openrouter/openai/gpt-6-luna');
  assert.equal(composedProviderFallback.routing.fallbackReason, 'primary_model_unavailable');
  assert.equal(parseReviewOutput(JSON.stringify({
    decision: 'pass', findings: [], summary: 'scope and evidence accepted',
  })).decision, 'accept', 'the runtime accepts the configured reviewer pass contract');
  assert.equal(parseReviewOutput(JSON.stringify({
    decision: 'needs_changes', findings: ['verification gap'], summary: 'not ready',
  })).decision, 'reject', 'the runtime maps reviewer correction requests to rejection');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-factory-'));
  const source = path.join(root, 'source');
  const stateRoot = path.join(root, 'state');
  const workspaceRoot = path.join(root, 'workspaces');
  fs.mkdirSync(path.join(source, 'src'), { recursive: true });
  fs.writeFileSync(path.join(source, 'src', 'one.js'), 'module.exports = 1;\n');
  const calls = [];
  const runpodCalls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    const body = url.endsWith('/api/tags')
      ? { models: [{ name: 'qwen3:4b' }] }
      : { capabilities: ['completion', 'tools', 'thinking'] };
    const raw = JSON.stringify(body);
    return {
      ok: true, status: 200,
      headers: { get: () => String(Buffer.byteLength(raw)) },
      text: async () => raw,
    };
  };
  let openCodeLaunched = false;
  try {
    const runtime = await createEngineeringRuntime({
      sourceRoot: source, stateRoot, workspaceRoot,
      ollamaFetch: fetch,
      env: {
        RUNPOD_API_KEY: 'test-runpod-key',
        RUNPOD_ENDPOINT_ID: 'runtime-endpoint',
        RUNPOD_MODEL_ID: 'runtime-model',
      },
      runpodTimeoutMs: 1000,
      runpodPollIntervalMs: 50,
      runpodCancelTimeoutMs: 500,
      runpodFetch: async (url, init = {}) => {
        runpodCalls.push({ url, method: init.method || 'GET' });
        const payload = url.endsWith('/run')
          ? { id: 'runtime-runpod-job', status: 'IN_QUEUE' }
          : { id: 'runtime-runpod-job', status: 'COMPLETED', output: { response: 'runtime GPU inference' } };
        const raw = JSON.stringify(payload);
        return { ok: true, status: 200, text: async () => raw };
      },
      internetDiscoveryFetch: async () => ({ ok: false, status: 503 }),
      internetSourceResearchFetch: async (url) => ({
        ok: true, status: 200, url, headers: { get: () => 'text/html' }, text: async () => '',
      }),
      internetSourceResearchLookup: async () => [{ address: '8.8.8.8', family: 4 }],
      ollamaLifecycleOptions: {
        fetch: async () => ({ ok: true }),
      },
      openCodeLifecycleOptions: {
        fetch: async () => ({
          ok: true,
          json: async () => ({
            openapi: '3.1.0',
            info: { title: 'opencode HttpApi', version: '2.6.7' },
            paths: {
              '/api/session': { get: { responses: { '200': {} } } },
              '/api/session/{sessionID}': { get: { responses: { '200': {} } } },
              '/api/session/{sessionID}/message': { get: { responses: { '200': {} } } },
            },
          }),
        }),
      },
      openCodeModelCapabilities: { 'openai/gpt-test': ['completion', 'coding'] },
      gptFallbackModels: ['openrouter/openai/gpt-6-luna'],
      openCodeSpawnSync() {
        throw new Error('Factory must not discover or execute against the shared active OpenCode account');
      },
      openCodeSpawn() { openCodeLaunched = true; throw new Error('must not launch during provider discovery'); },
    });
    try {
      const integratedFactory = createAgentFactory({
        registryPath: path.join(stateRoot, 'agent-registry.json'),
        swarmIntelligence: createSwarmIntelligence(),
      });
      const teamTaskBridge = runtime.bindAgentFactory(integratedFactory);
      assert.equal(typeof teamTaskBridge.persistTeamTask, 'function');
      assert.equal(typeof teamTaskBridge.assignTeamTask, 'function');
      assert.strictEqual(runtime.bindAgentFactory(integratedFactory), teamTaskBridge,
        'runtime binding is idempotent for the same canonical Agent Factory');
      assert.throws(() => runtime.bindAgentFactory(createAgentFactory({
        registryPath: path.join(stateRoot, 'conflict-agent-registry.json'),
        swarmIntelligence: createSwarmIntelligence(),
      })), (error) => error.code === 'engineering.agent_factory_binding_conflict');
      assert.throws(() => runtime.bindAgentFactory(null), TypeError);
      assert.equal(runtime.autoStart, false,
        'runtime execution does not auto-start without an explicitly injected standing task policy');
      const providers = runtime.providerRouter.status();
      assert.deepEqual(runtime.localServices.map((service) => service.id), ['ollama', 'opencode'],
        'local Ollama discovery is independent of cloud routing policy');
      assert.equal(runtime.localServices.every((service) => service.status().owned === false), true,
        'healthy foreign loopback services are observed but not claimed');
      assert.equal(runtime.routingPolicy.primaryModel, DEFAULT_PRIMARY_MODEL);
      assert.equal(runtime.routingPolicy.allowSecondaryProviders, false);
      assert.deepEqual(runtime.routingPolicy.gptFallbackModels, ['openrouter/openai/gpt-6-luna']);
      assert.equal(providers.some((provider) => provider.providerId === 'openai'), false,
        'shared/global OpenCode auth is excluded from Account Manager routing');
      assert.equal(providers.some((provider) => provider.providerId === 'openrouter'), false,
        'unregistered shared credentials are not a fallback route');
      assert.equal(providers.some((provider) => provider.providerId === OLLAMA_PROVIDER_ID &&
        provider.health === 'available' && provider.modelCount === 1), true);
      assert.equal(providers.some((provider) => provider.providerId === 'runpod' &&
        provider.modelCount === 1), true, 'configured RunPod public or private endpoint is registered without provisioning');
      assert.equal(runtime.controller.workerStatus().configuredAgents[0], OPENCODE_AGENT_ID);
      assert.equal(
        runtime.providerAdapterGenerator.outputRoot,
        path.join(fs.realpathSync(stateRoot), 'generated-provider-adapters'),
        'provider adapter source generation must use the durable state root, not a harness temp root',
      );
      assert.equal(typeof runtime.providerAdapterLifecycle.generateAndValidate, 'function');
      assert.equal(runtime.providerAdapterLifecycle.registry.status().generationCount, 0);
      assert.equal(runtime.executionService.status().status, 'PAUSED');
      assert.equal(typeof runtime.projectControlPlane.generateNextTask, 'function');
      const cycle = await runtime.executionService.step();
      assert.equal(cycle.result.status, 'IDLE');
      assert.equal(cycle.service.lastResult.taskGeneration.status, 'BLOCKED');
      assert.equal(cycle.service.lastResult.taskGeneration.reason, 'canonical_plan_source_set_unavailable');
      assert.equal(runtime.controller.listTasks().length, 0);
      const runpodResult = await runtime.providerRouter.run(
        { taskId: 'runpod-runtime-task', title: 'runtime provider integration' },
        'runtime provider integration prompt',
        ['completion'],
      );
      assert.equal(runpodResult.status, 'SUCCEEDED');
      assert.equal(runpodResult.backendJobId, 'runtime-runpod-job');
      assert.equal(runpodResult.backendJobStatus, 'COMPLETED');
      assert.deepEqual(runpodCalls.map((call) => call.url), [
        'https://api.runpod.ai/v2/runtime-endpoint/run',
        'https://api.runpod.ai/v2/runtime-endpoint/status/runtime-runpod-job',
      ]);
      assert.equal(calls.filter((item) => item.url.endsWith('/api/tags')).length, 1);
      assert.equal(calls.filter((item) => item.url.endsWith('/api/show')).length, 1);
      assert.equal(openCodeLaunched, false);
    } finally {
      await runtime.close();
    }
    assert.equal(fs.existsSync(path.join(stateRoot, 'tasks.json.lock')), false);
    assert.equal(fs.existsSync(path.join(workspaceRoot, '.manager.lock')), false);
    console.log('engineering runtime factory: ok (actual components composed; provider discovery only, no inference)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
