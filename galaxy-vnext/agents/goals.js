'use strict';

const { err } = require('../kernel/errors');
const { GOAL_STATUS, LIFECYCLE_STATE, TASK_STATUS, CAPS } = require('./constants');
const { boundedPush, deterministicId, shortText } = require('./state');

// Goal types carry measurable completion criteria so progress is never fictional.
const GOAL_DEFINITIONS = Object.freeze({
  gather_resources: { title: 'Gather resources for the empire', metric: 'treasury_delta', target: 15 },
  research_technology: { title: 'Advance empire technology', metric: 'tech_delta', target: 1 },
  build_knowledge: { title: 'Acquire verified knowledge', metric: 'knowledge_count', target: 2 },
  cooperate_with_peers: { title: 'Exchange information with peers', metric: 'messages_sent', target: 2 },
  strengthen_group: { title: 'Build a collaborative group', metric: 'group_members', target: 2 },
  improve_specialization: { title: 'Improve a specialized skill', metric: 'skill_level', target: 2 },
  analyze_galaxy: { title: 'Analyze Galaxy modules and state', metric: 'analyses', target: 2 },
  propose_improvement: { title: 'Produce a verified improvement proposal', metric: 'approved_proposals', target: 1 },
});

function goalTypes(kind) {
  return kind === 'dev'
    ? ['analyze_galaxy', 'build_knowledge', 'propose_improvement', 'cooperate_with_peers']
    : ['gather_resources', 'research_technology', 'build_knowledge', 'cooperate_with_peers', 'strengthen_group', 'improve_specialization'];
}

function createGoal(record, input, tick) {
  const type = shortText(String(input.type || 'gather_resources'), 'goal.type', 48);
  const def = GOAL_DEFINITIONS[type];
  if (!def) throw err('schema.invalid', `unknown goal type: ${type}`);
  const priority = Math.max(0.1, Math.min(1, Number(input.priority === undefined ? 0.5 : input.priority)));
  if (!Number.isFinite(priority)) throw err('schema.invalid', 'invalid goal priority');
  const target = Number.isFinite(input.target) ? Math.max(1, Math.min(10000, Math.floor(input.target))) : def.target;
  const goal = {
    id: input.id || deterministicId('goal', record.id, type, tick),
    type,
    title: shortText(input.title || def.title, 'goal.title', 120),
    metric: def.metric,
    target,
    progress: 0,
    priority: Math.round(priority * 100) / 100,
    status: GOAL_STATUS.ACTIVE,
    createdTick: tick,
    updatedTick: tick,
    completedTick: null,
    source: shortText(input.source || 'autonomous', 'goal.source', 40),
  };
  boundedPush(record.goals, goal, CAPS.GOALS);
  return goal;
}

function activeGoals(record) {
  return record.goals.filter(g => g.status === GOAL_STATUS.ACTIVE);
}

function highestPriorityGoal(record) {
  const active = activeGoals(record);
  if (!active.length) return null;
  return active.slice().sort((a, b) => (b.priority - a.priority) || a.createdTick - b.createdTick || a.id.localeCompare(b.id))[0];
}

/**
 * Applies a measured progress delta to goals sharing the given metric.
 * Only measurable outcomes advance progress; completion is derived from progress >= target.
 */
function applyMeasuredProgress(record, metric, delta, tick) {
  const updated = [];
  if (!Number.isFinite(delta) || delta <= 0) return updated;
  for (const goal of activeGoals(record)) {
    if (goal.metric !== metric) continue;
    const before = goal.progress;
    goal.progress = Math.min(goal.target, Math.round((before + delta) * 1000) / 1000);
    goal.updatedTick = tick;
    if (goal.progress >= goal.target) {
      goal.status = GOAL_STATUS.COMPLETED;
      goal.completedTick = tick;
    }
    updated.push({ id: goal.id, type: goal.type, before, after: goal.progress, status: goal.status });
  }
  return updated;
}

function completeGoal(record, goalId, tick, status = GOAL_STATUS.COMPLETED) {
  const goal = record.goals.find(g => g.id === goalId);
  if (!goal) throw err('schema.invalid', 'goal not found');
  if (goal.status !== GOAL_STATUS.ACTIVE) throw err('conflict.invalid_state', 'goal is not active');
  goal.status = status;
  goal.updatedTick = tick;
  if (status === GOAL_STATUS.COMPLETED) goal.completedTick = tick;
  return goal;
}

