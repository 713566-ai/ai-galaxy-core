'use strict';

function createCollectiveGovernance(options = {}) {
  const decisions = options.decisions;
  const executor = options.executor;
  if (!decisions || typeof decisions.vote !== 'function' || typeof decisions.get !== 'function') {
    throw new TypeError('collective decision ledger is required');
  }
  if (!executor || typeof executor.execute !== 'function') {
    throw new TypeError('collective action executor is required');
  }

  function create(input, electorate) {
    if (!input || !Array.isArray(input.options) || input.options.length < 2 ||
        input.options.some(option => !/^(goal|task|group|organization):[a-z_]+$/.test(option) || !executor.isSupported(option))) {
      throw Object.assign(new Error('collective governance accepts only supported executable goal, task, group or organization options'), {
        code: 'civ_governance.unsupported_option',
      });
    }
    return decisions.create(input, electorate);
  }

  function vote(decisionId, agentId, option, tick = 0) {
    const decision = decisions.vote(decisionId, agentId, option, tick);
    const execution = decision.status === 'accepted'
      ? executor.execute(decisionId)
      : null;
    return Object.freeze({ decision, execution });
  }

  return Object.freeze({
    create,
    vote,
    executeAccepted: decisionId => executor.execute(decisionId),
    get: decisionId => decisions.get(decisionId),
    list: filter => decisions.list(filter),
  });
}

module.exports = { createCollectiveGovernance };
