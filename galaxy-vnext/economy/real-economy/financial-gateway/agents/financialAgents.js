'use strict';

const { err } = require('../../../../kernel/errors');

const FINANCIAL_AGENT_ROLES = Object.freeze([
  'financial_analyst',
  'banking_monitor',
  'crypto_market_analyst',
  'treasury_manager',
  'financial_risk_analyst',
  'interstellar_trade_economist',
  'investment_planner',
  'financial_compliance_monitor',
]);

class FinancialAgentSuite {
  constructor({ gateway, interstellar = null, financialAutonomy = null }) {
    this.gateway = gateway;
    this.interstellar = interstellar;
    this.financialAutonomy = financialAutonomy;
  }

  runAgentAnalysis(role, input = {}) {
    if (!FINANCIAL_AGENT_ROLES.includes(role)) {
      throw err('validation.invalid', `unknown financial AI agent role: ${role}`);
    }
    if (input.attemptRealTransfer || input.attemptSignTx) {
      throw err('auth.forbidden', `financial AI agent (${role}) cannot transfer real money or sign transactions directly`);
    }

    if (role === 'interstellar_trade_economist' && this.interstellar) {
      const route = input.fromSystemId && input.toSystemId
        ? this.interstellar.findRoute(input.fromSystemId, input.toSystemId)
        : null;
      return { role, ok: true, canExecuteRealMoney: false, routeAnalysis: route };
    }

    if (role === 'financial_risk_analyst' && this.financialAutonomy) {
      const risks = this.financialAutonomy.assessFinancialRisks({ currency: input.currency || 'USD' });
      return { role, ok: true, canExecuteRealMoney: false, riskAssessment: risks };
    }

    return {
      role,
      ok: true,
      canExecuteRealMoney: false,
      proposalOnly: true,
      summary: `Analysis completed by ${role}; execution requires FinancialPermissionManager`,
    };
  }
}

module.exports = { FINANCIAL_AGENT_ROLES, FinancialAgentSuite };
