'use strict';

// A kernel-independent control surface for durable engineering task and
// checkpoint state. This stage deliberately has no worker/process executor.
function createEngineeringRuntime({ ledger, checkpoints, verifyRepositoryState }) {
  if (!ledger || typeof ledger.list !== 'function' || typeof ledger.transition !== 'function' ||
      typeof ledger.attachCheckpoint !== 'function') throw new TypeError('persistent task ledger is required');
  if (!checkpoints || typeof checkpoints.write !== 'function' || typeof checkpoints.resume !== 'function') {
    throw new TypeError('checkpoint manager is required');
  }
  if (typeof verifyRepositoryState !== 'function') throw new TypeError('repository-state verifier is required');
  let started = false;
  let stopped = false;

  function requireStarted() {
    if (!started || stopped) throw new Error('engineering runtime is not running');
  }
  return Object.freeze({
    start() {
      if (started && !stopped) throw new Error('engineering runtime already started');
      started = true;
      stopped = false;
      return this.status();
    },
    stop() {
      if (stopped) return this.status();
      stopped = true;
      return this.status();
    },
    status() {
      return { running: started && !stopped, stopped, taskCount: ledger.list().length };
    },
    listTasks() { requireStarted(); return ledger.list(); },
    getTask(taskId) { requireStarted(); return ledger.get(taskId); },
    checkpointTask(taskId, checkpointInput) {
      requireStarted();
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      if (task.status !== 'RUNNING' && task.status !== 'VERIFYING' && task.status !== 'PAUSED') {
        throw new Error(`task cannot checkpoint in status ${task.status}`);
      }
      if (checkpointInput.taskId !== taskId) throw new Error('checkpoint taskId mismatch');
      const checkpoint = checkpoints.write(checkpointInput);
      const reference = `${taskId}:${checkpoint.checksum}`;
      ledger.attachCheckpoint(taskId, reference);
      return { checkpoint, task: ledger.get(taskId) };
    },
    pauseTask(taskId, reason = 'operator pause') {
      requireStarted();
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      if (task.status === 'PAUSED') return task;
      return ledger.transition(taskId, 'PAUSED', { failureInfo: { message: String(reason).slice(0, 2048) } });
    },
    resumeTask(taskId) {
      requireStarted();
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      if (task.status !== 'PAUSED') throw new Error(`task is not paused: ${taskId}`);
      if (!task.checkpointRef) throw new Error('task has no checkpoint reference');
      const resume = checkpoints.resume(taskId, verifyRepositoryState);
      if (!resume) throw new Error('checkpoint is missing');
      if (task.workerFence) {
        if (typeof ledger.recoverUnlaunchedWorkerFence !== 'function') {
          throw Object.assign(new Error('worker fence recovery is unavailable'), {
            code: 'worker.recovery_unavailable',
          });
        }
        ledger.recoverUnlaunchedWorkerFence(taskId, { checkpointVerified: true });
      }
      const updated = ledger.transition(taskId, 'ASSIGNED');
      return { task: updated, resume };
    },
  });
}

module.exports = { createEngineeringRuntime };
