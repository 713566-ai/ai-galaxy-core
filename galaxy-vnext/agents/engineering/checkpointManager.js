'use strict';

// Durable execution checkpoints are evidence of recorded progress only. Resume
// always requires an external repository-state verifier; no pending operation
// is executed or replayed by this module.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_CHECKPOINT_BYTES = 512 * 1024;
const MAX_LIST = 256;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DIGEST = /^[a-f0-9]{64}$/i;
const EXECUTION_BINDING = Object.freeze({
  providerId: /^[A-Za-z0-9_-]{1,64}$/,
  modelId: /^[A-Za-z0-9._:-]{1,128}(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/,
  accountRef: /^acctref_[a-f0-9]{32}$/,
  serviceProfileId: /^ocp_[a-f0-9]{24}$/,
});

function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function expectedSession(taskId, attemptCount) {
  return `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attemptCount}`;
}
function parseBoundAttempt(taskId, sessionId) {
  if (typeof sessionId !== 'string') return null;
  const prefix = `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-`;
  if (!sessionId.startsWith(prefix)) return null;
  const rest = sessionId.slice(prefix.length);
  const match = rest.match(/^([1-9][0-9]*)(?:-p[2-9][0-9]*)?$/);
  return match ? Number(match[1]) : null;
}
function validBoundSession(taskId, attemptCount, sessionId) {
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 1 || typeof sessionId !== 'string') return false;
  const base = expectedSession(taskId, attemptCount);
  return sessionId === base || new RegExp(`^${base}-p[2-9][0-9]*$`).test(sessionId);
}
function json(value) { return JSON.stringify(value); }
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function text(value, label, max = 4096, empty = false) {
  if (typeof value !== 'string' || value.length > max ||
      (!empty && (!value.trim() || value.trim() !== value))) throw new TypeError(`${label} is invalid`);
  return value;
}
function boundedStrings(value, label) {
  if (!Array.isArray(value) || value.length > MAX_LIST) throw new TypeError(`${label} must be a bounded array`);
  const result = value.map((entry) => text(entry, label, 2048, true));
  if (new Set(result).size !== result.length) throw new TypeError(`${label} entries must be unique`);
  return result;
}
function normalizeExecutionBinding(value) {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== 'accountRef,modelId,providerId,serviceProfileId' ||
      !Object.entries(EXECUTION_BINDING).every(([key, pattern]) =>
        typeof value[key] === 'string' && pattern.test(value[key]))) {
    throw new TypeError('checkpoint execution binding is invalid');
  }
  return {
    providerId: value.providerId,
    modelId: value.modelId,
    accountRef: value.accountRef,
    serviceProfileId: value.serviceProfileId,
  };
}
function digestContent(body) { return sha256(json(body)); }
function contentWithoutTimestamp(record) {
  const { createdAt, checksum, ...content } = record;
  return content;
}

