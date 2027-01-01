'use strict';

// Stage 4.3: durable Step 1 cycle progress memory. Records are additive and
// checksummed; a restarted cycle treats final records as completed-not-repeated.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_RECORDS = 512;
const MAX_STAGES = 128;
const FINAL_STATUSES = new Set([
  'COMPLETED', 'COMPLETED_AFTER_FIX', 'STOPPED_CRITICAL', 'STOPPED_FIX_LOOP', 'STOPPED_ERROR',
]);

function json(value) { return JSON.stringify(value); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function copy(value) { return JSON.parse(JSON.stringify(value)); }

function createPersistentCycleMemory(options = {}) {
  const statePath = options.statePath;
  if (typeof statePath !== 'string' || !path.isAbsolute(statePath)) {
    throw new TypeError('cycle memory statePath must be an absolute path');
  }
  const now = options.now || (() => new Date());
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  let state = { version: 1, records: {} };

  function validateRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.taskId !== 'string' || !record.taskId ||
        typeof record.status !== 'string' ||
        !Array.isArray(record.stages) || record.stages.length > MAX_STAGES) {
      throw new Error('cycle memory record schema invalid');
    }
    return record;
  }

  function persist() {
    const body = { version: 1, records: state.records };
    const record = { ...body, checksum: hash(json(body)) };
    const temp = `${statePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fs.openSync(temp, 'wx', 0o600);
      fs.writeFileSync(fd, json(record));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temp, statePath);
      try {
        const dirFd = fs.openSync(path.dirname(statePath), 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch (_) {}
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  try {
    const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const { checksum, ...body } = loaded || {};
    if (!loaded || loaded.version !== 1 || checksum !== hash(json(body)) ||
        !body.records || typeof body.records !== 'object' || Array.isArray(body.records) ||
        Object.keys(body.records).length > MAX_RECORDS) {
      throw new Error('cycle memory schema/checksum invalid');
    }
    for (const [taskId, record] of Object.entries(body.records)) {
      if (record.taskId !== taskId) throw new Error('cycle memory record key mismatch');
      validateRecord(record);
    }
    state = loaded;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    persist();
  }

  function appendStage(record, stage, details) {
    record.stages.push({
      stage,
      at: new Date(now()).toISOString(),
      ...(details && typeof details === 'object' ? copy(details) : {}),
    });
    if (record.stages.length > MAX_STAGES) {
      record.stages = record.stages.slice(-MAX_STAGES);
    }
    record.updatedAt = new Date(now()).toISOString();
  }

  function update(taskId, patch = {}) {
    if (typeof taskId !== 'string' || !taskId) throw new TypeError('taskId is required');
    let record = state.records[taskId];
    const at = new Date(now()).toISOString();
    if (!record) {
      if (Object.keys(state.records).length >= MAX_RECORDS) throw new RangeError('cycle memory record limit reached');
      record = { taskId, status: 'IN_PROGRESS', stages: [], createdAt: at, updatedAt: at };
      state.records[taskId] = record;
    }
    const allowed = [
      'taskType', 'status', 'criticalDecision', 'dispatch', 'verification',
      'fixLoop', 'checkpointRef', 'ledgerStatus', 'sessionBinding', 'error',
      'completed', 'skippedOnResume',
    ];
    for (const key of Object.keys(patch)) {
      if (!allowed.includes(key)) throw new TypeError(`unsupported cycle memory field: ${key}`);
      record[key] = patch[key] === undefined ? null : copy(patch[key]);
    }
    if (patch.status === 'COMPLETED' || patch.status === 'COMPLETED_AFTER_FIX') {
      record.completed = true;
      record.completedAt = at;
    }
    record.updatedAt = at;
    persist();
    return copy(record);
  }

  function stage(taskId, stageName, details) {
    const record = state.records[taskId];
    if (!record) throw new Error(`cycle record is missing: ${taskId}`);
    appendStage(record, stageName, details);
    persist();
    return copy(record);
  }

  return Object.freeze({
    get(taskId) {
      const record = state.records[taskId];
      return record ? copy(record) : null;
    },
    all() {
      return Object.values(state.records)
        .sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0)
        .map(copy);
    },
    isFinal(taskId) {
      const record = state.records[taskId];
      return Boolean(record && FINAL_STATUSES.has(record.status));
    },
    isCompleted(taskId) {
      const record = state.records[taskId];
      return Boolean(record && record.completed === true);
    },
    update,
    stage,
    statePath,
  });
}

module.exports = {
  createPersistentCycleMemory,
  FINAL_STATUSES,
};
