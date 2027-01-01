'use strict';

const { err } = require('../../../../kernel/errors');
const { RequirementsAnalyzer } = require('./requirementsAnalyzer');

class ProductSpecGenerator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
    this.analyzer = new RequirementsAnalyzer();
  }

  createSpecification(productId, input = {}, options = {}) {
    const product = this.store.getProduct(productId);
    if (!product) throw err('not_found', `product not found: ${productId}`);
    if (product.status === 'rejected' || product.status === 'archived') {
      throw err('conflict.invalid_state', `cannot specify product in status ${product.status}`);
    }

    const reqs = this.analyzer.analyze(product, input);
    const nowIso = options.nowIso || new Date().toISOString();

    const spec = {
      productId: product.productId,
      businessProjectId: product.businessProjectId || null,
      sourceOpportunityId: product.sourceOpportunityId || null,
      name: product.name,
      description: product.description,
      targetAudience: product.targetAudience,
      customerProblem: product.customerProblem || 'Need reliable local automation utility',
      valueProposition: product.valueProposition,
      productType: product.productType,
      functionalRequirements: reqs.functionalRequirements,
      nonFunctionalRequirements: reqs.nonFunctionalRequirements,
      architecture: input.architecture || null,
      technologyStack: Array.isArray(input.technologyStack) && input.technologyStack.length > 0
        ? input.technologyStack
        : ['Node.js CommonJS', 'Standard Library (fs/path/crypto/assert)'],
      dependencies: Array.isArray(input.dependencies) ? input.dependencies : [],
      securityRequirements: reqs.securityRequirements,
      acceptanceCriteria: reqs.acceptanceCriteria,
      productionEstimate: input.productionEstimate || {
        estimatedHours: 4,
        targetPlatform: 'linux/arm64-termux-node',
      },
      version: product.version || '0.1.0',
      status: 'specified',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertSpecification(spec);
    product.status = 'specified';
    product.updatedAt = nowIso;
    this.store.upsertProduct(product);
    this.store.appendHistory({
      productId,
      kind: 'specification_created',
      details: { functionalCount: spec.functionalRequirements.length, acceptanceCount: spec.acceptanceCriteria.length },
    });

    return spec;
  }

  getSpecification(productId) {
    return this.store.getSpecification(productId);
  }
}

module.exports = { ProductSpecGenerator };
