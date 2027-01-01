'use strict';

const { CAPS, DECISION_PHASES, LIFECYCLE_STATE, RNG_STREAM } = require('./constants');
const { deterministicId, shortText } = require('./state');
const { computeWorldSignals, adaptationWeights } = require('./world');
const { activeGoals, highestPriorityGoal } = require('./goals');
const { retrieveMemory } = require('./memory');
const { findCooperationPartners } = require('./cooperation');

function observe(state, ac, record) {
  const signals = computeWorldSignals(state, record);
  const inbox = record.communication.inbox
    .map(id => ac.messages[id])
    .filter(m => m && (m.status === 'delivered' || m.status === 'read'));
  const tasks = (record.tasks || [])
    .map(id => ac.tasks && ac.tasks[id])
    .filter(t => t && (t.status === 'assigned' || t.status === 'in_progress'));
  const memory = retrieveMemory(record, { terms: `${record.status.focus || ''} ${signals.policy}` }, { limit: 3 });
  const groups = (record.groupIds || []).map(id => ac.groups[id]).filter(g => g && g.status === 'active');
  return {
    tick: state.meta.tick,
    agentId: record.id,
    kind: record.identity.kind,
    energy: record.status.energy,
    actionsThisTick: record.status.actionsThisTick || 0,
    decisionsThisTick: ac.scheduler.decisionsThisTick || 0,
    signals,
    inboxCount: inbox.length,
    topMessageId: inbox.length ? inbox[0].id : null,
    openTaskIds: tasks.map(t => t.id),
    activeGoals: activeGoals(record).map(g => ({ id: g.id, type: g.type, progress: g.progress, target: g.target, metric: g.metric })),
    groups: groups.map(g => ({ id: g.id, kind: g.kind, members: g.members.length })),
    memoryHits: memory.working.length + memory.semantic.length + memory.procedural.length,
    devState: record.identity.kind === 'dev' ? {
      modules: ac.dev.modules.length,
      specs: Object.keys(ac.dev.specs).length,
      proposals: Object.keys(ac.dev.proposals).length,
      testReports: Object.keys(ac.dev.testReports).length,
      tools: Object.keys(ac.dev.tools).length,
    } : null,
  };
}

function understand(state, ac, record, obs) {
  const p = record.personality;
  const goal = highestPriorityGoal(record);
  const signals = obs.signals;
  const findings = {
    resourcePressure: signals.treasury < 40 || signals.resources < 30,
    knowledgeGap: obs.memoryHits < 3,
    unreadMessages: obs.inboxCount > 0,
    pendingTasks: obs.openTaskIds.length > 0,
    noGoals: obs.activeGoals.length === 0,
    groupNeed: obs.groups.length === 0 && p.sociability >= 0.4,
    specializationReady: Object.values(record.skills).some(s => s.level >= 2),
    worldVolatile: signals.entropy > 0.5 || signals.stability < 0.6,
    goalMetric: goal ? goal.metric : null,
    temperament: p.cooperation * 0.3 + p.sociability * 0.2 + p.diligence * 0.3 + p.adaptability * 0.2 >= 0.65
      ? 'collaborative' : (p.cooperation * 0.3 + p.sociability * 0.2 + p.diligence * 0.3 + p.adaptability * 0.2 <= 0.35 ? 'competitive' : 'balanced'),
  };
  return { findings, weights: adaptationWeights(state, record), summary: `tick=${obs.tick} goals=${obs.activeGoals.length} tasks=${obs.openTaskIds.length} inbox=${obs.inboxCount}` };
}

const MAX_PLAN_STEPS = 3;

const GOAL_PLAN_TEMPLATES = Object.freeze({
  gather_resources: ['task_execute', 'trade', 'memory_consolidate'],
  research_technology: ['research', 'share_knowledge', 'memory_consolidate'],
  build_knowledge: ['dev_research_module', 'dev_analyze', 'share_knowledge', 'memory_consolidate'],
  cooperate_with_peers: ['reply_message', 'send_message', 'task_delegate'],
  strengthen_group: ['group_join', 'group_form', 'send_message'],
  improve_specialization: ['skill_focus', 'task_execute', 'memory_consolidate'],
  analyze_galaxy: ['dev_analyze', 'dev_research_module', 'dev_create_spec'],
  propose_improvement: ['dev_create_spec', 'dev_propose_change', 'dev_run_test', 'dev_review'],
});

