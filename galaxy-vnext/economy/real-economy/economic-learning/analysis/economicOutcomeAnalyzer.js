'use strict';

class EconomicOutcomeAnalyzer {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  analyze(options = {}) {
    const experiences = this.store.listExperiences();
    if (experiences.length === 0) {
      return {
        status: 'insufficient_data',
        totalExperiences: 0,
        profitableStrategies: [],
        unprofitableStrategies: [],
        repeatingErrors: [],
        ineffectiveDepartments: [],
        patterns: [],
      };
    }

    const byStrategy = new Map();
    const byDepartment = new Map();
    const errorCounts = new Map();
    let totalExpectedMinor = 0;
    let totalActualMinor = 0;
    let totalCostMinor = 0;

    for (const exp of experiences) {
      totalExpectedMinor += exp.expectedOutcomeMinor || 0;
      totalActualMinor += exp.actualOutcomeMinor || 0;
      totalCostMinor += exp.costMinor || 0;

      const sName = exp.strategyName || 'default_strategy';
      if (!byStrategy.has(sName)) {
        byStrategy.set(sName, { strategyName: sName, count: 0, wins: 0, losses: 0, totalActualMinor: 0, totalExpectedMinor: 0, totalCostMinor: 0, effSum: 0 });
      }
      const sb = byStrategy.get(sName);
      sb.count += 1;
      if (exp.success) sb.wins += 1;
      else sb.losses += 1;
      sb.totalActualMinor += exp.actualOutcomeMinor || 0;
      sb.totalExpectedMinor += exp.expectedOutcomeMinor || 0;
      sb.totalCostMinor += exp.costMinor || 0;
      sb.effSum += exp.resourceEfficiency || 1;

      if (exp.departmentId) {
        if (!byDepartment.has(exp.departmentId)) {
          byDepartment.set(exp.departmentId, { departmentId: exp.departmentId, count: 0, wins: 0, totalActualMinor: 0 });
        }
        const db = byDepartment.get(exp.departmentId);
        db.count += 1;
        if (exp.success) db.wins += 1;
        db.totalActualMinor += exp.actualOutcomeMinor || 0;
      }

      if (!exp.success && exp.rootCause) {
        errorCounts.set(exp.rootCause, (errorCounts.get(exp.rootCause) || 0) + 1);
      }
    }

    const profitableStrategies = [];
    const unprofitableStrategies = [];
    for (const sb of Array.from(byStrategy.values()).sort((a, b) => a.strategyName.localeCompare(b.strategyName))) {
      const successRate = Math.round((sb.wins / sb.count) * 1000) / 1000;
      const avgResourceEfficiency = Math.round((sb.effSum / sb.count) * 100) / 100;
      const netOutcomeMinor = sb.totalActualMinor - sb.totalCostMinor;
      const item = {
        strategyName: sb.strategyName,
        samples: sb.count,
        successRate,
        netOutcomeMinor,
        varianceMinor: sb.totalActualMinor - sb.totalExpectedMinor,
        avgResourceEfficiency,
      };
      if (netOutcomeMinor > 0 && successRate >= 0.5) profitableStrategies.push(item);
      else unprofitableStrategies.push(item);
    }

    const repeatingErrors = Array.from(errorCounts.entries())
      .filter(([, cnt]) => cnt >= 2)
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([rootCause, occurrences]) => ({ rootCause, occurrences }));

    const ineffectiveDepartments = Array.from(byDepartment.values())
      .filter(d => d.totalActualMinor < 0 || (d.count >= 2 && (d.wins / d.count) < 0.4))
      .sort((a, b) => a.departmentId.localeCompare(b.departmentId));

    const patterns = [];
    if (profitableStrategies.length > 0) {
      patterns.push(`top_performing_strategy:${profitableStrategies[0].strategyName}`);
    }
    if (repeatingErrors.length > 0) {
      patterns.push(`dominant_failure_mode:${repeatingErrors[0].rootCause}`);
    }

    return {
      status: 'analyzed',
      analyzedAt: options.nowIso || new Date().toISOString(),
      totalExperiences: experiences.length,
      totalExpectedMinor,
      totalActualMinor,
      totalCostMinor,
      overallVarianceMinor: totalActualMinor - totalExpectedMinor,
      profitableStrategies,
      unprofitableStrategies,
      repeatingErrors,
      ineffectiveDepartments,
      patterns,
    };
  }
}

module.exports = { EconomicOutcomeAnalyzer };
