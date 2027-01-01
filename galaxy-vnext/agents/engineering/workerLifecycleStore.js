'use strict';

// Durable worker-attempt journal. It records lifecycle evidence only; it does
// not dispatch workers, clear ledger fences, or authorize retries.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_ATTEMPTS = 4096;
const MAX_BYTES = 8 * 1024 * 1024;
const ACTIVE_STATES = new Set(['STARTING', 'RUNNING']);
const TERMINAL_OUTCOMES = new Set(['succeeded', 'failed', 'interrupted']);
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function json(value) { return JSON.stringify(value); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function processStartIdentity(pid, fsApi = fs) {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    const stat = fsApi.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    if (end < 0) return null;
    const fields = stat.slice(end + 2).trim().split(/\s+/);
    const startTicks = fields[19]; // proc stat field 22 (starttime), after pid/comm.
    if (!/^\d+$/.test(startTicks || '')) return null;
    let bootId = 'unknown-boot';
    try { bootId = fsApi.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch (_) {}
    return `${bootId}:${startTicks}`;
  } catch (_) {
    return null;
  }
}
function iso(value) {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('worker lifecycle timestamp is invalid');
  return date.toISOString();
}
function checksum(body) { return digest(json(body)); }

function createWorkerLifecycleStore(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('worker lifecycle path must be absolute');
  }
  const fsApi = options.fs || fs;
  const now = options.now || (() => Date.now());
  const target = path.resolve(filePath);
  const directory = path.dirname(target);
  const lockPath = `${target}.lock`;
  fsApi.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let closed = false;
  let lock;

  function read() {
    let raw;
    try { raw = fsApi.readFileSync(target, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return { version: 1, revision: 0, attempts: [] };
      throw error;
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) throw new RangeError('worker lifecycle journal exceeds byte limit');
    let saved;
    try { saved = JSON.parse(raw); } catch (_) { throw new Error('worker lifecycle journal JSON is corrupt'); }
  const { checksum: expected, ...body } = saved || {};
    if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.revision) ||
        saved.revision < 0 || !Array.isArray(saved.attempts) || saved.attempts.length > MAX_ATTEMPTS ||
        expected !== checksum(body)) throw new Error('worker lifecycle journal schema/checksum invalid');
    const ids = new Set();
    const taskAttempts = new Set();
    const sessions = new Set();
    for (const attempt of saved.attempts) {
      if (!attempt || typeof attempt !== 'object' || !TASK_ID.test(attempt.taskId || '') ||
          typeof attempt.attemptId !== 'string' || !/^wa_[a-f0-9-]{36}$/.test(attempt.attemptId) ||
          !Number.isSafeInteger(attempt.attemptCount) || attempt.attemptCount < 1 ||
          !['STARTING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'INTERRUPTED', 'UNCERTAIN'].includes(attempt.state) ||
          typeof attempt.agentId !== 'string' || typeof attempt.providerId !== 'string' ||
          (attempt.modelId !== null && attempt.modelId !== undefined &&
           (typeof attempt.modelId !== 'string' || attempt.modelId.length > 256)) ||
          !attempt.timestamps || typeof attempt.timestamps.createdAt !== 'string' ||
          typeof attempt.timestamps.updatedAt !== 'string' || typeof attempt.heartbeatAt !== 'string' ||
          !Number.isFinite(Date.parse(attempt.heartbeatAt)) ||
           (attempt.processId !== null && (!Number.isSafeInteger(attempt.processId) || attempt.processId < 1)) ||
           (attempt.processStartIdentity !== null && attempt.processStartIdentity !== undefined &&
             (typeof attempt.processStartIdentity !== 'string' || attempt.processStartIdentity.length > 128)) ||
            (attempt.sessionId !== null && (typeof attempt.sessionId !== 'string' || attempt.sessionId.length > 128)) ||
            (attempt.accountRef !== null && attempt.accountRef !== undefined &&
             (typeof attempt.accountRef !== 'string' || attempt.accountRef.length > 128)) ||
            (attempt.serviceProfileId !== null && attempt.serviceProfileId !== undefined &&
             (typeof attempt.serviceProfileId !== 'string' || attempt.serviceProfileId.length > 128)) ||
           ids.has(attempt.attemptId)) throw new Error('worker lifecycle attempt schema invalid');
      const taskAttempt = `${attempt.taskId}\0${attempt.attemptCount}`;
      if (taskAttempts.has(taskAttempt) ||
          (attempt.sessionId && sessions.has(attempt.sessionId))) {
        throw new Error('worker lifecycle attempt identity is duplicated');
      }
      ids.add(attempt.attemptId);
      taskAttempts.add(taskAttempt);
      if (attempt.sessionId) sessions.add(attempt.sessionId);
      if (attempt.state === 'UNCERTAIN' &&
          (attempt.outcome !== 'uncertain' || !attempt.timestamps.resolvedAt)) {
        throw new Error('worker lifecycle uncertain outcome invalid');
      }
      if (TERMINAL_OUTCOMES.has(attempt.outcome) && !attempt.timestamps.terminalAt) {
        throw new Error('worker lifecycle terminal outcome is not persisted');
      }
    }
    return { version: 1, revision: saved.revision, attempts: clone(saved.attempts) };
  }

  function write(document) {
    const body = { version: 1, revision: document.revision, attempts: document.attempts };
    const serialized = json({ ...body, checksum: checksum(body) });
    if (Buffer.byteLength(serialized, 'utf8') > MAX_BYTES) throw new RangeError('worker lifecycle journal exceeds byte limit');
    const temp = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, serialized);
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd); fd = undefined;
      fsApi.renameSync(temp, target);
      const dirFd = fsApi.openSync(directory, 'r');
      try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  function acquire() {
    const token = crypto.randomBytes(16).toString('hex');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fsApi.openSync(lockPath, 'wx', 0o600);
        fsApi.writeFileSync(fd, json({ pid: process.pid, token }));
        fsApi.fsyncSync(fd);
        return { fd, token };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let existing;
        try { existing = JSON.parse(fsApi.readFileSync(lockPath, 'utf8')); }
        catch (_) { throw new Error('worker lifecycle lock is corrupt; manual recovery required'); }
        if (!existing || !Number.isSafeInteger(existing.pid) || existing.pid < 1 ||
            typeof existing.token !== 'string') throw new Error('worker lifecycle lock is invalid');
        let alive = true;
        try { process.kill(existing.pid, 0); }
        catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
        if (alive) throw new Error('worker lifecycle journal already has an active owner');
        const stat = fsApi.lstatSync(lockPath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('worker lifecycle lock is not a regular file');
        fsApi.unlinkSync(lockPath);
      }
    }
    throw new Error('unable to acquire worker lifecycle journal lock');
  }
  lock = acquire();

  function transact(mutator) {
    if (closed) throw new Error('worker lifecycle store is closed');
    const document = read();
    const result = mutator(document);
    if (result && result.changed) {
      document.revision += 1;
      write(document);
    }
    return result && Object.prototype.hasOwnProperty.call(result, 'value')
      ? clone(result.value) : undefined;
  }
  function getById(document, attemptId) {
    const record = document.attempts.find((item) => item.attemptId === attemptId);
    if (!record) throw new Error(`unknown worker attempt: ${attemptId}`);
    return record;
  }
  function recordTime() { return iso(now()); }
  function requireIdentity(input) {
      if (!input || typeof input !== 'object' || !TASK_ID.test(input.taskId || '') ||
          !Number.isSafeInteger(input.attemptCount) || input.attemptCount < 1 ||
          typeof input.agentId !== 'string' || !input.agentId.trim() ||
          input.agentId.length > 128 ||
          typeof input.providerId !== 'string' || !input.providerId.trim() || input.providerId.length > 128 ||
          (input.modelId !== undefined && input.modelId !== null &&
           (typeof input.modelId !== 'string' || !input.modelId.trim() || input.modelId.length > 256)) ||
          (input.sessionId !== undefined && input.sessionId !== null &&
           (typeof input.sessionId !== 'string' || !input.sessionId.trim() || input.sessionId.length > 128))) {
      throw new TypeError('worker lifecycle attempt identity is invalid');
    }
  }

  return Object.freeze({
    begin(input) {
      requireIdentity(input);
      return transact((document) => {
        if (document.attempts.length >= MAX_ATTEMPTS) throw new RangeError('worker lifecycle attempt limit reached');
        const prior = document.attempts.filter((item) => item.taskId === input.taskId);
        if (prior.some((item) => ACTIVE_STATES.has(item.state) || item.state === 'UNCERTAIN')) {
          throw Object.assign(new Error('task already has an active or uncertain worker attempt'), {
            code: 'worker.lifecycle_fenced',
          });
        }
        if (prior.some((item) => item.attemptCount === input.attemptCount)) {
          throw Object.assign(new Error('worker attempt count is already registered'), {
            code: 'worker.attempt_duplicate',
          });
        }
        if (input.sessionId && document.attempts.some((item) => item.sessionId === input.sessionId)) {
          throw Object.assign(new Error('worker session identity is already registered'), {
            code: 'worker.session_duplicate',
          });
        }
        const at = recordTime();
        const record = {
          attemptId: `wa_${crypto.randomUUID()}`,
          taskId: input.taskId,
          attemptCount: input.attemptCount,
          state: 'STARTING',
          processId: null,
          processStartIdentity: null,
          sessionId: input.sessionId || null,
          taskAttemptId: `${input.taskId}:${input.attemptCount}`,
          agentId: input.agentId,
          providerId: input.providerId,
          modelId: input.modelId || null,
          accountRef: input.accountRef || null,
          serviceProfileId: input.serviceProfileId || null,
          checkpoint: input.checkpoint || null,
          resultEvidence: null,
          outcome: null,
          terminalEvidence: null,
          uncertaintyReason: null,
          heartbeatAt: at,
          timestamps: {
            createdAt: at, launchIntentAt: at, updatedAt: at,
            startedAt: null, terminalAt: null, finishedAt: null, resolvedAt: null,
          },
        };
        document.attempts.push(record);
        return { changed: true, value: record };
      });
    },
    attachProcess(attemptId, details = {}) {
      return transact((document) => {
        const record = getById(document, attemptId);
        if (!ACTIVE_STATES.has(record.state)) throw new Error('worker attempt is no longer active');
        if (details.sessionId !== undefined && (typeof details.sessionId !== 'string' || !details.sessionId.trim())) {
          throw new TypeError('worker session identity is invalid');
        }
        if (details.processId !== undefined && details.processId !== null &&
            (!Number.isSafeInteger(details.processId) || details.processId < 1)) {
          throw new TypeError('worker process identity is invalid');
        }
        if (details.processStartIdentity !== undefined && details.processStartIdentity !== null &&
            (typeof details.processStartIdentity !== 'string' || !details.processStartIdentity.trim() ||
             details.processStartIdentity.length > 128)) {
          throw new TypeError('worker process start identity is invalid');
        }
        if (details.providerId !== undefined &&
            (typeof details.providerId !== 'string' || !details.providerId.trim())) {
          throw new TypeError('worker provider identity is invalid');
        }
         if (details.modelId !== undefined &&
            (typeof details.modelId !== 'string' || !details.modelId.trim())) {
          throw new TypeError('worker model identity is invalid');
        }
        if (details.accountRef !== undefined && details.accountRef !== null &&
            (typeof details.accountRef !== 'string' || !details.accountRef.trim() || details.accountRef.length > 128)) {
          throw new TypeError('worker account binding is invalid');
        }
        if (details.serviceProfileId !== undefined && details.serviceProfileId !== null &&
            (typeof details.serviceProfileId !== 'string' || !details.serviceProfileId.trim() ||
             details.serviceProfileId.length > 128)) {
          throw new TypeError('worker service profile is invalid');
        }
        if (record.sessionId && details.sessionId && record.sessionId !== details.sessionId) {
          throw new Error('worker session identity changed during attempt');
        }
        if (record.accountRef && details.accountRef && record.accountRef !== details.accountRef) {
          throw new Error('worker account binding changed during attempt');
        }
        if (record.serviceProfileId && details.serviceProfileId &&
            record.serviceProfileId !== details.serviceProfileId) {
          throw new Error('worker service profile changed during attempt');
        }
        record.sessionId = details.sessionId || record.sessionId;
        record.processId = details.processId === undefined ? record.processId : details.processId;
        record.processStartIdentity = details.processStartIdentity === undefined
          ? record.processStartIdentity : details.processStartIdentity;
        record.providerId = details.providerId || record.providerId;
        record.modelId = details.modelId || record.modelId;
        record.accountRef = details.accountRef || record.accountRef;
        record.serviceProfileId = details.serviceProfileId || record.serviceProfileId;
        record.state = 'RUNNING';
        const at = recordTime();
        record.timestamps.startedAt = record.timestamps.startedAt || at;
        record.timestamps.updatedAt = at;
        record.heartbeatAt = at;
        return { changed: true, value: record };
      });
    },
    heartbeat(attemptId) {
      return transact((document) => {
        const record = getById(document, attemptId);
        if (!ACTIVE_STATES.has(record.state)) throw new Error('cannot heartbeat a non-active worker attempt');
        const at = recordTime();
        record.heartbeatAt = at;
        record.timestamps.updatedAt = at;
        return { changed: true, value: record };
      });
    },
    recordCheckpoint(attemptId, checkpoint) {
      if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) {
        throw new TypeError('worker checkpoint evidence is invalid');
      }
      return transact((document) => {
        const record = getById(document, attemptId);
        if (!ACTIVE_STATES.has(record.state)) throw new Error('cannot checkpoint a non-active worker attempt');
        const at = recordTime();
        record.checkpoint = {
          stage: typeof checkpoint.stage === 'string' ? checkpoint.stage.slice(0, 128) : null,
          checksum: typeof checkpoint.checksum === 'string' ? checkpoint.checksum.slice(0, 128) : null,
          attemptId: typeof checkpoint.attemptId === 'string' ? checkpoint.attemptId.slice(0, 256) : null,
          sessionId: typeof checkpoint.sessionId === 'string' ? checkpoint.sessionId.slice(0, 128) : null,
          changedFiles: Array.isArray(checkpoint.changedFiles)
            ? checkpoint.changedFiles.slice(0, 128).map((item) => String(item).slice(0, 512)) : [],
          recordedAt: at,
        };
        record.timestamps.updatedAt = at;
        return { changed: true, value: record };
      });
    },
    finish(attemptId, outcome, evidence = {}) {
      return transact((document) => {
        const record = getById(document, attemptId);
        if (!TERMINAL_OUTCOMES.has(outcome)) throw new TypeError('worker terminal outcome is invalid');
        if (record.state === outcome.toUpperCase()) return { changed: false, value: record };
        if (!ACTIVE_STATES.has(record.state)) throw new Error('worker attempt already has a different terminal outcome');
        const confirmed = evidence.terminationConfirmed === true &&
          evidence.childCloseObserved === true && evidence.terminalObserved === true &&
          evidence.terminalOutcome === outcome;
        if (!confirmed && evidence.launchFailed !== true) {
          throw Object.assign(new Error('terminal worker evidence is not authoritative'), {
            code: 'worker.lifecycle_terminal_unconfirmed',
          });
        }
        const at = recordTime();
        record.state = outcome.toUpperCase();
        record.outcome = outcome;
         record.terminalEvidence = {
          terminationConfirmed: confirmed,
          childCloseObserved: evidence.childCloseObserved === true,
          terminalObserved: evidence.terminalObserved === true,
          terminalOutcome: evidence.terminalOutcome || null,
          launchFailed: evidence.launchFailed === true,
        };
        record.resultEvidence = {
          sessionId: record.sessionId,
          changedFiles: Array.isArray(evidence.changedFiles)
            ? evidence.changedFiles.slice(0, 128).map((item) => String(item).slice(0, 512)) : [],
          artifactDigest: typeof evidence.artifactDigest === 'string' ? evidence.artifactDigest : null,
        };
        record.timestamps.updatedAt = at;
        record.timestamps.terminalAt = at;
        record.timestamps.finishedAt = at;
        record.heartbeatAt = at;
        return { changed: true, value: record };
      });
    },
    reconcileTerminal(attemptId, evidence = {}) {
      return transact((document) => {
        const record = getById(document, attemptId);
        if (record.state !== 'UNCERTAIN') {
          throw Object.assign(new Error('only an uncertain worker attempt can be reconciled'), {
            code: 'worker.lifecycle_not_uncertain',
          });
        }
        const processConfirmed = Number.isSafeInteger(evidence.processId) &&
          evidence.processId === record.processId &&
          typeof record.processStartIdentity === 'string' &&
          evidence.processStartIdentity === record.processStartIdentity &&
          evidence.processState === 'exited';
        const sessionConfirmed = typeof record.sessionId === 'string' &&
          evidence.sessionId === record.sessionId &&
          evidence.sessionState === 'terminal' &&
          TERMINAL_OUTCOMES.has(evidence.terminalOutcome);
        if (!processConfirmed || !sessionConfirmed) {
          throw Object.assign(new Error('worker terminal reconciliation evidence is incomplete'), {
            code: 'worker.lifecycle_terminal_unconfirmed',
          });
        }
        const at = recordTime();
        record.state = evidence.terminalOutcome.toUpperCase();
        record.outcome = evidence.terminalOutcome;
        record.terminalEvidence = {
          source: 'runtime_reconciliation',
          processId: evidence.processId,
          processStartIdentity: evidence.processStartIdentity,
          processExitedObserved: true,
          sessionId: evidence.sessionId,
          sessionTerminalObserved: true,
          terminalOutcome: evidence.terminalOutcome,
          childCloseObserved: false,
          terminationConfirmed: true,
          observedAt: evidence.observedAt || at,
        };
        record.timestamps.updatedAt = at;
        record.timestamps.terminalAt = at;
        record.timestamps.finishedAt = at;
        record.heartbeatAt = at;
        return { changed: true, value: record };
      });
    },
    markUncertain(attemptId, reason, evidence = {}) {
      if (typeof reason !== 'string' || !reason.trim()) throw new TypeError('uncertainty reason is required');
      return transact((document) => {
        const record = getById(document, attemptId);
        if (record.state === 'UNCERTAIN') return { changed: false, value: record };
        if (!ACTIVE_STATES.has(record.state)) throw new Error('only an active attempt can become uncertain');
        const at = recordTime();
        record.state = 'UNCERTAIN';
        record.outcome = 'uncertain';
        record.uncertaintyReason = reason.slice(0, 256);
        record.terminalEvidence = {
          terminationConfirmed: false,
          childCloseObserved: evidence.childCloseObserved === true,
          terminalObserved: evidence.terminalObserved === true,
          terminalOutcome: evidence.terminalOutcome || null,
        };
        record.timestamps.updatedAt = at;
        record.timestamps.resolvedAt = at;
        return { changed: true, value: record };
      });
    },
    get(attemptId) {
      if (closed) throw new Error('worker lifecycle store is closed');
      return clone(getById(read(), attemptId));
    },
    latest(taskId) {
      if (closed) throw new Error('worker lifecycle store is closed');
      const records = read().attempts.filter((item) => item.taskId === taskId);
      return records.length ? clone(records.at(-1)) : null;
    },
    list() {
      if (closed) throw new Error('worker lifecycle store is closed');
      return clone(read().attempts);
    },
    stale(staleAfterMs, at = now()) {
      if (!Number.isInteger(staleAfterMs) || staleAfterMs < 100) throw new TypeError('staleAfterMs is invalid');
      const current = new Date(at).getTime();
      if (!Number.isFinite(current)) throw new TypeError('stale check time is invalid');
      return read().attempts.filter((item) => ACTIVE_STATES.has(item.state) &&
        current - Date.parse(item.heartbeatAt) > staleAfterMs).map(clone);
    },
    recover(options = {}) {
      const current = new Date(options.at === undefined ? now() : options.at).getTime();
      if (!Number.isFinite(current)) throw new TypeError('recovery time is invalid');
      const staleAfterMs = options.staleAfterMs === undefined ? Infinity : options.staleAfterMs;
      if (staleAfterMs !== Infinity && (!Number.isInteger(staleAfterMs) || staleAfterMs < 100)) {
        throw new TypeError('staleAfterMs is invalid');
      }
      return transact((document) => {
        const changed = [];
        for (const record of document.attempts) {
          if (!ACTIVE_STATES.has(record.state)) continue;
          const stale = current - Date.parse(record.heartbeatAt) > staleAfterMs;
          if (options.runtimeRestart !== true && !stale) continue;
          const reason = options.runtimeRestart === true ? 'runtime_interrupted' :
            stale ? 'heartbeat_stale' : 'session_outcome_unknown';
          const at = iso(current);
          record.state = 'UNCERTAIN';
          record.outcome = 'uncertain';
          record.uncertaintyReason = reason;
          record.terminalEvidence = { terminationConfirmed: false, childCloseObserved: false,
            terminalObserved: false, terminalOutcome: null };
          record.timestamps.updatedAt = at;
          record.timestamps.resolvedAt = at;
          changed.push(record);
        }
        return { changed: changed.length > 0, value: changed };
      });
    },
    close() {
      if (closed) return;
      closed = true;
      try { fsApi.closeSync(lock.fd); } catch (_) {}
      try {
        const current = JSON.parse(fsApi.readFileSync(lockPath, 'utf8'));
        if (current.token === lock.token) fsApi.unlinkSync(lockPath);
      } catch (_) {}
    },
  });
}

module.exports = {
  createWorkerLifecycleStore, ACTIVE_STATES, TERMINAL_OUTCOMES,
  MAX_ATTEMPTS, MAX_BYTES, processStartIdentity,
};