const GOAL_TO_TASK_KINDS = Object.freeze({
  gather_resources: ['gather_resources', 'trade_execution'],
  research_technology: ['research_module'],
  build_knowledge: ['share_knowledge', 'research_module'],
  cooperate_with_peers: ['group_coordination', 'share_knowledge'],
  strengthen_group: ['group_coordination'],
  improve_specialization: ['gather_resources', 'research_module', 'dev_analysis'],
  analyze_galaxy: ['dev_analysis', 'dev_spec'],
  propose_improvement: ['dev_spec', 'dev_test', 'dev_review'],
});

function evaluateGoalFeasibility(goalOrType, state, ac, record) {
  const type = typeof goalOrType === 'string' ? goalOrType : goalOrType.type;
  const own = state && record.identity.empireId ? state.empires[record.identity.empireId] : null;
  const empires = state ? Object.values(state.empires || {}) : [];
  const activePeers = ac ? Object.values(ac.agents || {}).some(a => a.id !== record.id && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE) : false;

  switch (type) {
    case 'gather_resources':
      if (!own) return { feasible: false, reason: 'no_empire' };
      if (empires.length <= 1 && !(record.tasks || []).length) return { feasible: false, reason: 'no_trade_partner' };
      if (own.treasury < 15 && !(record.tasks || []).length) return { feasible: false, reason: 'insufficient_treasury' };
      return { feasible: true, reason: 'ok' };
    case 'research_technology':
      if (!own) return { feasible: false, reason: 'no_empire' };
      if (own.treasury < 10) return { feasible: false, reason: 'insufficient_treasury' };
      return { feasible: true, reason: 'ok' };
    case 'strengthen_group':
      if ((record.groupIds || []).length > 0) return { feasible: true, reason: 'in_group' };
      if (ac && Object.keys(ac.groups || {}).length >= CAPS.GROUPS) return { feasible: false, reason: 'groups_cap_reached' };
      return { feasible: true, reason: 'ok' };
    case 'cooperate_with_peers':
      return activePeers ? { feasible: true, reason: 'ok' } : { feasible: false, reason: 'no_active_peers' };
    case 'analyze_galaxy':
      if (!ac) return { feasible: true, reason: 'ok' };
      return (ac.dev.modules.length > 0 || empires.length > 0) ? { feasible: true, reason: 'ok' } : { feasible: false, reason: 'nothing_to_analyze' };
    case 'propose_improvement':
      if (!ac) return { feasible: true, reason: 'ok' };
      return (ac.dev.modules.length > 0 || Object.keys(ac.dev.specs || {}).length > 0 || Object.keys(ac.dev.proposals || {}).length > 0)
        ? { feasible: true, reason: 'ok' } : { feasible: false, reason: 'no_modules_or_specs' };
    default:
      return { feasible: true, reason: 'ok' };
  }
}

function scoreGoalNeed(type, state, ac, record) {
  const own = state && record.identity.empireId ? state.empires[record.identity.empireId] : null;
  const world = state && state.world ? state.world : {};
  const signals = {
    treasury: own ? (own.treasury || 0) : 100,
    resources: own ? (own.resources || 0) : 100,
    entropy: world.entropy || 0.2,
    stability: own ? (own.stability || 0.7) : 0.7,
    techLevel: own ? (own.techLevel || 0) : (world.techLevel || 0),
  };
  const p = record.personality || {};
  let score = 0.45;
  switch (type) {
    case 'gather_resources':
      if (signals.treasury < 50) score += 0.3;
      if (signals.resources < 40) score += 0.15;
      break;
    case 'research_technology':
      if (signals.techLevel < 2) score += 0.2;
      if (signals.entropy > 0.45 || signals.stability < 0.65) score += 0.15;
      break;
    case 'build_knowledge':
      if ((record.memory && record.memory.knowledge ? record.memory.knowledge.length : 0) < 3) score += 0.25;
      break;
    case 'cooperate_with_peers':
      if (record.communication && record.communication.inbox.length > 0) score += 0.25;
      score += (p.cooperation || 0.5) * 0.15;
      break;
    case 'strengthen_group':
      if ((record.groupIds || []).length === 0) score += 0.2 * (p.sociability || 0.5);
      break;
    case 'improve_specialization':
      if (Object.values(record.skills || {}).some(s => s.level === 1 && s.xp > 0)) score += 0.2;
      break;
    case 'analyze_galaxy':
      if (ac && ac.dev && ac.dev.modules.length < 4) score += 0.25;
      break;
    case 'propose_improvement':
      if (ac && ac.dev && (Object.keys(ac.dev.specs || {}).length > 0 || Object.keys(ac.dev.proposals || {}).length > 0)) score += 0.3;
      break;
    default:
      break;
  }
  return Math.max(0.1, Math.min(1, Math.round(score * 100) / 100));
}

