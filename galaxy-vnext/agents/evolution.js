'use strict';

const { CAPS } = require('./constants');
const { boundedPush, deterministicId, shortText } = require('./state');
const { adaptTrait, temperament } = require('./personality');
const { addEpisode, upsertProcedural, upsertSemantic, addKnowledge } = require('./memory');
const { publishSharedKnowledge } = require('./communication');

const ACTION_SKILLS = Object.freeze({
  trade: 'trade_economy',
  gather_resources: 'trade_economy',
  research: 'research',
  send_message: 'communication',
  reply_message: 'communication',
  group_form: 'coordination',
  group_join: 'coordination',
  task_delegate: 'coordination',
  task_execute: 'coordination',
  goal_adopt: 'planning',
  memory_consolidate: 'reflection',
  skill_focus: 'reflection',
  adapt_strategy: 'reflection',
  dev_analyze: 'code_analysis',
  dev_research_module: 'module_research',
  dev_create_spec: 'spec_design',
  dev_propose_change: 'patch_design',
  dev_run_test: 'verification',
  dev_review: 'code_review',
  dev_confirm: 'code_review',
  dev_register_tool: 'tooling',
});

const STRATEGIES = Object.freeze(['strategy_baseline', 'strategy_cooperative', 'strategy_competitive', 'strategy_specialist', 'strategy_explorer']);

function ensureSkill(record, skillId, tick) {
  if (!record.skills[skillId]) {
    record.skills[skillId] = {
      level: 1, xp: 0, successes: 0, failures: 0,
      lastUsedTick: null, specialization: null,
    };
  }
  return record.skills[skillId];
}

function skillForAction(record, actionType, tick) {
  const fallback = record.identity.kind === 'dev' ? 'code_analysis' : (record.status.focus || 'general');
  return ensureSkill(record, ACTION_SKILLS[actionType] || fallback, tick);
}

function measuredSuccessRate(entries, strategyId) {
  const samples = entries.filter(e => e.strategyId === strategyId);
  if (samples.length < 3) return { rate: 0, count: samples.length };
  const ok = samples.filter(e => e.success).length;
  return { rate: Math.round((ok / samples.length) * 1000) / 1000, count: samples.length };
}

/**
 * Applies a measured action result. Growth happens only when a measurable delta
 * is present; failed or unmeasured outcomes never grant level-ups.
 */
