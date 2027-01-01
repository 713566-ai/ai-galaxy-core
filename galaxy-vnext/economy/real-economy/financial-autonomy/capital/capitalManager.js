'use strict';

class CapitalManager {
  constructor({ config, store, treasuryManager, realEconomy = null }) {
    this.config = config;
    this.store = store;
    this.treasuryManager = treasuryManager;
    this.realEconomy = realEconomy;
  }

  computeCapitalPosition(currency = this.config.defaultCurrency, options = {}) {
    const byCur = this.treasuryManager.getSummaryByCurrency();
    const t = byCur[currency] || {
      availableMinor: 0,
      reservedMinor: 0,
      committedMinor: 0,
      pendingMinor: 0,
      settledMinor: 0,
      disputedMinor: 0,
    };

    let realizedProfitMinor = 0;
    let accumulatedLossMinor = 0;
    if (this.realEconomy && typeof this.realEconomy.getFinancialSummary === 'function') {
      const fin = this.realEconomy.getFinancialSummary();
      const curStats = fin && fin.currencies ? fin.currencies[currency] : null;
      if (curStats) {
        const net = curStats.netProfit && Number.isSafeInteger(curStats.netProfit.amountMinor)
          ? curStats.netProfit.amountMinor
          : 0;
        if (net >= 0) realizedProfitMinor = net;
        else accumulatedLossMinor = Math.abs(net);
      }
    }

    const totalActualMinor = Math.max(0, t.availableMinor + t.reservedMinor);
    const reserveTargetMinor = Math.round(totalActualMinor * (this.config.minReserveRatio || 0.2));
    const financialReserveMinor = Math.min(t.availableMinor, reserveTargetMinor);
    const developmentCapitalMinor = Math.max(0, t.availableMinor - financialReserveMinor);

    const snapshot = {
      currency,
      actualCapital: {
        availableWorkingCapitalMinor: t.availableMinor,
        reservedCapitalMinor: t.reservedMinor,
        commitmentsMinor: t.committedMinor,
        financialReserveMinor,
        developmentCapitalMinor,
        realizedProfitMinor,
        accumulatedLossMinor,
      },
      estimatedValuation: {
        note: 'Includes pending/unsettled balances; not confirmed liquid capital',
        pendingMinor: t.pendingMinor,
      },
      forecastCapital: {
        projectedGrowthMinor: Number.isInteger(options.projectedProfitMinor) ? options.projectedProfitMinor : 0,
        includedInActualCapital: false,
      },
      updatedAt: options.nowIso || new Date().toISOString(),
    };

    this.store.saveCapitalState({ [currency]: snapshot });
    return snapshot;
  }
}

module.exports = { CapitalManager };
