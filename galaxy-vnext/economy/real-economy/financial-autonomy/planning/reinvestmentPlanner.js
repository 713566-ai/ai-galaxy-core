'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class ReinvestmentPlanner {
  constructor({ config, store, capitalManager, permissionManager }) {
    this.config = config;
    this.store = store;
    this.capitalManager = capitalManager;
    this.permissionManager = permissionManager;
  }

  planReinvestment(input = {}, options = {}) {
    assertAutonomySafety(this.config, 'reinvestment.plan', options);
    const currency = input.currency || this.config.defaultCurrency;
    const capPos = this.capitalManager.computeCapitalPosition(currency, options);

    // Only confirmed realized profit can be reinvested (never unconfirmed revenue or forecasts)
    const verifiedProfitMinor = capPos.actualCapital.realizedProfitMinor;
    const devCapMinor = capPos.actualCapital.developmentCapitalMinor;
    const reinvestableMinor = Math.min(verifiedProfitMinor, devCapMinor);

    if (reinvestableMinor <= 0 && !options.allowZeroPlan) {
      throw err('policy.forbidden', 'no confirmed available profit eligible for reinvestment');
    }

    const allocations = {
      reserveMinor: Math.round(reinvestableMinor * 0.25),
      coreGrowthMinor: Math.round(reinvestableMinor * 0.25),
      newProductsMinor: Math.round(reinvestableMinor * 0.20),
      marketingMinor: Math.round(reinvestableMinor * 0.15),
      infrastructureMinor: Math.round(reinvestableMinor * 0.10),
      researchMinor: reinvestableMinor - (
        Math.round(reinvestableMinor * 0.25) +
        Math.round(reinvestableMinor * 0.25) +
        Math.round(reinvestableMinor * 0.20) +
        Math.round(reinvestableMinor * 0.15) +
        Math.round(reinvestableMinor * 0.10)
      ),
    };

    const nowIso = options.nowIso || new Date().toISOString();
    const planId = `reinv_${crypto.createHash('sha256').update(`${currency}:${reinvestableMinor}:${nowIso}:${this.store.listReinvestmentPlans().length}`).digest('hex').slice(0, 10)}`;

    const plan = {
      planId,
      currency,
      verifiedProfitMinor,
      reinvestableMinor,
      allocations,
      status: 'proposed',
      executed: false, // Execution gated by FinancialPermissionManager
      createdAt: nowIso,
    };

    this.store.upsertReinvestmentPlan(plan);
    this.store.appendAuditEvent({ kind: 'reinvestment_planned', details: { planId, reinvestableMinor, currency } });
    return plan;
  }
}

module.exports = { ReinvestmentPlanner };
