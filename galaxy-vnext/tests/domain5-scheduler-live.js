'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createOllamaProvider } = require('../agents/engineering/ollamaProvider');
const { createAutonomousProviderScheduler } = require('../agents/providers/autonomousProviderScheduler');

const OUTPUT_PATH = process.env.DOMAIN5_SCHEDULER_LIVE_OUTPUT || null;
const OLLAMA_URL = process.env.GALAXY_OLLAMA_URL || 'http://127.0.0.1:11434';
const STATE_ROOT = process.env.DOMAIN5_SCHEDULER_LIVE_STATE
  || `/data/data/com.termux/files/usr/tmp/opencode/domain5-scheduler-live-${Date.now()}`;

function summarizeCycle(trace) {
  return {
    cycleId: trace.cycleId,
    reason: trace.reason,
    startedAt: trace.startedAt,
    completedAt: trace.completedAt,
    latencyMs: trace.latencyMs,
    actions: trace.actions,
    tasksProcessed: trace.tasksProcessed,
    inferenceRefs: trace.inferenceRefs,
    errors: trace.errors,
    before: trace.before,
    after: trace.after,
  };
}

function bindingOf(status, taskId) {
  const active = status.activeTasks[taskId];
  return active ? {
    taskId,
    sessionId: active.sessionId,
    attemptId: active.attemptId,
    attemptCount: active.attemptCount,
    inferenceCount: active.inferenceCount,
    inferenceRefs: active.inferenceRefs,
  } : null;
}

