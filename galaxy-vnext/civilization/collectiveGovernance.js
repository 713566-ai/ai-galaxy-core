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

  function vote(decisionId, agentId, option, tick = 0) {
    const decision = decisions.vote(decisionId, agentId, option, tick);
    const execution = decision.status === 'accepted'
      ? executor.execute(decisionId)
      : null;
    return Object.freeze({ decision, execution });
  }

  return Object.freeze({
    vote,
    executeAccepted: decisionId => executor.execute(decisionId),
    get: decisionId => decisions.get(decisionId),
    list: filter => decisions.list(filter),
  });
}

module.exports = { createCollectiveGovernance };
