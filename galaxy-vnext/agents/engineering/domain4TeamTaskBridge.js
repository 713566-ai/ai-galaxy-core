'use strict';

// Persists a validated Domain #4 team proposal into the canonical engineering
// task ledger. It records a proposed team lead but leaves task assignment and
// execution to the canonical Engineering Controller.
const crypto = require('node:crypto');

function canonical(value) { return JSON.stringify(value); }
function digest(value) {
  return crypto.createHash('sha256').update(canonical(value)).digest('hex');
}
function clone(value) { return JSON.parse(canonical(value)); }
function teamPlanDigest(plan) {
  return digest({
    taskId: plan.taskId,
    objective: plan.objective,
    rosterRevision: plan.rosterRevision,
    requirements: plan.requirements,
    assignments: plan.assignments,
    memberIds: plan.memberIds,
    complete: plan.complete === true,
  });
}
function taskContractDigest(task) {
  return digest({
    taskId: task.taskId,
    title: task.title,
    description: task.description,
    priority: task.priority,
    dependencies: task.dependencies,
    allowedFileScope: task.allowedFileScope,
    prohibitedOperations: task.prohibitedOperations,
    acceptanceCriteria: task.acceptanceCriteria,
    requiredTests: task.requiredTests,
    executionContour: task.workflowState && task.workflowState.executionContour,
  });
}

function verifyDomain4TeamTaskEvidence(task) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    return Object.freeze({ hasTeamPlan: false, valid: false, reason: 'invalid_task' });
  }
  const evidence = (task.featureEvidence || []).find((item) =>
    item && item.type === 'domain4.team-assignment' && item.version === 1);
  if (!evidence) return Object.freeze({ hasTeamPlan: false, valid: true });
  if (!evidence.teamPlan ||
      evidence.teamPlan.taskId !== task.taskId ||
      evidence.teamPlan.planDigest !== teamPlanDigest(evidence.teamPlan) ||
      evidence.taskContractDigest !== taskContractDigest(task)) {
    return Object.freeze({ hasTeamPlan: true, valid: false, reason: 'team_evidence_integrity' });
  }
  return Object.freeze({ hasTeamPlan: true, valid: true, evidence });
}

function createDomain4TeamTaskBridge(options = {}) {
  const { agentFactory, ledger } = options;
  const controller = options.controller || null;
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

  if (controller !== null && typeof controller.assignTask !== 'function') {
    throw new TypeError('controller.assignTask is required when a controller is supplied');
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
    if (!plan || plan.taskId !== task.taskId) {
      throw Object.assign(new Error('team plan taskId must exactly match the persisted taskId'), {
        code: 'domain4.task_identity_mismatch',
      });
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
      planDigest: teamPlanDigest(plan),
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
    const contractDigest = digest(taskContract);
    const evidence = {
      type: 'domain4.team-assignment',
      version: 1,
      planDigest: durablePlan.planDigest,
      taskContractDigest: contractDigest,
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
      if (!['READY', 'ASSIGNED', 'RUNNING', 'PAUSED', 'RETRY_WAIT', 'VERIFYING',
        'REVIEW_REQUIRED', 'APPROVED', 'INTEGRATING', 'COMPLETED'].includes(existing.status)) {
        throw Object.assign(new Error('persisted team task is in a conflicting terminal state'), {
          code: 'domain4.task_state_conflict',
        });
      }
      if (existing.assignedAgent && existing.assignedAgent !== worker.agentId) {
        throw Object.assign(new Error('controller assignment differs from the persisted team lead'), {
          code: 'domain4.assignment_conflict',
        });
      }
      return Object.freeze({
        task: existing,
        planDigest: durablePlan.planDigest,
        recommendedLeadAgentId: worker.agentId,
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
    return Object.freeze({
      task: created,
      planDigest: durablePlan.planDigest,
      recommendedLeadAgentId: worker.agentId,
      created: true,
      dispatched: false,
    });
  }

  function assignTeamTask(input = {}) {
    if (!controller) throw Object.assign(new Error('Engineering Controller is required'), { code: 'domain4.controller_unavailable' });
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.taskId !== 'string' || typeof input.providerId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input.providerId)) throw new TypeError('taskId and providerId are required');
    const task = ledger.get(input.taskId);
    if (!task) throw Object.assign(new Error('team task does not exist'), { code: 'domain4.task_not_found' });
    const evidence = (task.featureEvidence || []).find((item) => item && item.type === 'domain4.team-assignment' && item.version === 1);
    if (!evidence || !evidence.teamPlan) throw Object.assign(new Error('team plan is missing'), { code: 'domain4.team_plan_missing' });
    if (evidence.teamPlan.planDigest !== teamPlanDigest(evidence.teamPlan) ||
        evidence.taskContractDigest !== taskContractDigest(task)) {
      throw Object.assign(new Error('persisted team plan or task contract digest is invalid'), {
        code: 'domain4.team_evidence_integrity',
      });
    }
    const validation = agentFactory.swarmIntelligence.validateTeamPlan(evidence.teamPlan);
    if (!validation.valid || !validation.complete) throw Object.assign(new Error('team plan is stale'), { code: 'domain4.team_plan_rejected', reasons: validation.reasons });
    for (const assignment of evidence.teamPlan.assignments) {
      const entry = agentFactory.registry.find(assignment.agentId);
      const trust = entry && String(entry.trust || 'unverified').toLowerCase();
      if (!entry || ['revoked', 'blocked', 'suspended'].includes(trust) ||
          (entry.lifecycle && entry.lifecycle.state && entry.lifecycle.state !== 'active') ||
          entry.role !== assignment.role ||
          canonical((entry.capabilities || []).slice().sort()) !== canonical(assignment.capabilities)) {
        throw Object.assign(new Error('persisted team member is no longer eligible: ' + assignment.agentId), {
          code: 'domain4.team_member_ineligible',
        });
      }
    }
    const worker = evidence.teamPlan.assignments.find((assignment) => assignment.role === 'worker');
    if (!worker) throw Object.assign(new Error('team has no worker lead'), { code: 'domain4.worker_assignment_missing' });
    if (task.status === 'ASSIGNED') {
      if (task.assignedAgent !== worker.agentId || task.executionProvider !== input.providerId) throw Object.assign(new Error('assignment conflict'), { code: 'domain4.assignment_conflict' });
      return Object.freeze({ task, assignedAgentId: worker.agentId, providerId: input.providerId, created: false });
    }
    if (task.status !== 'READY') throw Object.assign(new Error('task cannot be assigned from ' + task.status), { code: 'domain4.task_state_conflict' });
    const assigned = controller.assignTask(input.taskId, { agentId: worker.agentId, providerId: input.providerId });
    if (!assigned || assigned.status !== 'ASSIGNED' || assigned.assignedAgent !== worker.agentId || assigned.executionProvider !== input.providerId) throw Object.assign(new Error('controller assignment was not confirmed'), { code: 'domain4.controller_assignment_unconfirmed' });
    return Object.freeze({ task: assigned, assignedAgentId: worker.agentId, providerId: input.providerId, created: true });
  }

  return Object.freeze({ persistTeamTask, assignTeamTask });
}

module.exports = { createDomain4TeamTaskBridge, verifyDomain4TeamTaskEvidence };
