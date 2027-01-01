'use strict';

const { err } = require('../../../../kernel/errors');

class ProviderRegistry {
  constructor() {
    this._providers = new Map();
  }

  register(provider) {
    if (!provider || typeof provider.providerId !== 'string' || !provider.providerId.trim()) {
      throw err('validation.invalid', 'provider.providerId is required');
    }
    this._providers.set(provider.providerId, provider);
    return provider.providerId;
  }

  get(providerId) {
    return this._providers.get(providerId) || null;
  }

  list() {
    return Array.from(this._providers.values()).map(p => ({
      providerId: p.providerId,
      kind: p.kind || 'unknown',
      mode: p.mode || 'read_only',
      assetClass: p.assetClass || 'EXTERNAL_SETTLEMENT',
      registrationRequired: Boolean(p.registrationRequired),
      docsUrl: p.docsUrl || null,
    }));
  }
}

module.exports = { ProviderRegistry };
