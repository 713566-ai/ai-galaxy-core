'use strict';

const { err } = require('../../../../kernel/errors');

const ACCOUNT_BUCKET_TYPES = Object.freeze([
  'available',
  'reserved',
  'committed',
  'pending',
  'settled',
  'disputed',
]);

function validateTreasuryAccount(acc) {
  if (!acc || typeof acc !== 'object') throw err('schema.invalid', 'treasury account must be an object');
  if (typeof acc.accountId !== 'string' || !acc.accountId.trim()) throw err('schema.invalid', 'account.accountId is required');
  if (typeof acc.currency !== 'string' || !/^[A-Z]{3}$/.test(acc.currency)) throw err('money.invalid_currency', 'account.currency must be 3-letter ISO');
  for (const b of ACCOUNT_BUCKET_TYPES) {
    if (!Number.isSafeInteger(acc.buckets[b]) || acc.buckets[b] < 0) {
      throw err('money.invalid_amount', `account.buckets.${b} must be a non-negative safe integer`);
    }
  }
  return acc;
}

module.exports = { ACCOUNT_BUCKET_TYPES, validateTreasuryAccount };
