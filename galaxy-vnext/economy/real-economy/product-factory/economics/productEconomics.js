'use strict';

const { ProductionCostEstimator } = require('./productionCostEstimator');

class ProductEconomics {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
    this.estimator = new ProductionCostEstimator({ config, store });
  }

  estimateProductionCost(productId, options = {}) {
    return this.estimator.estimate(productId, options);
  }
}

module.exports = { ProductEconomics };
