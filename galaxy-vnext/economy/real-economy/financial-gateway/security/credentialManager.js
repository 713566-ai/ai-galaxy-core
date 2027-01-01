'use strict';

const { err } = require('../../../../kernel/errors');

const SENSITIVE_KEYS = [
  'token', 'apitoken', 'apikey', 'secret', 'password', 'privatekey', 'seed', 'mnemonic', 'x-token', 'authorization', 'webhooksecret',
];

function redactSecrets(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const lk = k.toLowerCase();
    if (SENSITIVE_KEYS.some(sk => lk.includes(sk))) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSecrets(v);
    }
  }
  return out;
}

class CredentialManager {
  constructor() {
    this._vault = new Map(); // In-memory only, never serialized to disk/WorldState/WAL
  }

  setCredential(providerId, keyName, value) {
    if (!providerId || !keyName) throw err('validation.invalid', 'providerId and keyName required');
    const lk = String(keyName).toLowerCase();
    if (lk.includes('seed') || lk.includes('mnemonic') || lk.includes('privatekey')) {
      throw err('security.forbidden_secret', 'storing raw seed phrases or private keys is strictly forbidden; use ExternalSignerPort/HSM');
    }
    this._vault.set(`${providerId}:${keyName}`, String(value));
  }

  hasCredential(providerId, keyName) {
    return this._vault.has(`${providerId}:${keyName}`);
  }

  getCredentialForProvider(providerId, keyName, callerType = 'provider_adapter') {
    if (callerType === 'ai_agent' || callerType === 'dev_agent') {
      throw err('auth.forbidden', 'AI agents and DevAgents cannot access raw credentials');
    }
    return this._vault.get(`${providerId}:${keyName}`) || null;
  }
}

module.exports = { CredentialManager, redactSecrets };
