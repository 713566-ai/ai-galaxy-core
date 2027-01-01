'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

function createArchitectAgent(options = {}) {
  const planner = options.planner;
  if (typeof planner !== 'function') throw new TypeError('an explicit architecture planner is required');
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }

  async function submitArchitectureInference(input) {
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'architect-plan';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const prompt = [
      'Provide a bounded architecture review for the following objective.',
      `Objective: ${input.objective.slice(0, 2048)}`,
      `Approved file scope: ${JSON.stringify(input.allowedFileScope.slice(0, 64))}`,
      `Acceptance criteria: ${JSON.stringify(input.acceptanceCriteria.slice(0, 32))}`,
      'Return concise planning constraints only.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'galaxy-architect',
        title: `Architect inference: ${input.objective}`.slice(0, 256),
        prompt,
        contextRef: input.objective,
        allowedFileScope: input.allowedFileScope.slice(),
        acceptanceCriteria: input.acceptanceCriteria.slice(),
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('architecture.inference_failed', error);
    }
    try {
      assertGatewayResult(result, 'architecture.inference_failed');
    } catch (error) {
      throw error;
    }
    return gatewayInferenceView(result, inferenceResultStore);
  }

  async function plan(input) {
    if (!input || typeof input.objective !== 'string' || !input.objective.trim() ||
        !input.analysis || !Array.isArray(input.allowedFileScope) ||
        !Array.isArray(input.acceptanceCriteria) || !input.acceptanceCriteria.length) {
      throw new TypeError('objective, repository analysis, scope, and acceptance criteria are required');
    }
    const inference = inferenceGateway ? await submitArchitectureInference(input) : null;
    const result = await planner({
      taskId: input.taskId,
      objective: input.objective,
      analysis: input.analysis,
      allowedFileScope: input.allowedFileScope.slice(),
      acceptanceCriteria: input.acceptanceCriteria.slice(),
      parentTaskId: input.parentTaskId || null,
      ...(inference ? { inference } : {}),
    });
    if (!result || !Array.isArray(result.tasks) || !result.tasks.length) {
      throw Object.assign(new Error('planner must return at least one bounded task'), {
        code: 'architecture.invalid_plan',
      });
    }
    const ids = new Set();
    const tasks = result.tasks.map((task) => {
      if (!task || typeof task.taskId !== 'string' || ids.has(task.taskId) ||
          typeof task.title !== 'string' || !task.title.trim() ||
          typeof task.description !== 'string' || !Array.isArray(task.allowedFileScope) ||
          !task.allowedFileScope.length || !Array.isArray(task.acceptanceCriteria) ||
          !task.acceptanceCriteria.length || !Array.isArray(task.dependencies || [])) {
        throw Object.assign(new Error('planner returned an invalid task'), { code: 'architecture.invalid_task' });
      }
      ids.add(task.taskId);
      if (task.allowedFileScope.some((scope) => !input.allowedFileScope.includes(scope))) {
        throw Object.assign(new Error('planned task scope exceeds approved objective scope'), {
          code: 'architecture.scope_escalation',
        });
      }
      return Object.freeze({
        taskId: task.taskId,
        title: task.title,
        description: task.description,
        allowedFileScope: task.allowedFileScope.slice(),
        acceptanceCriteria: task.acceptanceCriteria.slice(),
        dependencies: (task.dependencies || []).slice(),
        requiredTests: (task.requiredTests || []).slice(),
        risks: (task.risks || []).slice(),
      });
    });
    for (const task of tasks) for (const dependency of task.dependencies) {
      if (!ids.has(dependency)) throw Object.assign(
        new Error(`dependency is outside this plan: ${dependency}`),
        { code: 'architecture.unknown_dependency' },
      );
    }
    return Object.freeze({
      schemaVersion: 1,
      objective: input.objective,
      affectedModules: [...new Set(tasks.flatMap((task) => task.allowedFileScope))].sort(),
      tasks,
      risks: Array.isArray(result.risks) ? result.risks.slice() : [],
      acceptanceCriteria: input.acceptanceCriteria.slice(),
      provenance: result.provenance || 'injected-architecture-planner',
      ...(inference ? { inference } : {}),
    });
  }

  return Object.freeze({ id: 'architect', plan });
}

module.exports = { createArchitectAgent };
