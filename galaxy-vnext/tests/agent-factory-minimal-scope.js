'use strict';

// Domain #4 Minimal Agent Factory closure test.
//
// The canonical tests/agent-factory.js already covers the engineering factory
// and registry. This supplementary test exercises the requested
// agents/factory/* entrypoint and the remaining minimal-scope integration
// claims: Architect/Planner/Worker creation, runtime dispatcher handoff,
// session binding, provider failure, swarm membership, and scheduler recovery
// with no repeated completed-task execution.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');
const { createAutonomousProviderScheduler } = require('../agents/providers/autonomousProviderScheduler');
const { createAgentRegistry } = require('../agents/factory/agentRegistry');
const { createAgentFactory } = require('../agents/factory/agentFactory');

const OUTPUT_PATH = process.env.AGENT_FACTORY_MINIMAL_OUTPUT || null;

function providerSpec(overrides = {}) {
  return {
    id: 'minimal-worker',
    role: 'worker',
    name: 'Minimal Worker',
    description: 'Temporary test worker.',
    capabilities: ['completion', 'coding', 'tools'],
    modelRequirements: {
      requiredCapabilities: ['completion'],
      providers: ['minimal-provider'],
      maxContextTokens: 8192,
      timeoutMs: 5000,
    },
    tools: ['inference-gateway', 'workspace-read'],
    constraints: {
      maxAttempts: 1,
      readOnly: true,
      requiresHumanApproval: false,
      allowedFileScope: ['agents/engineering/a.js'],
      maxToolCalls: 4,
    },
    successCriteria: ['Minimal factory test succeeds.'],
    ...overrides,
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-agent-factory-minimal-'));
  const report = {
    runAt: new Date().toISOString(),
    root,
    liveInferenceClaimed: false,
    provider: { providerId: 'minimal-provider', modelId: 'minimal-model' },
    checks: {},
    details: {},
    allPassed: false,
  };

  try {
    const registryPath = path.join(root, 'agent-registry.json');
    const resultStorePath = path.join(root, 'inference-results.json');
    const routerStatePath = path.join(root, 'router.json');
    const registry = createAgentRegistry(registryPath);
    const resultStore = createInferenceResultStore(resultStorePath);
    const router = createProviderRouter({
      statePath: routerStatePath,
      inferenceResultStore: resultStore,
      timeoutMs: 2000,
      maxAttempts: 1,
    });

    let providerCalls = 0;
    router.register({
      id: 'minimal-provider',
      async discover() {
        return [{
          id: 'minimal-model',
          capabilities: ['completion', 'coding', 'planning', 'testing', 'verification', 'review', 'analysis', 'tools'],
          maxContextTokens: 8192,
        }];
      },
      async execute() {
        providerCalls += 1;
        return { content: `minimal factory response ${providerCalls}` };
      },
    });
    await router.discover();

    const gateway = createGalaxyInferenceGateway({
      providerRouter: router,
      inferenceResultStore: resultStore,
    });
    const factory = createAgentFactory({
      registry,
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
    });

    // 1-3. Architect, Planner and Worker creation through templates.
    const architect = factory.createFromTemplate('architect', {
      id: 'minimal-architect',
      modelRequirements: { providers: ['minimal-provider'] },
    });
    const planner = factory.createFromTemplate('planner', {
      id: 'minimal-planner',
      modelRequirements: { providers: ['minimal-provider'] },
    });
    const worker = factory.createFromTemplate('worker', {
      id: 'minimal-worker',
      modelRequirements: { providers: ['minimal-provider'] },
    });
    assert.equal(architect.agent.role, 'architect');
    assert.equal(planner.agent.role, 'planner');
    assert.equal(worker.agent.role, 'worker');
    for (const created of [architect, planner, worker]) {
      assert.equal(created.registered, true);
      assert.equal(created.initialized, true);
      assert.equal(created.agent.runtime.compatibleWithEngineeringRuntime, true);
      assert.ok(created.agent.runtime.existingImplementation);
      assert.ok(registry.find(created.agent.id));
    }
    assert.equal(architect.agent.runtime.dispatcherHandlerKey, 'architect');
    assert.equal(planner.agent.runtime.dispatcherHandlerKey, 'architect');
    assert.equal(worker.agent.runtime.dispatcherHandlerKey, 'worker');

    const storedArchitect = registry.find('minimal-architect');
    for (const field of [
      'agent_id', 'name', 'role', 'description', 'capabilities', 'tools',
      'constraints', 'configuration', 'lifecycle', 'creationMetadata',
      'specializationMetadata', 'specification',
    ]) {
      assert.ok(Object.prototype.hasOwnProperty.call(storedArchitect, field), `missing ${field}`);
    }
    assert.equal(storedArchitect.agent_id, 'minimal-architect');
    assert.equal(storedArchitect.specification.agent_id, 'minimal-architect');
    assert.equal(storedArchitect.lifecycle.status, 'REGISTERED');
    assert.equal(storedArchitect.creationMetadata.createdBy, 'agents/factory/agentFactory.js');
    assert.equal(storedArchitect.specializationMetadata.specialized, false);
    report.checks.roleCreation = true;
    report.details.roleCreation = {
      architect: { id: architect.agent.id, role: architect.agent.role },
      planner: { id: planner.agent.id, role: planner.agent.role },
      worker: { id: worker.agent.id, role: worker.agent.role },
    };

    // 4. Invalid specification rejection.
    let invalidCode = null;
    try {
      factory.createAgent(providerSpec({ id: 'minimal-invalid', role: 'emperor' }));
    } catch (error) {
      invalidCode = error.code;
    }
    assert.equal(invalidCode, 'agent.invalid_role');
    let forbiddenToolCode = null;
    try {
      factory.createAgent(providerSpec({ id: 'minimal-forbidden', tools: ['shell'] }));
    } catch (error) {
      forbiddenToolCode = error.code;
    }
    assert.equal(forbiddenToolCode, 'agent.invalid_tools');
    report.checks.invalidSpecificationRejected = true;

    // 5-7. Registry register/find/update/remove.
    const crud = factory.createAgent(providerSpec({ id: 'minimal-crud' }));
    assert.equal(crud.registered, true);
    assert.equal(factory.registerAgent(crud.agent).duplicate, true);
    assert.ok(registry.find('minimal-crud'));
    const updated = registry.update('minimal-crud', { status: 'UPDATED_FOR_TEST' });
    assert.equal(updated.status, 'UPDATED_FOR_TEST');
    assert.equal(registry.remove('minimal-crud'), true);
    assert.equal(registry.find('minimal-crud'), null);
    report.checks.registryCrud = true;

    // 8-9. Persistence, restart and restore.
    const restartedRegistry = createAgentRegistry(registryPath);
    const restartedFactory = createAgentFactory({
      registry: restartedRegistry,
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
    });
    const restored = restartedFactory.restore();
    assert.ok(restored.agents.some((agent) => agent.id === 'minimal-worker'));
    assert.ok(restored.agents.some((agent) => agent.id === 'minimal-architect'));
    assert.equal(restored.status.agentCount, 3); // architect, planner and worker; CRUD agent was removed.
    const executableRestore = restartedFactory.restoreAgent('minimal-worker');
    assert.equal(executableRestore.restored, true);
    assert.equal(executableRestore.executable, true);
    assert.equal(executableRestore.agent.id, 'minimal-worker');
    assert.equal(typeof executableRestore.agent.invoke, 'function');
    assert.equal(typeof executableRestore.agent.runtime.createDispatcher, 'function');
    const restoredInvocation = await executableRestore.agent.invoke({
      taskId: 'minimal-worker-after-process-restart',
      prompt: 'Return exactly: restored-runtime-ok',
    });
    assert.equal(restoredInvocation.agentId, 'minimal-worker');
    assert.equal(restoredInvocation.inference.status, 'SUCCEEDED');
    const restoredPersisted = resultStore.get(restoredInvocation.inference.responseRef);
    assert.ok(restoredPersisted);
    assert.equal(restoredPersisted.responseHash, restoredInvocation.inference.responseHash);
    report.checks.executableAgentRestoreAfterRestart = true;
    report.details.executableAgentRestore = {
      agentId: executableRestore.agent.id,
      role: executableRestore.agent.role,
      invocationStatus: restoredInvocation.inference.status,
      responseRef: restoredInvocation.inference.responseRef,
    };
    report.checks.persistenceRestore = true;
    report.details.restore = { agentCount: restored.status.agentCount, revision: restored.status.revision };

    // 10-12. Bounded specialization, original identity and constraints.
    const specialization = factory.specialize('minimal-worker', {
      role: 'architect',
      capabilities: ['completion', 'coding', 'planning', 'tools'],
      modelRequirements: {
        requiredCapabilities: ['completion', 'planning'],
        providers: ['minimal-provider'],
        maxContextTokens: 8192,
        timeoutMs: 5000,
      },
      tools: ['inference-gateway', 'planning', 'workspace-read'],
      constraints: {
        maxAttempts: 2,
        readOnly: true,
        requiresHumanApproval: true,
        allowedFileScope: ['agents/engineering/a.js'],
        maxToolCalls: 3,
      },
    });
    assert.equal(specialization.agentId, 'minimal-worker');
    assert.equal(specialization.role, 'architect');
    assert.equal(specialization.originalIdentity.role, 'worker');
    assert.equal(specialization.specializationHistory.length, 1);
    assert.equal(registry.find('minimal-worker').originalIdentity.role, 'worker');
    assert.equal(registry.find('minimal-worker').specializationHistory.length, 1);
    const specializedRestartFactory = createAgentFactory({
      registry: createAgentRegistry(registryPath),
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
    });
    const restoredSpecialized = specializedRestartFactory.restoreAgent('minimal-worker');
    assert.equal(restoredSpecialized.agent.role, 'architect');
    assert.equal(restoredSpecialized.executable, true);
    const specializedInvocation = await restoredSpecialized.agent.invoke({
      taskId: 'minimal-specialized-agent-after-restart',
      prompt: 'Return exactly: specialized-restored-ok',
      approval: { approved: true, operatorId: 'factory-restore-test-operator' },
    });
    assert.equal(specializedInvocation.agentId, 'minimal-worker');
    assert.equal(specializedInvocation.inference.status, 'SUCCEEDED');
    assert.ok(resultStore.get(specializedInvocation.inference.responseRef));
    report.checks.specializedExecutableRestore = true;

    let approvalCode = null;
    try {
      await worker.agent.invoke({ taskId: 'minimal-approval-probe', prompt: 'approval probe' });
    } catch (error) {
      approvalCode = error.code;
    }
    assert.equal(approvalCode, 'agent.approval_required');

    let toolCode = null;
    try {
      await architect.agent.invoke({
        taskId: 'minimal-tool-probe',
        prompt: 'tool probe',
        tool: 'workspace-write',
      });
    } catch (error) {
      toolCode = error.code;
    }
    assert.equal(toolCode, 'agent.tool_not_allowed');
    report.checks.specializationIdentityAndConstraints = true;

    // 13-14. Real existing dispatcher -> agent -> Gateway -> Router -> provider path.
    // Use planner/architect? Worker was specialized, so create a fresh runtime worker.
    const runtimeWorker = factory.createFromTemplate('worker', {
      id: 'minimal-runtime-worker',
      modelRequirements: { providers: ['minimal-provider'] },
    });
    const dispatcher = runtimeWorker.agent.runtime.createDispatcher();
    const dispatched = await dispatcher.dispatch({
      taskId: 'minimal-runtime-code-task',
      taskType: 'code',
      payload: { prompt: 'Reply with only: runtime-ok' },
    });
    assert.equal(dispatched.agentId, 'worker');
    assert.equal(dispatched.result.agentId, 'minimal-runtime-worker');
    assert.equal(dispatched.result.inference.status, 'SUCCEEDED');
    assert.ok(dispatched.result.inference.responseRef);
    const persistedRuntime = resultStore.get(dispatched.result.inference.responseRef);
    assert.ok(persistedRuntime);
    assert.equal(persistedRuntime.responseHash, dispatched.result.inference.responseHash);
    report.checks.engineeringRuntimeAndGateway = true;
    report.details.runtimeDispatch = {
      taskId: dispatched.taskId,
      agent: dispatched.agent,
      sessionId: dispatched.result.sessionId,
      responseRef: dispatched.result.inference.responseRef,
      providerId: dispatched.result.providerId,
    };

    // 16. Session bindings are deterministic and tampered sessions are rejected.
    const first = await runtimeWorker.agent.invoke({
      taskId: 'minimal-session-task',
      prompt: 'first',
    });
    const second = await runtimeWorker.agent.invoke({
      taskId: 'minimal-session-task',
      prompt: 'second',
    });
    assert.equal(first.sessionId, second.sessionId);
    assert.match(first.sessionId, /^ses_eng-[a-f0-9]{24}-1$/);
    let sessionErrorCode = null;
    try {
      await runtimeWorker.agent.invoke({
        taskId: 'minimal-session-task',
        prompt: 'bad session',
        sessionId: 'ses_eng-tampered-1',
      });
    } catch (error) {
      sessionErrorCode = error.code;
      assert.equal(error.cause && error.cause.code, 'gateway.session_identity_mismatch');
    }
    assert.equal(sessionErrorCode, 'agent.inference_failed');
    report.checks.sessionBindings = true;

    // 15. Provider error handling through the same Gateway/agent path.
    const errorRoot = path.join(root, 'error');
    fs.mkdirSync(errorRoot, { recursive: true });
    const errorStore = createInferenceResultStore(path.join(errorRoot, 'error-results.json'));
    const errorRouter = createProviderRouter({
      statePath: path.join(errorRoot, 'error-router.json'),
      inferenceResultStore: errorStore,
      timeoutMs: 1000,
      maxAttempts: 1,
    });
    errorRouter.register({
      id: 'failing-provider',
      async discover() { return [{ id: 'failing-model', capabilities: ['completion'] }]; },
      async execute() {
        throw Object.assign(new Error('bounded provider failure'), { code: 'provider.provider_error' });
      },
    });
    await errorRouter.discover();
    const errorGateway = createGalaxyInferenceGateway({
      providerRouter: errorRouter,
      inferenceResultStore: errorStore,
    });
    const errorFactory = createAgentFactory({
      registry: createAgentRegistry(path.join(errorRoot, 'error-registry.json')),
      inferenceGateway: errorGateway,
      inferenceResultStore: errorStore,
    });
    const failing = errorFactory.createAgent(providerSpec({
      id: 'minimal-failing-worker',
      modelRequirements: { requiredCapabilities: ['completion'], providers: ['failing-provider'] },
    }));
    let providerErrorCode = null;
    try {
      await failing.agent.invoke({ taskId: 'minimal-provider-error', prompt: 'error probe' });
    } catch (error) {
      providerErrorCode = error.code;
    }
    assert.equal(providerErrorCode, 'agent.inference_failed');
    report.checks.providerErrorHandling = true;

    // Swarm minimal integration: registered factory agents become swarm members.
    const swarm = createSwarmIntelligence({
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
    });
    for (const created of [architect, planner, runtimeWorker]) {
      swarm.registerMember({
        id: created.agent.id,
        role: created.agent.role,
        capabilities: created.agent.config.capabilities,
      });
    }
    const coordination = await swarm.coordinate({
      taskId: 'minimal-swarm-task',
      objective: 'Coordinate a bounded three-agent verification plan.',
    });
    assert.deepEqual(coordination.memberIds.sort(), [
      'minimal-architect',
      'minimal-planner',
      'minimal-runtime-worker',
    ].sort());
    assert.equal(coordination.inference.status, 'SUCCEEDED');
    report.checks.swarmIntegration = true;

    // 17 + scheduler recovery: three cycles, restart, same session, completed task skipped.
    const schedulerStatePath = path.join(root, 'scheduler-state.json');
    const schedulerTask = {
      taskId: 'minimal-scheduler-task',
      title: 'Minimal scheduler task',
      description: 'Reply with only: ok',
      inferencePrompt: 'Reply with only: ok',
      requiredCapabilities: ['completion'],
      requiredInferences: 3,
      allowedFileScope: [],
      acceptanceCriteria: ['Bounded scheduler completion.'],
    };
    const taskSource = async () => [schedulerTask];
    const scheduler1 = createAutonomousProviderScheduler({
      providerRouter: router,
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
      statePath: schedulerStatePath,
      intervalMs: 0,
      taskSource,
    });
    const cycle1 = await scheduler1.runCycle('minimal_cycle_1');
    assert.equal(cycle1.tasksProcessed[0].state, 'continued');
    const sessionAfterCycle1 = cycle1.tasksProcessed[0].sessionId;
    await scheduler1.stop();

    const scheduler2 = createAutonomousProviderScheduler({
      providerRouter: router,
      inferenceGateway: gateway,
      inferenceResultStore: resultStore,
      statePath: schedulerStatePath,
      intervalMs: 0,
      taskSource,
    });
    const recovered = scheduler2.recover();
    assert.ok(recovered.activeTaskIds.includes('minimal-scheduler-task'));
    assert.equal(recovered.activeTasks['minimal-scheduler-task'].sessionId, sessionAfterCycle1);
    const cycle2 = await scheduler2.runCycle('minimal_cycle_2_restarted');
    assert.equal(cycle2.tasksProcessed[0].state, 'continued');
    assert.equal(cycle2.tasksProcessed[0].sessionId, sessionAfterCycle1);
    const cycle3 = await scheduler2.runCycle('minimal_cycle_3');
    assert.equal(cycle3.tasksProcessed[0].state, 'completed');
    assert.equal(cycle3.tasksProcessed[0].sessionId, sessionAfterCycle1);
    const callsBeforeSkipCycle = providerCalls;
    const cycle4 = await scheduler2.runCycle('minimal_cycle_4_completed_skip');
    assert.ok(cycle4.actions.includes('skip_completed:minimal-scheduler-task'));
    assert.equal(providerCalls, callsBeforeSkipCycle);
    const schedulerStatus = scheduler2.status();
    assert.ok(schedulerStatus.completedTaskIds.includes('minimal-scheduler-task'));
    report.checks.schedulerRecoveryAndNoRepeat = true;
    report.details.scheduler = {
      sessionId: sessionAfterCycle1,
      cycles: [cycle1.cycleId, cycle2.cycleId, cycle3.cycleId, cycle4.cycleId],
      completedTaskIds: schedulerStatus.completedTaskIds,
      providerCallsAfterCompletionSkip: providerCalls - callsBeforeSkipCycle,
    };

    report.allPassed = true;
    report.providerCalls = providerCalls;
    const json = JSON.stringify(report, null, 2);
    if (OUTPUT_PATH) {
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
    }
    console.log(json);
  } catch (error) {
    report.error = String(error && error.stack || error).slice(0, 4000);
    const json = JSON.stringify(report, null, 2);
    if (OUTPUT_PATH) {
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
    }
    console.error(error && error.stack || error);
    process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();
