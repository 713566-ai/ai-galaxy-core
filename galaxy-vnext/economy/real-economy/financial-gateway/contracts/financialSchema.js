'use strict';

const { err } = require('../../../../kernel/errors');

const ASSET_CLASSES = Object.freeze([
  'SIMULATED_ASSET',
  'BANK_ACCOUNT_ASSET',
  'CRYPTO_ASSET',
  'EXTERNAL_SETTLEMENT',
]);

const GATEWAY_OP_STATUSES = Object.freeze([
  'prepared',
  'submitted',
  'confirmed',
  'failed',
  'reconciled',
  'rejected',
]);

function validateGatewayOperation(op) {
  if (!op || typeof op !== 'object') throw err('schema.invalid', 'gateway operation must be an object');
  for (const f of ['operationId', 'idempotencyKey', 'providerId', 'currency', 'source']) {
    if (typeof op[f] !== 'string' || !op[f].trim()) throw err('schema.invalid', `operation.${f} is required`);
  }
  if (!ASSET_CLASSES.includes(op.assetClass)) throw err('schema.invalid', `invalid assetClass: ${op.assetClass}`);
  if (!GATEWAY_OP_STATUSES.includes(op.status)) throw err('schema.invalid', `invalid status: ${op.status}`);
  if (!Number.isSafeInteger(op.amountMinor) || op.amountMinor < 0) {
    throw err('money.invalid_amount', 'operation.amountMinor must be a non-negative safe integer (no float arithmetic)');
  }
  return op;
}

module.exports = { ASSET_CLASSES, GATEWAY_OP_STATUSES, validateGatewayOperation };