function normalizeCheckpoint(input, at) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('checkpoint must be an object');
  if (typeof input.taskId !== 'string' || !TASK_ID.test(input.taskId)) throw new TypeError('checkpoint taskId is invalid');
  if (!Array.isArray(input.changedFiles) || input.changedFiles.length > MAX_LIST) throw new TypeError('changedFiles must be bounded');
  const changedFiles = input.changedFiles.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('changed file entry is invalid');
    const filePath = text(entry.path, 'changed file path', 512);
    if (filePath.startsWith('/') || filePath.split(/[\\/]/).includes('..')) throw new TypeError('changed file path must be relative and confined');
    if (entry.digest !== null && (typeof entry.digest !== 'string' || !DIGEST.test(entry.digest))) {
      throw new TypeError('changed file digest must be SHA-256 or null');
    }
    return { path: filePath, digest: entry.digest ? entry.digest.toLowerCase() : null };
  });
  const sessionId = input.sessionId === undefined || input.sessionId === null
    ? null : text(input.sessionId, 'sessionId', 128);
  const attemptCount = input.attemptCount === undefined || input.attemptCount === null
    ? null : input.attemptCount;
  const attemptId = input.attemptId === undefined || input.attemptId === null
    ? null : text(input.attemptId, 'attemptId', 256);
  if (sessionId !== null) {
    if (attemptCount === null || !validBoundSession(input.taskId, attemptCount, sessionId) ||
        attemptId !== `${input.taskId}:${attemptCount}`) {
      throw Object.assign(new TypeError('checkpoint session identity is not bound to task and attempt'), {
        code: 'checkpoint.session_identity_mismatch',
        details: { taskId: input.taskId, attemptCount, attemptId, sessionId },
      });
    }
  } else if (attemptCount !== null || attemptId !== null) {
    throw new TypeError('checkpoint attempt identity requires a sessionId');
  }
  if (new Set(changedFiles.map((entry) => entry.path)).size !== changedFiles.length) throw new TypeError('changed file paths must be unique');
  const repositoryState = input.repositoryState === undefined ? null : input.repositoryState;
  if (repositoryState !== null && (!Array.isArray(repositoryState) || repositoryState.length > MAX_LIST)) {
    throw new TypeError('repositoryState must be null or a bounded array');
  }
  const normalizedRepositoryState = repositoryState === null ? null : repositoryState.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        (entry.digest !== null && (typeof entry.digest !== 'string' || !DIGEST.test(entry.digest)))) {
      throw new TypeError('repositoryState entries require a SHA-256 digest or null for absence');
    }
    const filePath = text(entry.path, 'repositoryState path', 512);
    if (filePath.startsWith('/') || filePath.split(/[\\/]/).includes('..')) {
      throw new TypeError('repositoryState path must be relative and confined');
    }
    return { path: filePath, digest: entry.digest === null ? null : entry.digest.toLowerCase() };
  });
  if (normalizedRepositoryState && new Set(normalizedRepositoryState.map((entry) => entry.path)).size !== normalizedRepositoryState.length) {
    throw new TypeError('repositoryState paths must be unique');
  }
  if (!Array.isArray(input.testResults) || input.testResults.length > MAX_LIST) throw new TypeError('testResults must be bounded');
  const testResults = input.testResults.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('test result is invalid');
    const status = text(entry.status, 'test result status', 32);
    if (!['passed', 'failed', 'not_run', 'blocked'].includes(status)) throw new TypeError('test result status is unsupported');
    return { name: text(entry.name, 'test result name', 256), status, summary: text(entry.summary || '', 'test result summary', 2048, true) };
  });
  if (!Array.isArray(input.errors) || input.errors.length > MAX_LIST) throw new TypeError('errors must be bounded');
  return {
    version: 1,
    taskId: input.taskId,
    stage: text(input.stage, 'stage', 128),
    completedOperations: boundedStrings(input.completedOperations || [], 'completedOperations'),
    changedFiles,
    repositoryState: normalizedRepositoryState,
    testResults,
    pendingOperations: boundedStrings(input.pendingOperations || [], 'pendingOperations'),
    agentId: input.agentId === null ? null : text(input.agentId, 'agentId', 128),
    provider: input.provider === null ? null : text(input.provider, 'provider', 128),
    model: input.model === undefined || input.model === null ? null : text(input.model, 'model', 256),
    executionBinding: normalizeExecutionBinding(input.executionBinding),
    attemptCount,
    attemptId,
    sessionId,
    termination: input.termination === undefined || input.termination === null
      ? null : (() => {
        const value = input.termination;
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            typeof value.childCloseObserved !== 'boolean' ||
            typeof value.terminalObserved !== 'boolean' ||
            typeof value.backendCancellationConfirmed !== 'boolean') {
          throw new TypeError('termination evidence is invalid');
        }
        return {
          childCloseObserved: value.childCloseObserved,
          terminalObserved: value.terminalObserved,
          backendCancellationConfirmed: value.backendCancellationConfirmed,
        };
      })(),
    errors: input.errors.map((error) => text(error, 'error', 2048, true)),
    nextAction: text(input.nextAction, 'nextAction', 2048),
    resumeInstructions: text(input.resumeInstructions, 'resumeInstructions', 4096),
    createdAt: at,
  };
}

