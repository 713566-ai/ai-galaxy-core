'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class EconomicOrganizationManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  initializeOrganization(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'organization.init', options);
    const existing = this.store.getOrganization();
    if (existing && !options.update) return existing;

    const nowIso = options.nowIso || new Date().toISOString();
    const orgId = (existing && existing.organizationId) || input.organizationId ||
      `econ_org_${crypto.createHash('sha256').update(`${input.name || 'Galaxy'}:${nowIso}`).digest('hex').slice(0, 10)}`;

    const org = {
      organizationId: orgId,
      name: String(input.name || (existing && existing.name) || 'Galaxy Autonomous Economic Organization'),
      mission: String(input.mission || (existing && existing.mission) || 'Self-sustaining local digital economy within verified financial bounds'),
      currency: input.currency || (existing && existing.currency) || this.config.defaultCurrency,
      businessLines: Array.isArray(input.businessLines) ? [...input.businessLines] : (existing ? existing.businessLines : []),
      registeredAgentIds: Array.isArray(input.registeredAgentIds)
        ? [...input.registeredAgentIds]
        : (existing ? existing.registeredAgentIds : []),
      status: 'active',
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso,
    };

    this.store.saveOrganization(org);
    this.store.appendAuditEvent({ kind: 'economic_organization_initialized', details: { organizationId: orgId } });
    return org;
  }

  addBusinessLine(lineInput = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'organization.add_business_line', options);
    const org = this.store.getOrganization() || this.initializeOrganization({}, options);
    if (!lineInput.name || typeof lineInput.name !== 'string') {
      throw err('validation.invalid', 'business line name is required');
    }
    if (!lineInput.opportunityId && !lineInput.evidenceRef) {
      throw err('validation.unverified', 'new business line requires confirmed opportunityId or evidenceRef');
    }
    const lineId = lineInput.lineId || `bline_${crypto.createHash('sha256').update(lineInput.name).digest('hex').slice(0, 8)}`;
    if (!org.businessLines.some(l => l.lineId === lineId)) {
      org.businessLines.push({
        lineId,
        name: lineInput.name.trim(),
        opportunityId: lineInput.opportunityId || null,
        evidenceRef: lineInput.evidenceRef || null,
        status: 'active',
        createdAt: options.nowIso || new Date().toISOString(),
      });
      org.updatedAt = options.nowIso || new Date().toISOString();
      this.store.saveOrganization(org);
      this.store.appendAuditEvent({ kind: 'business_line_added', details: { lineId, name: lineInput.name } });
    }
    return org;
  }

  getOrganization() {
    return this.store.getOrganization();
  }
}

module.exports = { EconomicOrganizationManager };
