'use strict';

class FinancialRiskEngine {
  constructor({ config, store, treasuryManager }) {
    this.config = config;
    this.store = store;
    this.treasuryManager = treasuryManager;
  }

  assessRisks(options = {}) {
    const currency = options.currency || this.config.defaultCurrency;
    const summary = this.treasuryManager.getSummaryByCurrency();
    const cur = summary[currency] || { availableMinor: 0, reservedMinor: 0, disputedMinor: 0 };
    const total = cur.availableMinor + cur.reservedMinor;
    const alerts = [];

    if (total === 0 || cur.availableMinor === 0) {
      alerts.push({ kind: 'liquidity_shortfall', severity: 'high', message: 'Zero available liquidity' });
    } else if (total > 0 && (cur.availableMinor / total) < this.config.minReserveRatio) {
      alerts.push({ kind: 'reserve_ratio_breach', severity: 'medium', message: 'Available ratio below minReserveRatio' });
    }

    const txs = this.store.listTransactions();
    const providerCounts = {};
    for (const tx of txs) {
      providerCounts[tx.providerId] = (providerCounts[tx.providerId] || 0) + 1;
      if (tx.amountMinor >= this.config.singleOpLimitMinor * 0.9) {
        alerts.push({
          kind: 'heuristic_large_tx_warning',
          severity: 'low',
          txId: tx.txId,
          confirmedFraud: false, // Heuristic only, never claimed as confirmed fraud
        });
      }
    }
    if (txs.length >= 3 && Object.keys(providerCounts).length === 1) {
      alerts.push({ kind: 'single_provider_concentration', severity: 'medium', providerId: Object.keys(providerCounts)[0] });
    }

    const recs = this.store.listReconciliations();
    if (recs.some(r => r.discrepancyCount > 0)) {
      alerts.push({ kind: 'reconciliation_discrepancy', severity: 'high' });
    }

    for (const a of alerts) {
      this.store.appendRiskEvent({ ...a, timestamp: options.nowIso || new Date().toISOString() });
    }

    return {
      currency,
      alertCount: alerts.length,
      alerts,
      recommendReadOnly: alerts.some(a => a.severity === 'high' && a.kind === 'reconciliation_discrepancy'),
    };
  }
}

module.exports = { FinancialRiskEngine };
