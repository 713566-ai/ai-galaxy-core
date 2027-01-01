'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class BusinessScalingEngine {
  constructor({ config, store, financialAutonomy = null, productFactory = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
    this.productFactory = productFactory;
  }

  evaluateScaling(ventureId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'scaling.evaluate', options);
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `venture not found: ${ventureId}`);

    const rev = (v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0;
    const exp = (v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0;
    const profit = rev - exp;
    const confirmedOrders = (v.actualMetrics && v.actualMetrics.confirmedOrdersCount) || 0;
    const hasProfitableDemand = confirmedOrders >= 1 && profit > 0;

    let hasAvailableCapital = false;
    if (this.financialAutonomy) {
      const cap = this.financialAutonomy.computeCapitalPosition(v.currency || this.config.defaultCurrency);
      hasAvailableCapital = cap.actualCapital.developmentCapitalMinor >= Math.round(v.requiredCapitalMinor * 0.5);
    }

    let productReady = false;
    if (this.productFactory && v.productId) {
      const prod = this.productFactory.getProduct(v.productId);
      productReady = Boolean(prod && prod.status === 'ready_for_release');
    }

    let decision = 'maintain';
    let reason = 'stable_baseline_operation';
    if (!hasProfitableDemand) {
      decision = profit < -10000 ? 'restructure' : 'maintain';
      reason = profit < -10000 ? 'sustained_losses_require_restructuring' : 'awaiting_confirmed_profitable_orders';
    } else if (!hasAvailableCapital || !productReady) {
      decision = 'optimize';
      reason = !hasAvailableCapital ? 'scaling_blocked_insufficient_development_capital' : 'scaling_blocked_product_not_ready';
    } else {
      decision = 'scale';
      reason = 'confirmed_demand_positive_profit_and_resources_available';
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const record = {
      decisionId: `scale_${crypto.createHash('sha256').update(`${ventureId}:${nowIso}`).digest('hex').slice(0, 10)}`,
      ventureId,
      decision,
      reason,
      metricsSnapshot: { confirmedOrders, profitMinor: profit, hasAvailableCapital, productReady },
      createdAt: nowIso,
    };
    this.store.upsertScalingDecision(record);
    return record;
  }
}

module.exports = { BusinessScalingEngine };
