'use strict';

const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class EconomicPerformanceEngine {
  constructor({ config, store, realEconomy = null, sales = null, businessBrain = null }) {
    this.config = config;
    this.store = store;
    this.realEconomy = realEconomy;
    this.sales = sales;
    this.businessBrain = businessBrain;
  }

  evaluateDepartmentPerformance(departmentId) {
    const dept = this.store.getDepartment(departmentId);
    if (!dept) return { status: 'not_found', departmentId };
    const ventures = this.store.listVentures().filter(v => v.departmentId === departmentId);
    if (ventures.length === 0) {
      return { departmentId, status: 'insufficient_data', ventureCount: 0 };
    }

    const confirmedRevenueMinor = ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0), 0);
    const confirmedExpenseMinor = ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0), 0);
    const confirmedProfitMinor = confirmedRevenueMinor - confirmedExpenseMinor;
    const confirmedOrdersCount = ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.confirmedOrdersCount) || 0), 0);

    const perf = {
      perfId: `perf_dept_${departmentId}`,
      departmentId,
      ventureCount: ventures.length,
      observedMetrics: {
        confirmedOrdersCount,
        openObligationsCount: ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.openObligationsCount) || 0), 0),
      },
      manuallyRecordedMetrics: {
        confirmedRevenueMinor,
        confirmedExpenseMinor,
        confirmedProfitMinor,
        marginRatio: confirmedRevenueMinor > 0 ? Math.round((confirmedProfitMinor / confirmedRevenueMinor) * 1000) / 1000 : 'insufficient_data',
      },
      forecasts: {
        projectedOrders: ventures.reduce((a, v) => a + ((v.expectedForecast && v.expectedForecast.projectedOrders) || 0), 0),
        isLedgerRevenue: false,
      },
      status: confirmedOrdersCount > 0 || confirmedExpenseMinor > 0 ? 'evaluated' : 'insufficient_data',
    };

    dept.performance = perf;
    this.store.upsertDepartment(dept);
    this.store.upsertPerformance(perf);
    return perf;
  }

  evaluatePortfolioPerformance() {
    const ventures = this.store.listVentures();
    if (ventures.length === 0) return { status: 'insufficient_data' };

    const confirmedRev = ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0), 0);
    const confirmedExp = ventures.reduce((a, v) => a + ((v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0), 0);
    const salesStats = this.sales && typeof this.sales.computeSalesAnalytics === 'function'
      ? this.sales.computeSalesAnalytics()
      : null;

    return {
      status: 'evaluated',
      venturesCount: ventures.length,
      confirmedRevenueMinor: confirmedRev,
      confirmedExpenseMinor: confirmedExp,
      confirmedProfitMinor: confirmedRev - confirmedExp,
      salesConversionRate: salesStats ? salesStats.observedMetrics.orderConversionRate : 'insufficient_data',
      externalLedgerIntegration: this.realEconomy ? 'connected' : 'adapter_unavailable',
    };
  }

  sendFeedbackToBusinessBrain(ventureId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'performance.feedback_brain', options);
    if (!this.businessBrain || typeof this.businessBrain.recordBusinessExperience !== 'function') {
      return { ok: false, reason: 'adapter_unavailable' };
    }
    const v = this.store.getVenture(ventureId);
    if (!v) return { ok: false, reason: 'venture_not_found' };

    const rev = (v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0;
    const exp = (v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0;
    const experience = this.businessBrain.recordBusinessExperience({
      hypothesis: `Venture ${v.name} (${v.businessModel}) achieves sustainable unit economics`,
      strategy: v.businessModel,
      outcomeType: options.isSimulated === true ? 'simulated_outcome' : 'observed_outcome',
      revenueDeltaMinor: rev,
      costDeltaMinor: exp,
      currency: v.currency || this.config.defaultCurrency,
      lessonsLearned: [`Venture stage=${v.stage}, confirmedOrders=${v.actualMetrics.confirmedOrdersCount}`],
      evidence: `self_sustaining_venture:${v.ventureId}`,
    }, options);

    return { ok: true, experience };
  }
}

module.exports = { EconomicPerformanceEngine };
