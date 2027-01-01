'use strict';

const { err } = require('../../../../kernel/errors');

class SalesRateLimiter {
  constructor(config) {
    this.config = config;
  }

  assertContactAllowed(lead) {
    if (!lead) throw err('not_found', 'lead not found');
    if (lead.optedOut === true || lead.stage === 'opted_out') {
      throw err('policy.opted_out', `lead ${lead.leadId} opted out of communications`);
    }
    const count = Number(lead.contactCount) || 0;
    if (count >= this.config.maxContactsPerLead) {
      throw err('limit.exceeded', `contact frequency limit (${this.config.maxContactsPerLead}) reached for lead ${lead.leadId}`);
    }
    return true;
  }
}

module.exports = { SalesRateLimiter };
