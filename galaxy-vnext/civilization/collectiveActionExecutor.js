'use strict';

const crypto = require('node:crypto');
const ALLOWED_GOALS = new Set([
  'gather_resources', 'research_technology', 'build_knowledge',
  'cooperate_with_peers', 'strengthen_group', 'improve_specialization',
  'analyze_galaxy', 'propose_improvement',
]);

function collectiveGoalSource(decisionId) {
  return `collective:${crypto.createHash('sha256').update(String(decisionId)).digest('hex').slice(0, 24)}`;
}

function collectiveGoalCommandId(decisionId, agentId) {
  const digest = crypto.createHash('sha256').update(`${decisionId}:${agentId}`).digest('hex').slice(0, 32);
  return `cmd_collective_goal_${digest}`;
}

function createCollectiveActionExecutor(options = {}) {
  const scheduler = options.scheduler;
  const decisions = options.decisions;
  const memory = options.memory || null;
  if (!scheduler || typeof scheduler.command !== 'function' || !scheduler.kernel ||
      typeof scheduler.kernel.getState !== 'function') throw new TypeError('AgentScheduler with Kernel access is required');
  if (!decisions || typeof decisions.get !== 'function' || typeof decisions.list !== 'function') throw new TypeError('collective decision ledger is required');

  function execute(decisionId) {
    const decision = decisions.get(decisionId);
    if (!decision) throw Object.assign(new Error('collective decision not found'), { code: 'civ_action.decision_not_found' });
    if (decision.status !== 'accepted' || !decision.result) {
      throw Object.assign(new Error('only accepted collective decisions can execute'), { code: 'civ_action.decision_not_accepted' });
    }
    const match = /^goal:([a-z_]+)$/.exec(decision.result.option);
    if (!match || !ALLOWED_GOALS.has(match[1])) {
      throw Object.assign(new Error('accepted option is not an executable organizational action'), {
        code: 'civ_action.unsupported_action',
      });
    }
    const state = scheduler.kernel.getState();
    const ac = state.agentCivilization && state.agentCivilization.agents || {};
    const targets = decision.electorate.filter(agentId => {
      const agent = ac[agentId];
      if (!agent || agent.lifecycle.state !== 'active' || !agent.identity.empireId) return false;
      const empire = state.empires[agent.identity.empireId];
      return Boolean(empire && empire.civilizationId === decision.civilizationId);
    }).sort();
    if (targets.length < 2) {
      throw Object.assign(new Error('at least two active electorate members in the civilization are required'), {
        code: 'civ_action.insufficient_active_members',
      });
    }
    const results = [];
    for (const agentId of targets) {
      const agent = ac[agentId];
      const result = scheduler.command(agentId,
        agent.identity.kind === 'dev' ? 'dev.command' : 'agent.command',
        {
          commandId: collectiveGoalCommandId(decision.id, agentId),
          op: 'goal', action: 'create', type: match[1],
          priority: 0.9, source: collectiveGoalSource(decision.id),
        });
      const applied = result.applied && result.applied.status === 'applied';
      results.push({ agentId, applied, code: applied ? null : result.applied && result.applied.code });
      if (!applied) {
        throw Object.assign(new Error(`Kernel rejected collective action for ${agentId}`), {
          code: result.applied && result.applied.code || 'civ_action.kernel_rejected',
          partialResults: results,
        });
      }
    }
    return Object.freeze({
      decisionId, action: 'create_shared_goal', goalType: match[1],
      civilizationId: decision.civilizationId, targeted: targets.length,
      applied: results.length, results,
    });
  }

  function reconcile() {
    if (!memory || typeof memory.append !== 'function' || typeof memory.get !== 'function') {
      return { observed: 0, published: 0, skipped: 0 };
    }
    const state = scheduler.kernel.getState();
    const ac = state.agentCivilization && state.agentCivilization.agents || {};
    const report = { observed: 0, published: 0, skipped: 0 };
    for (const decision of decisions.list()) {
      if (decision.status !== 'accepted' || !decision.result) continue;
      const match = /^goal:([a-z_]+)$/.exec(decision.result.option);
      if (!match || !ALLOWED_GOALS.has(match[1])) continue;
      for (const agentId of decision.electorate) {
        const agent = ac[agentId];
        if (!agent || !agent.identity.empireId) continue;
        const empire = state.empires[agent.identity.empireId];
        if (!empire || empire.civilizationId !== decision.civilizationId) continue;
        const goal = (agent.goals || []).find(item => item.source === collectiveGoalSource(decision.id));
        if (!goal) continue;
        const completed = goal.status === 'completed' && goal.progress >= goal.target;
        const failed = goal.status === 'failed' || goal.status === 'abandoned';
        // A status flip alone is not evidence of success: completion must be
        // backed by the Kernel-measured goal metric reaching its target.
        if (!completed && !failed) continue;
        report.observed += 1;
        const outcomeDigest = crypto.createHash('sha256').update(`${decision.id}:${agentId}`).digest('hex').slice(0, 32);
        const id = `collective_goal_outcome_${outcomeDigest}`;
        if (memory.get(id, { agentId, civilizationId: decision.civilizationId })) {
          report.skipped += 1;
          continue;
        }
        // Outcome is derived only from Kernel-owned goal status/progress.
        // Keep the same measured-learning record format consumed by collectiveKnowledge.
        memory.append({
          id, civilizationId: decision.civilizationId, kind: 'measured_learning',
          visibility: 'civilization',
          content: [
            `agent=${agentId}`, `decision=${id}`,
            `action=${match[1]}`, `success=${completed}`,
            `measuredDelta=${completed ? 1 : 0}`,
            `goalProgress=${goal.progress}/${goal.target}`,
          ].join(' '),
          source: 'kernel_measured_collective_goal_outcome',
          confidence: completed ? 0.9 : 0.7,
          tick: Number.isSafeInteger(goal.updatedTick) ? goal.updatedTick : state.meta.tick,
          tags: ['collective-goal-outcome', match[1]],
        }, { agentId, civilizationId: decision.civilizationId });
        report.published += 1;
      }
    }
    return Object.freeze(report);
  }

  function isSupported(option) {
    const match = typeof option === 'string' && /^goal:([a-z_]+)$/.exec(option);
    return Boolean(match && ALLOWED_GOALS.has(match[1]));
  }

  return Object.freeze({ execute, isSupported, reconcile });
}

module.exports = { createCollectiveActionExecutor, collectiveGoalSource, ALLOWED_COLLECTIVE_GOALS: ALLOWED_GOALS };