const ACTION_COSTS = Object.freeze({
  trade: { energy: 0.2, treasury: 15 },
  research: { energy: 0.2, treasury: 10 },
});

function actionCost(actionType) {
  return ACTION_COSTS[actionType] || { energy: 0.2, treasury: 0 };
}

function buildMemoryContext(record, queryTerms) {
  const retrieved = retrieveMemory(record, { terms: queryTerms }, { limit: 8 });
  const episodicByType = new Map();
  for (const ep of (record.memory.episodic || []).slice(-16)) {
    const stat = episodicByType.get(ep.type) || { count: 0, successes: 0, failures: 0, delta: 0 };
    stat.count += 1;
    if (ep.success) stat.successes += 1;
    else stat.failures += 1;
    stat.delta += Number.isFinite(ep.measuredDelta) ? ep.measuredDelta : 0;
    episodicByType.set(ep.type, stat);
  }
  const proceduralByType = new Map();
  for (const proc of (record.memory.procedural || [])) {
    const prev = proceduralByType.get(proc.actionType);
    if (!prev || (proc.samples || 0) > (prev.samples || 0)) proceduralByType.set(proc.actionType, proc);
  }
  const semanticByKey = new Map();
  for (const s of (record.memory.semantic || [])) semanticByKey.set(s.key, s);
  const collectiveByType = new Map();
  for (const item of (record.memory.knowledge || [])) {
    if (!String(item.content || '').startsWith('Collective evidence from ')) continue;
    const action = /action=([a-z0-9_]+)/.exec(item.content);
    const rate = /success_rate=([0-9.]+)/.exec(item.content);
    const delta = /mean_delta=(-?[0-9.]+)/.exec(item.content);
    const samples = /samples=([0-9]+)/.exec(item.content);
    if (!action || !rate || !delta || !samples) continue;
    const successRate = Number(rate[1]);
    const meanDelta = Number(delta[1]);
    const count = Number(samples[1]);
    if (![successRate, meanDelta, count].every(Number.isFinite) || count < 2) continue;
    const previous = collectiveByType.get(action[1]);
    if (!previous || (item.tick || 0) > previous.tick) {
      collectiveByType.set(action[1], {
        successRate, meanDelta, samples: count,
        confidence: Math.max(0, Math.min(1, item.confidence || 0.6)),
        tick: item.tick || 0,
      });
    }
  }
  return { retrieved, episodicByType, proceduralByType, semanticByKey, collectiveByType };
}

function memoryScoreAdjustment(actionType, memCtx) {
  if (!memCtx) return { delta: 0, reason: '' };
  let delta = 0;
  const tags = [];

  // 1. Episodic: recent measured outcomes for this action type
  const ep = memCtx.episodicByType.get(actionType);
  if (ep && ep.count > 0) {
    const rate = ep.successes / ep.count;
    const epDelta = (rate - 0.5) * 0.16 + Math.max(-0.05, Math.min(0.08, ep.delta * 0.01));
    delta += epDelta;
    tags.push(`ep:${ep.successes}/${ep.count}`);
  }

  // 2. Semantic: consolidated outcome facts and matching retrieved facts
  const semOutcome = memCtx.semanticByKey.get(`outcome.${actionType}`);
  if (semOutcome) {
    const m = /success_rate=([0-9.]+)/.exec(semOutcome.value || '');
    if (m) {
      const rate = Number(m[1]);
      if (Number.isFinite(rate)) {
        delta += (rate - 0.5) * 0.14 * (semOutcome.confidence || 0.6);
        tags.push(`sem:${rate}`);
      }
    }
  }

  // 3. Procedural: learned action patterns
  const proc = memCtx.proceduralByType.get(actionType);
  if (proc && proc.samples >= 1) {
    const conf = Math.min(1, proc.samples / 4);
    delta += (proc.successRate - 0.5) * 0.22 * conf;
    tags.push(`proc:${proc.successRate}`);
  }

  // 4. Collective: multi-agent measured outcomes imported into Kernel-owned memory.
  const collective = memCtx.collectiveByType && memCtx.collectiveByType.get(actionType);
  if (collective) {
    const confidence = collective.confidence * Math.min(1, collective.samples / 4);
    delta += (collective.successRate - 0.5) * 0.24 * confidence;
    delta += Math.max(-0.04, Math.min(0.04, collective.meanDelta * 0.04)) * confidence;
    tags.push(`collective:${collective.samples}@${collective.successRate.toFixed(2)}`);
  }

  // 5. Knowledge: verified relevant knowledge items
  const knHits = (memCtx.retrieved.knowledge || []).filter(({ item }) => {
    const t = `${item.topic} ${item.content}`.toLowerCase();
    if (actionType.startsWith('dev_') || actionType === 'research') return t.includes('module') || t.includes('spec') || t.includes('tech');
    if (actionType === 'share_knowledge') return true;
    return t.includes(actionType.split('_')[0]);
  });
  if (knHits.length > 0) {
    const bestConf = knHits[0].item.confidence || 0.6;
    delta += Math.min(0.1, knHits.length * 0.03 * bestConf);
    tags.push(`kn:${knHits.length}`);
  }

  return {
    delta: Math.max(-0.35, Math.min(0.35, Math.round(delta * 1000) / 1000)),
    reason: tags.length ? ` [mem:${tags.join(',')}]` : '',
  };
}

