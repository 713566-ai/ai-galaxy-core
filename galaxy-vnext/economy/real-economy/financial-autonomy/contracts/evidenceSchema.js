'use strict';

const { err } = require('../../../../kernel/errors');

const FINANCIAL_EVIDENCE_CLASSIFICATIONS = Object.freeze([
  'forecast',
  'local_record',
  'manually_recorded',
  'provider_event',
  'externally_verified',
  'reconciled',
]);

function validateFinancialEvidence(ev) {
  if (!ev || typeof ev !== 'object') throw err('schema.invalid', 'financial evidence must be an object');
  for (const f of ['evidenceId', 'source', 'currency']) {
    if (typeof ev[f] !== 'string' || !ev[f].trim()) throw err('schema.invalid', `evidence.${f} is required`);
  }
  if (!FINANCIAL_EVIDENCE_CLASSIFICATIONS.includes(ev.classification)) {
    throw err('schema.invalid', `invalid evidence classification: ${ev.classification}`);
  }
  if (!Number.isSafeInteger(ev.amountMinor) || ev.amountMinor < 0) {
    throw err('money.invalid_amount', 'evidence.amountMinor must be a non-negative safe integer');
  }
  return ev;
}

module.exports = {
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
  validateFinancialEvidence,
};