async function main() {
  fs.rmSync(STATE_ROOT, { recursive: true, force: true });
  fs.mkdirSync(STATE_ROOT, { recursive: true, mode: 0o700 });
  const statePath = path.join(STATE_ROOT, 'scheduler-state.json');
  const resultStorePath = path.join(STATE_ROOT, 'inference-results.json');
  const routerStatePath = path.join(STATE_ROOT, 'router-state.json');
  const checkpointDir = path.join(STATE_ROOT, 'checkpoints');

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
  if (!candidates.length) throw new Error('no local Ollama candidate with completion capability');

  const checkpointManager = createCheckpointManager(checkpointDir);
  const inferenceGateway = createGalaxyInferenceGateway({
    providerRouter: router,
    checkpointManager,
    inferenceResultStore: resultStore,
  });

  const tasks = [
    {
      taskId: 'live-scheduler-continuing-task',
      title: 'Scheduler live continuing task',
      description: 'Reply with only: continue',
      inferencePrompt: 'Reply with only: continue',
      requiredCapabilities: ['completion'],
      requiredInferences: 3,
      allowedFileScope: [],
      acceptanceCriteria: ['Return a bounded scheduled inference response.'],
    },
    {
      taskId: 'live-scheduler-completed-task',
      title: 'Scheduler live single-cycle task',
      description: 'Reply with only: ok',
      inferencePrompt: 'Reply with only: ok',
      requiredCapabilities: ['completion'],
      requiredInferences: 1,
      allowedFileScope: [],
      acceptanceCriteria: ['Return a bounded scheduled inference response.'],
    },
  ];
  const taskSource = async () => tasks;

  const scheduler1 = createAutonomousProviderScheduler({
    providerRouter: router,
    checkpointManager,
    inferenceGateway,
    statePath,
    intervalMs: 0,
    taskSource,
  });

  const cycle1 = await scheduler1.runCycle('live_cycle_1');
  const stopResult = await scheduler1.stop();
  const statusAfterStop = scheduler1.status();
  const rawStateAfterStop = fs.readFileSync(statePath, 'utf8');

  const scheduler2 = createAutonomousProviderScheduler({
    providerRouter: router,
    checkpointManager,
    inferenceGateway,
    statePath,
    intervalMs: 0,
    taskSource,
  });
  const recovered = scheduler2.recover();
  const statusAfterReopen = scheduler2.status();
  const cycle2 = await scheduler2.runCycle('live_cycle_2_after_restart');
  const cycle3 = await scheduler2.runCycle('live_cycle_3');
  const statusAfterCycle3 = scheduler2.status();
  const rawStateAfterCycle3 = fs.readFileSync(statePath, 'utf8');

  const allCycles = [cycle1, cycle2, cycle3].map(summarizeCycle);
  const allRefs = allCycles.flatMap((cycle) => cycle.inferenceRefs || []);
  const liveRefs = allRefs.map((ref) => {
    const persisted = ref.responseRef ? resultStore.get(ref.responseRef) : null;
    const content = persisted && typeof persisted.responseText === 'string'
      ? persisted.responseText : '';
    return {
      ...ref,
      persisted: Boolean(persisted),
      persistedResponseHash: persisted && persisted.responseHash || null,
      persistedSessionId: persisted && persisted.sessionId || null,
      responsePresent: content.length > 0,
      contentBytes: Buffer.byteLength(content, 'utf8'),
      contentPreview: content.slice(0, 80),
    };
  });

  const continuingTaskId = 'live-scheduler-continuing-task';
  const completedTaskId = 'live-scheduler-completed-task';
  const bindingAfterCycle1 = bindingOf(statusAfterStop, continuingTaskId);
  const bindingAfterReopen = bindingOf(statusAfterReopen, continuingTaskId);
  const bindingAfterCycle3 = bindingOf(statusAfterCycle3, continuingTaskId);
  const completedTaskSkippedInCycle2 = allCycles[1].actions
    .includes(`skip_completed:${completedTaskId}`);
  const completedTaskSkippedInCycle3 = allCycles[2].actions
    .includes(`skip_completed:${completedTaskId}`);
  const completedTaskRefs = allRefs.filter((ref) => ref.taskId === completedTaskId);
  const continuingRefs = allRefs.filter((ref) => ref.taskId === continuingTaskId);
  const cycle1ContinuingState = allCycles[0].tasksProcessed
    .find((item) => item.taskId === continuingTaskId);
  const cycle2ContinuingState = allCycles[1].tasksProcessed
    .find((item) => item.taskId === continuingTaskId);
  const cycle3ContinuingState = allCycles[2].tasksProcessed
    .find((item) => item.taskId === continuingTaskId);
  const terminalBindingAfterCycle3 = {
    sessionId: cycle3ContinuingState && cycle3ContinuingState.sessionId || null,
    attemptId: cycle3ContinuingState && cycle3ContinuingState.attemptId || null,
  };

  const checks = {
    atLeastThreeCycles: allCycles.length >= 3 &&
      [cycle1, cycle2, cycle3].every((cycle) => Array.isArray(cycle.inferenceRefs) &&
        cycle.inferenceRefs.length > 0),
    allInferenceResultsPersisted: liveRefs.length === 4 &&
      liveRefs.every((ref) => ref.persisted && ref.responsePresent &&
        ref.status === 'SUCCEEDED' && ref.persistedResponseHash &&
        ref.responseHash === ref.persistedResponseHash),
    stopRestartContinueRecovery: Boolean(bindingAfterCycle1 && bindingAfterReopen &&
      bindingAfterCycle1.sessionId === bindingAfterReopen.sessionId &&
      bindingAfterCycle1.attemptId === bindingAfterReopen.attemptId) &&
      cycle1ContinuingState.state === 'continued' &&
      cycle2ContinuingState.state === 'continued' &&
      cycle3ContinuingState.state === 'completed',
    unfinishedTaskContinuedSameSession: Boolean(bindingAfterCycle1 && bindingAfterReopen &&
      bindingAfterCycle1.sessionId === bindingAfterReopen.sessionId &&
      bindingAfterReopen.sessionId === cycle2ContinuingState.sessionId &&
      cycle2ContinuingState.sessionId === cycle3ContinuingState.sessionId &&
      continuingRefs.length === 3 &&
      continuingRefs.every((ref) => ref.sessionId === bindingAfterReopen.sessionId)),
    sessionBindingsPreserved: bindingAfterCycle1.sessionId === bindingAfterReopen.sessionId &&
      bindingAfterReopen.sessionId === terminalBindingAfterCycle3.sessionId &&
      bindingAfterCycle1.attemptId === bindingAfterReopen.attemptId &&
      bindingAfterReopen.attemptId === terminalBindingAfterCycle3.attemptId &&
      bindingAfterCycle1.attemptCount === bindingAfterReopen.attemptCount &&
      bindingAfterReopen.attemptCount === 1,
    completedTaskNotRepeated: completedTaskSkippedInCycle2 && completedTaskSkippedInCycle3 &&
      completedTaskRefs.length === 1,
    providerRouterWasRealOllama: liveRefs.every((ref) => ref.providerId === 'ollama-local') &&
      liveRefs.every((ref) => ref.modelId === candidates[0].modelId),
  };
  const report = {
    timestamp: new Date().toISOString(),
    liveInference: true,
    liveInferenceProvider: {
      providerId: 'ollama-local',
      modelId: candidates[0].modelId,
      baseUrl: OLLAMA_URL,
      routerCandidates: candidates.map((candidate) => ({
        providerId: candidate.providerId,
        modelId: candidate.modelId,
      })),
    },
    statePaths: {
      root: STATE_ROOT,
      schedulerStatePath: statePath,
      routerStatePath,
      resultStorePath,
      checkpointDir,
    },
    cycles: allCycles,
    inferenceResults: liveRefs,
    recovery: {
      stopped: true,
      stopResult,
      schedulerReopenedFromPersistedState: true,
      recovered: {
        status: recovered.status,
        activeTaskIds: recovered.activeTaskIds,
        activeTasks: recovered.activeTasks,
        completedTaskIds: recovered.completedTaskIds,
      },
      statusAfterStopActiveTasks: statusAfterStop.activeTasks,
      statusAfterReopenActiveTasks: statusAfterReopen.activeTasks,
      statusAfterCycle3ActiveTasks: statusAfterCycle3.activeTasks,
      persistedStateBytesAfterStop: Buffer.byteLength(rawStateAfterStop, 'utf8'),
      persistedStateBytesAfterCycle3: Buffer.byteLength(rawStateAfterCycle3, 'utf8'),
    },
    bindings: {
      afterCycle1: bindingAfterCycle1,
      afterReopenBeforeCycle2: bindingAfterReopen,
      afterCycle3: bindingAfterCycle3,
      terminalTaskBindingAfterCycle3: terminalBindingAfterCycle3,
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
