'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { LEAD_STAGES, LEAD_TRANSITIONS } = require('../contracts/leadSchema');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class LeadPipeline {
  constructor({ config, store, customerIntelligence, rateLimiter }) {
    this.config = config;
    this.store = store;
    this.customerIntelligence = customerIntelligence;
    this.rateLimiter = rateLimiter;
  }

  createOrQualifyLead(customerId, catalogItemId, options = {}) {
    assertSalesOperationAllowed('sales.lead_manage', this.config, options);
    const customer = this.store.getCustomer(customerId);
    if (!customer) throw err('not_found', `customer not found: ${customerId}`);
    if (customer.optedOut) throw err('policy.opted_out', `customer ${customerId} opted out`);

    const catalogItem = catalogItemId ? this.store.getCatalogItem(catalogItemId) : null;
    if (catalogItemId && !catalogItem) throw err('not_found', `catalog item not found: ${catalogItemId}`);

    const idempotencyKey = options.idempotencyKey ? String(options.idempotencyKey) : null;
    if (idempotencyKey) {
      const dup = this.store.listLeads().find(l => l.idempotencyKey === idempotencyKey);
      if (dup) return { lead: dup, deduplicated: true };
    }

    const fit = catalogItem ? this.customerIntelligence.scoreProductFit(customer, catalogItem) : { fitScore: 50 };
    const qualified = fit.fitScore >= 40 && customer.confidence >= 0.45;
    const stage = qualified ? 'qualified' : 'discovered';
    const conversionProb = Math.round(Math.min(0.85, (fit.fitScore / 100) * 0.6 + customer.confidence * 0.25) * 100) / 100;
    const nowIso = options.nowIso || new Date().toISOString();
    const leadId = `lead_${crypto.createHash('sha256').update(`${customerId}:${catalogItemId || 'any'}:${idempotencyKey || nowIso}`).digest('hex').slice(0, 12)}`;

    const lead = {
      leadId,
      customerId,
      catalogItemId: catalogItemId || null,
      productId: catalogItem ? catalogItem.productId : null,
      stage,
      fitScore: fit.fitScore,
      conversionProbability: conversionProb,
      contactCount: 0,
      optedOut: false,
      lossReason: null,
      idempotencyKey,
      history: [{ stage, at: nowIso, reason: qualified ? 'qualified_by_fit_and_evidence' : 'needs_more_evidence' }],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertLead(lead);
    this.store.appendEvent({
      kind: 'lead_created',
      details: { leadId, stage, fitScore: fit.fitScore },
    });
    return { lead, deduplicated: false };
  }

  transitionLead(leadId, toStage, options = {}) {
    assertSalesOperationAllowed('sales.lead_manage', this.config, options);
    const lead = this.store.getLead(leadId);
    if (!lead) throw err('not_found', `lead not found: ${leadId}`);
    if (!LEAD_STAGES.includes(toStage)) throw err('schema.invalid', `invalid lead stage: ${toStage}`);

    if (lead.stage === toStage) return lead;

    const allowed = LEAD_TRANSITIONS[lead.stage] || [];
    if (!allowed.includes(toStage)) {
      throw err('conflict.invalid_transition', `cannot transition lead from ${lead.stage} to ${toStage}`);
    }

    if (toStage === 'contacted') {
      this.rateLimiter.assertContactAllowed(lead);
      if (!options.deliveryConfirmation || options.deliveryConfirmation.delivered !== true) {
        throw err('policy.forbidden', 'cannot mark lead as contacted without confirmed adapter delivery receipt');
      }
      lead.contactCount = (lead.contactCount || 0) + 1;
    }

    if (toStage === 'opted_out') {
      lead.optedOut = true;
      const cust = this.store.getCustomer(lead.customerId);
      if (cust) {
        cust.optedOut = true;
        this.store.upsertCustomer(cust);
      }
    }

    if (toStage === 'lost') {
      lead.lossReason = options.lossReason || 'unspecified_reason';
    }

    const nowIso = options.nowIso || new Date().toISOString();
    lead.stage = toStage;
    lead.updatedAt = nowIso;
    lead.history.push({ stage: toStage, at: nowIso, reason: options.reason || toStage });
    this.store.upsertLead(lead);

    this.store.appendEvent({
      kind: 'lead_transitioned',
      details: { leadId, toStage, optedOut: lead.optedOut },
    });
    return lead;
  }
}

module.exports = { LeadPipeline };