function linkGoalToTasks(goal, ac, record) {
  const kinds = GOAL_TO_TASK_KINDS[goal.type] || [];
  const linked = [];
  for (const tid of (record.tasks || [])) {
    const t = ac && ac.tasks && ac.tasks[tid];
    if (!t || (t.status !== TASK_STATUS.ASSIGNED && t.status !== TASK_STATUS.IN_PROGRESS)) continue;
    if (t.goalId === goal.id || kinds.includes(t.kind)) {
      linked.push(t.id);
      if (linked.length >= 4) break;
    }
  }
  goal.linkedTaskIds = linked;
  return linked;
}

/**
 * Revises active goals: links matching tasks, reprioritizes by state need and
 * momentum, and abandons/fails unreachable or stale goals deterministically.
 */
function reviseGoals(record, state, ac, tick) {
  const revised = [];
  for (const goal of activeGoals(record)) {
    const linked = linkGoalToTasks(goal, ac, record);
    const feas = evaluateGoalFeasibility(goal, state, ac, record);
    if (!feas.feasible && (tick - (goal.updatedTick || goal.createdTick)) >= 2) {
      goal.status = GOAL_STATUS.ABANDONED;
      goal.updatedTick = tick;
      revised.push({ id: goal.id, action: 'abandoned', reason: feas.reason });
      continue;
    }
    if (goal.progress === 0 && (tick - goal.createdTick) >= 8 && linked.length === 0) {
      goal.status = GOAL_STATUS.FAILED;
      goal.updatedTick = tick;
      revised.push({ id: goal.id, action: 'failed_stale', reason: 'no_progress_8_ticks' });
      continue;
    }
    const need = scoreGoalNeed(goal.type, state, ac, record);
    const momentum = goal.target > 0 ? Math.min(0.15, (goal.progress / goal.target) * 0.15) : 0;
    const taskBonus = linked.length > 0 ? 0.1 : 0;
    const nextPriority = Math.max(0.1, Math.min(1, Math.round((need + momentum + taskBonus) * 100) / 100));
    if (nextPriority !== goal.priority) {
      goal.priority = nextPriority;
      goal.updatedTick = tick;
      revised.push({ id: goal.id, action: 'reprioritized', priority: nextPriority });
    }
  }
  return revised;
}

function ensureAutonomousGoal(record, ac, tick, rng, state = null) {
  if (activeGoals(record).length >= 3) return null;
  const types = goalTypes(record.identity.kind);
  const existing = new Set(activeGoals(record).map(g => g.type));
  const candidates = types.filter(t => !existing.has(t));
  const pool = candidates.length ? candidates : types;

  const scored = pool
    .map(t => {
      const feas = state ? evaluateGoalFeasibility(t, state, ac, record) : { feasible: true };
      const need = scoreGoalNeed(t, state, ac, record);
      const jitter = rng ? Math.round(rng.nextFloat('agents') * 8) / 100 : 0;
      return { type: t, feasible: feas.feasible, need, score: (feas.feasible ? need : need * 0.2) + jitter };
    })
    .sort((a, b) => (b.score - a.score) || a.type.localeCompare(b.type));

  const chosen = scored[0];
  const goal = createGoal(record, {
    type: chosen.type,
    priority: chosen.need,
    source: 'autonomous',
  }, tick);
  linkGoalToTasks(goal, ac, record);
  return goal;
}

module.exports = {
  GOAL_DEFINITIONS, GOAL_TO_TASK_KINDS, goalTypes, createGoal, activeGoals, highestPriorityGoal,
  applyMeasuredProgress, completeGoal, evaluateGoalFeasibility, scoreGoalNeed,
  linkGoalToTasks, reviseGoals, ensureAutonomousGoal,
};
