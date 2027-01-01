'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TASK_TYPES = Object.freeze(['code', 'test', 'research', 'fix']);
const AGENT_MAPPING = Object.freeze({
  code: Object.freeze({ taskType: 'code', agent: 'Worker', agentId: 'worker', handlerKey: 'worker' }),
  fix: Object.freeze({ taskType: 'fix', agent: 'Worker', agentId: 'worker', handlerKey: 'worker' }),
  test: Object.freeze({ taskType: 'test', agent: 'tester', agentId: 'tester', handlerKey: 'tester' }),
  research: Object.freeze({ taskType: 'research', agent: 'Architect', agentId: 'architect', handlerKey: 'architect' }),
});
const MAX_TRACE = 512;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;

function json(value) { return JSON.stringify(value); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function copy(value) { return JSON.parse(JSON.stringify(value)); }

function classifyTask(input = {}) {
  const explicit = input.taskType || input.type || null;
  if (explicit !== null) {
    if (!TASK_TYPES.includes(explicit)) throw new TypeError(`unsupported taskType: ${explicit}`);
    return { taskType: explicit, reason: 'explicit_task_type' };
  }
  const text = [input.title, input.description, input.objective, input.summary]
    .filter((value) => typeof value === 'string').join(' ');
  if (/\b(fix|bug|repair|correct|regression)\b/i.test(text)) {
    return { taskType: 'fix', reason: 'description_keywords_fix' };
  }
  if (/\b(research|investigate|analy[sz]e|explore|audit|study|survey)\b/i.test(text)) {
    return { taskType: 'research', reason: 'description_keywords_research' };
  }
  if (/\b(test|verify|verification|assert|check)\b/i.test(text)) {
    return { taskType: 'test', reason: 'description_keywords_test' };
  }
  return { taskType: 'code', reason: 'default_code' };
}

function summarizeResult(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return String(value).slice(0, 512);
  const summary = {};
  for (const key of [
    'status', 'executionStatus', 'verificationStatus', 'passed', 'failed',
    'analysisStatus', 'analyzedFileCount', 'taskId', 'evidencePath',
  ]) {
    if (value[key] !== undefined) summary[key] = value[key];
  }
  if (value.testOutput && typeof value.testOutput === 'object') {
    summary.testOutput = {
      passed: value.testOutput.passed === true,
      failed: value.testOutput.failed === true,
      assertions: value.testOutput.assertions,
      exitCode: value.testOutput.exitCode,
    };
  }
  let serialized;
  try { serialized = json(summary); } catch (_) { serialized = '{}'; }
  if (serialized.length > 2048) return { truncated: true, preview: serialized.slice(0, 2048) };
  return summary;
}

function createMinimalAgentDispatcher(options = {}) {
  const handlers = options.handlers || {};
  for (const key of ['worker', 'tester', 'architect']) {
    if (handlers[key] !== undefined && typeof handlers[key] !== 'function') {
      throw new TypeError(`dispatcher handler ${key} must be a function`);
    }
  }
  const statePath = options.statePath === undefined ? null : options.statePath;
  if (statePath !== null && (typeof statePath !== 'string' || !path.isAbsolute(statePath))) {
    throw new TypeError('dispatcher statePath must be an absolute path');
  }
  const now = options.now || (() => new Date());
  let state = { version: 1, sequence: 0, trace: [] };
  if (statePath !== null) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
    try {
      const loaded = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      const { checksum, ...body } = loaded || {};
      if (!loaded || loaded.version !== 1 || checksum !== hash(json(body)) ||
          !Number.isSafeInteger(loaded.sequence) || loaded.sequence < 0 ||
          !Array.isArray(loaded.trace) || loaded.trace.length > MAX_TRACE) {
        throw new Error('dispatcher state schema/checksum invalid');
      }
      state = loaded;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      persist();
    }
  }

  function persist() {
    if (statePath === null) return;
    const { checksum, ...body } = state;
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
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  async function dispatch(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('dispatch input must be an object');
    }
    if (typeof input.taskId !== 'string' || !ID.test(input.taskId)) {
      throw new TypeError('dispatch taskId is invalid');
    }
    const classification = classifyTask(input);
    const taskType = classification.taskType;
    const mapping = AGENT_MAPPING[taskType];
    const handler = handlers[mapping.handlerKey];
    if (typeof handler !== 'function') {
      throw Object.assign(new Error(`dispatcher handler is unavailable: ${mapping.handlerKey}`), {
        code: 'dispatcher.handler_unavailable',
      });
    }
    const sequence = state.sequence + 1;
    const entry = {
      sequence,
      taskId: input.taskId,
      taskType,
      classificationReason: classification.reason,
      agent: mapping.agent,
      agentId: mapping.agentId,
      phase: input.phase || null,
      startedAt: new Date(now()).toISOString(),
      completedAt: null,
      status: 'RUNNING',
      resultSummary: null,
      errorCode: null,
    };
    state.sequence = sequence;
    try {
      const result = await handler(input.payload || {}, {
        taskId: input.taskId,
        taskType,
        agent: mapping.agent,
        agentId: mapping.agentId,
        phase: input.phase || null,
      });
      entry.completedAt = new Date(now()).toISOString();
      entry.status = 'SUCCEEDED';
      entry.resultSummary = summarizeResult(result);
      state.trace.push(entry);
      if (state.trace.length > MAX_TRACE) state.trace = state.trace.slice(-MAX_TRACE);
      persist();
      return {
        taskId: input.taskId,
        taskType,
        agent: mapping.agent,
        agentId: mapping.agentId,
        trace: copy(entry),
        result,
      };
    } catch (error) {
      entry.completedAt = new Date(now()).toISOString();
      entry.status = 'FAILED';
      entry.errorCode = String(error && error.code || 'dispatcher.handler_failed');
      entry.resultSummary = {
        error: String(error && error.message || 'dispatcher handler failed').slice(0, 1024),
      };
      state.trace.push(entry);
      if (state.trace.length > MAX_TRACE) state.trace = state.trace.slice(-MAX_TRACE);
      persist();
      throw error;
    }
  }

  return Object.freeze({
    classify: classifyTask,
    dispatch,
    trace: () => copy(state.trace),
    taskTypes: () => TASK_TYPES.slice(),
    agentMapping: () => copy(AGENT_MAPPING),
    close() {},
  });
}

module.exports = {
  createMinimalAgentDispatcher,
  classifyTask,
  TASK_TYPES,
  AGENT_MAPPING,
};
