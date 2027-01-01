'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { ORDER_STATUSES, ORDER_TRANSITIONS } = require('../contracts/orderSchema');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class OrderManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createOrder(input = {}, options = {}) {
    assertSalesOperationAllowed('sales.order_create', this.config, options);

    const confirmation = input.confirmation;
    if (!confirmation || confirmation.explicitClientAcceptance !== true || !confirmation.source) {
      throw err('policy.forbidden', 'order cannot be created without explicit client acceptance and confirmation source');
    }

    const proposal = this.store.getProposal(input.proposalId);
    if (!proposal) throw err('not_found', `proposal not found: ${input.proposalId}`);

    const idempotencyKey = input.idempotencyKey || options.idempotencyKey || null;
    if (idempotencyKey) {
      const existing = this.store.listOrders().find(o => o.idempotencyKey === idempotencyKey);
      if (existing) return { order: existing, deduplicated: true };
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const orderId = `ord_${crypto.createHash('sha256').update(`${proposal.proposalId}:${idempotencyKey || nowIso}:${this.store.listOrders().length}`).digest('hex').slice(0, 12)}`;

    const order = {
      orderId,
      customerId: proposal.customerId,
      leadId: proposal.leadId,
      productId: proposal.productId,
      catalogItemId: proposal.catalogItemId,
      proposalId: proposal.proposalId,
      amount: proposal.offeredPrice,
      status: 'confirmed',
      confirmation: {
        explicitClientAcceptance: true,
        source: String(confirmation.source),
        confirmedAt: confirmation.confirmedAt || nowIso,
        ref: confirmation.ref || null,
      },
      idempotencyKey,
      fulfillmentId: null,
      history: [{ status: 'confirmed', at: nowIso, reason: `confirmed_via:${confirmation.source}` }],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    proposal.clientAccepted = true;
    proposal.status = 'accepted';
    proposal.updatedAt = nowIso;
    this.store.upsertProposal(proposal);

    this.store.upsertOrder(order);
    this.store.appendEvent({
      kind: 'order_confirmed',
      details: { orderId, proposalId: proposal.proposalId, amountMinor: order.amount.amountMinor, currency: order.amount.currency },
    });

    return { order, deduplicated: false };
  }

  transitionOrder(orderId, toStatus, options = {}) {
    assertSalesOperationAllowed('sales.order_transition', this.config, options);
    const order = this.store.getOrder(orderId);
    if (!order) throw err('not_found', `order not found: ${orderId}`);
    if (!ORDER_STATUSES.includes(toStatus)) throw err('schema.invalid', `invalid order status: ${toStatus}`);

    if (order.status === toStatus) return order;
    const allowed = ORDER_TRANSITIONS[order.status] || [];
    if (!allowed.includes(toStatus)) {
      throw err('conflict.invalid_transition', `cannot transition order from ${order.status} to ${toStatus}`);
    }

    if (toStatus === 'fulfilled') {
      const ful = order.fulfillmentId ? this.store.getFulfillment(order.fulfillmentId) : null;
      if (!ful || ful.verifiedDelivered !== true) {
        throw err('policy.forbidden', 'order cannot be marked fulfilled without verified fulfillment delivery proof');
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    order.status = toStatus;
    order.updatedAt = nowIso;
    order.history.push({ status: toStatus, at: nowIso, reason: options.reason || toStatus });
    this.store.upsertOrder(order);
    this.store.appendEvent({
      kind: 'order_transitioned',
      details: { orderId, toStatus },
    });
    return order;
  }
}

module.exports = { OrderManager };
