'use strict';

const crypto = require('crypto');
const { validateOpportunity } = require('../contracts/expansionSchema');

class EconomicOpportunityDiscovery {
  constructor({ config, store, businessBrain = null, sales = null, economicLearning = null }) {
    this.config = config;
    this.store = store;
    this.businessBrain = businessBrain;
    this.sales = sales;
    this.economicLearning = economicLearning;
  }

  discoverOpportunities(signals = {}, options = {}) {
    const nowIso = options.nowIso || new Date().toISOString();
    const discovered = [];
    const currency = options.currency || this.config.defaultCurrency;

    const candidates = Array.isArray(signals.signals) ? signals.signals : [];

    // Pull unsatisfied customer demand from Stage 6.3 Sales if connected
    if (this.sales && typeof this.sales.listCustomers === 'function') {
      const custs = this.sales.listCustomers();
      const catalog = typeof this.sales.listCatalog === 'function' ? this.sales.listCatalog() : [];
      if (custs.length > 0 && catalog.length === 0) {
        candidates.push({
          type: 'unsatisfied_demand',
          source: 'stage_6_3_sales_customers',
          rationale: `${custs.length} verified customer profile(s) with zero matching catalog products`,
          expectedProfitMinor: 4500,
          startupBudgetMinor: 3000,
          requiredResources: { computeUnits: 2, engineeringHours: 4 },
          riskScore: 0.35,
          confidence: 0.72,
          specialization: 'product_development',
        });
      }
    }

    // Pull profitable proven strategies from Stage 6.6 Learning if connected
    if (this.economicLearning && typeof this.economicLearning.compareStrategies === 'function') {
      const proven = this.economicLearning.compareStrategies().filter(s => s.status === 'proven');
      for (const st of proven.slice(0, 2)) {
        candidates.push({
          type: 'profitable_strategy_expansion',
          source: `stage_6_6_learning:${st.strategyName}`,
          rationale: `Proven strategy ${st.strategyName} (winRate=${st.winRate}, avgReturn=${st.avgReturnMinor})`,
          expectedProfitMinor: Math.max(2000, st.avgReturnMinor),
          startupBudgetMinor: 3500,
          requiredResources: { computeUnits: 2 },
          riskScore: st.riskScore,
          confidence: Math.min(0.9, 0.55 + st.samples * 0.05),
          specialization: 'business_development',
          strategyName: st.strategyName,
        });
      }
    }

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c || !c.rationale) continue;
      // Reject unconfirmed assumptions lacking risk & confidence assessment
      if (typeof c.riskScore !== 'number' || typeof c.confidence !== 'number') continue;

      const oppId = c.opportunityId ||
        `eopp_${crypto.createHash('sha256').update(`${c.type || 'market'}:${c.source || 'signal'}:${c.rationale}`).digest('hex').slice(0, 12)}`;

      const existing = this.store.getOpportunity(oppId);
      if (existing) {
        discovered.push(existing);
        continue;
      }

      const acceptableRisk = c.riskScore <= this.config.maxRiskScore && c.confidence >= this.config.minConfidence;
      const opp = validateOpportunity({
        opportunityId: oppId,
        type: String(c.type || 'market_gap'),
        source: String(c.source || 'local_signal'),
        rationale: String(c.rationale),
        expectedProfitMinor: Number.isSafeInteger(c.expectedProfitMinor) ? c.expectedProfitMinor : 0,
        startupBudgetMinor: Number.isSafeInteger(c.startupBudgetMinor) ? c.startupBudgetMinor : 3000,
        currency,
        requiredResources: c.requiredResources || { computeUnits: 1 },
        riskScore: Math.round(Math.max(0, Math.min(1, c.riskScore)) * 1000) / 1000,
        confidence: Math.round(Math.max(0, Math.min(1, c.confidence)) * 1000) / 1000,
        specialization: String(c.specialization || 'engineering'),
        strategyName: c.strategyName || c.type || 'expansion_strategy',
        status: acceptableRisk ? 'evaluated' : 'rejected',
        rejectionReason: acceptableRisk ? null : 'risk_or_confidence_threshold_failed',
        createdAt: nowIso,
      });

      this.store.upsertOpportunity(opp);
      discovered.push(opp);
    }

    return discovered;
  }
}

module.exports = { EconomicOpportunityDiscovery };
