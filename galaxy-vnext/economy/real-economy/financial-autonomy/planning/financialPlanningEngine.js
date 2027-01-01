'use strict';

const crypto = require('crypto');

const SCENARIO_TYPES = Object.freeze(['conservative', 'baseline', 'optimistic', 'stress']);

class FinancialPlanningEngine {
  constructor({ config, store, capitalManager }) {
    this.config = config;
    this.store = store;
    this.capitalManager = capitalManager;
  }

  createFinancialPlan(input = {}, options = {}) {
    const currency = input.currency || this.config.defaultCurrency;
    const horizonDays = Number.isInteger(input.horizonDays) ? input.horizonDays : 30;
    const capPos = this.capitalManager.computeCapitalPosition(currency, options);
    const baseWorking = capPos.actualCapital.availableWorkingCapitalMinor;
    const baselineRev = Number.isInteger(input.projectedRevenueMinor) ? input.projectedRevenueMinor : 0;
    const baselineExp = Number.isInteger(input.projectedExpenseMinor) ? input.projectedExpenseMinor : 0;

    const scenarios = {
      conservative: { projectedEndMinor: baseWorking + Math.round(baselineRev * 0.6) - Math.round(baselineExp * 1.1) },
      baseline: { projectedEndMinor: baseWorking + baselineRev - baselineExp },
      optimistic: { projectedEndMinor: baseWorking + Math.round(baselineRev * 1.3) - baselineExp },
      stress: { projectedEndMinor: baseWorking + Math.round(baselineRev * 0.2) - Math.round(baselineExp * 1.4) },
    };

    const nowIso = options.nowIso || new Date().toISOString();
    const planId = `fplan_${crypto.createHash('sha256').update(`${currency}:${horizonDays}:${nowIso}:${this.store.listFinancialPlans().length}`).digest('hex').slice(0, 10)}`;

    const plan = {
      planId,
      currency,
      horizonDays,
      // Strict separation: facts vs forecasts
      actualBaseline: capPos.actualCapital,
      scenarios,
      assumptions: Array.isArray(input.assumptions) ? input.assumptions : ['Forecasts are not recorded in ledger or actual capital'],
      confidence: Number.isFinite(Number(input.confidence)) ? Number(input.confidence) : 0.45,
      uncertaintyRange: {
        lowMinor: scenarios.stress.projectedEndMinor,
        highMinor: scenarios.optimistic.projectedEndMinor,
      },
      isForecastOnly: true,
      createdAt: nowIso,
    };

    this.store.upsertFinancialPlan(plan);
    return plan;
  }
}

module.exports = { FinancialPlanningEngine, SCENARIO_TYPES };
