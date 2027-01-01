'use strict';

const ALLOWED_GOALS = new Set([
  'gather_resources', 'research_technology', 'build_knowledge',
  'cooperate_with_peers', 'strengthen_group', 'improve_specialization',
  'analyze_galaxy', 'propose_improvement',
]);

function createCollectiveActionExecutor(options = {}) {
  const scheduler = options.scheduler;
  const decisions = options.decisions;
  if (!scheduler || typeof scheduler.command !== 'function' || !scheduler.kernel ||
      typeof scheduler.kernel.getState !== 'function') throw new TypeError('AgentScheduler with Kernel access is required');
  if (!decisions || typeof decisions.get !== 'function') throw new TypeError('collective decision ledger is required');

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
          commandId: `collective_goal_${decision.id}_${agentId}`,
          op: 'goal', action: 'create', type: match[1],
          priority: 0.9, source: `collective:${decision.id}`,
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

  function isSupported(option) {
    const match = typeof option === 'string' && /^goal:([a-z_]+)$/.exec(option);
    return Boolean(match && ALLOWED_GOALS.has(match[1]));
  }

  return Object.freeze({ execute, isSupported });
}

module.exports = { createCollectiveActionExecutor, ALLOWED_COLLECTIVE_GOALS: ALLOWED_GOALS };
