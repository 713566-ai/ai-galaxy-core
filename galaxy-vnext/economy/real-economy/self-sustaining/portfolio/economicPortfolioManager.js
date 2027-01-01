'use strict';

class EconomicPortfolioManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  evaluatePortfolio(options = {}) {
    const ventures = this.store.listVentures();
    const groups = {
      active: [],
      launching: [],
      validatingDemand: [],
      scaling: [],
      restructuring: [],
      suspended: [],
      closed: [],
    };

    let totalConfirmedRevenueMinor = 0;
    let totalConfirmedExpenseMinor = 0;
    const ranked = [];

    for (const v of ventures) {
      if (v.stage === 'operating') groups.active.push(v.ventureId);
      else if (v.stage === 'launching' || v.stage === 'approved') groups.launching.push(v.ventureId);
      else if (v.stage === 'idea' || v.stage === 'evaluation' || v.stage === 'proposed') groups.validatingDemand.push(v.ventureId);
      else if (v.stage === 'scaling') groups.scaling.push(v.ventureId);
      else if (v.stage === 'restructuring') groups.restructuring.push(v.ventureId);
      else if (v.stage === 'suspended') groups.suspended.push(v.ventureId);
      else if (v.stage === 'closed') groups.closed.push(v.ventureId);

      const rev = (v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0;
      const exp = (v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0;
      const profit = rev - exp;
      totalConfirmedRevenueMinor += rev;
      totalConfirmedExpenseMinor += exp;

      // Rank NOT solely on forecast profit; combine realized profit, readiness, and risk penalty
      const readinessBonus = (v.stage === 'operating' || v.stage === 'scaling') ? 20 : 0;
      const riskPenalty = (Array.isArray(v.financialRisks) ? v.financialRisks.length : 0) * 5;
      const profitScore = Math.max(-50, Math.min(50, Math.round(profit / 200)));
      const stabilityScore = Math.max(0, 50 + readinessBonus + profitScore - riskPenalty);

      ranked.push({
        ventureId: v.ventureId,
        name: v.name,
        stage: v.stage,
        stabilityScore,
        realizedProfitMinor: profit,
        confirmedRevenueMinor: rev,
        confirmedExpenseMinor: exp,
        forecastedOrders: (v.expectedForecast && v.expectedForecast.projectedOrders) || 0,
      });
    }

    ranked.sort((a, b) => (b.stabilityScore - a.stabilityScore) || a.ventureId.localeCompare(b.ventureId));

    // Revenue concentration check
    let topRevenueShare = 0;
    if (totalConfirmedRevenueMinor > 0) {
      const maxRev = Math.max(...ventures.map(v => (v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0));
      topRevenueShare = Math.round((maxRev / totalConfirmedRevenueMinor) * 1000) / 1000;
    }

    const portfolio = {
      updatedAt: options.nowIso || new Date().toISOString(),
      totalVentures: ventures.length,
      groups,
      verifiedTotals: {
        confirmedRevenueMinor: totalConfirmedRevenueMinor,
        confirmedExpenseMinor: totalConfirmedExpenseMinor,
        confirmedNetProfitMinor: totalConfirmedRevenueMinor - totalConfirmedExpenseMinor,
      },
      topRevenueShare,
      concentrationRiskHigh: topRevenueShare > 0.7 && ventures.length > 1,
      rankedVentures: ranked,
    };

    this.store.savePortfolio(portfolio);
    return portfolio;
  }
}

module.exports = { EconomicPortfolioManager };
