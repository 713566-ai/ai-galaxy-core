'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createOllamaProvider } = require('../agents/engineering/ollamaProvider');
const { createAgentRegistry } = require('../agents/engineering/agentRegistry');
const { createAgentFactory } = require('../agents/engineering/agentFactory');

const OUTPUT_PATH = process.env.AGENT_FACTORY_LIVE_OUTPUT || null;
const OLLAMA_URL = process.env.GALAXY_OLLAMA_URL || 'http://127.0.0.1:11434';
const STATE_ROOT = process.env.AGENT_FACTORY_LIVE_STATE
  || `/data/data/com.termux/files/usr/tmp/opencode/agent-factory-live-${Date.now()}`;

async function main() {
  fs.rmSync(STATE_ROOT, { recursive: true, force: true });
  fs.mkdirSync(STATE_ROOT, { recursive: true, mode: 0o700 });
  const registryPath = path.join(STATE_ROOT, 'agent-registry.json');
  const resultStorePath = path.join(STATE_ROOT, 'inference-results.json');
  const routerStatePath = path.join(STATE_ROOT, 'router-state.json');
  const registry = createAgentRegistry(registryPath);
  const resultStore = createInferenceResultStore(resultStorePath);
  const router = createProviderRouter({
    statePath: routerStatePath,
    inferenceResultStore: resultStore,
    timeoutMs: 120000,
    maxAttempts: 1,
  });
  const provider = createOllamaProvider({
    baseUrl: OLLAMA_URL,
    timeoutMs: 120000,
    think: false,
    defaultOptions: { num_predict: 8, temperature: 0 },
  });
  router.register(provider);
  await router.discover();
  const candidates = router.candidates(['completion']);
  if (!candidates.length) throw new Error('no local Ollama completion candidate');
  const gateway = createGalaxyInferenceGateway({
    providerRouter: router,
    inferenceResultStore: resultStore,
  });
  const factory = createAgentFactory({
    registry,
    inferenceGateway: gateway,
    inferenceResultStore: resultStore,
  });
  const spec = {
    id: 'agent-live-worker',
    role: 'worker',
    capabilities: ['completion', 'coding', 'tools'],
    modelRequirements: {
      requiredCapabilities: ['completion'],
      providers: ['ollama-local'],
      maxContextTokens: 8192,
      timeoutMs: 120000,
    },
    tools: ['inference-gateway', 'workspace-read'],
    constraints: {
      maxAttempts: 1,
      readOnly: true,
      requiresHumanApproval: false,
      allowedFileScope: ['agents/engineering/a.js'],
      maxToolCalls: 2,
    },
    successCriteria: ['Live local inference succeeds and is persisted.'],
  };
  const created = factory.createAgent(spec);
  const reopenedRegistry = createAgentRegistry(registryPath);
  const reopenedEntry = reopenedRegistry.find('agent-live-worker');
  const testResult = await factory.testAgent('agent-live-worker', {
    router,
    gateway,
    inferenceResultStore: resultStore,
    testTaskId: 'agent-live-test-task',
    prompt: 'Reply with only: agent-ok',
  });
  const persisted = testResult.execution && testResult.execution.responseRef
    ? resultStore.get(testResult.execution.responseRef) : null;
  const content = persisted && typeof persisted.responseText === 'string'
    ? persisted.responseText : '';
  const checks = {
    createdAndPersisted: Boolean(created.registered && reopenedEntry &&
      reopenedEntry.id === 'agent-live-worker' && reopenedEntry.role === 'worker'),
    factoryTestPassed: testResult.passed === true && testResult.runtimeCompatibility === true,
    liveOllamaProviderUsed: Boolean(testResult.execution &&
      testResult.execution.providerId === 'ollama-local' &&
      testResult.execution.modelId === candidates[0].modelId),
    responsePersistedAndPresent: Boolean(persisted && persisted.responseHash &&
      persisted.responseHash === testResult.execution.responseHash &&
      content.length > 0),
  };
  const report = {
    timestamp: new Date().toISOString(),
    liveInference: true,
    stateRoot: STATE_ROOT,
    statePaths: { registryPath, resultStorePath, routerStatePath },
    provider: {
      providerId: 'ollama-local',
      modelId: candidates[0].modelId,
      baseUrl: OLLAMA_URL,
    },
    specification: spec,
    creation: {
      registered: created.registered,
      agent: {
        id: created.agent.id,
        role: created.agent.role,
        config: created.agent.config,
      },
      reopenedEntryFound: Boolean(reopenedEntry),
      reopenedEntry: reopenedEntry,
    },
    testing: {
      passed: testResult.passed,
      runtimeCompatibility: testResult.runtimeCompatibility,
      tests: testResult.tests,
      execution: testResult.execution,
      persisted: {
        responseRef: persisted && persisted.attemptId || null,
        responseHash: persisted && persisted.responseHash || null,
        sessionId: persisted && persisted.sessionId || null,
        providerId: persisted && persisted.providerId || null,
        modelId: persisted && persisted.modelId || null,
        responsePresent: content.length > 0,
        contentBytes: Buffer.byteLength(content, 'utf8'),
        contentPreview: content.slice(0, 120),
      },
    },
    checks,
    allPassed: Object.values(checks).every(Boolean),
  };
  const json = JSON.stringify(report, null, 2);
  if (OUTPUT_PATH) {
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
  }
  console.log(json);
  if (!report.allPassed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
