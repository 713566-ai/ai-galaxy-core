'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_RECORDS = 2048;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_STORE_BYTES = 64 * 1024 * 1024;

function canonical(value) { return JSON.stringify(value); }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

const RESPONSE_HASH_CONTRACT = Object.freeze({
  algorithm: 'SHA-256',
  encoding: 'UTF-8',
  canonicalization: 'none; responseText is hashed exactly as stored',
  hashedValue: 'responseText',
});

function redactSensitiveText(value) {
  return String(value || '')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [REDACTED]')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\b(\s*[:=]\s*)["']?[^,\s"'<>]+/gi,
      '$1$2[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g, '[REDACTED]');
}

function createInferenceResultStore(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('inference result store path must be absolute');
  }
  const fsApi = options.fs || fs;
  const target = path.resolve(filePath);
  let records = [];
  let revision = 0;
  try {
    const saved = JSON.parse(fsApi.readFileSync(target, 'utf8'));
    const { checksum, ...body } = saved || {};
    if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.revision) ||
        !Array.isArray(saved.records) || saved.records.length > MAX_RECORDS ||
        checksum !== sha256(canonical(body))) {
      throw new Error('inference result store is corrupt');
    }
    records = saved.records;
    revision = saved.revision;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  function persist(nextRecords, nextRevision) {
    const body = { version: 1, revision: nextRevision, records: nextRecords };
    const content = canonical({ ...body, checksum: sha256(canonical(body)) });
    if (Buffer.byteLength(content, 'utf8') > MAX_STORE_BYTES) {
      throw new RangeError('inference result store exceeds size limit');
    }
    const directory = path.dirname(target);
    fsApi.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temporary, 'wx', 0o600);
      fsApi.writeFileSync(fd, content);
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd);
      fd = undefined;
      fsApi.renameSync(temporary, target);
      const dirFd = fsApi.openSync(directory, 'r');
      try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
  }

  function verifyResponseHash(entry) {
    if (entry.responseText === null) return entry.responseHash === null
      ? entry : { ...entry, corrupted: entry.corrupted === true || false };
    const actual = sha256(entry.responseText);
    if (entry.responseHash !== actual) {
      return { ...entry, corrupted: true };
    }
    return { ...entry, corrupted: entry.corrupted === true ? true : false };
  }

  function record(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.attemptId !== 'string' || !input.attemptId.trim() ||
        typeof input.providerId !== 'string' || !input.providerId.trim() ||
        typeof input.modelId !== 'string' || !input.modelId.trim() ||
        !['SUCCEEDED', 'FAILED', 'RETRY_WAIT'].includes(input.executionStatus)) {
      throw new TypeError('inference result identity/status is invalid');
    }
    const responseText = typeof input.responseText === 'string'
      ? redactSensitiveText(input.responseText).slice(0, MAX_RESPONSE_BYTES) : null;
    const responseHash = responseText === null ? null : sha256(responseText);
    const requestTimestamp = typeof input.requestTimestamp === 'string' &&
      Number.isFinite(Date.parse(input.requestTimestamp)) ? input.requestTimestamp : null;
    const completionTimestamp = new Date().toISOString();
    const latencyMs = Number.isFinite(input.latencyMs) && input.latencyMs >= 0 ? input.latencyMs : null;
    const entry = {
      attemptId: input.attemptId,
      taskId: typeof input.taskId === 'string' ? input.taskId : null,
      sessionId: typeof input.sessionId === 'string' ? input.sessionId : null,
      providerId: input.providerId,
      accountRef: typeof input.accountRef === 'string' ? input.accountRef : null,
      modelId: input.modelId,
      endpointUrl: typeof input.endpointUrl === 'string' ? input.endpointUrl : null,
      requestTimestamp,
      completionTimestamp,
      latencyMs,
      httpStatus: Number.isInteger(input.httpStatus) ? input.httpStatus : null,
      backendJobId: typeof input.backendJobId === 'string' &&
        /^[A-Za-z0-9_-]{1,128}$/.test(input.backendJobId) ? input.backendJobId : null,
      backendJobStatus: typeof input.backendJobStatus === 'string' &&
        ['IN_QUEUE', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(input.backendJobStatus)
        ? input.backendJobStatus : null,
      responseText,
      responseHash,
      finishReason: typeof input.finishReason === 'string' ? input.finishReason : null,
      inputTokenUsage: Number.isFinite(input.inputTokenUsage) ? input.inputTokenUsage : null,
      outputTokenUsage: Number.isFinite(input.outputTokenUsage) ? input.outputTokenUsage : null,
      errorCode: typeof input.errorCode === 'string' ? input.errorCode : null,
      errorDetails: typeof input.errorDetails === 'string' ? input.errorDetails.slice(0, 2048) : null,
      executionStatus: input.executionStatus,
    };
    const next = records.filter((item) => item.attemptId !== entry.attemptId);
    next.push(entry);
    if (next.length > MAX_RECORDS) next.splice(0, next.length - MAX_RECORDS);
    for (let index = 0; index < next.length; index += 1) {
      next[index] = verifyResponseHash(next[index]);
    }
    persist(next, revision + 1);
    records = next;
    revision += 1;
    return clone(entry);
  }

  return Object.freeze({
    RESPONSE_HASH_CONTRACT,
    verify(attemptId) {
      const entry = records.find((item) => item.attemptId === attemptId);
      if (!entry) return null;
      return clone(verifyResponseHash(entry));
    },
    record,
    get(attemptId) {
      const entry = records.find((item) => item.attemptId === attemptId);
      return entry ? clone(verifyResponseHash(entry)) : null;
    },
    list(options = {}) {
      const limit = Number.isSafeInteger(options.limit) ? Math.max(0, Math.min(MAX_RECORDS, options.limit)) : 100;
      return clone(records.slice(-limit).map(verifyResponseHash).reverse());
    },
    status() {
      return Object.freeze({ revision, recordCount: records.length, storagePath: target });
    },
  });
}

module.exports = {
  createInferenceResultStore,
  redactSensitiveText,
  MAX_RECORDS,
  MAX_RESPONSE_BYTES,
  MAX_STORE_BYTES,
  RESPONSE_HASH_CONTRACT,
};