function createCheckpointManager(directory, options = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new TypeError('checkpoint directory must be absolute');
  const root = path.resolve(directory);
  const fsApi = options.fs || fs;
  fsApi.mkdirSync(root, { recursive: true, mode: 0o700 });
  const now = () => new Date(options.now ? options.now() : Date.now()).toISOString();
  function fileFor(taskId) {
    if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw new TypeError('taskId is invalid');
    return path.join(root, `${taskId}.checkpoint.json`);
  }
  function read(taskId) {
    let raw;
    try { raw = fsApi.readFileSync(fileFor(taskId), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (Buffer.byteLength(raw, 'utf8') > MAX_CHECKPOINT_BYTES) throw new RangeError('checkpoint exceeds byte limit');
    let record;
    try { record = JSON.parse(raw); } catch (_) { throw new Error('checkpoint JSON is corrupt'); }
    const { checksum, ...body } = record || {};
    if (!record || record.version !== 1 || typeof checksum !== 'string' || checksum !== digestContent(body) ||
        body.taskId !== taskId) throw new Error('checkpoint schema/checksum invalid');
    if (body.sessionId !== null && body.sessionId !== undefined) {
      const legacyAttempt = body.attemptCount === undefined ? parseBoundAttempt(taskId, body.sessionId) : body.attemptCount;
      if (!Number.isSafeInteger(legacyAttempt) || legacyAttempt < 1 ||
          !validBoundSession(taskId, legacyAttempt, body.sessionId) ||
          (body.attemptId !== undefined && body.attemptId !== `${taskId}:${legacyAttempt}`)) {
        throw new Error('checkpoint session identity is ambiguous or invalid');
      }
      if (body.attemptCount === undefined) {
        record = { ...record, attemptCount: legacyAttempt, attemptId: `${taskId}:${legacyAttempt}` };
      } else if (body.attemptId !== `${taskId}:${legacyAttempt}`) {
        throw new Error('checkpoint attempt identity is invalid');
      }
    } else if ((body.attemptCount !== undefined && body.attemptCount !== null) ||
        (body.attemptId !== undefined && body.attemptId !== null)) {
      throw new Error('checkpoint attempt identity is incomplete');
    }
    return copy(record);
  }
  function write(input) {
    const body = normalizeCheckpoint(input, now());
    const filename = fileFor(body.taskId);
    const record = { ...body, checksum: digestContent(body) };
    const serialized = json(record);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_CHECKPOINT_BYTES) throw new RangeError('checkpoint exceeds byte limit');
    const existing = read(body.taskId);
    if (existing && json(contentWithoutTimestamp(existing)) === json(contentWithoutTimestamp(record))) return existing;
    const temp = `${filename}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, serialized);
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd); fd = undefined;
      fsApi.renameSync(temp, filename);
      try {
        const dirFd = fsApi.openSync(root, 'r');
        try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
      } catch (_) {}
      return copy(record);
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }
  return Object.freeze({
    write,
    get: read,
    resume(taskId, verifyRepositoryState) {
      const checkpoint = read(taskId);
      if (!checkpoint) return null;
      if (typeof verifyRepositoryState !== 'function') throw new Error('repository-state verifier is required before resume');
      const verified = verifyRepositoryState(copy(checkpoint));
      if (verified !== true && !(verified && verified.verified === true)) {
        throw new Error('repository state is not verified; refusing resume');
      }
      return {
        checkpoint,
        completedOperations: checkpoint.completedOperations.slice(),
        changedFiles: checkpoint.changedFiles.map(copy),
        pendingOperations: checkpoint.pendingOperations.slice(),
        nextAction: checkpoint.nextAction,
        resumeInstructions: checkpoint.resumeInstructions,
        mayReplayPendingOperations: false,
      };
    },
  });
}

module.exports = { createCheckpointManager, MAX_CHECKPOINT_BYTES, MAX_LIST };
