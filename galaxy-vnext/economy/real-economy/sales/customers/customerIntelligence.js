'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { CUSTOMER_SEGMENTS, validateCustomerProfile } = require('../contracts/customerSchema');

function _hashId(prefix, seed) {
  return `${prefix}_${crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 12)}`;
}

class CustomerIntelligence {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  _normalizeSource(src) {
    if (!src || typeof src !== 'object' || !src.adapterId) {
      throw err('validation.unverified', 'source with adapterId is required');
    }
    return {
      adapterId: String(src.adapterId).trim(),
      externalRef: src.externalRef ? String(src.externalRef).trim() : null,
      collectedAt: src.collectedAt || new Date().toISOString(),
      consentStatus: src.consentStatus || 'fixture_consent',
    };
  }

  classifySegment(input) {
    if (input.segment && CUSTOMER_SEGMENTS.includes(input.segment)) return input.segment;
    const text = `${input.role || ''} ${input.description || ''} ${(input.needs || []).join(' ')}`.toLowerCase();
    if (text.includes('automation') || text.includes('workflow')) return 'automation_operator';
    if (text.includes('data') || text.includes('analytics')) return 'data_analyst';
    if (text.includes('team') || text.includes('org')) return 'small_engineering_team';
    if (text.includes('research')) return 'research_group';
    if (text.includes('startup') || text.includes('founder')) return 'startup_builder';
    return 'solo_developer';
  }

  scoreProductFit(customer, catalogItem) {
    const needs = (customer.needs || []).map(n => String(n).toLowerCase());
    const text = `${catalogItem.name || ''} ${catalogItem.description || ''} ${catalogItem.valueProposition || ''} ${catalogItem.productType || ''}`.toLowerCase();
    let matchedNeeds = 0;
    for (const need of needs) {
      const tokens = need.split(/\s+/).filter(w => w.length >= 3);
      if (tokens.some(t => text.includes(t))) matchedNeeds += 1;
    }
    const needRatio = needs.length > 0 ? matchedNeeds / needs.length : 0;
    const fitScore = Math.round(Math.min(1, needRatio * 0.7 + (customer.confidence || 0.5) * 0.3) * 100);
    return {
      fitScore,
      matchedNeeds,
      totalNeeds: needs.length,
      confidence: customer.confidence,
    };
  }

  upsertCustomer(input = {}, options = {}) {
    if (!input || typeof input !== 'object') throw err('schema.invalid', 'customer input required');
    if (typeof input.name !== 'string' || !input.name.trim()) throw err('schema.invalid', 'customer name required');
    if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
      throw err('validation.unverified', 'unverified customer without evidence cannot be registered');
    }

    const source = this._normalizeSource(input.source);
    const normName = input.name.trim().toLowerCase();
    const handle = input.contactHandle ? String(input.contactHandle).trim().toLowerCase() : null;

    // Duplicate detection by customerId, externalRef, contactHandle, or normalized name+source
    const existingList = this.store.listCustomers();
    const duplicate = existingList.find(c =>
      (input.customerId && c.customerId === input.customerId) ||
      (source.externalRef && c.source && c.source.externalRef === source.externalRef) ||
      (handle && c.contactHandle && c.contactHandle.toLowerCase() === handle) ||
      (c.name.trim().toLowerCase() === normName && c.source && c.source.adapterId === source.adapterId)
    );

    const segment = this.classifySegment(input);
    const needs = Array.from(new Set((Array.isArray(input.needs) ? input.needs : []).map(n => String(n).trim()).filter(Boolean)));
    if (needs.length === 0) throw err('schema.invalid', 'customer requires at least one need');

    const qualityWeight = input.evidence.some(e => e.quality === 'externally_verified') ? 0.9
      : input.evidence.some(e => e.quality === 'user_submitted') ? 0.75
      : input.evidence.some(e => e.quality === 'observed_signal') ? 0.65
      : 0.55;
    const confidence = Number.isFinite(Number(input.confidence))
      ? Math.max(0, Math.min(1, Number(input.confidence)))
      : qualityWeight;

    const nowIso = options.nowIso || new Date().toISOString();

    if (duplicate) {
      const mergedNeeds = Array.from(new Set([...duplicate.needs, ...needs]));
      const mergedEvidence = [...duplicate.evidence];
      for (const ev of input.evidence) {
        if (!mergedEvidence.some(x => x.kind === ev.kind && x.ref === ev.ref)) {
          mergedEvidence.push(ev);
        }
      }
      const merged = validateCustomerProfile({
        ...duplicate,
        segment: input.segment ? segment : duplicate.segment,
        needs: mergedNeeds,
        evidence: mergedEvidence.slice(0, 20),
        confidence: Math.max(duplicate.confidence, confidence),
        optedOut: duplicate.optedOut || Boolean(input.optedOut),
        updatedAt: nowIso,
      });
      this.store.upsertCustomer(merged);
      return { customer: merged, mergedDuplicate: true };
    }

    const customerId = input.customerId || _hashId('cust', `${normName}:${source.adapterId}:${source.externalRef || ''}`);
    const profile = validateCustomerProfile({
      customerId,
      name: input.name.trim().slice(0, 120),
      segment,
      needs,
      evidence: input.evidence,
      source,
      contactHandle: input.contactHandle ? String(input.contactHandle).trim() : null,
      confidence,
      optedOut: Boolean(input.optedOut),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertCustomer(profile);
    this.store.appendEvent({
      kind: 'customer_registered',
      details: { customerId: profile.customerId, segment: profile.segment, source: source.adapterId },
    });
    return { customer: profile, mergedDuplicate: false };
  }
}

module.exports = { CustomerIntelligence };
