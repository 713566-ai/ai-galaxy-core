'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { gatewaySessionId } = require('../engineering/gatewayIntegration');

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function createAutonomousProviderScheduler(options = {}) {
  const providerRouter = options.providerRouter;
  const accountManager = options.accountManager || null;
  const controller = options.controller || null;
  const checkpointManager = options.checkpointManager || null;
  const inferenceGateway = options.inferenceGateway || null;
  const statePath = options.statePath;
  if (!providerRouter || typeof providerRouter.discover !== 'function' ||
      typeof providerRouter.candidates !== 'function') {
    throw new TypeError('existing Provider Router is required');
  }
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  if (typeof statePath !== 'string' || !path.isAbsolute(statePath)) {
    throw new TypeError('scheduler statePath must be absolute');
  }
  const fsApi = options.fs || fs;
  const intervalMs = Number.isSafeInteger(options.intervalMs) ? options.intervalMs : 30_000;
  const inferenceRetryBaseMs = Number.isSafeInteger(options.inferenceRetryBaseMs) && options.inferenceRetryBaseMs > 0
    ? options.inferenceRetryBaseMs : 5_000;
  const inferenceRetryMaxMs = Number.isSafeInteger(options.inferenceRetryMaxMs) && options.inferenceRetryMaxMs > 0
    ? Math.max(inferenceRetryBaseMs, options.inferenceRetryMaxMs) : 300_000;
  const nowMs = typeof options.now === 'function' ? options.now : Date.now;

  function recordInferenceFailure(active, code, message) {
    const priorFailures = Number.isSafeInteger(active.inferenceFailureCount) && active.inferenceFailureCount > 0
      ? active.inferenceFailureCount : 0;
    active.inferenceFailureCount = Math.min(priorFailures + 1, 31);
    const exponent = Math.min(active.inferenceFailureCount - 1, 30);
    const delayMs = Math.min(inferenceRetryMaxMs, inferenceRetryBaseMs * (2 ** exponent));
    active.nextInferenceAt = new Date(nowMs() + delayMs).toISOString();
    active.lastInferenceError = { code, message: String(message || '').slice(0, 2048) };
    active.updatedAt = new Date().toISOString();
  }
  const target = path.resolve(statePath);
  let timer = null;
  let running = false;
  let stopped = true;
  let state = {
    version: 1,
    revision: 0,
    status: 'STOPPED',
    completedTaskIds: [],
    activeTasks: {},
    cycles: [],
  };

  function persist(next) {
    const body = { ...next, savedAt: new Date().toISOString() };
    const record = { ...body, checksum: sha256(JSON.stringify(body)) };
    fsApi.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    const temp = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, JSON.stringify(record));
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd);
      fd = undefined;
      fsApi.renameSync(temp, target);
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  try {
    const saved = JSON.parse(fsApi.readFileSync(target, 'utf8'));
    const { checksum, ...body } = saved || {};
    if (!saved || saved.version !== 1 || checksum !== sha256(JSON.stringify(body)) ||
        !Array.isArray(saved.completedTaskIds) || !Array.isArray(saved.cycles) ||
        !saved.activeTasks || typeof saved.activeTasks !== 'object') {
      throw new Error('provider scheduler state is corrupt');
    }
    state = body;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  function bindingSnapshot() {
    return Object.fromEntries(Object.entries(state.activeTasks).map(([taskId, value]) => [taskId, {
      sessionId: value.sessionId,
      attemptId: value.attemptId,
      attemptCount: value.attemptCount,
      inferenceCount: value.inferenceCount || 0,
      inferenceFailureCount: value.inferenceFailureCount || 0,
      nextInferenceAt: value.nextInferenceAt || null,
      lastInferenceError: value.lastInferenceError || null,
      lastInferenceRef: value.lastInferenceRef || null,
    }]));
  }

  async function resolveTasks() {
    let tasks = [];
    if (controller && typeof controller.listReadyTasks === 'function') {
      tasks = controller.listReadyTasks();
    } else if (controller && typeof controller.status === 'function') {
      const snapshot = controller.status();
      if (snapshot && Array.isArray(snapshot.tasks)) tasks = snapshot.tasks;
    }
    if ((!Array.isArray(tasks) || !tasks.length) && Array.isArray(options.tasks)) {
      tasks = options.tasks.slice();
    }
    if ((!Array.isArray(tasks) || !tasks.length) && typeof options.taskSource === 'function') {
      const sourced = await options.taskSource();
      if (Array.isArray(sourced)) tasks = sourced;
    }
    return Array.isArray(tasks) ? tasks : [];
  }

  async function runCycle(reason = 'scheduled') {
    if (running) return { status: 'IN_FLIGHT', cycleId: null };
    running = true;
    const cycleId = `psc_${crypto.randomUUID()}`;
    const startedAt = new Date().toISOString();
    const before = {
      status: state.status,
      activeTaskIds: Object.keys(state.activeTasks),
      completedTaskIds: state.completedTaskIds.slice(),
      activeTaskBindings: bindingSnapshot(),
    };
    const trace = {
      cycleId,
      startedAt,
      reason,
      before,
      actions: [],
      tasksProcessed: [],
      errors: [],
      inferenceRefs: [],
    };
    let inferenceErrorForCycle = false;
    try {
      await providerRouter.discover();
      trace.actions.push('provider_discovery');
      if (accountManager && typeof accountManager.refresh === 'function') {
        await accountManager.refresh();
        trace.actions.push('account_refresh');
      }
      const tasks = await resolveTasks();
      for (const task of tasks.slice(0, 8)) {
        if (!task || typeof task.taskId !== 'string') continue;
        if (state.completedTaskIds.includes(task.taskId)) {
          trace.actions.push(`skip_completed:${task.taskId}`);
          trace.tasksProcessed.push({ taskId: task.taskId, state: 'skipped_completed' });
          continue;
        }
        const existing = state.activeTasks[task.taskId];
        const requestedAttempt = Number.isSafeInteger(task.attemptCount) && task.attemptCount > 0
          ? task.attemptCount : 1;
        const attemptCount = existing && Number.isSafeInteger(existing.attemptCount) &&
          existing.attemptCount > 0 ? existing.attemptCount : requestedAttempt;
        if (existing) {
          if (!existing.sessionId) existing.sessionId = gatewaySessionId(task.taskId, attemptCount);
          if (!existing.attemptCount) existing.attemptCount = attemptCount;
          if (!existing.attemptId) existing.attemptId = `${task.taskId}:${attemptCount}`;
          trace.actions.push(`resume_active:${task.taskId}`);
        } else {
          state.activeTasks[task.taskId] = {
            taskId: task.taskId,
            sessionId: gatewaySessionId(task.taskId, attemptCount),
            attemptId: `${task.taskId}:${attemptCount}`,
            attemptCount,
            inferenceCount: 0,
            inferenceFailureCount: 0,
            nextInferenceAt: null,
            lastInferenceError: null,
            inferenceRefs: [],
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          trace.actions.push(`started:${task.taskId}`);
        }
        const active = state.activeTasks[task.taskId];
        if (inferenceGateway && typeof active.nextInferenceAt === 'string') {
          const retryAtMs = Date.parse(active.nextInferenceAt);
          const currentTimeMs = nowMs();
          if (Number.isFinite(retryAtMs) && retryAtMs > currentTimeMs) {
            trace.actions.push(`inference_retry_wait:${task.taskId}:${active.nextInferenceAt}`);
            trace.tasksProcessed.push({
              taskId: task.taskId,
              state: 'retry_wait',
              retryAt: active.nextInferenceAt,
              retryInMs: retryAtMs - currentTimeMs,
              lastInferenceError: active.lastInferenceError || null,
            });
            break;
          }
        }
        let checkpointRef = null;
        if (checkpointManager && typeof checkpointManager.write === 'function') {
          const cp = checkpointManager.write({
            taskId: task.taskId,
            stage: 'scheduler_cycle',
            completedOperations: [],
            changedFiles: [],
            repositoryState: [],
            testResults: [],
            pendingOperations: ['continue_existing_controller_task'],
            agentId: 'provider-scheduler',
            provider: active.lastInferenceRef && active.lastInferenceRef.providerId || null,
            attemptCount: active.attemptCount,
            attemptId: active.attemptId,
            sessionId: active.sessionId,
            errors: [],
            nextAction: 'continue controller task',
            resumeInstructions: 'Resume only from persisted checkpoint and existing session binding.',
          });
          checkpointRef = cp.checksum;
          trace.actions.push(`checkpoint:${checkpointRef}`);
        }
        let inferenceFailed = false;
        if (inferenceGateway) {
          const prompt = typeof task.inferencePrompt === 'string' && task.inferencePrompt.trim()
            ? task.inferencePrompt
            : typeof task.description === 'string' && task.description.trim()
              ? task.description
              : typeof task.title === 'string' && task.title.trim()
                ? task.title : `Continue scheduled inference task ${task.taskId}.`;
          try {
            const result = await inferenceGateway.submitInference({
              taskId: task.taskId,
              sessionId: active.sessionId,
              attemptCount: active.attemptCount,
              agentId: 'provider-scheduler',
              title: String(task.title || `Scheduled inference ${task.taskId}`).slice(0, 256),
              prompt: prompt.slice(0, 32768),
              contextRef: String(task.contextRef || task.description || task.title || task.taskId).slice(0, 8192),
              allowedFileScope: Array.isArray(task.allowedFileScope) ? task.allowedFileScope.slice() : [],
              acceptanceCriteria: Array.isArray(task.acceptanceCriteria) && task.acceptanceCriteria.length
                ? task.acceptanceCriteria.slice() : ['Return a bounded scheduled inference response.'],
              requiredCapabilities: Array.isArray(task.requiredCapabilities) && task.requiredCapabilities.length
                ? task.requiredCapabilities.slice() : ['completion'],
            });
            const ref = {
              taskId: task.taskId,
              attemptId: result.attemptId || null,
              sessionId: result.sessionId || active.sessionId,
              providerId: result.providerId || null,
              modelId: result.modelId || null,
              accountRef: result.accountRef || null,
              responseRef: result.responseRef || null,
              responseHash: result.responseHash || null,
              status: result.status || null,
              checkpointRef: result.checkpointRef || checkpointRef,
              timestamp: new Date().toISOString(),
            };
            trace.inferenceRefs.push(ref);
            active.inferenceRefs = (Array.isArray(active.inferenceRefs) ? active.inferenceRefs : [])
              .concat([ref]).slice(-16);
            active.lastInferenceRef = ref;
            active.updatedAt = new Date().toISOString();
            if (result.status === 'SUCCEEDED') {
              active.inferenceCount = (active.inferenceCount || 0) + 1;
              active.inferenceFailureCount = 0;
              active.nextInferenceAt = null;
              active.lastInferenceError = null;
              trace.actions.push(`inference_succeeded:${task.taskId}:${ref.responseRef || ref.attemptId}`);
            } else {
              inferenceFailed = true;
              inferenceErrorForCycle = true;
              const failureCode = result.error || 'scheduler.inference_failed';
              const failureMessage = `Inference status ${result.status || 'UNKNOWN'}`;
              recordInferenceFailure(active, failureCode, failureMessage);
              trace.actions.push(`inference_failed:${task.taskId}:${result.status || 'UNKNOWN'}`);
              trace.errors.push({
                code: failureCode,
                taskId: task.taskId,
                message: failureMessage,
              });
            }
          } catch (error) {
            inferenceFailed = true;
            inferenceErrorForCycle = true;
            const code = error && typeof error.code === 'string' ? error.code : 'scheduler.inference_error';
            const message = String(error && error.message || error).slice(0, 2048);
            recordInferenceFailure(active, code, message);
            trace.actions.push(`inference_error:${task.taskId}:${code}`);
            trace.errors.push({
              code,
              taskId: task.taskId,
              message,
            });
          }
        }
        if (controller && typeof controller.step === 'function' && !inferenceFailed) {
          const step = await controller.step(task.taskId);
          if (step && step.status === 'TASK_SELECTION_MISMATCH') {
            inferenceErrorForCycle = true;
            trace.actions.push(`controller_task_selection_mismatch:${task.taskId}:${step.actualTaskId || 'none'}`);
            trace.errors.push({
              code: 'scheduler.controller_task_selection_mismatch',
              taskId: task.taskId,
              actualTaskId: step.actualTaskId || null,
              message: 'Controller selected a different task; no controller work was advanced.',
            });
            trace.tasksProcessed.push({ taskId: task.taskId, state: 'controller_task_mismatch' });
            break;
          }
          if (step && step.status === 'COMPLETED') {
            if (!state.completedTaskIds.includes(task.taskId)) state.completedTaskIds.push(task.taskId);
            delete state.activeTasks[task.taskId];
            trace.actions.push(`completed:${task.taskId}`);
            trace.tasksProcessed.push({
              taskId: task.taskId,
              state: 'completed',
              sessionId: active.sessionId,
              attemptId: active.attemptId,
              lastInferenceRef: active.lastInferenceRef || null,
            });
          } else {
            trace.actions.push(`continued:${task.taskId}:${step && step.status || 'unknown'}`);
            trace.tasksProcessed.push({
              taskId: task.taskId,
              state: 'continued',
              sessionId: active.sessionId,
              attemptId: active.attemptId,
              lastInferenceRef: active.lastInferenceRef || null,
            });
          }
        } else if (inferenceGateway) {
          const required = Number.isSafeInteger(task.requiredInferences) && task.requiredInferences > 0
            ? task.requiredInferences : 1;
          if (!inferenceFailed && (active.inferenceCount || 0) >= required) {
            if (!state.completedTaskIds.includes(task.taskId)) state.completedTaskIds.push(task.taskId);
            delete state.activeTasks[task.taskId];
            trace.actions.push(`completed:${task.taskId}`);
            trace.tasksProcessed.push({
              taskId: task.taskId,
              state: 'completed',
              sessionId: active.sessionId,
              attemptId: active.attemptId,
              lastInferenceRef: active.lastInferenceRef || null,
            });
          } else {
            trace.actions.push(`continued:${task.taskId}:${active.inferenceCount || 0}_of_${required}`);
            trace.tasksProcessed.push({
              taskId: task.taskId,
              state: inferenceFailed ? 'inference_failed' : 'continued',
              sessionId: active.sessionId,
              attemptId: active.attemptId,
              lastInferenceRef: active.lastInferenceRef || null,
            });
          }
        }
        if (inferenceFailed) break;
      }
      trace.actions.push('provider_router_ready');
    } catch (error) {
      inferenceErrorForCycle = true;
      trace.errors.push({
        code: error && error.code || 'scheduler_error',
        message: String(error && error.message || '').slice(0, 2048),
      });
    } finally {
      const completedAt = new Date().toISOString();
      const after = {
        status: state.status,
        activeTaskIds: Object.keys(state.activeTasks),
        completedTaskIds: state.completedTaskIds.slice(),
        activeTaskBindings: bindingSnapshot(),
      };
      trace.completedAt = completedAt;
      trace.after = after;
      trace.latencyMs = Date.parse(completedAt) - Date.parse(startedAt);
      state.revision += 1;
      state.status = inferenceErrorForCycle ? 'ERROR' : 'RUNNING';
      state.cycles.push(trace);
      if (state.cycles.length > 512) state.cycles.splice(0, state.cycles.length - 512);
      persist(state);
      running = false;
    }
    return state.cycles.at(-1);
  }

  async function start() {
    stopped = false;
    state.status = 'RUNNING';
    persist(state);
    if (intervalMs > 0) {
      timer = setInterval(() => { runCycle('interval').catch(() => {}); }, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
    return runCycle('startup');
  }

  async function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    state.status = 'STOPPED';
    persist(state);
  }

  function recover() {
    state.status = 'RECOVERED';
    persist(state);
    return {
      status: 'RECOVERED',
      activeTaskIds: Object.keys(state.activeTasks),
      activeTasks: bindingSnapshot(),
      completedTaskIds: state.completedTaskIds.slice(),
      cycles: state.cycles.slice(-16),
    };
  }

  function status() {
    return {
      status: state.status,
      revision: state.revision,
      activeTasks: Object.fromEntries(Object.entries(state.activeTasks).map(([key, value]) => [key, { ...value }])),
      completedTaskIds: state.completedTaskIds.slice(),
      cycles: state.cycles.slice(-16),
    };
  }

  return Object.freeze({ start, stop, recover, runCycle, status, stopped: () => stopped, statePath: target });
}

module.exports = { createAutonomousProviderScheduler };
