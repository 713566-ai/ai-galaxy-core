'use strict';

const { err } = require('../../../../kernel/errors');

class GlobalFinancialAgentSuite {
  constructor({ routingEngine, complianceEngine, financialAutonomy = null }) {
    this.routingEngine = routingEngine;
    this.complianceEngine = complianceEngine;
    this.financialAutonomy = financialAutonomy;
  }

  analyzeAndProposeTransfer(request = {}, options = {}) {
    if (options.executeDirectlyWithoutPermission === true) {
      throw err('auth.forbidden', 'Financial AI Agents cannot execute real money transfers directly without owner approval & FinancialPermissionManager');
    }
    const route = this.routingEngine.selectRoute(request);
    const monitoring = this.complianceEngine.monitorTransaction(request);
    return {
      proposalOnly: true,
      requiresOwnerApproval: true,
      route,
      monitoring,
      estimatedFeeMinor: route.primary ? route.primary.feeMinor : null,
      etaHours: route.primary ? route.primary.etaHours : null,
    };
  }
}

module.exports = { GlobalFinancialAgentSuite };
