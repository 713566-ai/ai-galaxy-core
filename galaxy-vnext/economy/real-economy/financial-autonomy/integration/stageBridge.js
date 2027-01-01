'use strict';

class StageBridge {
  constructor({ realEconomy = null, businessBrain = null, productFactory = null, sales = null }) {
    this.realEconomy = realEconomy;
    this.businessBrain = businessBrain;
    this.productFactory = productFactory;
    this.sales = sales;
  }

  collectIntegrationContext(currency = 'USD') {
    const context = {
      stage60: { connected: Boolean(this.realEconomy), summary: null },
      stage61: { connected: Boolean(this.businessBrain), opportunitiesCount: 0 },
      stage62: { connected: Boolean(this.productFactory), readyProducts: [] },
      stage63: { connected: Boolean(this.sales), confirmedOrdersCount: 0, confirmedRevenueMinor: 0 },
    };

    if (this.realEconomy && typeof this.realEconomy.getFinancialSummary === 'function') {
      context.stage60.summary = this.realEconomy.getFinancialSummary();
    }

    if (this.businessBrain && typeof this.businessBrain.rankOpportunities === 'function') {
      try {
        context.stage61.opportunitiesCount = this.businessBrain.rankOpportunities({ limit: 20 }).length;
      } catch (_) {}
    }

    if (this.productFactory && this.productFactory.getProductFactoryStatus) {
      context.stage62.status = this.productFactory.getProductFactoryStatus();
    }

    if (this.sales && typeof this.sales.listOrders === 'function') {
      const orders = this.sales.listOrders();
      // Only confirmed/fulfilled orders count as real order commitments (never quotes/forecasts)
      const confirmed = orders.filter(o => o.status === 'confirmed' || o.status === 'fulfillment' || o.status === 'fulfilled');
      context.stage63.confirmedOrdersCount = confirmed.length;
      context.stage63.confirmedRevenueMinor = confirmed
        .filter(o => !o.amount || o.amount.currency === currency)
        .reduce((acc, o) => acc + (o.amount ? o.amount.amountMinor : 0), 0);
    }

    return context;
  }
}

module.exports = { StageBridge };
