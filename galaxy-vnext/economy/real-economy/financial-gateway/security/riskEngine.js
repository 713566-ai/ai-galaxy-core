'use strict';

const { err } = require('../../../../kernel/errors');

class GatewayRiskEngine {
  constructor(config) {
    this.config = config;
    this._providerFailures = new Map();
    this._circuitOpenUntil = new Map();
    this._seenWebhooks = new Map();
    this._rateWindow = new Map();
  }

  checkRateLimit(providerId, nowMs = Date.now()) {
    const bucket = this._rateWindow.get(providerId) || [];
    const fresh = bucket.filter(t => (nowMs - t) < 60000);
    if (fresh.length >= this.config.rateLimitPerMinute) {
      throw err('limit.rate_exceeded', `rate limit exceeded for provider ${providerId}`);
    }
    fresh.push(nowMs);
    this._rateWindow.set(providerId, fresh);
  }

  assertCircuitClosed(providerId, nowMs = Date.now()) {
    const openUntil = this._circuitOpenUntil.get(providerId) || 0;
    if (openUntil > nowMs) {
      throw err('network.circuit_open', `circuit breaker open for provider ${providerId}`);
    }
  }

  recordProviderSuccess(providerId) {
    this._providerFailures.set(providerId, 0);
    this._circuitOpenUntil.delete(providerId);
  }

  recordProviderFailure(providerId, nowMs = Date.now()) {
    const count = (this._providerFailures.get(providerId) || 0) + 1;
    this._providerFailures.set(providerId, count);
    if (count >= this.config.circuitBreakerMaxFailures) {
      this._circuitOpenUntil.set(providerId, nowMs + this.config.circuitBreakerCooldownMs);
    }
    return count;
  }

  assertWebhookNotReplayed(providerId, eventId, timestampMs = Date.now(), nowMs = Date.now()) {
    if (!eventId) throw err('validation.invalid', 'webhook eventId is required');
    if (Math.abs(nowMs - timestampMs) > this.config.replayWindowMs) {
      throw err('security.replay_expired', 'webhook timestamp outside replay window');
    }
    const key = `${providerId}:${eventId}`;
    if (this._seenWebhooks.has(key)) {
      throw err('security.replay_detected', `duplicate webhook replay detected: ${key}`);
    }
    this._seenWebhooks.set(key, nowMs);
  }
}

module.exports = { GatewayRiskEngine };
