'use strict';

const { err } = require('../../../../kernel/errors');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

function createFixtureDiscoveryAdapter(fixtures = []) {
  return {
    id: 'fixture_discovery',
    isExternal: false,
    discoverSignals(query = {}) {
      const limit = Number.isFinite(Number(query.limit)) ? Math.max(1, Number(query.limit)) : fixtures.length;
      return fixtures
        .filter(f => !query.segment || f.segment === query.segment)
        .slice(0, limit);
    },
  };
}

class SalesDiscoveryService {
  constructor({ config, store, customerIntelligence, adapters = {} }) {
    this.config = config;
    this.store = store;
    this.customerIntelligence = customerIntelligence;
    this.adapters = new Map();
    for (const [id, ad] of Object.entries(adapters)) {
      if (ad) this.adapters.set(id, ad);
    }
  }

  registerAdapter(adapter) {
    if (!adapter || typeof adapter.id !== 'string' || typeof adapter.discoverSignals !== 'function') {
      throw err('validation.invalid', 'discovery adapter requires id and discoverSignals()');
    }
    this.adapters.set(adapter.id, adapter);
    return adapter.id;
  }

  discoverDemand(query = {}, options = {}) {
    assertSalesOperationAllowed('sales.discover_local', this.config, options);
    const adapterId = String(options.adapterId || 'fixture_discovery');
    if (!this.config.allowedDiscoveryAdapters.includes(adapterId)) {
      throw err('policy.forbidden', `discovery adapter ${adapterId} is not in allowedDiscoveryAdapters`);
    }
    const adapter = this.adapters.get(adapterId);
    if (!adapter) {
      return { ok: false, reason: 'adapter_unavailable', discoveredCount: 0, customers: [] };
    }
    if (adapter.isExternal && this.config.externalDiscoveryEnabled !== true) {
      throw err('policy.forbidden', 'external discovery adapters are disabled by default');
    }

    const signals = adapter.discoverSignals(query) || [];
    const registered = [];
    for (const sig of signals) {
      if (sig.optedOut === true || sig.consentGiven === false) continue;
      const res = this.customerIntelligence.upsertCustomer({
        name: sig.name,
        segment: sig.segment,
        needs: sig.needs,
        contactHandle: sig.contactHandle,
        confidence: sig.confidence,
        source: {
          adapterId,
          externalRef: sig.externalRef || sig.id || null,
          consentStatus: sig.consentStatus || 'fixture_consent',
        },
        evidence: Array.isArray(sig.evidence) && sig.evidence.length > 0
          ? sig.evidence
          : [{ kind: 'market_signal', quality: 'fixture', ref: sig.id || sig.name }],
      }, options);
      registered.push(res.customer);
    }

    return {
      ok: true,
      adapterId,
      discoveredCount: registered.length,
      customers: registered,
    };
  }
}

module.exports = {
  createFixtureDiscoveryAdapter,
  SalesDiscoveryService,
};
