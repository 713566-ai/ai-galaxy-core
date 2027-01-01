'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class DeveloperPlatform {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  registerClient(input = {}) {
    if (!input.name || !Array.isArray(input.scopes) || input.scopes.length === 0) {
      throw err('validation.invalid', 'client name and scopes[] are required');
    }
    const clientId = `devc_${crypto.createHash('sha256').update(`${input.name}:${this.store.listDeveloperClients().length}`).digest('hex').slice(0, 10)}`;
    const rawApiKey = `gxp_${crypto.randomBytes(12).toString('hex')}`;
    const apiKeyHash = crypto.createHash('sha256').update(rawApiKey).digest('hex');

    const client = {
      clientId,
      name: String(input.name),
      apiVersion: this.config.apiVersion,
      scopes: [...input.scopes],
      apiKeyHash, // Never store plaintext API key in storage/WorldState
      webhookUrl: input.webhookUrl || null,
      usageCount: 0,
      usageLimit: Math.max(1, Number(input.usageLimit) || 1000),
      status: 'active',
      createdAt: new Date().toISOString(),
    };

    this.store.upsertDeveloperClient(client);
    // Return raw key once on creation; never persisted
    return { client, oneTimeApiKey: rawApiKey };
  }

  authorizeApiCall(clientId, providedApiKey, requiredScope) {
    const client = this.store.getDeveloperClient(clientId);
    if (!client || client.status !== 'active') throw err('auth.forbidden', 'invalid or inactive developer client');
    const hash = crypto.createHash('sha256').update(String(providedApiKey || '')).digest('hex');
    if (hash !== client.apiKeyHash) throw err('auth.forbidden', 'invalid API key');
    if (!client.scopes.includes(requiredScope)) throw err('auth.forbidden', `missing required scope: ${requiredScope}`);
    if (client.usageCount >= client.usageLimit) throw err('limit.exceeded', 'developer API usage limit reached');

    client.usageCount += 1;
    this.store.upsertDeveloperClient(client);
    return { authorized: true, clientId, scope: requiredScope, apiVersion: client.apiVersion };
  }
}

module.exports = { DeveloperPlatform };
