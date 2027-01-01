'use strict';

const { err } = require('../../../../kernel/errors');

class ResourcePlanner {
  constructor({ realEconomy = null }) {
    this.realEconomy = realEconomy;
  }

  evaluateResources(input = {}) {
    const androidTermuxMode = input.androidTermux !== false;
    const hasEstimatedCost = Object.prototype.hasOwnProperty.call(input, 'estimatedCostMinor');
    const requestedBudgetMinor = hasEstimatedCost ? input.estimatedCostMinor : 0;
    if (!Number.isSafeInteger(requestedBudgetMinor) || requestedBudgetMinor < 0) {
      throw err('validation.invalid', 'estimatedCostMinor must be a non-negative safe integer');
    }
    const currency = input.currency || 'USD';

    let internalBudgetAvailableMinor = null;
    if (this.realEconomy && input.budgetId) {
      const b = this.realEconomy.getBudget(input.budgetId);
      if (b && b.currency === currency) {
        internalBudgetAvailableMinor = b.available;
      }
    }

    const budgetSufficient = internalBudgetAvailableMinor === null
      ? (requestedBudgetMinor === 0 ? true : 'unknown')
      : internalBudgetAvailableMinor >= requestedBudgetMinor;

    return {
      computeProfile: androidTermuxMode ? 'android_termux_constrained' : 'standard_host',
      memoryBudgetMb: androidTermuxMode ? 256 : 1024,
      aiModelAvailability: input.aiModelAvailability || 'local_or_configured_adapter',
      agentSkillsAvailable: Array.isArray(input.agentSkills) ? input.agentSkills : ['dev_analysis', 'dev_spec'],
      internalBudgetAvailableMinor,
      requestedBudgetMinor,
      currency,
      budgetSufficient,
      autoSpendPermitted: false, // Allocated budget is NEVER auto-spendable
      assessmentOnly: true,
      evaluatedAt: new Date(Number.isFinite(input.nowMs) ? input.nowMs : Date.now()).toISOString(),
    };
  }
}

module.exports = { ResourcePlanner };
