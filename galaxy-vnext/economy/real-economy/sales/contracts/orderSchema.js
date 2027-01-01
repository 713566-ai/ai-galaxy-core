'use strict';

const { err } = require('../../../../kernel/errors');

const ORDER_STATUSES = Object.freeze([
  'quote',
  'proposed',
  'pending_confirmation',
  'confirmed',
  'fulfillment',
  'fulfilled',
  'cancelled',
  'refunded',
  'disputed',
]);

const ORDER_TRANSITIONS = Object.freeze({
  quote: ['proposed', 'pending_confirmation', 'cancelled'],
  proposed: ['pending_confirmation', 'confirmed', 'cancelled'],
  pending_confirmation: ['confirmed', 'cancelled'],
  confirmed: ['fulfillment', 'cancelled', 'disputed'],
  fulfillment: ['fulfilled', 'disputed', 'cancelled'],
  fulfilled: ['refunded', 'disputed'],
  cancelled: [],
  refunded: [],
  disputed: ['fulfilled', 'refunded', 'cancelled'],
});

function validateOrder(order) {
  if (!order || typeof order !== 'object') throw err('schema.invalid', 'order must be an object');
  for (const f of ['orderId', 'customerId', 'productId', 'proposalId']) {
    if (typeof order[f] !== 'string' || !order[f].trim()) {
      throw err('schema.invalid', `order.${f} is required`);
    }
  }
  if (!ORDER_STATUSES.includes(order.status)) {
    throw err('schema.invalid', `invalid order status: ${order.status}`);
  }
  if (!order.confirmation || typeof order.confirmation !== 'object' || order.confirmation.explicitClientAcceptance !== true) {
    throw err('policy.forbidden', 'order requires explicit client acceptance or verified confirmation event');
  }
  return order;
}

module.exports = {
  ORDER_STATUSES,
  ORDER_TRANSITIONS,
  validateOrder,
};
