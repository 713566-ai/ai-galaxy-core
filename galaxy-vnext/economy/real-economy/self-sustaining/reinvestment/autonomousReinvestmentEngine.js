'use strict';

const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class AutonomousReinvestmentEngine {
  constructor({ config, store, financialAutonomy = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
  }

  planReinvestmentFromProfit(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'reinvestment.propose', options);
    if (!this.financialAutonomy || typeof this.financialAutonomy.planReinvestment !== 'function') {
      return { ok: false, reason: 'adapter_unavailable' };
    }

    const currency = input.currency || this.config.defaultCurrency;
    const capPos = this.financialAutonomy.computeCapitalPosition(currency, options);
    const verifiedProfitMinor = capPos.actualCapital.realizedProfitMinor;
    if (verifiedProfitMinor <= 0) {
      throw err('policy.forbidden', 'cannot reinvest unconfirmed or zero realized profit');
    }

    const plan = this.financialAutonomy.planReinvestment({ currency }, options);
    const record = {
      reinvestmentId: `ss_reinv_${plan.planId}`,
      stage64PlanId: plan.planId,
      currency,
      verifiedProfitMinor: plan.verifiedProfitMinor,
      reinvestableMinor: plan.reinvestableMinor,
      proposal: plan.allocations,
      approvalStatus: 'proposal_only',
      executed: false,
      measuredOutcome: null,
      createdAt: plan.createdAt,
    };

    this.store.upsertReinvestment(record);
    this.store.appendAuditEvent({ kind: 'reinvestment_proposed', details: { reinvestmentId: record.reinvestmentId, reinvestableMinor: record.reinvestableMinor } });
    return { ok: true, reinvestment: record };
  }
}

module.exports = { AutonomousReinvestmentEngine };
