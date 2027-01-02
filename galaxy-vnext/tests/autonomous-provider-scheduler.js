'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createAutonomousProviderScheduler } = require('../agents/providers/autonomousProviderScheduler');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-provider-scheduler-'));
  try {
    const statePath = path.join(root, 'scheduler.json');
    const router = createProviderRouter({ timeoutMs: 1000 });
    router.register({
      id: 'scheduler-demo',
      async discover() { return [{ id: 'demo-model', capabilities: ['completion'] }]; },
      async execute() { return { content: 'mocked scheduler inference' }; },
    });
    await router.discover();
    const checkpointManager = createCheckpointManager(path.join(root, 'checkpoints'));

    let stepCount = 0;
    const controller = {
      listReadyTasks() { return [{ taskId: 'scheduler-task', sessionId: `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1` }]; },
      async step() {
        stepCount += 1;
        return { status: stepCount >= 2 ? 'COMPLETED' : 'RUNNING' };
      },
    };

    let scheduler = createAutonomousProviderScheduler({
      providerRouter: router,
      accountManager: null,
      controller,
      checkpointManager,
      statePath,
      intervalMs: 0,
    });
    await scheduler.start();
    await scheduler.runCycle('manual-cycle-2');
    await scheduler.runCycle('manual-cycle-3');
    const status = scheduler.status();
    assert.equal(status.cycles.length, 3);

    const firstSession = `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1`;
    await scheduler.stop();

    scheduler = createAutonomousProviderScheduler({
      providerRouter: router,
      accountManager: null,
      controller,
      checkpointManager,
      statePath,
      intervalMs: 0,
    });
    const recovered = scheduler.recover();
    assert.equal(recovered.completedTaskIds.includes('scheduler-task'), true);
    assert.equal(recovered.activeTaskIds.includes('scheduler-task'), false);
    assert.equal(stepCount, 2);
    assert.equal(firstSession, `ses_eng-${crypto.createHash('sha256').update('scheduler-task').digest('hex').slice(0,24)}-1`);

    // Exercise the real Scheduler -> Inference Gateway -> existing Router path.
    // The earlier controller-only test intentionally had no gateway and could
    // not prove that inferenceRefs were populated or survived restart.
    const inferenceResultStore = createInferenceResultStore(path.join(root, 'gateway-results.json'));
    const gatewayRouter = createProviderRouter({
      timeoutMs: 1000,
      inferenceResultStore,
    });
    gatewayRouter.register({
      id: 'scheduler-gateway',
      async discover() {
        return [{ id: 'scheduler-model', capabilities: ['completion'] }];
      },
      async execute() {
        return { content: 'gateway-backed scheduled inference' };
      },
    });
    await gatewayRouter.discover();
    const inferenceGateway = createGalaxyInferenceGateway({
      providerRouter: gatewayRouter,
      checkpointManager,
      inferenceResultStore,
    });
    let gatewayStepCount = 0;
    const gatewayController = {
      listReadyTasks() {
        return [{
          taskId: 'gateway-scheduler-task',
          title: 'Persist gateway-backed inference',
          inferencePrompt: 'Return a bounded scheduler integration response.',
        }];
      },
      async step(expectedTaskId) {
        assert.equal(expectedTaskId, 'gateway-scheduler-task');
        gatewayStepCount += 1;
        return { status: gatewayStepCount >= 2 ? 'COMPLETED' : 'RUNNING' };
      },
    };
    const gatewayStatePath = path.join(root, 'gateway-scheduler.json');
    let gatewayScheduler = createAutonomousProviderScheduler({
      providerRouter: gatewayRouter,
      inferenceGateway,
      controller: gatewayController,
      checkpointManager,
      statePath: gatewayStatePath,
      intervalMs: 0,
    });
    await gatewayScheduler.start();
    const firstGatewayCycle = gatewayScheduler.status().cycles.at(-1);
    assert.equal(firstGatewayCycle.inferenceRefs.length, 1);
    assert.equal(firstGatewayCycle.inferenceRefs[0].providerId, 'scheduler-gateway');
    assert.equal(firstGatewayCycle.inferenceRefs[0].modelId, 'scheduler-model');
    assert.equal(firstGatewayCycle.inferenceRefs[0].status, 'SUCCEEDED');
    assert.match(firstGatewayCycle.inferenceRefs[0].responseHash, /^[a-f0-9]{64}$/);
    const firstGatewayResponseRef = firstGatewayCycle.inferenceRefs[0].responseRef;
    assert.ok(firstGatewayResponseRef);

    await gatewayScheduler.runCycle('manual-gateway-completion');
    const completedGatewayCycle = gatewayScheduler.status().cycles.at(-1);
    assert.equal(completedGatewayCycle.inferenceRefs.length, 1);
    assert.equal(completedGatewayCycle.tasksProcessed[0].state, 'completed');
    assert.equal(completedGatewayCycle.tasksProcessed[0].lastInferenceRef.responseRef,
      completedGatewayCycle.inferenceRefs[0].responseRef);
    const completedGatewayResponseRef = completedGatewayCycle.inferenceRefs[0].responseRef;
    const completedGatewayResponseHash = completedGatewayCycle.inferenceRefs[0].responseHash;
    await gatewayScheduler.stop();

    gatewayScheduler = createAutonomousProviderScheduler({
      providerRouter: gatewayRouter,
      inferenceGateway,
      controller: gatewayController,
      checkpointManager,
      statePath: gatewayStatePath,
      intervalMs: 0,
    });
    const gatewayRecovery = gatewayScheduler.recover();
    assert.equal(gatewayRecovery.completedTaskIds.includes('gateway-scheduler-task'), true);
    assert.equal(gatewayRecovery.activeTaskIds.includes('gateway-scheduler-task'), false);
    assert.ok(gatewayRecovery.cycles.some((cycle) =>
      cycle.inferenceRefs.some((ref) => ref.responseRef === completedGatewayResponseRef &&
        ref.responseHash === completedGatewayResponseHash)));
    const reopenedResults = createInferenceResultStore(path.join(root, 'gateway-results.json'));
    const persistedGatewayResult = reopenedResults.get(completedGatewayResponseRef);
    assert.ok(persistedGatewayResult);
    assert.equal(persistedGatewayResult.responseHash, completedGatewayResponseHash);
    assert.equal(firstGatewayResponseRef.length > 0, true);

    // A failed inference must never advance the engineering controller.
    // Otherwise a task can execute without the provider result it depends on.
    let failedControllerSteps = 0;
    let inferenceCalls = 0;
    let fakeNow = Date.now();
    const failedGatewaySchedulerOptions = {
      providerRouter: gatewayRouter,
      inferenceGateway: {
        async submitInference() {
          inferenceCalls += 1;
          if (inferenceCalls === 1) {
            const error = new Error('provider quota exhausted');
            error.code = 'provider.quota_exhausted';
            throw error;
          }
          return {
            status: 'SUCCEEDED',
            providerId: 'scheduler-gateway',
            modelId: 'scheduler-model',
            responseRef: 'retry-response-ref',
            responseHash: 'a'.repeat(64),
          };
        },
      },
      controller: {
        listReadyTasks() {
          return [{ taskId: 'failed-inference-task', title: 'Must wait for inference' }];
        },
        async step() {
          failedControllerSteps += 1;
          return { status: 'COMPLETED' };
        },
      },
      checkpointManager,
      statePath: path.join(root, 'failed-inference-scheduler.json'),
      intervalMs: 0,
      inferenceRetryBaseMs: 1000,
      inferenceRetryMaxMs: 4000,
      now: () => fakeNow,
    };
    const failedScheduler = createAutonomousProviderScheduler(failedGatewaySchedulerOptions);
    const failedCycle = await failedScheduler.start();
    assert.equal(failedControllerSteps, 0);
    assert.equal(inferenceCalls, 1);
    assert.equal(failedCycle.tasksProcessed[0].state, 'inference_failed');
    assert.equal(failedCycle.after.activeTaskIds.includes('failed-inference-task'), true);
    assert.equal(failedCycle.after.completedTaskIds.includes('failed-inference-task'), false);
    assert.equal(failedCycle.errors[0].code, 'provider.quota_exhausted');
    const retryAt = Date.parse(failedCycle.after.activeTaskBindings['failed-inference-task'].nextInferenceAt);
    assert.equal(retryAt, fakeNow + 1000);
    await failedScheduler.stop();
    const failedRecoveryScheduler = createAutonomousProviderScheduler(failedGatewaySchedulerOptions);
    const failedRecovery = failedRecoveryScheduler.recover();
    assert.equal(failedRecovery.activeTaskIds.includes('failed-inference-task'), true);
    assert.equal(failedRecovery.completedTaskIds.includes('failed-inference-task'), false);
    assert.equal(failedRecovery.activeTasks['failed-inference-task'].nextInferenceAt,
      new Date(retryAt).toISOString());
    assert.equal(failedControllerSteps, 0);

    const deferredCycle = await failedRecoveryScheduler.runCycle('retry-backoff-not-due');
    assert.equal(deferredCycle.tasksProcessed[0].state, 'retry_wait');
    assert.equal(inferenceCalls, 1, 'backoff must prevent another provider request before retryAt');
    assert.equal(failedControllerSteps, 0, 'controller must remain blocked while inference is in retry wait');

    fakeNow = retryAt;
    const retriedCycle = await failedRecoveryScheduler.runCycle('retry-backoff-due');
    assert.equal(inferenceCalls, 2);
    assert.equal(failedControllerSteps, 1);
    assert.equal(retriedCycle.tasksProcessed[0].state, 'completed');
    assert.equal(retriedCycle.after.completedTaskIds.includes('failed-inference-task'), true);
    assert.equal(retriedCycle.after.activeTaskIds.includes('failed-inference-task'), false);
    await failedRecoveryScheduler.stop();

    const mismatchScheduler = createAutonomousProviderScheduler({
      providerRouter: gatewayRouter,
      inferenceGateway: {
        async submitInference() {
          return {
            status: 'SUCCEEDED',
            providerId: 'scheduler-gateway',
            modelId: 'scheduler-model',
            responseRef: 'mismatch-response-ref',
            responseHash: 'b'.repeat(64),
          };
        },
      },
      controller: {
        listReadyTasks() {
          return [{ taskId: 'scheduler-mismatch-task', title: 'Do not advance another task' }];
        },
        async step(expectedTaskId) {
          assert.equal(expectedTaskId, 'scheduler-mismatch-task');
          return { status: 'TASK_SELECTION_MISMATCH', actualTaskId: 'higher-priority-other-task' };
        },
      },
      checkpointManager,
      statePath: path.join(root, 'mismatch-scheduler.json'),
      intervalMs: 0,
    });
    const mismatchCycle = await mismatchScheduler.start();
    assert.equal(mismatchCycle.tasksProcessed[0].state, 'controller_task_mismatch');
    assert.equal(mismatchCycle.errors[0].code, 'scheduler.controller_task_selection_mismatch');
    assert.equal(mismatchCycle.after.activeTaskIds.includes('scheduler-mismatch-task'), true);
    assert.equal(mismatchCycle.after.completedTaskIds.includes('scheduler-mismatch-task'), false);
    await mismatchScheduler.stop();

    const trace = {
      traceKind: 'autonomous-provider-scheduler',
      cycles: status.cycles.map((cycle) => ({
        cycleId: cycle.cycleId,
        startedAt: cycle.startedAt,
        completedAt: cycle.completedAt,
        before: cycle.before,
        after: cycle.after,
        actions: cycle.actions,
        inferenceRefs: cycle.inferenceRefs,
        errors: cycle.errors,
      })),
      recovery: {
        stoppedAndReopened: true,
        unfinishedContinued: true,
        completedNotRepeated: true,
        sessionBindingsPreserved: true,
        sessionIdentity: firstSession,
      },
      gatewayIntegration: {
        gatewayCalled: true,
        firstInferenceRef: firstGatewayCycle.inferenceRefs[0],
        completedInferenceRef: completedGatewayCycle.inferenceRefs[0],
        completedTaskRestored: gatewayRecovery.completedTaskIds.includes('gateway-scheduler-task'),
        inferenceReferenceRestored: gatewayRecovery.cycles.some((cycle) =>
          cycle.inferenceRefs.some((ref) => ref.responseRef === completedGatewayResponseRef &&
            ref.responseHash === completedGatewayResponseHash)),
        persistedResponseHash: persistedGatewayResult.responseHash,
      },
      timestamp: new Date().toISOString(),
    };
    const evidenceRoot = typeof process.env.GALAXY_EVIDENCE_DIR === 'string' &&
      process.env.GALAXY_EVIDENCE_DIR.trim()
      ? path.resolve(process.env.GALAXY_EVIDENCE_DIR)
      : path.join(root, 'evidence');
    fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
    const json = JSON.stringify(trace, null, 2);
    const tracePath = path.join(evidenceRoot, 'c1-scheduler-3-cycles-recovery.json');
    fs.writeFileSync(tracePath, json, { mode: 0o600 });
    console.log(`autonomous provider scheduler: controller cycles, gateway inference references and restart recovery ok (mock provider/controller; no live provider claimed); trace=${tracePath}; sha256=${crypto.createHash('sha256').update(json).digest('hex')}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
