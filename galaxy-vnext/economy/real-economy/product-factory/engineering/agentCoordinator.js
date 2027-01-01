'use strict';

const { err } = require('../../../../kernel/errors');

class AgentCoordinator {
  constructor({ config, store, techIntelligence = null, devAgentAdapter = null }) {
    this.config = config;
    this.store = store;
    this.techIntelligence = techIntelligence;
    this.devAgentAdapter = devAgentAdapter;
  }

  _resolveAdapter(options = {}) {
    if (options.devAgentAdapter && typeof options.devAgentAdapter.executeTask === 'function') {
      return options.devAgentAdapter;
    }
    if (this.devAgentAdapter && typeof this.devAgentAdapter.executeTask === 'function') {
      return this.devAgentAdapter;
    }
    if (this.techIntelligence && typeof this.techIntelligence.assignEngineeringTask === 'function') {
      return {
        id: 'tech_intelligence_devagent_bridge',
        listAgents: () => (options.agents || []),
        executeTask: async (task, ctx) => {
          return {
            ok: false,
            reason: 'adapter_unavailable',
            details: 'Technology Intelligence DevAgentBridge creates change proposals but does not provide direct product workspace file execution without an explicit file-build adapter',
            taskId: task.taskId,
            productId: ctx.productId,
          };
        },
      };
    }
    return null;
  }

  async assignTask(taskId, options = {}) {
    const tasks = this.store.listTasks();
    const task = tasks.find(t => t.taskId === taskId);
    if (!task) throw err('not_found', `engineering task not found: ${taskId}`);

    // Verify all dependencies completed first
    const prodTasks = this.store.listTasks(task.productId);
    const byId = new Map(prodTasks.map(t => [t.taskId, t]));
    for (const depId of task.dependencies) {
      const dep = byId.get(depId);
      if (!dep || dep.status !== 'completed') {
        throw err('conflict.dependency_incomplete', `dependency ${depId} is not completed`);
      }
    }

    const adapter = this._resolveAdapter(options);
    if (!adapter) {
      task.verificationStatus = 'adapter_unavailable';
      task.result = { ok: false, reason: 'adapter_unavailable' };
      this.store.upsertTask(task);
      this.store.appendHistory({
        productId: task.productId,
        kind: 'task_adapter_unavailable',
        details: { taskId: task.taskId },
      });
      return { ok: false, reason: 'adapter_unavailable', task };
    }

    const agents = typeof adapter.listAgents === 'function' ? adapter.listAgents() : (options.agents || []);
    const selectedAgent = (Array.isArray(agents) && agents.length > 0)
      ? (agents.find(a => a.status === 'active' || a.available !== false) || agents[0])
      : { agentId: options.agentId || 'local_dev_adapter' };

    task.assignedAgent = selectedAgent.agentId || selectedAgent.id || 'local_dev_adapter';
    task.status = 'assigned';
    this.store.upsertTask(task);

    // Limited context only — never pass secrets or unrelated Galaxy files
    const context = {
      productId: task.productId,
      taskId: task.taskId,
      title: task.title,
      acceptanceCriteria: task.acceptanceCriteria,
      spec: options.spec || this.store.getSpecification(task.productId),
      workspaceGuard: options.workspaceGuard,
    };

    const execRes = await adapter.executeTask(task, context);
    if (!execRes || execRes.ok !== true) {
      task.status = execRes && execRes.reason === 'adapter_unavailable' ? 'pending' : 'failed';
      task.verificationStatus = execRes && execRes.reason === 'adapter_unavailable' ? 'adapter_unavailable' : 'failed';
      task.result = execRes || { ok: false, reason: 'execution_failed' };
      this.store.upsertTask(task);
      return { ok: false, reason: task.result.reason || 'execution_failed', task };
    }

    task.status = 'completed';
    task.verificationStatus = 'passed';
    task.result = execRes;
    this.store.upsertTask(task);
    this.store.appendHistory({
      productId: task.productId,
      kind: 'task_completed',
      details: { taskId: task.taskId, assignedAgent: task.assignedAgent },
    });

    return { ok: true, task, execRes };
  }
}

module.exports = { AgentCoordinator };
