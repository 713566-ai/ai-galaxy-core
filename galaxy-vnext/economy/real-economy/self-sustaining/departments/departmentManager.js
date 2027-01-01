'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { DEPARTMENT_STATUSES, validateDepartment } = require('../contracts/organizationSchema');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class DepartmentManager {
  constructor({ config, store, agentRegistry = null }) {
    this.config = config;
    this.store = store;
    this.agentRegistry = agentRegistry; // Optional adapter/list of existing agents (never fabricated)
  }

  _verifyAgentExists(agentId, availableAgents = null) {
    if (!agentId || typeof agentId !== 'string' || !agentId.trim()) {
      throw err('validation.invalid', 'valid existing agentId is required');
    }
    const list = Array.isArray(availableAgents)
      ? availableAgents
      : (this.agentRegistry && typeof this.agentRegistry.listAgents === 'function' ? this.agentRegistry.listAgents() : null);

    if (Array.isArray(list)) {
      const found = list.find(a => (a && (a.agentId === agentId || a.id === agentId)));
      if (!found) {
        throw err('not_found', `agent ${agentId} does not exist in agent registry (no fabricated agents allowed)`);
      }
    }
    return agentId.trim();
  }

  createDepartment(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'department.create', options);
    if (this.store.listDepartments().length >= this.config.maxDepartments) {
      throw err('limit.exceeded', 'maxDepartments limit reached');
    }
    if (!input.name || !input.specialization) {
      throw err('validation.invalid', 'department name and specialization are required');
    }
    if (!input.needReason) {
      throw err('validation.unverified', 'department must be created for an explicit operational needReason');
    }

    const leadAgentId = input.leadAgentId
      ? this._verifyAgentExists(input.leadAgentId, options.availableAgents)
      : null;

    const members = [];
    if (Array.isArray(input.members)) {
      for (const m of input.members) {
        members.push(this._verifyAgentExists(m, options.availableAgents));
      }
    }
    if (leadAgentId && !members.includes(leadAgentId)) members.unshift(leadAgentId);

    const nowIso = options.nowIso || new Date().toISOString();
    const departmentId = input.departmentId ||
      `dept_${crypto.createHash('sha256').update(`${input.name}:${input.specialization}:${nowIso}:${this.store.listDepartments().length}`).digest('hex').slice(0, 10)}`;

    const dept = validateDepartment({
      departmentId,
      name: String(input.name).trim(),
      purpose: String(input.purpose || input.needReason).trim(),
      specialization: String(input.specialization).trim(),
      leadAgentId,
      members,
      goals: Array.isArray(input.goals) ? [...input.goals] : [],
      allocatedResources: {},
      budgetId: input.budgetId || null,
      tasks: [],
      performance: { status: 'insufficient_data' },
      decisionsHistory: [{ kind: 'created', at: nowIso, reason: input.needReason }],
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertDepartment(dept);
    this.store.appendAuditEvent({ kind: 'department_created', details: { departmentId, specialization: dept.specialization } });
    return dept;
  }

  assignAgent(departmentId, agentId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'department.assign_agent', options);
    const dept = this.store.getDepartment(departmentId);
    if (!dept) throw err('not_found', `department not found: ${departmentId}`);
    const verified = this._verifyAgentExists(agentId, options.availableAgents);
    if (!dept.members.includes(verified)) dept.members.push(verified);
    if (options.asLead === true) dept.leadAgentId = verified;
    dept.updatedAt = options.nowIso || new Date().toISOString();
    dept.decisionsHistory.push({ kind: 'agent_assigned', agentId: verified, asLead: Boolean(options.asLead), at: dept.updatedAt });
    this.store.upsertDepartment(dept);
    return dept;
  }

  assignTask(departmentId, taskInput = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'department.assign_task', options);
    const dept = this.store.getDepartment(departmentId);
    if (!dept) throw err('not_found', `department not found: ${departmentId}`);
    const task = {
      taskId: taskInput.taskId || `dtask_${dept.tasks.length + 1}`,
      title: String(taskInput.title || 'Department Task'),
      assignedTo: taskInput.assignedTo || dept.leadAgentId || null,
      status: 'pending',
      createdAt: options.nowIso || new Date().toISOString(),
    };
    dept.tasks.push(task);
    dept.updatedAt = task.createdAt;
    this.store.upsertDepartment(dept);
    return dept;
  }

  mergeDepartments(sourceDeptId, targetDeptId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'department.merge', options);
    const src = this.store.getDepartment(sourceDeptId);
    const dst = this.store.getDepartment(targetDeptId);
    if (!src || !dst) throw err('not_found', 'source or target department not found');
    for (const m of src.members) {
      if (!dst.members.includes(m)) dst.members.push(m);
    }
    const nowIso = options.nowIso || new Date().toISOString();
    src.status = 'merged';
    src.mergedInto = dst.departmentId;
    src.updatedAt = nowIso;
    dst.updatedAt = nowIso;
    dst.decisionsHistory.push({ kind: 'merged_from', sourceDeptId, at: nowIso });
    this.store.upsertDepartment(src);
    this.store.upsertDepartment(dst);
    return { source: src, target: dst };
  }

  closeDepartment(departmentId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'department.close', options);
    const dept = this.store.getDepartment(departmentId);
    if (!dept) throw err('not_found', `department not found: ${departmentId}`);
    dept.status = 'closed';
    dept.updatedAt = options.nowIso || new Date().toISOString();
    dept.decisionsHistory.push({ kind: 'closed', reason: options.reason || 'restructuring', at: dept.updatedAt });
    this.store.upsertDepartment(dept);
    return dept;
  }
}

module.exports = { DepartmentManager, DEPARTMENT_STATUSES };
