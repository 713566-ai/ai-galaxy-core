'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

const MEMBER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_MEMBERS = 256;

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function createSwarmIntelligence(options = {}) {
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  const members = new Map();
  let rosterRevision = 0;

  function registerMember(member) {
    if (!member || typeof member !== 'object' || Array.isArray(member) ||
        typeof member.id !== 'string' || !MEMBER_ID.test(member.id) ||
        typeof member.role !== 'string' || !member.role.trim() ||
        !Array.isArray(member.capabilities) ||
        member.capabilities.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new TypeError('swarm member identity, role, and capabilities are required');
    }
    if (!members.has(member.id) && members.size >= MAX_MEMBERS) {
      throw new RangeError('swarm membership limit reached');
    }
    const entry = Object.freeze({
      id: member.id,
      role: member.role.slice(0, 64),
      capabilities: Array.from(new Set(member.capabilities)).slice(0, 64),
      trust: typeof member.trust === 'string' ? member.trust.slice(0, 64) : 'unverified',
    });
    const previous = members.get(entry.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(entry)) rosterRevision += 1;
    members.set(entry.id, entry);
    return entry;
  }

  function listMembers() {
    return Array.from(members.values()).map((member) => clone(member));
  }

  // Deterministic capability/role matching over the canonical Swarm roster.
  // This produces a team proposal only; it does not dispatch work or claim
  // consensus. Stable ID tie-breaking makes repeated plans reproducible.
  function composeTeam(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('team composition input must be an object');
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId.trim().slice(0, 128) : 'swarm-team-plan';
    const objective = typeof input.objective === 'string' ? input.objective.trim() : '';
    if (!objective || objective.length > 2048) {
      throw new TypeError('team composition objective must contain 1-2048 characters');
    }
    const normalizeRequirements = (value, field) => {
      if (value === undefined) return [];
      if (!Array.isArray(value) || value.some((item) =>
        typeof item !== 'string' || !item.trim() || item.trim().length > 64)) {
        throw new TypeError(`${field} must be an array of non-empty strings`);
      }
      return Array.from(new Set(value.map((item) => item.trim()))).sort();
    };
    const requiredRoles = normalizeRequirements(input.requiredRoles, 'requiredRoles');
    const requiredCapabilities = normalizeRequirements(
      input.requiredCapabilities, 'requiredCapabilities',
    );
    const maxMembers = input.maxMembers === undefined ? 8 : input.maxMembers;
    if (!Number.isSafeInteger(maxMembers) || maxMembers < 1 || maxMembers > 32) {
      throw new RangeError('maxMembers must be an integer from 1 to 32');
    }
    const excludedTrust = new Set(['revoked', 'blocked', 'suspended']);
    const eligible = listMembers()
      .filter((member) => !excludedTrust.has(String(member.trust).toLowerCase()))
      .sort((a, b) => a.id.localeCompare(b.id));
    const uncoveredRoles = new Set(requiredRoles);
    const uncoveredCapabilities = new Set(requiredCapabilities);
    const remaining = new Map(eligible.map((member) => [member.id, member]));
    const selected = [];
    while (remaining.size && selected.length < maxMembers &&
        (uncoveredRoles.size || uncoveredCapabilities.size)) {
      let best = null;
      let bestScore = 0;
      for (const member of remaining.values()) {
        const roleGain = uncoveredRoles.has(member.role) ? 1 : 0;
        const capabilityGain = member.capabilities
          .filter((capability) => uncoveredCapabilities.has(capability)).length;
        const score = roleGain * 100 + capabilityGain;
        if (score > bestScore || (score === bestScore && best && member.id < best.id)) {
          best = member;
          bestScore = score;
        }
      }
      if (!best) break;
      selected.push(best);
      remaining.delete(best.id);
      uncoveredRoles.delete(best.role);
      for (const capability of best.capabilities) uncoveredCapabilities.delete(capability);
    }
    const assignments = selected.map((member) => ({
      agentId: member.id,
      role: member.role,
      capabilities: member.capabilities.slice().sort(),
      trust: member.trust,
      satisfies: {
        role: requiredRoles.includes(member.role),
        capabilities: member.capabilities
          .filter((capability) => requiredCapabilities.includes(capability)).sort(),
      },
    }));
    return deepFreeze({
      taskId,
      objective,
      rosterRevision,
      memberIds: assignments.map((item) => item.agentId),
      assignments,
      requirements: { roles: requiredRoles, capabilities: requiredCapabilities },
      unmet: {
        roles: Array.from(uncoveredRoles).sort(),
        capabilities: Array.from(uncoveredCapabilities).sort(),
      },
      complete: uncoveredRoles.size === 0 && uncoveredCapabilities.size === 0,
      distributedConsensus: false,
      dispatched: false,
    });
  }

  // Revalidate a previously composed team against the current canonical roster.
  // Any membership, trust, role, or capability change fences the old proposal.
  function validateTeamPlan(plan) {
    const reasons = [];
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) ||
        typeof plan.taskId !== 'string' || typeof plan.objective !== 'string' ||
        !plan.requirements || !Array.isArray(plan.requirements.roles) ||
        !Array.isArray(plan.requirements.capabilities) ||
        !Number.isSafeInteger(plan.rosterRevision)) {
      return deepFreeze({
        taskId: null, valid: false, rosterRevision,
        currentRosterRevision: rosterRevision,
        reasons: ['invalid_team_plan'],
        assignmentsMatch: false,
        complete: false,
      });
    }
    if (plan.rosterRevision !== rosterRevision) reasons.push('team_plan_stale');
    let current;
    try {
      current = composeTeam({
        taskId: plan.taskId,
        objective: plan.objective,
        requiredRoles: plan.requirements.roles,
        requiredCapabilities: plan.requirements.capabilities,
        maxMembers: Array.isArray(plan.assignments) ? Math.max(1, Math.min(32, plan.assignments.length || 1)) : 1,
      });
    } catch (_) {
      reasons.push('invalid_team_plan');
    }
    const assignmentsMatch = Boolean(current) &&
      JSON.stringify(current.assignments) === JSON.stringify(plan.assignments) &&
      JSON.stringify(current.memberIds) === JSON.stringify(plan.memberIds);
    if (current && !assignmentsMatch) reasons.push('team_assignments_changed');
    if (current && !current.complete) reasons.push('team_requirements_unmet');
    if (plan.complete !== true) reasons.push('original_plan_incomplete');
    return deepFreeze({
      taskId: plan.taskId,
      valid: reasons.length === 0,
      rosterRevision,
      currentRosterRevision: rosterRevision,
      reasons: Array.from(new Set(reasons)),
      assignmentsMatch,
      complete: current ? current.complete : false,
    });
  }

  async function coordinate(input = {}) {
    if (!inferenceGateway) {
      throw Object.assign(new TypeError('inferenceGateway is required for swarm coordination'), {
        code: 'swarm.inference_unavailable',
      });
    }
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.objective !== 'string' || !input.objective.trim()) {
      throw new TypeError('swarm objective is required');
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'swarm-coordination';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const roster = listMembers();
    const prompt = [
      'Coordinate the following bounded collective task using only the registered members.',
      `Objective: ${input.objective.slice(0, 2048)}`,
      `Members: ${JSON.stringify(roster.length ? roster : [{ id: 'local-coordinator', role: 'coordinator', capabilities: ['completion'] }])}`,
      'Return a bounded coordination plan; do not claim distributed consensus or authority.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'galaxy-swarm-coordinator',
        title: String(input.title || 'Swarm coordination').slice(0, 256),
        prompt,
        contextRef: input.objective.slice(0, 8192),
        allowedFileScope: [],
        acceptanceCriteria: ['Return a bounded local coordination plan.'],
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('swarm.inference_failed', error);
    }
    assertGatewayResult(result, 'swarm.inference_failed');
    return Object.freeze({
      taskId,
      objective: input.objective,
      memberIds: roster.map((member) => member.id),
      distributedConsensus: false,
      inference: gatewayInferenceView(result, inferenceResultStore),
    });
  }

  return Object.freeze({
    registerMember,
    listMembers,
    composeTeam,
    validateTeamPlan,
    coordinate,
  });
}

module.exports = { createSwarmIntelligence };
