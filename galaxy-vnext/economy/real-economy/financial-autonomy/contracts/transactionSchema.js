'use strict';

const { err } = require('../../../../kernel/errors');

const TX_STATUSES = Object.freeze([
  'proposed',
  'authorized',
  'prepared',
  'submitted',
  'confirmed',
  'failed',
  'disputed',
  'cancelled',
]);

const TX_TRANSITIONS = Object.freeze({
  proposed: ['authorized', 'cancelled', 'failed'],
  authorized: ['prepared', 'cancelled', 'failed'],
  prepared: ['submitted', 'cancelled', 'failed'],
  submitted: ['confirmed', 'failed', 'disputed'],
  confirmed: ['disputed'],
  failed: [],
  disputed: ['confirmed', 'failed', 'cancelled'],
  cancelled: [],
});

function validateExecutionTx(tx) {
  if (!tx || typeof tx !== 'object') throw err('schema.invalid', 'transaction must be an object');
  for (const f of ['txId', 'idempotencyKey', 'currency', 'operationType']) {
    if (typeof tx[f] !== 'string' || !tx[f].trim()) throw err('schema.invalid', `tx.${f} is required`);
  }
  if (!Number.isSafeInteger(tx.amountMinor) || tx.amountMinor <= 0) {
    throw err('money.invalid_amount', 'tx.amountMinor must be a positive safe integer');
  }
  if (!TX_STATUSES.includes(tx.status)) throw err('schema.invalid', `invalid tx status: ${tx.status}`);
  return tx;
}

module.exports = {
  TX_STATUSES,
  TX_TRANSITIONS,
  validateExecutionTx,
};
