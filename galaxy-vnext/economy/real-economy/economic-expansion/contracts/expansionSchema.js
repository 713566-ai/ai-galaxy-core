'use strict';

const { err } = require('../../../../kernel/errors');

const OPPORTUNITY_STATUSES = Object.freeze([
  'discovered',
  'evaluated',
  'approved',
  'funded',
  'rejected',
  'exhausted',
]);

const EXPANSION_VENTURE_STAGES = Object.freeze([
  'PROPOSED',
  'EVALUATED',
  'APPROVED',
  'FUNDED',
  'ESTABLISHED',
  'OPERATING',
  'EXPANDING',
  'SUSPENDED',
  'CLOSED',
]);

const EXPANSION_TRANSITIONS = Object.freeze({
  PROPOSED: ['EVALUATED', 'SUSPENDED', 'CLOSED'],
  EVALUATED: ['APPROVED', 'SUSPENDED', 'CLOSED'],
  APPROVED: ['FUNDED', 'SUSPENDED', 'CLOSED'],
  FUNDED: ['ESTABLISHED', 'SUSPENDED', 'CLOSED'],
  ESTABLISHED: ['OPERATING', 'SUSPENDED', 'CLOSED'],
  OPERATING: ['EXPANDING', 'SUSPENDED', 'CLOSED'],
  EXPANDING: ['OPERATING', 'SUSPENDED', 'CLOSED'],
  SUSPENDED: ['EVALUATED', 'OPERATING', 'CLOSED'],
  CLOSED: [],
});

const EXPANSION_CYCLE_PHASES = Object.freeze([
  'OBSERVE',
  'DISCOVER',
  'EVALUATE',
  'PRIORITIZE',
  'APPROVE',
  'ALLOCATE',
  'ESTABLISH',
  'MONITOR',
  'LEARN',
  'OPTIMIZE',
]);

function validateOpportunity(opp) {
  if (!opp || typeof opp !== 'object') throw err('schema.invalid', 'opportunity must be an object');
  for (const f of ['opportunityId', 'type', 'source', 'rationale']) {
    if (typeof opp[f] !== 'string' || !opp[f].trim()) {
      throw err('schema.invalid', `opportunity.${f} is required`);
    }
  }
  if (!OPPORTUNITY_STATUSES.includes(opp.status)) {
    throw err('schema.invalid', `invalid opportunity status: ${opp.status}`);
  }
  if (typeof opp.riskScore !== 'number' || !Number.isFinite(opp.riskScore) || opp.riskScore < 0 || opp.riskScore > 1) {
    throw err('schema.invalid', 'opportunity.riskScore must be in [0, 1]');
  }
  if (typeof opp.confidence !== 'number' || !Number.isFinite(opp.confidence) || opp.confidence < 0 || opp.confidence > 1) {
    throw err('schema.invalid', 'opportunity.confidence must be in [0, 1]');
  }
  return opp;
}

function validateExpandedVenture(v) {
  if (!v || typeof v !== 'object') throw err('schema.invalid', 'expanded venture must be an object');
  for (const f of ['ventureId', 'opportunityId', 'name', 'specialization']) {
    if (typeof v[f] !== 'string' || !v[f].trim()) {
      throw err('schema.invalid', `venture.${f} is required`);
    }
  }
  if (!EXPANSION_VENTURE_STAGES.includes(v.stage)) {
    throw err('schema.invalid', `invalid venture stage: ${v.stage}`);
  }
  return v;
}

module.exports = {
  OPPORTUNITY_STATUSES,
  EXPANSION_VENTURE_STAGES,
  EXPANSION_TRANSITIONS,
  EXPANSION_CYCLE_PHASES,
  validateOpportunity,
  validateExpandedVenture,
};
