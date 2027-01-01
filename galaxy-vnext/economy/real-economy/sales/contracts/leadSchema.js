'use strict';

const { err } = require('../../../../kernel/errors');

const LEAD_STAGES = Object.freeze([
  'discovered',
  'qualified',
  'contacted',
  'responded',
  'proposal_sent',
  'negotiation',
  'converted',
  'lost',
  'opted_out',
]);

const LEAD_TRANSITIONS = Object.freeze({
  discovered: ['qualified', 'lost', 'opted_out'],
  qualified: ['contacted', 'proposal_sent', 'lost', 'opted_out'],
  contacted: ['responded', 'proposal_sent', 'lost', 'opted_out'],
  responded: ['proposal_sent', 'negotiation', 'lost', 'opted_out'],
  proposal_sent: ['negotiation', 'converted', 'lost', 'opted_out'],
  negotiation: ['converted', 'lost', 'opted_out'],
  converted: [],
  lost: [],
  opted_out: [],
});

function validateLead(lead) {
  if (!lead || typeof lead !== 'object') throw err('schema.invalid', 'lead must be an object');
  if (typeof lead.leadId !== 'string' || !lead.leadId.trim()) throw err('schema.invalid', 'lead.leadId is required');
  if (typeof lead.customerId !== 'string' || !lead.customerId.trim()) throw err('schema.invalid', 'lead.customerId is required');
  if (!LEAD_STAGES.includes(lead.stage)) throw err('schema.invalid', `invalid lead stage: ${lead.stage}`);
  return lead;
}

module.exports = {
  LEAD_STAGES,
  LEAD_TRANSITIONS,
  validateLead,
};
