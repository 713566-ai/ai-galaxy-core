'use strict';

const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class SalesAnalyticsEngine {
  constructor({ config, store, realEconomy = null }) {
    this.config = config;
    this.store = store;
    this.realEconomy = realEconomy;
  }

  computeAnalytics(options = {}) {
    assertSalesOperationAllowed('sales.analytics', this.config, options);

    const leads = this.store.listLeads();
    const proposals = this.store.listProposals();
    const orders = this.store.listOrders();
    const strategies = this.store.listStrategies();
    const reviews = Array.isArray(options.realReviews) ? options.realReviews : [];

    const discoveredLeads = leads.length;
    const qualifiedLeads = leads.filter(l => ['qualified', 'contacted', 'responded', 'proposal_sent', 'negotiation', 'converted'].includes(l.stage)).length;
    const convertedLeads = leads.filter(l => l.stage === 'converted').length;
    const lostLeads = leads.filter(l => l.stage === 'lost');
    const optedOutLeads = leads.filter(l => l.stage === 'opted_out' || l.optedOut).length;

    const lossReasons = {};
    for (const l of lostLeads) {
      const r = l.lossReason || 'unspecified';
      lossReasons[r] = (lossReasons[r] || 0) + 1;
    }

    const confirmedOrFulfilled = orders.filter(o => o.status === 'confirmed' || o.status === 'fulfillment' || o.status === 'fulfilled');
    const refundedOrders = orders.filter(o => o.status === 'refunded');

    // Average order value grouped by currency, or insufficient_data
    const revenueByCurrency = {};
    const orderCountsByCurrency = {};
    const customerOrderCount = {};
    for (const o of confirmedOrFulfilled) {
      const cur = o.amount ? o.amount.currency : this.config.defaultCurrency;
      const amt = o.amount ? o.amount.amountMinor : 0;
      revenueByCurrency[cur] = (revenueByCurrency[cur] || 0) + amt;
      orderCountsByCurrency[cur] = (orderCountsByCurrency[cur] || 0) + 1;
      customerOrderCount[o.customerId] = (customerOrderCount[o.customerId] || 0) + 1;
    }
    const repeatPurchases = Object.values(customerOrderCount).filter(c => c > 1).length;

    const averageOrderValue = {};
    for (const cur of Object.keys(revenueByCurrency)) {
      averageOrderValue[cur] = Math.round(revenueByCurrency[cur] / orderCountsByCurrency[cur]);
    }

    // Verified financial metrics from Stage 6.0 if attached (never invent revenue)
    let verifiedFinancialMetrics = {
      status: 'adapter_unavailable',
      confirmedRevenueMinorByCurrency: {},
      confirmedExpensesMinorByCurrency: {},
      confirmedRefundsMinorByCurrency: {},
    };
    if (this.realEconomy && typeof this.realEconomy.getFinancialSummary === 'function') {
      const summary = this.realEconomy.getFinancialSummary();
      verifiedFinancialMetrics = {
        status: 'connected',
        byCurrency: summary.byCurrency || {},
      };
    }

    const customerSatisfaction = reviews.length > 0
      ? Math.round((reviews.reduce((a, r) => a + (Number(r.rating) || 0), 0) / reviews.length) * 100) / 100
      : 'insufficient_data';

    const qualificationRate = discoveredLeads > 0
      ? Math.round((qualifiedLeads / discoveredLeads) * 1000) / 1000
      : 'insufficient_data';
    const orderConversionRate = discoveredLeads > 0
      ? Math.round((confirmedOrFulfilled.length / discoveredLeads) * 1000) / 1000
      : 'insufficient_data';

    const snapshot = {
      generatedAt: options.nowIso || new Date().toISOString(),
      observedMetrics: {
        discoveredLeads,
        qualifiedLeads,
        convertedLeads,
        proposalsCount: proposals.length,
        confirmedOrdersCount: confirmedOrFulfilled.length,
        refundedOrdersCount: refundedOrders.length,
        lostLeadsCount: lostLeads.length,
        optedOutLeadsCount: optedOutLeads,
        lossReasons,
        repeatPurchases,
        qualificationRate,
        orderConversionRate,
        averageOrderValue: Object.keys(averageOrderValue).length > 0 ? averageOrderValue : 'insufficient_data',
        customerSatisfaction,
      },
      verifiedFinancialMetrics,
      forecasts: strategies.map(s => ({
        strategyId: s.strategyId,
        expectedConversionRate: s.forecasts ? s.forecasts.expectedConversionRate : null,
        projectedMonthlyOrders: s.forecasts ? s.forecasts.projectedMonthlyOrders : null,
        isRealRevenue: false,
      })),
      assumptions: strategies.flatMap(s => s.assumptions || []).slice(0, 12),
    };

    this.store.saveAnalyticsSnapshot(snapshot);
    return snapshot;
  }
}

module.exports = { SalesAnalyticsEngine };
