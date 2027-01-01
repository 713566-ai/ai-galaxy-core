'use strict';

const { err } = require('../kernel/errors');
const limits = require('../kernel/limits');
const { createIdentity, assertOwnership, lookupAgent } = require('./identity');
const { generatePersonality } = require('./personality');
const { ensureAgentCivilizationState, boundedPush, shortText, shortId } = require('./state');
const { AGENT_KIND, LIFECYCLE_STATE, ALLOWED_TRANSITIONS, TASK_STATUS, CAPS, RNG_STREAM } = require('./constants');
const { finishTask, isTerminalTask } = require('./tasks');

function emptyAgentRecord(identity, personality, tick) {
  return {
    id: identity.id ? null : null, // set by caller to agentId
    identity,
    lifecycle: {
      state: LIFECYCLE_STATE.ACTIVE,
      createdTick: tick,
      activatedTick: tick,
      suspendedTick: null,
      retiredTick: null,
      lastTransitionTick: tick,
      transitions: [{ tick, from: null, to: LIFECYCLE_STATE.ACTIVE, reason: 'spawn' }],
    },
    personality,
    personalityHistory: [],
    status: {
      currentAction: null, energy: 1, focus: null, lastTickActed: null, ticksActive: 0,
      lastDecisionId: null, lastDecision: null, pendingProposal: null,
      lastActionResult: null, lastLearnedDecisionId: null, lastLearnedResultId: null,
      actionsThisTick: 0, messagesThisTick: 0,
    },
    groupIds: [],
    goals: [],
    tasks: [],
    memory: {
      working: { capacity: CAPS.WORKING_ITEMS, items: [], focus: [] },
      episodic: [],
      semantic: [],
      procedural: [],
      knowledge: [],
      stats: { consolidationCount: 0, retrievalCount: 0, lastConsolidationTick: null },
    },
    skills: {},
    experience: {
      totalActions: 0, successfulActions: 0, failedActions: 0,
      measuredDelta: 0, strategyId: 'strategy_baseline', strategyHistory: [{ tick, strategyId: 'strategy_baseline', reason: 'spawn', measuredSuccessRate: null }],
    },
    actionHistory: [],
    communication: { inbox: [], outbox: [], unread: 0, lastMessageTick: null, sentCount: 0, receivedCount: 0 },
  };
}

function activeAutonomousCount(ac) {
  return Object.values((ac && ac.agents) || {}).filter(a => a.lifecycle && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE).length;
}

function spawnAgent(state, command, emit, rng) {
  const p = command.payload || {};
  const agentId = shortId(p.agentId, 'agentId');
  assertOwnership(command, agentId);
  const { base } = lookupAgent(state, agentId);
  const ac = ensureAgentCivilizationState(state);
  if (ac.agents[agentId]) throw err('conflict.exists', 'autonomous agent already spawned');
  if (activeAutonomousCount(ac) >= limits.ACTIVE_AGENTS_MAX) {
    throw err('limit.exceeded', 'active agents limit');
  }
  const kind = p.kind || (base.role === 'dev' || base.role === 'developer' ? AGENT_KIND.DEV : AGENT_KIND.WORLD);
  if (!Object.values(AGENT_KIND).includes(kind)) throw err('schema.invalid', 'invalid agent kind');
  const tick = state.meta.tick;
  const name = shortText(p.name || base.name, 'name');
  const identity = createIdentity({
    agentId, kind, name, empireId: base.empireId, civilizationId: base.civilizationId, tick, rng,
  });
  const personality = generatePersonality(rng, p.personality || {});
  const record = emptyAgentRecord(identity, personality, tick);
  record.id = agentId;
  if (kind === AGENT_KIND.DEV) {
    record.skills.code_analysis = { level: 1, xp: 0, successes: 0, failures: 0, lastUsedTick: null, specialization: null };
    record.skills.module_research = { level: 1, xp: 0, successes: 0, failures: 0, lastUsedTick: null, specialization: null };
  } else {
    const spec = shortText(p.specialization || 'general', 'specialization', 40);
    record.skills[spec] = { level: 1, xp: 0, successes: 0, failures: 0, lastUsedTick: null, specialization: spec };
  }
  ac.agents[agentId] = record;
  base.status = LIFECYCLE_STATE.ACTIVE;
  emit('agent.spawned', { agentId, kind, handle: identity.handle, empireId: base.empireId });
  return { agentId, kind };
}

