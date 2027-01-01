'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { createMoney } = require('../../contracts/moneySchema');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class SalesStrategyEngine {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createStrategy(input = {}, options = {}) {
    assertSalesOperationAllowed('sales.strategy_plan', this.config, options);
    const catalogItem = input.catalogItemId ? this.store.getCatalogItem(input.catalogItemId) : null;
    if (input.catalogItemId && !catalogItem) {
      throw err('not_found', `catalog item not found: ${input.catalogItemId}`);
    }

    const customers = this.store.listCustomers();
    const targetSegments = Array.isArray(input.targetSegments) && input.targetSegments.length > 0
      ? input.targetSegments
      : Array.from(new Set(customers.map(c => c.segment)));
    const customerNeeds = Array.isArray(input.customerNeeds) && input.customerNeeds.length > 0
      ? input.customerNeeds
      : Array.from(new Set(customers.flatMap(c => c.needs || []))).slice(0, 10);

    const currency = this.config.defaultCurrency || 'USD';
    const baseCostMinor = catalogItem ? (catalogItem.estimatedCostMinor || 2500) : 2500;
    const priceMinor = Number.isInteger(input.proposedPriceMinor) ? input.proposedPriceMinor : Math.max(1900, Math.round(baseCostMinor * 1.5));

    const nowIso = options.nowIso || new Date().toISOString();
    const strategyId = `strat_${crypto.createHash('sha256').update(`${catalogItem ? catalogItem.productId : 'gen'}:${nowIso}:${this.store.listStrategies().length}`).digest('hex').slice(0, 10)}`;

    const confirmedOrdersCount = this.store.listOrders().filter(o => o.status === 'confirmed' || o.status === 'fulfilled').length;

    const strategy = {
      strategyId,
      catalogItemId: catalogItem ? catalogItem.catalogItemId : null,
      productId: catalogItem ? catalogItem.productId : null,
      valueProposition: catalogItem ? catalogItem.valueProposition : (input.valueProposition || 'Deterministic local automation utility'),
      targetSegments,
      customerNeeds,
      competitiveAdvantages: [
        'Zero external runtime dependencies; executes locally on Node.js',
        'Verified local tests and SHA-256 artifact integrity',
      ],
      pricingHypotheses: [
        {
          model: input.pricingModel || 'one_time_local_license',
          proposedPrice: createMoney(priceMinor, currency),
          status: 'hypothesis_unvalidated',
        },
      ],
      salesChannels: ['local_draft_proposal', 'opt_in_direct_review'],
      demandValidationPlan: [
        'Present draft value proposition to qualified fixture/opt-in leads',
        'Measure explicit response and acceptance rate before scaling',
      ],
      estimatedCosts: createMoney(baseCostMinor, currency),
      // Strict separation of fact vs assumption vs forecast
      observedData: {
        customerProfilesCount: customers.length,
        segmentsObserved: targetSegments.length,
      },
      verifiedData: {
        verifiedOrdersCount: confirmedOrdersCount,
        verifiedRevenueRecordedAsReal: false,
      },
      assumptions: [
        'Target segment values offline determinism and zero external dependencies',
        'Willingness-to-pay hypothesis requires explicit client acceptance',
      ],
      forecasts: {
        expectedConversionRate: customers.length > 0 ? 0.15 : 0,
        projectedMonthlyOrders: customers.length > 0 ? Math.max(1, Math.round(customers.length * 0.15)) : 0,
        projectedRevenueNote: 'Forecast only — NOT recorded as real revenue',
      },
      successAndStopCriteria: {
        successThresholdOrders: 2,
        stopIfOptOutRateExceeds: 0.3,
      },
      confidence: customers.length > 0 && catalogItem ? 0.65 : 0.35,
      createdAt: nowIso,
    };

    this.store.upsertStrategy(strategy);
    this.store.appendEvent({
      kind: 'sales_strategy_created',
      details: { strategyId, productId: strategy.productId, confidence: strategy.confidence },
    });
    return strategy;
  }
}

module.exports = { SalesStrategyEngine };
