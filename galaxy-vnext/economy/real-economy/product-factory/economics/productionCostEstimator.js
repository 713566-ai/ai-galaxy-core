'use strict';

const { createMoney } = require('../../contracts/moneySchema');

class ProductionCostEstimator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  estimate(productId, options = {}) {
    const product = this.store.getProduct(productId);
    const spec = this.store.getSpecification(productId);
    const tasks = this.store.listTasks(productId);
    const builds = this.store.listBuilds(productId);
    const currency = options.currency || this.config.defaultCurrency || 'USD';

    // Labor & compute estimates in integer minor units (cents)
    const taskEffortMinor = tasks.length > 0
      ? tasks.reduce((acc, t) => acc + ((t.estimatedComplexity || 2) * 500), 0)
      : 2500;
    const computeUnits = builds.length > 0 ? builds.length : 1;
    const computeMinor = computeUnits * 150;
    const aiModelMinor = Number.isInteger(options.aiModelCostMinor) ? options.aiModelCostMinor : 300;
    const infraMinor = 0; // Local Termux/Node.js requires no cloud servers by default
    const maintenanceEstimateMinor = Math.round(taskEffortMinor * 0.2);

    // Actual costs recorded only from verified build execution attempts
    const actualComputeMinor = builds.reduce((acc, b) => acc + (b.actualComputeCostMinor || 0), 0);

    const estimatedTotalMinor = taskEffortMinor + computeMinor + aiModelMinor + infraMinor + maintenanceEstimateMinor;
    const unknownItems = [];
    if (!spec || !spec.dependencies || spec.dependencies.length > 0) {
      unknownItems.push('third_party_dependency_licensing_or_hosting_costs');
    }
    if (!options.knownAiModelPricing) {
      unknownItems.push('external_llm_api_billing_depends_on_provider');
    }

    return {
      productId: product ? product.productId : productId,
      currency,
      actualCost: createMoney(actualComputeMinor, currency),
      estimatedCost: createMoney(estimatedTotalMinor, currency),
      breakdown: {
        agentLaborEstimated: createMoney(taskEffortMinor, currency),
        computeEstimated: createMoney(computeMinor, currency),
        aiModelsEstimated: createMoney(aiModelMinor, currency),
        infrastructureEstimated: createMoney(infraMinor, currency),
        maintenanceEstimated: createMoney(maintenanceEstimateMinor, currency),
      },
      unknownCost: {
        hasUnknowns: unknownItems.length > 0,
        items: unknownItems,
      },
      realMoneySpent: false,
      ledgerEntriesCreated: 0,
    };
  }
}

module.exports = { ProductionCostEstimator };