function estimateActionRisk(actionType, state, record, memCtx) {
  const worldVolatile = state && state.world && (state.world.entropy > 0.5);
  let risk = worldVolatile ? 0.28 : 0.14;
  const proc = memCtx && memCtx.proceduralByType.get(actionType);
  if (proc && proc.samples >= 2) {
    risk = risk * 0.5 + (1 - proc.successRate) * 0.5;
  }
  const ep = memCtx && memCtx.episodicByType.get(actionType);
  if (ep && ep.failures > ep.successes) {
    risk += Math.min(0.25, (ep.failures - ep.successes) * 0.08);
  }
  return Math.max(0.02, Math.min(0.95, Math.round(risk * 1000) / 1000));
}

function buildPlan(state, ac, record, candidates, memCtx) {
  const goal = highestPriorityGoal(record);
  const byType = new Map(candidates.map(c => [c.type, c]));
  const template = goal && GOAL_PLAN_TEMPLATES[goal.type] ? GOAL_PLAN_TEMPLATES[goal.type] : [];
  const own = record.identity.empireId ? state.empires[record.identity.empireId] : null;
  let availEnergy = record.status.energy || 0;
  let availTreasury = own ? (own.treasury || 0) : 0;

  const steps = [];
  for (const actionType of template) {
    if (steps.length >= MAX_PLAN_STEPS) break;
    const cand = byType.get(actionType);
    if (!cand || !cand.admissible) continue;
    const cost = actionCost(actionType);
    if (availEnergy < cost.energy || availTreasury < cost.treasury) continue;
    availEnergy = Math.round((availEnergy - cost.energy) * 100) / 100;
    availTreasury -= cost.treasury;
    const risk = estimateActionRisk(actionType, state, record, memCtx);
    steps.push({ actionType, cost, risk, preconditionOk: true });
  }

  // Fallback: if template yielded no admissible step, pick highest-scoring admissible non-goal action
  if (steps.length === 0) {
    const fallback = candidates.find(c => c.admissible);
    if (fallback) {
      const cost = actionCost(fallback.type);
      if (availEnergy >= cost.energy && availTreasury >= cost.treasury) {
        steps.push({ actionType: fallback.type, cost, risk: estimateActionRisk(fallback.type, state, record, memCtx), preconditionOk: true });
      }
    }
  }

  const prevPlan = record.status.activePlan || null;
  let revised = false;
  let revisionReason = null;
  if (prevPlan) {
    const lastFailed = record.status.lastActionResult && record.status.lastActionResult.success === false;
    if (lastFailed) { revised = true; revisionReason = 'last_action_failed'; }
    else if (prevPlan.goalId !== (goal ? goal.id : null)) { revised = true; revisionReason = 'goal_changed'; }
    else if (prevPlan.steps && prevPlan.steps[0] && (!steps[0] || steps[0].actionType !== prevPlan.steps[0].actionType)) {
      revised = true; revisionReason = 'precondition_changed';
    }
  }

  const totalEnergyCost = Math.round(steps.reduce((s, x) => s + x.cost.energy, 0) * 100) / 100;
  const totalTreasuryCost = steps.reduce((s, x) => s + x.cost.treasury, 0);
  const avgRisk = steps.length ? Math.round((steps.reduce((s, x) => s + x.risk, 0) / steps.length) * 1000) / 1000 : 0;

  return {
    goalId: goal ? goal.id : null,
    goalType: goal ? goal.type : null,
    steps,
    totalEnergyCost,
    totalTreasuryCost,
    avgRisk,
    revised,
    revisionReason,
    tick: state.meta.tick,
  };
}

