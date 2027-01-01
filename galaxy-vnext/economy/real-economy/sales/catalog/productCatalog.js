'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { CATALOG_STATUSES } = require('../contracts/catalogSchema');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class ProductCatalog {
  constructor({ config, store, productFactory = null }) {
    this.config = config;
    this.store = store;
    this.productFactory = productFactory;
  }

  registerFromProductFactory(productId, options = {}) {
    assertSalesOperationAllowed('sales.catalog_sync', this.config, options);
    if (!this.productFactory || typeof this.productFactory.getProduct !== 'function') {
      return { ok: false, reason: 'adapter_unavailable' };
    }

    const product = this.productFactory.getProduct(productId);
    if (!product) throw err('not_found', `product not found in Product Factory: ${productId}`);

    if (product.status !== 'ready_for_release') {
      throw err('conflict.invalid_state', `product ${productId} cannot enter sales catalog until status is ready_for_release (got ${product.status})`);
    }

    const artifacts = typeof this.productFactory.getProductArtifacts === 'function'
      ? this.productFactory.getProductArtifacts(productId)
      : [];
    const costEst = typeof this.productFactory.estimateProductionCost === 'function'
      ? this.productFactory.estimateProductionCost(productId)
      : null;

    const nowIso = options.nowIso || new Date().toISOString();
    const catalogItemId = `cat_${crypto.createHash('sha256').update(productId).digest('hex').slice(0, 12)}`;

    // Explicitly preserve status='ready_for_release' (NOT 'published')
    const item = {
      catalogItemId,
      productId: product.productId,
      name: product.name,
      description: product.description,
      valueProposition: product.valueProposition,
      productType: product.productType,
      targetAudience: product.targetAudience,
      version: product.version || '0.1.0',
      status: 'ready_for_release',
      isPublished: false,
      artifactCount: artifacts.length,
      estimatedCostMinor: costEst && costEst.estimatedCost ? costEst.estimatedCost.amountMinor : 0,
      currency: (costEst && costEst.currency) || this.config.defaultCurrency,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertCatalogItem(item);
    this.store.appendEvent({
      kind: 'catalog_item_registered',
      details: { catalogItemId, productId, status: item.status },
    });
    return { ok: true, item };
  }

  publishCatalogItem(catalogItemId, options = {}) {
    assertSalesOperationAllowed('sales.publish_external', this.config, { ...options, publishExternal: true });
  }

  listAvailableForProposal() {
    return this.store.listCatalog().filter(i => i.status === 'ready_for_release' || i.status === 'published');
  }
}

module.exports = { ProductCatalog, CATALOG_STATUSES };
