'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createMinimalAgentDispatcher,
  classifyTask,
  TASK_TYPES,
  AGENT_MAPPING,
} = require('../agents/engineering/agentDispatcher');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-dispatch-'));
async function main() {
  const statePath = path.join(root, 'dispatcher.json');
  const calls = [];
  const handlers = {
    async worker(payload, meta) {
      calls.push({ agent: 'Worker', taskId: meta.taskId });
      return { status: 'SUCCEEDED', executionStatus: 'COMPLETED', passed: true };
    },
    async tester(payload, meta) {
      calls.push({ agent: 'tester', taskId: meta.taskId });
      return { status: 'PASSED', testOutput: { passed: true, assertions: 2, exitCode: 0 } };
    },
    async architect(payload, meta) {
      calls.push({ agent: 'Architect', taskId: meta.taskId });
      return { analysisStatus: 'COMPLETED', analyzedFileCount: 3 };
    },
  };
  const dispatcher = createMinimalAgentDispatcher({ statePath, handlers });
  assert.deepEqual(dispatcher.taskTypes(), TASK_TYPES);
  assert.deepEqual(dispatcher.taskTypes().sort(), ['code', 'fix', 'research', 'test']);
  assert.equal(AGENT_MAPPING.code.agent, 'Worker');
  assert.equal(AGENT_MAPPING.fix.agent, 'Worker');
  assert.equal(AGENT_MAPPING.test.agent, 'tester');
  assert.equal(AGENT_MAPPING.research.agent, 'Architect');

  assert.equal(classifyTask({ title: 'Implement feature' }).taskType, 'code');
  assert.equal(classifyTask({ title: 'Fix regression bug' }).taskType, 'fix');
  assert.equal(classifyTask({ title: 'Research module facts' }).taskType, 'research');
  assert.equal(classifyTask({ title: 'Test and verify behavior' }).taskType, 'test');
  assert.equal(classifyTask({ taskType: 'test', title: 'Explicit override' }).taskType, 'test');
  assert.throws(() => classifyTask({ taskType: 'deploy' }), /unsupported taskType/);

  const results = [];
  results.push(await dispatcher.dispatch({ taskId: 'task-code', taskType: 'code', payload: {} }));
  results.push(await dispatcher.dispatch({ taskId: 'task-fix', taskType: 'fix', payload: {} }));
  results.push(await dispatcher.dispatch({ taskId: 'task-test', taskType: 'test', payload: {} }));
  results.push(await dispatcher.dispatch({ taskId: 'task-research', taskType: 'research', payload: {} }));
  assert.deepEqual(results.map((entry) => entry.agent), ['Worker', 'Worker', 'tester', 'Architect']);
  assert.deepEqual(results.map((entry) => entry.taskType), ['code', 'fix', 'test', 'research']);
  const trace = dispatcher.trace();
  assert.equal(trace.length, 4);
  assert.deepEqual(trace.map((entry) => entry.taskId).sort(), ['task-code', 'task-fix', 'task-research', 'task-test']);
  for (const entry of trace) {
    assert.equal(entry.status, 'SUCCEEDED');
    assert.ok(entry.resultSummary);
    assert.ok(entry.startedAt && entry.completedAt);
  }

  const reloaded = createMinimalAgentDispatcher({ statePath, handlers });
  assert.equal(reloaded.trace().length, 4);
  assert.equal(reloaded.trace()[0].taskId, 'task-code');

  let failureRecorded = false;
  const failing = createMinimalAgentDispatcher({
    handlers: {
      async worker() {
        failureRecorded = true;
        throw Object.assign(new Error('handler failure'), { code: 'worker.test_failure' });
      },
    },
  });
  await assert.rejects(failing.dispatch({ taskId: 'failing-task', taskType: 'code', payload: {} }), /handler failure/);
  assert.equal(failureRecorded, true);
  assert.equal(failing.trace().length, 1);
  assert.equal(failing.trace()[0].status, 'FAILED');
  assert.equal(failing.trace()[0].errorCode, 'worker.test_failure');

  const missing = createMinimalAgentDispatcher({ handlers: {} });
  await assert.rejects(missing.dispatch({ taskId: 'missing-handler', taskType: 'code' }),
    /dispatcher handler is unavailable/);

  console.log('step1 agent dispatcher: ok (classification, mapping, dispatch trace, persistence)');
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
}).finally(() => {
  fs.rmSync(root, { recursive: true, force: true });
});
