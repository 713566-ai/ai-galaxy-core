'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');
const { MessageTemplateEngine } = require('./messageTemplateEngine');

class CommunicationPlanner {
  constructor({ config, store, rateLimiter, channelAdapters = {} }) {
    this.config = config;
    this.store = store;
    this.rateLimiter = rateLimiter;
    this.templates = new MessageTemplateEngine();
    this.adapters = new Map();
    for (const [id, ad] of Object.entries(channelAdapters)) {
      if (ad) this.adapters.set(id, ad);
    }
  }

  draftCommunication(leadId, options = {}) {
    assertSalesOperationAllowed('sales.communication_draft', this.config, options);
    const lead = this.store.getLead(leadId);
    if (!lead) throw err('not_found', `lead not found: ${leadId}`);
    this.rateLimiter.assertContactAllowed(lead);

    const customer = this.store.getCustomer(lead.customerId);
    const catalogItem = lead.catalogItemId ? this.store.getCatalogItem(lead.catalogItemId) : null;
    if (!customer || !catalogItem) {
      throw err('conflict.invalid_state', 'lead requires customer and catalogItem to draft communication');
    }

    const rendered = options.subject && options.body
      ? { subject: String(options.subject), body: String(options.body) }
      : this.templates.renderIntroDraft({ customer, catalogItem, valueProposition: options.valueProposition });

    const nowIso = options.nowIso || new Date().toISOString();
    const communicationId = `comm_${crypto.createHash('sha256').update(`${leadId}:${rendered.subject}:${nowIso}:${this.store.listCommunications().length}`).digest('hex').slice(0, 12)}`;

    const comm = {
      communicationId,
      leadId: lead.leadId,
      customerId: customer.customerId,
      channel: options.channel || 'draft_review',
      subject: rendered.subject,
      body: rendered.body,
      mode: 'DRAFT_ONLY',
      status: 'draft', // Drafting does NOT send or mark lead as contacted
      delivered: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.store.upsertCommunication(comm);
    this.store.appendEvent({
      kind: 'communication_drafted',
      details: { communicationId, leadId, status: 'draft' },
    });
    return comm;
  }

  async sendCommunication(communicationId, options = {}) {
    // Strictly enforces DRAFT_ONLY, ownerConfirmed, allowlist, emergencyStopExternal
    assertSalesOperationAllowed('sales.communication_send', this.config, options);

    const comm = this.store.getCommunication(communicationId);
    if (!comm) throw err('not_found', `communication not found: ${communicationId}`);

    const lead = this.store.getLead(comm.leadId);
    this.rateLimiter.assertContactAllowed(lead);

    const adapter = this.adapters.get(options.adapterId);
    if (!adapter || typeof adapter.send !== 'function') {
      return { ok: false, reason: 'adapter_unavailable', communication: comm };
    }

    const sendRes = await adapter.send(comm, { ownerConfirmed: true });
    if (!sendRes || sendRes.delivered !== true) {
      comm.status = 'failed';
      comm.updatedAt = new Date().toISOString();
      this.store.upsertCommunication(comm);
      return { ok: false, reason: (sendRes && sendRes.reason) || 'delivery_failed', communication: comm };
    }

    comm.status = 'sent';
    comm.delivered = true;
    comm.deliveryReceipt = sendRes.receiptId || `rcpt_${communicationId}`;
    comm.updatedAt = new Date().toISOString();
    this.store.upsertCommunication(comm);

    return { ok: true, communication: comm, deliveryConfirmation: { delivered: true, receiptId: comm.deliveryReceipt } };
  }
}

module.exports = { CommunicationPlanner };