function transitionAgent(state, command, emit, target) {
  const p = command.payload || {};
  const agentId = shortId(p.agentId, 'agentId');
  assertOwnership(command, agentId);
  const { base, ac } = lookupAgent(state, agentId);
  if (!ac) throw err('schema.invalid', 'agent not spawned');
  const lc = ac.lifecycle;
  if (!ALLOWED_TRANSITIONS[lc.state] || !ALLOWED_TRANSITIONS[lc.state].includes(target)) {
    throw err('conflict.invalid_transition', `cannot transition ${lc.state} -> ${target}`);
  }
  if (target === LIFECYCLE_STATE.ACTIVE && lc.state !== LIFECYCLE_STATE.ACTIVE) {
    if (activeAutonomousCount(state.agentCivilization) >= limits.ACTIVE_AGENTS_MAX) {
      throw err('limit.exceeded', 'active agents limit');
    }
  }
  const tick = state.meta.tick;
  const reason = p.reason ? shortText(p.reason, 'reason', 80) : target;
  const from = lc.state;
  lc.state = target;
  lc.lastTransitionTick = tick;
  if (target === LIFECYCLE_STATE.ACTIVE) lc.activatedTick = tick;
  if (target === LIFECYCLE_STATE.SUSPENDED) lc.suspendedTick = tick;
  if (target === LIFECYCLE_STATE.RETIRED) lc.retiredTick = tick;
  boundedPush(lc.transitions, { tick, from, to: target, reason }, CAPS.LIFECYCLE_TRANSITIONS);
  base.status = target === LIFECYCLE_STATE.ACTIVE ? 'active' : target;
  emit('agent.lifecycle_transition', { agentId, from, to: target, reason });
  return { agentId, from, to: target };
}

function deleteAgent(state, command, emit) {
  const p = command.payload || {};
  const agentId = shortId(p.agentId, 'agentId');
  assertOwnership(command, agentId);
  const { ac } = lookupAgent(state, agentId);
  if (!ac) throw err('schema.invalid', 'agent not spawned');
  const acState = ensureAgentCivilizationState(state);
  const tick = state.meta.tick;
  delete state.agents[agentId];
  delete acState.agents[agentId];
  // Detach from groups (removing dissolved groups) and expire undelivered messages addressed to the deleted agent.
  for (const group of Object.values(acState.groups)) {
    group.members = group.members.filter(id => id !== agentId);
    if (group.leaderId === agentId) group.leaderId = group.members[0] || null;
    delete group.roles[agentId];
    if (group.leaderId) group.roles[group.leaderId] = 'leader';
    if (!group.members.length) {
      group.status = 'dissolved';
      delete acState.groups[group.id];
    }
  }
  // Transition active tasks assigned to (or open tasks created by) the deleted agent to terminal failed state.
  for (const task of Object.values(acState.tasks || {})) {
    if (isTerminalTask(task)) continue;
    if (task.assigneeId === agentId) {
      finishTask(acState, task.id, tick, { success: false, summary: 'assignee_deleted', measuredDelta: 0 });
    } else if (task.creatorId === agentId && task.status === TASK_STATUS.OPEN) {
      finishTask(acState, task.id, tick, { success: false, summary: 'creator_deleted', measuredDelta: 0 });
    }
  }
  for (const mid of acState.messageOrder) {
    const m = acState.messages[mid];
    if (m && m.to === agentId && m.status === 'pending') {
      m.status = 'expired';
      m.expiredTick = tick;
    }
  }
  emit('agent.deleted', { agentId, tick });
  return { agentId };
}

module.exports = {
  emptyAgentRecord,
  spawnAgent,
  transitionAgent,
  deleteAgent,
};
