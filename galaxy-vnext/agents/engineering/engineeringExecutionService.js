'use strict';

// Runs finite, serial batches of controller steps. It never spins indefinitely:
// a batch stops at idle/retry-wait or after maxSteps and must be resumed
// explicitly. A process restart recovers RUNNING as PAUSED.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_STEPS = 64;
const MAX_HISTORY = 64;
const MAX_BATCHES_PER_ACTIVATION = 64;
function json(value) { return JSON.stringify(value); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function createEngineeringExecutionService(controller, options = {}) {
  if (!controller || !['status', 'start', 'pause', 'resume', 'stop', 'step']
    .every((name) => typeof controller[name] === 'function')) {
    throw new TypeError('controller interface is required');
  }
  if (typeof options.statePath !== 'string' || !path.isAbsolute(options.statePath)) {
    throw new TypeError('statePath must be absolute');
  }
  const beforeStep = options.beforeStep || null;
  if (beforeStep !== null && typeof beforeStep !== 'function') {
    throw new TypeError('beforeStep must be a function');
  }
  const verificationInCycle = options.verificationInCycle || null;
  if (verificationInCycle !== null && typeof verificationInCycle !== 'function' &&
      (!verificationInCycle || typeof verificationInCycle.verifyExecution !== 'function')) {
    throw new TypeError('verificationInCycle must be a function or provide verifyExecution(result)');
  }
  const maxSteps = options.maxSteps === undefined ? 8 : options.maxSteps;
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > MAX_STEPS) throw new TypeError('maxSteps is invalid');
  const autoContinue = options.autoContinue === true;
  const retryDelayMs = options.retryDelayMs === undefined ? 30000 : options.retryDelayMs;
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 10 || retryDelayMs > 24 * 60 * 60 * 1000) {
    throw new TypeError('retryDelayMs is invalid');
  }
  const continuationDelayMs = options.continuationDelayMs === undefined
    ? 1000 : options.continuationDelayMs;
  if (!Number.isInteger(continuationDelayMs) || continuationDelayMs < 10 ||
      continuationDelayMs > 60 * 60 * 1000) {
    throw new TypeError('continuationDelayMs is invalid');
  }
  const maxBatchesPerActivation = options.maxBatchesPerActivation === undefined
    ? 16 : options.maxBatchesPerActivation;
  if (!Number.isInteger(maxBatchesPerActivation) || maxBatchesPerActivation < 1 ||
      maxBatchesPerActivation > MAX_BATCHES_PER_ACTIVATION) {
    throw new TypeError('maxBatchesPerActivation is invalid');
  }
  const statePath = path.resolve(options.statePath);
  const directory = path.dirname(statePath);
  const lockPath = `${statePath}.lock`;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let lockFd;
  let inFlight = false;
  let restartWhenIdle = false;
  let pauseRequested = false;
  let stopRequested = false;
  let pumpPromise = null;
  let retryTimer = null;
  let state = {
    version: 1, status: 'PAUSED', batches: 0, steps: 0,
    lastResult: null, lastError: null, history: [], resumeEligible: false,
  };

  function acquireLock() {
    const token = crypto.randomBytes(16).toString('hex');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(lockPath, 'wx', 0o600);
        fs.writeFileSync(fd, json({ pid: process.pid, token }));
        fs.fsyncSync(fd);
        return { fd, token };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let owner;
        try { owner = JSON.parse(fs.readFileSync(lockPath, 'utf8')); }
        catch (_) { throw new Error('execution service lock is malformed; manual recovery required'); }
        if (!owner || !Number.isSafeInteger(owner.pid) || owner.pid < 1 || typeof owner.token !== 'string') {
          throw new Error('execution service lock is malformed; manual recovery required');
        }
        let alive = true;
        try { process.kill(owner.pid, 0); }
        catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
        if (alive) throw new Error(`execution service owned by live process ${owner.pid}`);
        const stat = fs.lstatSync(lockPath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('execution service lock is not a regular file');
        fs.unlinkSync(lockPath);
      }
    }
    throw new Error('unable to acquire execution service lock');
  }

  function persist() {
    const { checksum, ...body } = state;
    const record = { ...body, checksum: hash(json(body)) };
    const temp = `${statePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fs.openSync(temp, 'wx', 0o600);
      fs.writeFileSync(fd, json(record));
      fs.fsyncSync(fd);
      fs.closeSync(fd); fd = undefined;
      fs.renameSync(temp, statePath);
      try {
        const dirFd = fs.openSync(directory, 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch (_) {}
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }
  function releaseLock() {
    if (!lockFd) return;
    try { fs.closeSync(lockFd.fd); } catch (_) {}
    try {
      const owner = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (owner.token === lockFd.token) fs.unlinkSync(lockPath);
    } catch (_) {}
    lockFd = null;
  }
  function event(action, details = {}) {
    state.history.push({ at: new Date().toISOString(), action, ...details });
    state.history = state.history.slice(-MAX_HISTORY);
    persist();
  }
  function snapshot() {
    return {
      status: state.status,
      batches: state.batches,
      steps: state.steps,
      maxStepsPerBatch: maxSteps,
      autoContinue,
      retryDelayMs,
      continuationDelayMs,
      resumeEligible: state.resumeEligible === true,
      retryScheduled: retryTimer !== null,
      maxBatchesPerActivation,
      inFlight,
      lastResult: state.lastResult,
      lastError: state.lastError,
      recentHistory: state.history.slice(-16).map((item) => ({ ...item })),
    };
  }

  lockFd = acquireLock();
  try {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(statePath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (saved) {
      const { checksum, ...body } = saved;
      if (saved.version !== 1 || !['RUNNING', 'PAUSED', 'STOPPED'].includes(saved.status) ||
          !Number.isSafeInteger(saved.batches) || saved.batches < 0 ||
          !Number.isSafeInteger(saved.steps) || saved.steps < 0 ||
          !Array.isArray(saved.history) || saved.history.length > MAX_HISTORY ||
          checksum !== hash(json(body))) throw new Error('execution service state schema/checksum invalid');
      state = saved;
      // New records carry an explicit operator/service resume decision. Infer
      // intent only for records written before that field existed.
      state.resumeEligible = typeof saved.resumeEligible === 'boolean'
        ? saved.resumeEligible
        : saved.status === 'RUNNING' || Boolean(saved.lastResult &&
          ['RETRY_WAIT', 'CORRECTION_READY'].includes(saved.lastResult.status));
      if (state.status === 'RUNNING') {
        state.status = 'PAUSED';
        state.lastError = { code: 'service.interrupted', message: 'Service recovered after process interruption.' };
        event('recovered_interrupted_service');
      }
    } else persist();
  } catch (error) {
    releaseLock();
    throw error;
  }

  async function runVerificationInCycle(result, phase) {
    if (verificationInCycle === null) return null;
    try {
      const report = typeof verificationInCycle === 'function'
        ? await verificationInCycle({ result, phase })
        : await verificationInCycle.verifyExecution({ result, phase });
      return report && typeof report === 'object'
        ? report
        : { status: 'INVALID_RESULT', passed: false, failed: true };
    } catch (error) {
      return {
        status: 'FAILED',
        passed: false,
        failed: true,
        errorCode: String(error && error.code || 'verification_in_cycle_failed').slice(0, 128),
        message: String(error && error.message || 'verification in cycle failed').slice(0, 512),
      };
    }
  }
  function verificationSummary(report) {
    if (!report) return null;
    const output = report.testOutput && typeof report.testOutput === 'object' ? report.testOutput : null;
    return {
      status: String(report.status || (output && output.passed ? 'PASSED' : 'FAILED')).slice(0, 64),
      taskId: report.taskId ? String(report.taskId).slice(0, 128) : null,
      passed: output ? output.passed === true : report.passed === true,
      failed: output ? output.failed === true : report.failed === true,
      exitCode: output && Number.isInteger(output.exitCode) ? output.exitCode : null,
      assertions: output && Number.isInteger(output.assertions) ? output.assertions : null,
      evidencePath: typeof report.evidencePath === 'string' ? report.evidencePath.slice(0, 512) : null,
      errorCode: report.errorCode ? String(report.errorCode).slice(0, 128) : null,
    };
  }

  async function pump() {
    let batch = state.batches;
    let count = 0;
    let batchesThisActivation = 0;
    try {
      let continueBatch = true;
      while (continueBatch && state.status === 'RUNNING' &&
             batchesThisActivation < maxBatchesPerActivation &&
             !pauseRequested && !stopRequested) {
        count = 0;
        batchesThisActivation += 1;
        while (state.status === 'RUNNING' && count < maxSteps && !pauseRequested && !stopRequested) {
          inFlight = true;
          let result;
          let verification = null;
          let cycleReport = null;
          try {
            if (beforeStep) {
              try { cycleReport = await beforeStep(); }
              catch (error) {
                cycleReport = {
                  status: 'BLOCKED',
                  reason: error && error.code || 'control_plane_cycle_failed',
                };
              }
            }
            result = await controller.step();
            verification = await runVerificationInCycle(result, 'batch');
          }
          finally { inFlight = false; }
          count += 1;
          state.steps += 1;
          state.lastResult = {
            status: result && result.status ? String(result.status).slice(0, 64) : 'UNKNOWN',
            taskId: result && result.task && result.task.taskId ? String(result.task.taskId).slice(0, 128) : null,
            errorCode: result && result.errorCode ? String(result.errorCode).slice(0, 128) : null,
            verification: verificationSummary(verification),
            taskGeneration: cycleReport ? {
              status: String(cycleReport.status || 'UNKNOWN').slice(0, 64),
              taskId: cycleReport.taskId ? String(cycleReport.taskId).slice(0, 128) : null,
              reason: cycleReport.reason ? String(cycleReport.reason).slice(0, 128) : null,
            } : null,
          };
          state.lastError = null;
          event('step_finished', { batch, step: count, result: state.lastResult });
           if (!result || ['IDLE', 'RETRY_WAIT', 'PAUSED_RECOVERY_REQUIRED', 'WORKER_FENCED'].includes(result.status)) {
            continueBatch = false;
            break;
          }
        }
        const correctionReady = state.lastResult && state.lastResult.status === 'CORRECTION_READY';
        if ((!autoContinue && !correctionReady) || (!correctionReady && count < maxSteps) ||
            pauseRequested || stopRequested ||
            batchesThisActivation >= maxBatchesPerActivation) {
          continueBatch = false;
        } else {
          batch = state.batches + 1;
          state.batches = batch;
          event('batch_started', { batch, continuation: true });
          await new Promise((resolve) => setImmediate(resolve));
        }
      }
    } catch (error) {
      state.lastError = {
        code: error.code || 'service.step_failed',
        message: String(error.message || 'step failed').slice(0, 512),
      };
      event('step_failed', { batch, code: state.lastError.code });
    } finally {
      inFlight = false;
      if (state.status === 'RUNNING') {
        try { controller.pause(pauseRequested ? 'execution service paused' : 'bounded execution batch ended'); }
        catch (error) {
          state.lastError = {
            code: error.code || 'service.controller_pause_failed',
            message: String(error.message || 'controller pause failed').slice(0, 512),
          };
        }
        state.status = 'PAUSED';
      }
      if (stopRequested) {
        try { controller.stop(); }
        catch (error) {
          state.lastError = {
            code: error.code || 'service.controller_stop_failed',
            message: String(error.message || 'controller stop failed').slice(0, 512),
          };
        }
        state.status = 'STOPPED';
      }
      const lastStatus = state.lastResult && state.lastResult.status;
      state.resumeEligible = !stopRequested && !pauseRequested && autoContinue && (
        lastStatus === 'RETRY_WAIT' ||
        (batchesThisActivation >= maxBatchesPerActivation &&
          !['IDLE', 'PAUSED_RECOVERY_REQUIRED', 'WORKER_FENCED'].includes(lastStatus))
      );
      pauseRequested = false;
      stopRequested = false;
      event('batch_finished', { batch, steps: count });
      if (state.resumeEligible) scheduleResume(
        lastStatus === 'RETRY_WAIT' ? retryDelayMs : continuationDelayMs,
        lastStatus === 'RETRY_WAIT' ? 'provider_retry' : 'bounded_continuation',
      );
    }
    return snapshot();
  }

  function clearRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }
  function scheduleResume(delayMs, reason) {
    if (!autoContinue || retryTimer || state.status !== 'PAUSED' ||
        state.resumeEligible !== true) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (state.status === 'PAUSED' && state.resumeEligible === true) startService();
    }, delayMs);
    if (typeof retryTimer.unref === 'function') retryTimer.unref();
    event('resume_scheduled', { delayMs, reason });
  }

  function startService() {
      clearRetry();
      if (state.status === 'RUNNING') {
        restartWhenIdle = true;
        const activePump = pumpPromise;
        if (activePump) activePump.then(() => {
          if (restartWhenIdle && state.status === 'PAUSED') {
            restartWhenIdle = false;
            startService();
          }
        });
        return snapshot();
      }
      const controllerStatus = controller.status().status;
      if (controllerStatus === 'PAUSED') controller.resume();
      else if (controllerStatus === 'STOPPED') controller.start();
      else if (controllerStatus !== 'RUNNING') throw new Error('controller is not in a startable state');
      state.status = 'RUNNING';
      // Persist the intent before the first asynchronous controller step so a
      // process interruption between batch start and result recording is
      // recoverable. pump() replaces this with the final gated decision.
      state.resumeEligible = true;
      state.batches += 1;
      state.lastError = null;
      event('batch_started', { batch: state.batches });
      pumpPromise = pump().finally(() => { pumpPromise = null; });
      return snapshot();
  }
  return Object.freeze({
    start() {
      return startService();
    },
    resume() { return startService(); },
    resumeRecovered() {
      if (state.status !== 'PAUSED' || state.resumeEligible !== true) {
        return { resumed: false, service: snapshot() };
      }
      return { resumed: true, service: startService() };
    },
    async pause() {
      clearRetry();
      state.resumeEligible = false;
      if (state.status !== 'RUNNING') {
        event('paused');
        return snapshot();
      }
      pauseRequested = true;
      if (pumpPromise) await pumpPromise;
      return snapshot();
    },
    async stop() {
      clearRetry();
      state.resumeEligible = false;
      if (pumpPromise) {
        stopRequested = true;
        await pumpPromise;
      } else {
        try { controller.stop(); }
        finally {
          state.status = 'STOPPED';
          event('stopped');
        }
      }
      return snapshot();
    },
    async step() {
      if (state.status === 'RUNNING' || inFlight) throw new Error('execution service is busy');
      const controllerStatus = controller.status().status;
      if (controllerStatus === 'STOPPED') controller.start();
      else if (controllerStatus === 'PAUSED') controller.resume();
      state.status = 'RUNNING';
      inFlight = true;
      state.batches += 1;
      try {
        let cycleReport = null;
        if (beforeStep) {
          try { cycleReport = await beforeStep(); }
          catch (error) {
            cycleReport = {
              status: 'BLOCKED',
              reason: error && error.code || 'control_plane_cycle_failed',
            };
          }
        }
        const result = await controller.step();
        const verification = await runVerificationInCycle(result, 'single_step');
        state.steps += 1;
        state.lastResult = {
          status: result && result.status ? String(result.status).slice(0, 64) : 'UNKNOWN',
          taskId: result && result.task && result.task.taskId ? String(result.task.taskId).slice(0, 128) : null,
          errorCode: result && result.errorCode ? String(result.errorCode).slice(0, 128) : null,
          verification: verificationSummary(verification),
          taskGeneration: cycleReport ? {
            status: String(cycleReport.status || 'UNKNOWN').slice(0, 64),
            taskId: cycleReport.taskId ? String(cycleReport.taskId).slice(0, 128) : null,
            reason: cycleReport.reason ? String(cycleReport.reason).slice(0, 128) : null,
          } : null,
        };
        return { result, verification, service: snapshot() };
      } finally {
        inFlight = false;
        if (controller.status().status === 'RUNNING') controller.pause('single step completed');
        state.status = 'PAUSED';
        event('single_step_finished', { batch: state.batches, result: state.lastResult });
      }
    },
    async waitForIdle() {
      while (pumpPromise) {
        const activePump = pumpPromise;
        await activePump;
        if (pumpPromise === activePump) break;
      }
      return snapshot();
    },
    status: snapshot,
    close() {
      if (pumpPromise) throw new Error('cannot close execution service while a batch is running');
      clearRetry();
      releaseLock();
    },
  });
}

module.exports = { createEngineeringExecutionService, MAX_STEPS, MAX_HISTORY };
