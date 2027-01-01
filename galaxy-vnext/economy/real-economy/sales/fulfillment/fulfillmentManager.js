'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class FulfillmentManager {
  constructor({ config, store, productFactory = null, orderManager }) {
    this.config = config;
    this.store = store;
    this.productFactory = productFactory;
    this.orderManager = orderManager;
  }

  createFulfillmentTask(orderId, options = {}) {
    assertSalesOperationAllowed('sales.fulfillment', this.config, options);
    const order = this.store.getOrder(orderId);
    if (!order) throw err('not_found', `order not found: ${orderId}`);
    if (order.status !== 'confirmed' && order.status !== 'fulfillment') {
      throw err('conflict.invalid_state', `order ${orderId} must be confirmed before fulfillment`);
    }

    if (order.fulfillmentId) {
      const existing = this.store.getFulfillment(order.fulfillmentId);
      if (existing) return existing;
    }

    // Verify Stage 6.2 artifacts exist
    let artifactRefs = [];
    let integrityOk = false;
    if (this.productFactory && typeof this.productFactory.getProductArtifacts === 'function') {
      const arts = this.productFactory.getProductArtifacts(order.productId) || [];
      artifactRefs = arts.map(a => ({ artifactId: a.artifactId, path: a.path, hash: a.hash }));
      if (typeof this.productFactory.verifyProductArtifacts === 'function') {
        integrityOk = this.productFactory.verifyProductArtifacts(order.productId).ok === true;
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const fulfillmentId = `ful_${crypto.createHash('sha256').update(`${orderId}:${nowIso}`).digest('hex').slice(0, 12)}`;

    const fulfillment = {
      fulfillmentId,
      orderId: order.orderId,
      productId: order.productId,
      artifactRefs,
      artifactIntegrityVerified: integrityOk,
      attempts: 0,
      maxAttempts: 3,
      status: 'pending',
      verifiedDelivered: false,
      deliveryProof: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertFulfillment(fulfillment);
    order.fulfillmentId = fulfillmentId;
    this.store.upsertOrder(order);
    this.orderManager.transitionOrder(orderId, 'fulfillment', { ...options, reason: 'fulfillment_task_created' });

    this.store.appendEvent({
      kind: 'fulfillment_created',
      details: { fulfillmentId, orderId, artifactCount: artifactRefs.length },
    });
    return fulfillment;
  }

  completeFulfillment(fulfillmentId, proof = {}, options = {}) {
    assertSalesOperationAllowed('sales.fulfillment', this.config, options);
    const ful = this.store.getFulfillment(fulfillmentId);
    if (!ful) throw err('not_found', `fulfillment not found: ${fulfillmentId}`);

    ful.attempts += 1;
    if (ful.attempts > ful.maxAttempts) {
      ful.status = 'failed';
      ful.updatedAt = new Date().toISOString();
      this.store.upsertFulfillment(ful);
      throw err('limit.exceeded', 'max fulfillment verification attempts exceeded');
    }

    if (!proof || proof.delivered !== true || typeof proof.evidenceRef !== 'string' || !proof.evidenceRef.trim()) {
      this.store.upsertFulfillment(ful);
      throw err('policy.forbidden', 'cannot complete fulfillment without verified delivery evidenceRef');
    }

    if (this.productFactory && ful.artifactRefs.length === 0) {
      this.store.upsertFulfillment(ful);
      throw err('conflict.invalid_state', 'cannot complete fulfillment when no product artifacts exist');
    }

    const nowIso = options.nowIso || new Date().toISOString();
    ful.status = 'completed';
    ful.verifiedDelivered = true;
    ful.deliveryProof = {
      evidenceRef: proof.evidenceRef.trim(),
      verifiedAt: nowIso,
      artifactCount: ful.artifactRefs.length,
    };
    ful.updatedAt = nowIso;
    this.store.upsertFulfillment(ful);

    this.orderManager.transitionOrder(ful.orderId, 'fulfilled', { ...options, reason: 'fulfillment_verified' });
    this.store.appendEvent({
      kind: 'fulfillment_completed',
      details: { fulfillmentId, orderId: ful.orderId, evidenceRef: ful.deliveryProof.evidenceRef },
    });
    return ful;
  }
}

module.exports = { FulfillmentManager };
