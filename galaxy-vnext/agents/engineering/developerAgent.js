'use strict';

function createDeveloperAgent(options = {}) {
  const id = options.id;
  const workspaceManager = options.workspaceManager;
  const executor = options.executor;
  const executionContour = options.executionContour || executor && executor.executionContour || null;
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('developer id is required');
  if (executionContour !== null && !['internal', 'external'].includes(executionContour)) {
    throw new TypeError('executionContour must be internal, external, or null');
  }
  if (!workspaceManager || typeof workspaceManager.get !== 'function' ||
      typeof workspaceManager.changes !== 'function') throw new TypeError('workspaceManager is required');
  if (!executor || typeof executor.run !== 'function') {
    throw new TypeError('an actual execution backend (for example, the supervised OpenCode adapter) is required');
  }

  async function implement(input) {
    const { task, model, signal } = input || {};
    if (!task || typeof task.taskId !== 'string' || !Array.isArray(task.allowedFileScope) ||
        !Array.isArray(task.acceptanceCriteria) || !Number.isSafeInteger(task.attemptCount) ||
        task.attemptCount < 1) throw new TypeError('bounded task and attempt identity are required');
    const workspace = workspaceManager.get(task.taskId);
    if (!workspace || workspace.state !== 'ACTIVE') {
      throw Object.assign(new Error('developer requires an active isolated workspace'), {
        code: 'developer.workspace_not_active',
      });
    }
    if (workspace.scopes.length !== task.allowedFileScope.length ||
        workspace.scopes.some((scope, index) => scope !== task.allowedFileScope.slice().sort()[index])) {
      throw Object.assign(new Error('workspace scope differs from task scope'), {
        code: 'developer.scope_mismatch',
      });
    }
    if (signal && signal.aborted) throw Object.assign(new Error('task was aborted before execution'), {
      code: 'developer.aborted',
    });
    const result = await executor.run({
      taskId: task.taskId,
      task,
      model,
      agentId: input.backendAgentId || 'galaxy-engineering',
      signal,
    });
    const changes = workspaceManager.changes(task.taskId);
    return Object.freeze({
      taskId: task.taskId,
      developerId: id,
      backend: 'injected-supervised-executor',
      sessionId: result && result.sessionId || null,
      changes,
      executionResult: result,
      unresolvedIssues: Array.isArray(result && result.unresolvedIssues)
        ? result.unresolvedIssues.slice() : [],
    });
  }
  return Object.freeze({ id, executionContour, implement });
}

module.exports = { createDeveloperAgent };
