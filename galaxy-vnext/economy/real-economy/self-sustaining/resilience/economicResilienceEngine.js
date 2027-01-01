'use strict';

const { RESILIENCE_SCENARIOS } = require('../contracts/operationSchema');

class EconomicResilienceEngine {
  constructor({ config, store, financialAutonomy = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
  }

  assessResilience(scenario = 'normal', options = {}) {
    if (!RESILIENCE_SCENARIOS.includes(scenario)) {
      throw new Error(`unsupported resilience scenario: ${scenario}`);
    }

    const currency = options.currency || this.config.defaultCurrency;
    let availableMinor = 0;
    let reserveMinor = 0;
    if (this.financialAutonomy) {
      const cap = this.financialAutonomy.computeCapitalPosition(currency);
      availableMinor = cap.actualCapital.availableWorkingCapitalMinor;
      reserveMinor = cap.actualCapital.financialReserveMinor;
    }

    const ventures = this.store.listVentures().filter(v => v.stage === 'operating' || v.stage === 'scaling');
    const actions = [];
    let severity = 'low';

    if (scenario === 'capital_shortage' || (availableMinor <= reserveMinor && ventures.length > 0)) {
      severity = 'high';
      actions.push('freeze_new_non_essential_spending');
      actions.push('protect_minimum_financial_reserve');
    } else if (scenario === 'delayed_payments' || scenario === 'reduced_demand') {
      severity = 'medium';
      actions.push('prioritize_existing_client_obligations');
      actions.push('pause_unvalidated_expansion');
    } else if (scenario === 'provider_failure' || scenario === 'operational_disruption') {
      severity = 'high';
      actions.push('switch_to_safe_degraded_local_operations');
    } else {
      actions.push('continue_normal_monitored_operations');
    }

    const report = {
      reportId: `resil_${scenario}_${this.store.listResilienceReports().length + 1}`,
      scenario,
      severity,
      currency,
      availableMinor,
      minimumReserveProtectedMinor: reserveMinor,
      activeVenturesCount: ventures.length,
      recommendedMitigations: actions,
      requiresOwnerApprovalForLegalOrFinancialActions: true,
      createdAt: options.nowIso || new Date().toISOString(),
    };

    this.store.appendResilienceReport(report);
    return report;
  }
}

module.exports = { EconomicResilienceEngine };