function candidateCatalog(state, ac, record, rng, memCtx = null) {
  const isDev = record.identity.kind === 'dev';
  const w = adaptationWeights(state, record);
  const goal = highestPriorityGoal(record);
  const goalBoost = (metric) => goal && goal.metric === metric ? 0.25 * goal.priority : 0;
  const noise = () => (rng.nextFloat(RNG_STREAM) - 0.5) * 0.06;
  const effectiveMem = memCtx || buildMemoryContext(record, `${record.status.focus || ''} ${goal ? goal.type : ''}`);
  const candidates = [];

  const add = (type, base, reason, args = {}, admissible = true) => {
    const memAdj = memoryScoreAdjustment(type, effectiveMem);
    const risk = estimateActionRisk(type, state, record, effectiveMem);
    const riskPenalty = risk * 0.08;
    candidates.push({
      type, args, reason: `${reason}${memAdj.reason}`,
      score: Math.round((base + memAdj.delta - riskPenalty + noise()) * 1000) / 1000,
      admissible: !!admissible,
      cost: actionCost(type),
      risk,
    });
  };

  if (isDev) {
    const proposals = Object.values(ac.dev.proposals);
    const testable = proposals.find(p => p.status === 'draft' || (p.status === 'testing' && !p.testReportId));
    const reviewable = proposals.find(p => p.status === 'testing' && p.createdBy !== record.id && !(p.approvals || []).includes(record.id));
    const researchedWithoutSpec = ac.dev.modules.find(m => !Object.values(ac.dev.specs).some(s => s.moduleId === m.id));
    const specNeedingProposal = Object.values(ac.dev.specs).some(s =>
      (s.status === 'open' || s.status === 'in_progress') &&
      !proposals.some(p => p.specId === s.id && p.status !== 'rejected')
    );
    const inbox = record.communication.inbox.map(id => ac.messages[id]).filter(m => m && m.status === 'delivered');
    const devPeers = Object.values(ac.agents).some(a => a.id !== record.id && a.identity.kind === 'dev' && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE);
    add('dev_analyze', 0.45 + researchBoost(record) + goalBoost('analyses'), 'inspect Galaxy state and module catalog', {}, ac.dev.modules.length > 0 || Object.keys(state.empires).length > 0);
    add('dev_research_module', (ac.dev.modules.length < 2 ? 0.86 : 0.45) + w.economy * 0.1 + goalBoost('knowledge_count'), 'research an unexamined module', {}, ac.dev.modules.length < 12);
    add('dev_create_spec', 0.88 + goalBoost('analyses'), 'write measurable technical spec', { moduleId: researchedWithoutSpec ? researchedWithoutSpec.id : undefined }, !!researchedWithoutSpec);
    add('dev_propose_change', 0.90 + goalBoost('approved_proposals'), 'propose guarded code change', {}, !testable && specNeedingProposal);
    add('dev_run_test', 0.96 + goalBoost('approved_proposals'), 'run read-only verification checks', { proposalId: testable ? testable.id : undefined }, !!testable);
    add('dev_review', 0.95 + goalBoost('approved_proposals'), 'peer review verified proposal', { proposalId: reviewable ? reviewable.id : undefined }, !!reviewable);
    add('dev_register_tool', 0.35 + w.reflection * 0.2, 'register read-only static check tool', {}, Object.keys(ac.dev.tools).length < CAPS.DEV_TOOLS);
    const needCoordMsg = devPeers && canSendMessage(ac, record) && proposals.length > 0 && ac.messageOrder.length === 0;
    const needShareDev = (ac.dev.metrics && ac.dev.metrics.testsRun > 0) && ac.sharedKnowledge.length === 0;
    add('send_message', (needCoordMsg ? 0.98 : 0.50) + w.cooperation * 0.3 + goalBoost('messages_sent'), 'coordinate with dev peers', {}, devPeers && canSendMessage(ac, record));
    add('reply_message', 0.65 + w.cooperation * 0.3, 'reply to dev peer message', {}, inbox.length > 0 && canSendMessage(ac, record));
    add('share_knowledge', (needShareDev ? 0.98 : 0.48) + w.cooperation * 0.3 + goalBoost('knowledge_count'), 'publish dev observation', {}, true);
  } else {
    const empires = Object.values(state.empires);
    const own = record.identity.empireId ? state.empires[record.identity.empireId] : null;
    const groups = Object.values(ac.groups).filter(g => g.status === 'active');
    const joinable = groups.find(g => !g.members.includes(record.id));
    const tasks = (record.tasks || []).map(id => ac.tasks && ac.tasks[id]).filter(t => t && (t.status === 'assigned' || t.status === 'in_progress'));
    const inbox = record.communication.inbox.map(id => ac.messages[id]).filter(m => m && m.status === 'delivered');
    add('trade', 0.5 + w.economy + goalBoost('treasury_delta'), 'participate in inter-empire economy', {}, !!own && empires.length > 1 && own.treasury >= 15);
    add('research', 0.48 + w.research + goalBoost('tech_delta'), 'advance empire technology', {}, !!own && own.treasury >= 10);
    add('send_message', 0.42 + w.social + w.cooperation + goalBoost('messages_sent'), 'exchange information with peers', {}, canSendMessage(ac, record));
    add('reply_message', 0.66 + w.cooperation, 'respond to peer message', {}, inbox.length > 0 && canSendMessage(ac, record));
    add('group_form', 0.44 + w.social * 0.7 + goalBoost('group_members'), 'create cooperative group or organization', {}, (record.groupIds || []).length === 0 && groups.length < CAPS.GROUPS);
    add('group_join', 0.48 + w.social + goalBoost('group_members'), 'join an existing group', { groupId: joinable ? joinable.id : undefined }, !!joinable);
    const pendingCoop = Object.values(ac.cooperationProposals || {}).filter(p => p && p.toId === record.id && p.status === 'pending');
    const partners = (record.groupIds || []).length === 0 ? findCooperationPartners(state, ac, record, goal ? goal.type : null, 1) : [];
    add('coop_respond', 0.74 + w.cooperation, 'respond to pending cooperation proposal', { proposalId: pendingCoop[0] ? pendingCoop[0].id : undefined }, pendingCoop.length > 0);
    add('coop_propose', 0.50 + w.social + w.cooperation + goalBoost('group_members'), 'propose cooperation to compatible partner', { toId: partners[0] ? partners[0].agentId : undefined }, partners.length > 0 && groups.length < CAPS.GROUPS);
    const upgradableGroup = (record.groupIds || []).map(id => ac.groups[id]).find(g => g && g.status === 'active' && g.kind !== 'organization' && g.members.length >= 2);
    const memberOrg = (record.groupIds || []).map(id => ac.groups[id]).find(g => g && g.status === 'active' && g.kind === 'organization' && g.org);
    const openOrgVote = memberOrg && Object.values(memberOrg.org.governance.votes || {}).find(v => v.status === 'open' && !v.ballots[record.id]);
    add('org_form', 0.52 + w.cooperation * 0.6, 'upgrade active team into organization', { groupId: upgradableGroup ? upgradableGroup.id : undefined }, !!upgradableGroup);
    add('org_contribute', 0.42 + w.economy * 0.4 + w.cooperation * 0.3, 'contribute empire treasury to organization', { orgId: memberOrg ? memberOrg.id : undefined, amount: 10 }, !!memberOrg && !!own && own.treasury >= 30);
    add('org_vote', 0.64 + w.cooperation * 0.5, 'participate in organization governance vote', { orgId: memberOrg ? memberOrg.id : undefined }, !!openOrgVote);
    add('task_delegate', 0.45 + w.cooperation * 0.8, 'delegate work to a peer', {}, canSendMessage(ac, record) && Object.values(ac.agents).some(a => a.id !== record.id && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE));
    add('task_execute', 0.75 + w.cooperation, 'complete assigned task with measurable result', {}, tasks.length > 0);
    add('share_knowledge', 0.38 + w.cooperation * 0.6 + goalBoost('knowledge_count'), 'publish verified observation', {}, true);
  }

  add('goal_adopt', 0.3 + w.reflection * 0.4 + (activeGoals(record).length === 0 ? 0.5 : 0), 'create autonomous measurable goal', {}, activeGoals(record).length < 3);
  add('memory_consolidate', 0.32 + w.reflection, 'consolidate measured episodes into memory', {}, record.memory.episodic.length >= 2);
  add('skill_focus', 0.3 + w.reflection * 0.5, 'declare specialization from measured skill', {}, Object.values(record.skills).some(s => s.level >= 2));
  add('adapt_strategy', 0.35 + w.reflection * 0.6, 'switch to better measured strategy', {}, record.actionHistory.length >= 4);

  return candidates.sort((a, b) => (b.score - a.score) || a.type.localeCompare(b.type));
}

