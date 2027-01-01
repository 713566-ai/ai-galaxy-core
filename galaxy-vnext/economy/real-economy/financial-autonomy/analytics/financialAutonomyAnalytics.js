'use strict';

class FinancialAutonomyAnalytics {
  constructor({ config, store, treasuryManager, capitalManager }) {
    this.config = config;
    this.store = store;
    this.treasuryManager = treasuryManager;
    this.capitalManager = capitalManager;
  }

  getSummary(currency = this.config.defaultCurrency) {
    return {
      treasuryByCurrency: this.treasuryManager.getSummaryByCurrency(),
      capitalPosition: this.capitalManager.computeCapitalPosition(currency),
      budgetsCount: this.store.listBudgets().length,
      transactionsCount: this.store.listTransactions().length,
      evidenceCount: this.store.listEvidence().length,
      riskEventsCount: this.store.listRiskEvents().length,
    };
  }
}

module.exports = { FinancialAutonomyAnalytics };
