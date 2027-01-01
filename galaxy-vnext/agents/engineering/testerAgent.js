'use strict';

function createTesterAgent(options = {}) {
  const id = options.id;
  const verificationPipeline = options.verificationPipeline;
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('tester id is required');
  if (!verificationPipeline || typeof verificationPipeline.verify !== 'function') {
    throw new TypeError('existing verificationPipeline is required');
  }
  function plan(task) {
    if (!task || !Array.isArray(task.requiredTests)) throw new TypeError('task test contract is invalid');
    return Object.freeze({
      testerId: id,
      taskId: task.taskId,
      requiredSuites: task.requiredTests.slice(),
      syntaxCheck: true,
      executionPolicy: 'existing-verification-pipeline-only',
    });
  }
  async function verify(input) {
    if (!input || !input.task || input.task.taskId !== input.taskId ||
        input.task.assignedAgent === id) {
      throw Object.assign(new Error('tester must be distinct from the developer and receive the exact task'), {
        code: 'tester.identity_or_task_invalid',
      });
    }
    const verificationPlan = plan(input.task);
    const result = await verificationPipeline.verify(input.taskId, input.task);
    return Object.freeze({
      testerId: id,
      taskId: input.taskId,
      verificationPlan,
      status: result && result.status || 'UNKNOWN',
      verified: result && result.verified === true,
      result,
    });
  }
  return Object.freeze({ id, plan, verify });
}

module.exports = { createTesterAgent };
