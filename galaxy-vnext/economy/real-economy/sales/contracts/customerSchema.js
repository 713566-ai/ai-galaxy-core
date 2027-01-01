'use strict';

const { err } = require('../../../../kernel/errors');

const CUSTOMER_SEGMENTS = Object.freeze([
  'solo_developer',
  'small_engineering_team',
  'automation_operator',
  'data_analyst',
  'startup_builder',
  'research_group',
]);

const EVIDENCE_QUALITY_LEVELS = Object.freeze([
  'fixture',
  'observed_signal',
  'user_submitted',
  'externally_verified',
]);

function validateCustomerProfile(cust) {
  if (!cust || typeof cust !== 'object') throw err('schema.invalid', 'customer must be an object');
  if (typeof cust.customerId !== 'string' || !cust.customerId.trim()) {
    throw err('schema.invalid', 'customer.customerId is required');
  }
  if (typeof cust.name !== 'string' || !cust.name.trim()) {
    throw err('schema.invalid', 'customer.name is required');
  }
  if (!CUSTOMER_SEGMENTS.includes(cust.segment)) {
    throw err('schema.invalid', `invalid customer segment: ${cust.segment}`);
  }
  if (!Array.isArray(cust.needs) || cust.needs.length === 0) {
    throw err('schema.invalid', 'customer.needs must be a non-empty array');
  }
  if (!cust.source || typeof cust.source !== 'object' || typeof cust.source.adapterId !== 'string' || !cust.source.adapterId.trim()) {
    throw err('validation.unverified', 'customer.source with adapterId is required (no fabricated profiles)');
  }
  if (!Array.isArray(cust.evidence) || cust.evidence.length === 0) {
    throw err('validation.unverified', 'customer.evidence must contain at least one verified/observed provenance record');
  }
  for (const ev of cust.evidence) {
    if (!ev || typeof ev !== 'object' || typeof ev.kind !== 'string' || !EVIDENCE_QUALITY_LEVELS.includes(ev.quality)) {
      throw err('validation.unverified', 'each customer.evidence entry must include kind and valid quality');
    }
  }
  if (typeof cust.confidence !== 'number' || !Number.isFinite(cust.confidence) || cust.confidence < 0 || cust.confidence > 1) {
    throw err('schema.invalid', 'customer.confidence must be a number in [0, 1]');
  }
  return cust;
}

module.exports = {
  CUSTOMER_SEGMENTS,
  EVIDENCE_QUALITY_LEVELS,
  validateCustomerProfile,
};