function recordOutcome(ac, record, outcome, tick) {
  const actionType = shortText(String(outcome.actionType || 'unknown'), 'actionType', 48);
  const rawDelta = Number(outcome.measuredDelta);
  const hasDelta = Number.isFinite(rawDelta) && rawDelta > 0;
  const success = outcome.success === true && hasDelta;
  const delta = hasDelta ? Math.round(rawDelta * 1000) / 1000 : 0;

  const skill = skillForAction(record, actionType, tick);
  const beforeLevel = skill.level;
  skill.lastUsedTick = tick;
  if (success) {
    skill.successes += 1;
    skill.xp += 10;
  } else {
    skill.failures += 1;
    skill.xp += 2; // bounded learning from failure, no level-up without measured success
  }
  const computedLevel = Math.min(10, 1 + Math.floor(skill.xp / 25));
  const leveledUp = success && skill.successes > skill.failures && computedLevel > beforeLevel;
  if (leveledUp) skill.level = computedLevel;

  const exp = record.experience;
  exp.totalActions += 1;
  if (success) exp.successfulActions += 1;
  else exp.failedActions += 1;
  exp.measuredDelta = Math.round((exp.measuredDelta + delta) * 1000) / 1000;

  const entry = {
    tick,
    actionType,
    success,
    measuredDelta: delta,
    skillId: skill.level ? Object.keys(record.skills).find(k => record.skills[k] === skill) : null,
    strategyId: exp.strategyId,
    decisionId: outcome.decisionId || record.status.lastDecisionId || null,
  };
  boundedPush(record.actionHistory, entry, CAPS.ACTION_HISTORY);

  addEpisode(record, {
    type: actionType,
    summary: `${actionType}:${success ? 'ok' : 'fail'} delta=${delta}`,
    success,
    measuredDelta: delta,
    actionId: entry.decisionId,
    tags: [record.experience.strategyId, entry.skillId || 'general'],
  }, tick);

  // Procedural memory derives success rate strictly from recorded action history.
  const related = record.actionHistory.filter(e => e.actionType === actionType);
  const okCount = related.filter(e => e.success).length;
  upsertProcedural(record, {
    actionType,
    condition: okCount / related.length >= 0.6 ? 'favorable' : 'cautious',
    successes: okCount,
    samples: related.length,
  }, tick);

  // Bounded personality adaptation only from measurable outcomes.
  if (success) {
    if (actionType === 'send_message' || actionType === 'reply_message' || actionType === 'group_join' || actionType === 'group_form') {
      adaptTrait(record.personality, 'cooperation', 0.02, 'successful cooperation', tick, record.personalityHistory);
      adaptTrait(record.personality, 'sociability', 0.01, 'successful interaction', tick, record.personalityHistory);
    } else if (actionType === 'trade' || actionType === 'research') {
      adaptTrait(record.personality, 'diligence', 0.02, 'productive work', tick, record.personalityHistory);
    }
    adaptTrait(record.personality, 'adaptability', 0.01, 'measured learning', tick, record.personalityHistory);
  } else {
    adaptTrait(record.personality, 'risk', -0.02, 'measured failure', tick, record.personalityHistory);
  }

  // Strategy change requires >= 3 measured samples and >= 0.10 improvement.
  const current = measuredSuccessRate(record.actionHistory, exp.strategyId);
  let strategyChanged = null;
  if (current.count >= 3) {
    const better = STRATEGIES
      .filter(s => s !== exp.strategyId)
      .map(s => ({ id: s, ...measuredSuccessRate(record.actionHistory, s) }))
      .filter(s => s.count >= 3 && s.rate >= current.rate + 0.1)
      .sort((a, b) => (b.rate - a.rate) || a.id.localeCompare(b.id))[0];
    if (better) {
      const previous = exp.strategyId;
      exp.strategyId = better.id;
      boundedPush(exp.strategyHistory, {
        tick, from: previous, to: better.id,
        reason: 'measured_success_rate', measuredSuccessRate: better.rate,
      }, CAPS.STRATEGY_HISTORY);
      strategyChanged = { from: previous, to: better.id, measuredSuccessRate: better.rate };
    }
  }

  // Specialization emerges from measured skill level, never from a label alone.
  let specialization = null;
  if (leveledUp || skill.level >= 2) {
    const top = Object.keys(record.skills)
      .map(k => ({ id: k, level: record.skills[k].level, xp: record.skills[k].xp }))
      .sort((a, b) => (b.level - a.level) || (b.xp - a.xp) || a.id.localeCompare(b.id))[0];
    if (top && top.level >= 2) {
      record.status.focus = top.id;
      record.skills[top.id].specialization = top.id;
      specialization = top.id;
      upsertSemantic(record, {
        key: `specialization.${top.id}`,
        value: `level=${top.level};xp=${record.skills[top.id].xp}`,
        confidence: Math.min(0.95, 0.5 + record.skills[top.id].successes * 0.05),
        source: 'measured_outcomes',
      }, tick);
      addKnowledge(record, {
        topic: `skill:${top.id}`,
        content: `Verified level ${top.level} from ${record.skills[top.id].successes} successful actions`,
        confidence: Math.min(0.95, 0.5 + record.skills[top.id].successes * 0.05),
      }, tick);
      publishSharedKnowledge(ac, {
        from: record.id,
        topic: `skill:${top.id}`,
        content: `Verified level ${top.level} (${record.skills[top.id].successes}/${record.experience.totalActions})`,
        confidence: Math.min(0.9, 0.4 + record.skills[top.id].successes * 0.05),
      }, tick);
    }
  }

  // Collective strategy statistics are aggregated from measured member outcomes.
  updateCollectiveStrategy(ac, record, entry, tick);

  return {
    actionType,
    success,
    measuredDelta: delta,
    skillId: entry.skillId,
    skillLevel: skill.level,
    leveledUp,
    strategyChanged,
    specialization,
    temperament: temperament(record.personality),
  };
}

function updateCollectiveStrategy(ac, record, entry, tick) {
  const key = record.identity.kind === 'dev' ? 'dev_collective' : 'world_collective';
  if (!ac.strategies[key]) {
    ac.strategies[key] = {
      id: key,
      samples: 0,
      successes: 0,
      measuredDelta: 0,
      members: {},
      lastUpdatedTick: tick,
      dominantStrategy: null,
    };
  }
  const st = ac.strategies[key];
  st.samples += 1;
  if (entry.success) st.successes += 1;
  st.measuredDelta = Math.round((st.measuredDelta + entry.measuredDelta) * 1000) / 1000;
  const member = st.members[record.id] || { samples: 0, successes: 0, delta: 0 };
  member.samples += 1;
  if (entry.success) member.successes += 1;
  member.delta = Math.round((member.delta + entry.measuredDelta) * 1000) / 1000;
  st.members[record.id] = member;
  st.successRate = Math.round((st.successes / st.samples) * 1000) / 1000;
  st.dominantStrategy = [...STRATEGIES]
    .map(s => ({ id: s, samples: Object.values(ac.agents).filter(a => a.experience.strategyId === s).length }))
    .sort((a, b) => (b.samples - a.samples) || a.id.localeCompare(b.id))[0].id;
  st.lastUpdatedTick = tick;
}

function transferKnowledge(ac, fromId, toId, topic, tick) {
  const from = ac.agents[fromId];
  const to = ac.agents[toId];
  if (!from || !to) return null;
  const known = from.memory.knowledge.find(k => k.topic === topic);
  if (!known) return null;
  const added = addKnowledge(to, {
    topic: known.topic,
    content: known.content,
    confidence: known.confidence * 0.9,
    originAgentId: fromId,
  }, tick);
  return added;
}

module.exports = {
  ACTION_SKILLS, STRATEGIES, ensureSkill, skillForAction, recordOutcome, transferKnowledge,
};
