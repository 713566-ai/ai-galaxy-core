'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { createMoney } = require('../../contracts/moneySchema');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class ProposalGenerator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  generateProposal(leadId, options = {}) {
    assertSalesOperationAllowed('sales.proposal_draft', this.config, options);
    const lead = this.store.getLead(leadId);
    if (!lead) throw err('not_found', `lead not found: ${leadId}`);
    if (lead.optedOut || lead.stage === 'opted_out') {
      throw err('policy.opted_out', `cannot generate proposal for opted-out lead ${leadId}`);
    }

    const customer = this.store.getCustomer(lead.customerId);
    const catalogItem = lead.catalogItemId ? this.store.getCatalogItem(lead.catalogItemId) : null;
    if (!customer || !catalogItem) {
      throw err('conflict.invalid_state', 'lead requires valid customer and catalogItem to generate proposal');
    }

    const currency = options.currency || catalogItem.currency || this.config.defaultCurrency;
    const priceMinor = Number.isInteger(options.priceMinor)
      ? options.priceMinor
      : Math.max(1900, Math.round((catalogItem.estimatedCostMinor || 2500) * 1.5));

    const nowIso = options.nowIso || new Date().toISOString();
    const proposalId = `prop_${crypto.createHash('sha256').update(`${leadId}:${catalogItem.catalogItemId}:${nowIso}:${this.store.listProposals().length}`).digest('hex').slice(0, 12)}`;

    const proposal = {
      proposalId,
      leadId: lead.leadId,
      customerId: customer.customerId,
      catalogItemId: catalogItem.catalogItemId,
      productId: catalogItem.productId,
      title: `Proposal: ${catalogItem.name} for ${customer.name}`,
      addressedNeeds: customer.needs,
      deliverables: [
        `${catalogItem.name} v${catalogItem.version} local package & documentation`,
        'Verified local test report and SHA-256 artifact manifest',
      ],
      offeredPrice: createMoney(priceMinor, currency),
      status: 'draft', // Generating a proposal NEVER implies client acceptance
      clientAccepted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertProposal(proposal);
    this.store.appendEvent({
      kind: 'proposal_drafted',
      details: { proposalId, leadId, productId: catalogItem.productId },
    });
    return proposal;
  }
}

module.exports = { ProposalGenerator };
