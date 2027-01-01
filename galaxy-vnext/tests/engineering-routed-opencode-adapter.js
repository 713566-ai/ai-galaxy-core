'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createRoutedOpenCodeAgentAdapter } = require('../agents/engineering/routedOpenCodeAgentAdapter');
const sessionFor = (taskId, attempt = 1) =>
  `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attempt}`;

async function main() {
  const router = createProviderRouter({ maxAttempts: 3 });
  router.register({
    id: 'ollama-local',
    async discover() {
      return [{ id: 'qwen3:4b', capabilities: ['completion', 'coding'] }];
    },
    async execute() { throw new Error('not used by OpenCode worker routing'); },
  }, 1);
  router.register({
    id: 'configured-alt',
    async discover() {
      return [{ id: 'coder:latest', capabilities: ['completion', 'coding'] }];
    },
    async execute() { throw new Error('not used by OpenCode worker routing'); },
  }, 2);
  const calls = [];
  const routed = createRoutedOpenCodeAgentAdapter({
    providerRouter: router,
    agentAdapter: {
      async run(input) {
        calls.push({ model: input.model, sessionId: input.sessionId });
        if (input.taskId === 'uncertain-route') {
          throw Object.assign(new Error('session termination not proved'), {
            code: 'worker.cancellation_unconfirmed',
            details: { childCloseObserved: true, terminalObserved: false, terminationConfirmed: false },
          });
        }
        if (input.model.startsWith('ollama/')) {
          throw Object.assign(new Error('quota exhausted'), {
            code: 'provider.quota_exhausted',
            details: {
              sessionId: input.sessionId, terminationConfirmed: true,
              childCloseObserved: true, terminalObserved: true,
              terminalOutcome: 'failed',
              backendCancellationConfirmed: true,
            },
          });
        }
        return { status: 'SUCCEEDED', sessionId: input.sessionId, changedFiles: [] };
      },
    },
    providerMap: { 'configured-alt': 'alt' },
  });
  const uniqueSession = `${sessionFor('routed-task')}-p559669996`;
  let firstFailure;
  await assert.rejects(routed.run({
    taskId: 'routed-task',
    task: { taskId: 'routed-task', attemptCount: 1, title: 'route', description: '', allowedFileScope: ['src'] },
    sessionId: uniqueSession,
    routing: {
      version: 1, requestedProviderId: null, requestedModel: null,
      selectedProviderId: 'ollama-local', selectedModelId: 'qwen3:4b',
      fallbackOrder: [
        { providerId: 'ollama-local', modelId: 'qwen3:4b', priority: 1 },
        { providerId: 'configured-alt', modelId: 'coder:latest', priority: 2 },
      ],
      selectedOrderIndex: 0, requiredCapabilities: ['completion'],
      selectionReason: 'configured_priority', fallbackReason: null,
      selectedAt: new Date().toISOString(),
    },
  }), (error) => { firstFailure = error; return true; });
  assert.equal(calls.length, 1,
    'a worker binding switch must wait for controller-owned recovery and a new attempt');
  assert.equal(calls[0].model, 'ollama/qwen3:4b');
  assert.equal(calls[0].sessionId, uniqueSession);
  assert.equal(firstFailure.code, 'provider.quota_exhausted');
  assert.equal(firstFailure.details.routeSwitch.providerId, 'configured-alt');
  assert.equal(firstFailure.details.routeSwitch.modelId, 'coder:latest');
  calls.length = 0;
  const result = await routed.run({
    taskId: 'routed-task',
    task: { taskId: 'routed-task', attemptCount: 2, title: 'route', description: '', allowedFileScope: ['src'] },
    routing: {
      version: 1, requestedProviderId: null, requestedModel: null,
      selectedProviderId: 'configured-alt', selectedModelId: 'coder:latest',
      fallbackOrder: [
        { providerId: 'ollama-local', modelId: 'qwen3:4b', priority: 1 },
        { providerId: 'configured-alt', modelId: 'coder:latest', priority: 2 },
      ],
      selectedOrderIndex: 1, requiredCapabilities: ['completion'],
      selectionReason: 'configured_priority', fallbackReason: 'fallback_after_quota_exhausted',
      selectedAt: new Date().toISOString(),
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'alt/coder:latest');
  assert.notEqual(calls[0].sessionId, uniqueSession);
  assert.equal(result.status, 'SUCCEEDED');
  assert.equal(result.providerId, 'configured-alt');
  assert.equal(result.routing.selectedProviderId, 'configured-alt');
  assert.equal(result.routing.selectedOrderIndex, 1);
  assert.equal(result.routing.fallbackReason, 'fallback_after_quota_exhausted');
  assert.deepEqual(router.history().map((entry) => entry.outcome), ['quota_exhausted', 'succeeded']);
  calls.length = 0;
  const pinned = await routed.run({
    taskId: 'pinned-task',
    task: { taskId: 'pinned-task', attemptCount: 1, title: 'pinned', allowedFileScope: ['src'] },
    providerId: 'configured-alt',
    model: 'alt/coder:latest',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'alt/coder:latest');
  assert.equal(pinned.providerId, 'configured-alt');
  calls.length = 0;
  await routed.run({
    taskId: 'role-isolation-task',
    task: { taskId: 'role-isolation-task', attemptCount: 1, title: 'architect', allowedFileScope: ['src'] },
    providerId: 'configured-alt',
    model: 'alt/coder:latest',
    agentId: 'galaxy-architect',
  });
  assert.match(calls[0].sessionId, /^ses_eng-architect-/);
  assert.notEqual(calls[0].sessionId, sessionFor('role-isolation-task'));
  calls.length = 0;

  const accountOne = 'acctref_0123456789abcdef0123456789abcdef';
  const accountTwo = 'acctref_fedcba9876543210fedcba9876543210';
  const profileOne = 'ocp_0123456789abcdef01234567';
  const profileTwo = 'ocp_fedcba9876543210fedcba98';
  const accountRoutingRouter = createProviderRouter();
  accountRoutingRouter.register({
    id: 'account-provider',
    async discover() {
      return [
        { id: 'model', capabilities: ['completion'], accountRef: accountOne, serviceProfileId: profileOne, accountStatus: 'connected' },
        { id: 'model', capabilities: ['completion'], accountRef: accountTwo, serviceProfileId: profileTwo, accountStatus: 'connected' },
      ];
    },
    async execute() { throw new Error('not used'); },
  });
  const boundCalls = [];
  const accountRouting = createRoutedOpenCodeAgentAdapter({
    providerRouter: accountRoutingRouter,
    agentAdapter: {
      async run() { throw new Error('account-bound adapter resolution is required'); },
      forExecutionBinding(binding) {
        return { async run(input) {
          boundCalls.push({ binding, sessionId: input.sessionId });
          return { status: 'SUCCEEDED', sessionId: input.sessionId };
        } };
      },
    },
  });
  const boundResult = await accountRouting.run({
    taskId: 'account-route-task',
    task: { taskId: 'account-route-task', attemptCount: 1, title: 'binding', allowedFileScope: ['src'] },
    routing: {
      version: 1, requestedProviderId: null, requestedModel: null,
      selectedProviderId: 'account-provider', selectedModelId: 'model',
      fallbackOrder: [
        { providerId: 'account-provider', modelId: 'model', priority: 1, accountRef: accountOne, serviceProfileId: profileOne },
        { providerId: 'account-provider', modelId: 'model', priority: 1, accountRef: accountTwo, serviceProfileId: profileTwo },
      ],
      selectedOrderIndex: 0,
    },
  });
  assert.equal(boundCalls.length, 1);
  assert.equal(boundCalls[0].binding.accountRef, accountOne);
  assert.equal(boundCalls[0].binding.serviceProfileId, profileOne);
  assert.equal(boundResult.routing.executionBinding.accountRef, accountOne);
  await assert.rejects(() => routed.run({
    taskId: 'strict-pin-task',
    task: { taskId: 'strict-pin-task', attemptCount: 1, title: 'strictly pinned', allowedFileScope: ['src'] },
    providerId: 'ollama-local',
    model: 'ollama/qwen3:4b',
  }), (error) => error.code === 'provider.unavailable');
  assert.equal(calls.length, 0,
    'a binding on cooldown is excluded before another session is started');

  calls.length = 0;
  await assert.rejects(() => routed.run({
    taskId: 'uncertain-route',
    task: { taskId: 'uncertain-route', attemptCount: 1, title: 'uncertain', allowedFileScope: ['src'] },
  }), (error) => error.code === 'worker.cancellation_unconfirmed');
  assert.equal(calls.length, 1, 'provider fallback is blocked while exact-session termination is uncertain');

  calls.length = 0;
  const backendUnconfirmed = createRoutedOpenCodeAgentAdapter({
    providerRouter: router,
    agentAdapter: {
      async run(input) {
        calls.push(input.sessionId);
        throw Object.assign(new Error('OpenCode idle; backend cancellation unknown'), {
          code: 'provider.quota_exhausted',
          details: {
            sessionId: input.sessionId, terminationConfirmed: true,
            childCloseObserved: true, terminalObserved: true,
            terminalOutcome: 'failed', backendCancellationConfirmed: false,
          },
        });
      },
    },
    providerMap: { 'configured-alt': 'alt' },
  });
  await assert.rejects(() => backendUnconfirmed.run({
    taskId: 'backend-unconfirmed-route',
    task: { taskId: 'backend-unconfirmed-route', attemptCount: 1, title: 'backend uncertainty', allowedFileScope: ['src'] },
  }), (error) => error.code === 'provider.quota_exhausted');
  assert.equal(calls.length, 1, 'OpenCode terminal evidence alone cannot authorize provider fallback');

  const accountRef = 'acctref_0123456789abcdef0123456789abcdef';
  const accountRouter = createProviderRouter();
  accountRouter.register({
    id: 'bound-provider',
    async discover() {
      return [{ id: 'model', capabilities: ['completion'], accountRef, serviceProfileId: 'isolated-a', accountStatus: 'connected' }];
    },
    async execute() { throw new Error('not called'); },
  });
  const accountWorker = createRoutedOpenCodeAgentAdapter({
    providerRouter: accountRouter,
    agentAdapter: { async run() { throw new Error('must fail closed without isolated profile adapter'); } },
  });
  await assert.rejects(() => accountWorker.run({
    taskId: 'bound-task',
    task: { taskId: 'bound-task', attemptCount: 1, title: 'bound', allowedFileScope: ['src'] },
    providerId: 'bound-provider',
    model: 'bound-provider/model',
  }), (error) => error.code === 'provider.account_binding_unavailable');

  const noCapabilityRouter = createProviderRouter();
  noCapabilityRouter.register({
    id: 'text-only',
    async discover() { return [{ id: 'plain', capabilities: ['text-generation'] }]; },
    async execute() { return { content: 'unused' }; },
  });
  const noCapabilityWorker = createRoutedOpenCodeAgentAdapter({
    providerRouter: noCapabilityRouter,
    agentAdapter: { run: async () => { throw new Error('must not launch'); } },
  });
  await assert.rejects(() => noCapabilityWorker.run({
    task: { taskId: 'no-capability', attemptCount: 1, title: 'x', allowedFileScope: ['src'] },
  }), (error) => error.code === 'provider.unavailable');
  console.log('routed OpenCode adapter: ok (dynamic capabilities, quota fallback, distinct sessions)');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
