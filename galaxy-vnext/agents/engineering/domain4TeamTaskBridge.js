'use strict';

// Persists a validated Domain #4 team proposal into the canonical engineering
// task ledger. It records an auditable assignment but deliberately does not
// launch workers; EngineeringController remains the sole execution authority.
const crypto = require('node:crypto');

function canonical(value) { return JSON.stringify(value); }
function digest(value) {
  return crypto.createHash('sha256').update(canonical(value)).digest('hex');
}
function clone(value) { return JSON.parse(canonical(value)); }

function createDomain4TeamTaskBridge(options = {}) {
  const { agentFactory, ledger } = options;
  if (!agentFactory || !agentFactory.registry ||
      typeof agentFactory.registry.find !== 'function' ||
      !agentFactory.swarmIntelligence ||
      typeof agentFactory.swarmIntelligence.validateTeamPlan !== 'function') {
    throw new TypeError('canonical Agent Factory and Swarm Intelligence are required');
  }
  if (!ledger || typeof ledger.add !== 'function' ||
      typeof ledger.get !== 'function' || typeof ledger.transition !== 'function') {
    throw new TypeError('canonical persistent task ledger is required');
  }

  function persistTeamTask(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('team task input must be an object');
    }
    const plan = input.plan;
    const task = input.task;
    if (!task || typeof task !== 'object' || Array.isArray(task)) {
      throw new TypeError('task contract is required');
    }
    const validation = agentFactory.swarmIntelligence.validateTeamPlan(plan);
    if (!validation.valid || !validation.complete) {
      throw Object.assign(new Error('team plan is stale, incomplete, or invalid'), {
        code: 'domain4.team_plan_rejected',
        reasons: validation.reasons,
      });
    }
    if (typeof task.taskId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(task.taskId)) {
      throw new TypeError('taskId is invalid');
    }
    const required = ['title', 'description'];
    for (const field of required) {
      if (typeof task[field] !== 'string' || !task[field].trim()) {
        throw new TypeError(`${field} must be a non-empty string`);
      }
    }
    if (!Array.isArray(task.allowedFileScope) || !task.allowedFileScope.length ||
        task.allowedFileScope.length > 128 ||
        task.allowedFileScope.some((scope) => typeof scope !== 'string' || !scope.trim())) {
      throw new TypeError('allowedFileScope must be a non-empty bounded array');
    }
    if (!Array.isArray(task.acceptanceCriteria) || !task.acceptanceCriteria.length ||
        task.acceptanceCriteria.length > 128 ||
        task.acceptanceCriteria.some((criterion) => typeof criterion !== 'string' || !criterion.trim())) {
      throw new TypeError('acceptanceCriteria must be a non-empty bounded array');
    }

    const worker = plan.assignments.find((assignment) => assignment.role === 'worker');
    if (!worker) {
      throw Object.assign(new Error('team plan must contain a worker assignment'), {
        code: 'domain4.worker_assignment_missing',
      });
    }
    for (const assignment of plan.assignments) {
      const entry = agentFactory.registry.find(assignment.agentId);
      if (!entry) {
        throw Object.assign(new Error(`team member is no longer registered: ${assignment.agentId}`), {
          code: 'domain4.team_member_missing',
        });
      }
      const trust = String(entry.trust || 'unverified').toLowerCase();
      if (['revoked', 'blocked', 'suspended'].includes(trust) ||
          (entry.lifecycle && entry.lifecycle.state && entry.lifecycle.state !== 'active')) {
        throw Object.assign(new Error(`team member is not eligible: ${assignment.agentId}`), {
          code: 'domain4.team_member_ineligible',
        });
      }
      if (entry.role !== assignment.role ||
          canonical((entry.capabilities || []).slice().sort()) !== canonical(assignment.capabilities)) {
        throw Object.assign(new Error(`team member contract changed: ${assignment.agentId}`), {
          code: 'domain4.team_member_changed',
        });
      }
    }

    const durablePlan = {
      version: 1,
      taskId: plan.taskId,
      objective: plan.objective,
      rosterRevision: plan.rosterRevision,
      requirements: clone(plan.requirements),
      assignments: clone(plan.assignments),
      memberIds: clone(plan.memberIds),
      complete: true,
      planDigest: digest(plan),
      recordedAt: new Date().toISOString(),
      dispatchState: 'NOT_DISPATCHED',
    };
    const taskContract = {
      taskId: task.taskId,
      title: task.title,
      description: task.description,
      priority: task.priority === undefined ? 0 : task.priority,
      dependencies: task.dependencies || [],
      allowedFileScope: task.allowedFileScope,
      prohibitedOperations: task.prohibitedOperations || [],
      acceptanceCriteria: task.acceptanceCriteria,
      requiredTests: task.requiredTests || [],
      executionContour: task.executionContour === undefined ? 'internal' : task.executionContour,
    };
    const taskContractDigest = digest(taskContract);
    const evidence = {
      type: 'domain4.team-assignment',
      version: 1,
      planDigest: durablePlan.planDigest,
      taskContractDigest,
      teamPlan: durablePlan,
    };
    const existing = ledger.get(task.taskId);
    if (existing) {
      const prior = (existing.featureEvidence || []).find((item) =>
        item && item.type === evidence.type && item.planDigest === evidence.planDigest &&
        item.taskContractDigest === evidence.taskContractDigest);
      if (!prior) {
        throw Object.assign(new Error('taskId already belongs to a different task or team plan'), {
          code: 'domain4.task_id_conflict',
        });
      }
      if (existing.status === 'READY') {
        const assigned = ledger.transition(task.taskId, 'ASSIGNED', {
          assignedAgent: worker.agentId,
        });
        return Object.freeze({
          task: assigned,
          planDigest: durablePlan.planDigest,
          assignedAgentId: worker.agentId,
          created: false,
          dispatched: false,
        });
      }
      if (existing.assignedAgent !== worker.agentId || existing.status !== 'ASSIGNED') {
        throw Object.assign(new Error('persisted team task is no longer in its expected assigned state'), {
          code: 'domain4.task_state_conflict',
        });
      }
      return Object.freeze({
        task: existing,
        planDigest: durablePlan.planDigest,
        assignedAgentId: worker.agentId,
        created: false,
        dispatched: false,
      });
    }

    const created = ledger.add({
      taskId: task.taskId,
      title: task.title,
      description: task.description,
      priority: task.priority === undefined ? 0 : task.priority,
      dependencies: task.dependencies || [],
      allowedFileScope: task.allowedFileScope,
      prohibitedOperations: task.prohibitedOperations || [],
      acceptanceCriteria: task.acceptanceCriteria,
      requiredTests: task.requiredTests || [],
      executionContour: task.executionContour === undefined ? 'internal' : task.executionContour,
      featureEvidence: [evidence],
    });
    const assigned = ledger.transition(task.taskId, 'ASSIGNED', {
      assignedAgent: worker.agentId,
    });
    return Object.freeze({
      task: assigned || created,
      planDigest: durablePlan.planDigest,
      assignedAgentId: worker.agentId,
      created: true,
      dispatched: false,
    });
  }

  return Object.freeze({ persistTeamTask });
}

module.exports = { createDomain4TeamTaskBridge };