function researchBoost(record) {
  return (record.skills.code_analysis ? record.skills.code_analysis.level - 1 : 0) * 0.05;
}

function canSendMessage(ac, record) {
  const sent = ac.messageOrder.filter(id => {
    const m = ac.messages[id];
    return m && m.from === record.id && m.createdTick === ac.scheduler.lastTick && m.status !== 'dropped';
  }).length;
  return sent < CAPS.MAX_MESSAGES_PER_AGENT_TICK && Object.values(ac.agents).some(a => a.id !== record.id && a.lifecycle.state === LIFECYCLE_STATE.ACTIVE);
}

/**
 * Pure, deterministic Observe -> Understand -> Plan -> Decide -> Propose cycle.
 * Execution and learning are performed by submitting the produced kernel command
 * envelope through SimulationKernel (see AgentScheduler), then recording its
 * measured outcome with op:'learn'.
 */
function runCycle(state, ac, record, rng, options = {}) {
  const phases = DECISION_PHASES.map(phase => ({ phase, status: 'pending' }));
  phases[0].status = 'done';
  const observation = observe(state, ac, record);
  phases[1].status = 'done';
  const understanding = understand(state, ac, record, observation);
  phases[2].status = 'done';
  const goal = highestPriorityGoal(record);
  const memCtx = buildMemoryContext(record, `${record.status.focus || ''} ${observation.signals.policy} ${goal ? goal.type : ''}`);
  const candidates = candidateCatalog(state, ac, record, rng, memCtx);
  const plan = buildPlan(state, ac, record, candidates, memCtx);
  if (plan.steps.length > 0) {
    const plannedNext = candidates.find(c => c.type === plan.steps[0].actionType && c.admissible);
    if (plannedNext) {
      const boost = goal ? 0.15 * goal.priority : 0.08;
      plannedNext.score = Math.round((plannedNext.score + boost) * 1000) / 1000;
      plannedNext.reason += ' [plan:step1]';
    }
  }

  const resourceOk = record.status.energy >= 0.2
    && (record.status.actionsThisTick || 0) < CAPS.MAX_ACTIONS_PER_TICK
    && (ac.scheduler.decisionsThisTick || 0) < CAPS.MAX_DECISIONS_PER_TICK;

  let llmHintApplied = false;
  if (options.llmHint && options.llmHint.actionType) {
    const boosted = candidates.find(c => c.type === options.llmHint.actionType && c.admissible);
    if (boosted) {
      boosted.score = Math.round((boosted.score + 0.4) * 1000) / 1000;
      boosted.reason += ` [llm:${options.llmHint.name || 'provider'}]`;
      llmHintApplied = true;
    }
  }

  const admissible = candidates.filter(c => c.admissible && resourceOk);
  admissible.sort((a, b) => (b.score - a.score) || a.type.localeCompare(b.type));
  const chosen = admissible[0] || null;
  phases[3].status = 'done';
  phases[4].status = chosen ? 'done' : 'skipped';
  phases[5].status = 'pending_kernel_command';
  phases[6].status = 'pending_outcome';

  const decisionId = deterministicId('dec', record.id, state.meta.tick, record.experience.totalActions + 1);
  const commandId = `cmd_${deterministicId('act', record.id, state.meta.tick, record.experience.totalActions + 1)}`;
  const proposal = chosen ? {
    commandId,
    type: record.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
    payload: {
      agentId: record.id,
      op: 'act',
      action: { type: chosen.type, args: chosen.args, reason: shortText(chosen.reason, 'reason', 120), decisionId },
    },
  } : null;

  return {
    decision: {
      id: decisionId,
      agentId: record.id,
      kind: record.identity.kind,
      tick: state.meta.tick,
      phases,
      observation,
      understanding,
      candidates: candidates.slice(0, 16),
      chosen: chosen ? { type: chosen.type, score: chosen.score, reason: chosen.reason } : null,
      expectedUtility: chosen ? chosen.score : 0,
      plan,
      resourceOk,
      llmHintApplied,
      proposalCommandId: proposal ? proposal.commandId : null,
    },
    proposal,
  };
}

module.exports = {
  MAX_PLAN_STEPS, observe, understand, candidateCatalog,
  buildMemoryContext, memoryScoreAdjustment, estimateActionRisk, buildPlan, runCycle,
};
