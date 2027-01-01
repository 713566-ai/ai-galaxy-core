'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { PAYMENT_RAILS } = require('../contracts/platformSchema');

class PaymentRoutingEngine {
  constructor({ config, store, providers = [], complianceEngine }) {
    this.config = config;
    this.store = store;
    this.providers = new Map();
    for (const p of providers) if (p && p.providerId) this.providers.set(p.providerId, p);
    this.complianceEngine = complianceEngine;
  }

  registerProvider(p) {
    if (p && p.providerId) this.providers.set(p.providerId, p);
  }

  selectRoute(request = {}) {
    const currency = String(request.currency || this.config.defaultCurrency).toUpperCase();
    const country = String(request.countryCode || 'US').toUpperCase();
    if (this.config.restrictedJurisdictions.includes(country)) {
      throw err('compliance.jurisdiction_blocked', `payment routing blocked for restricted jurisdiction ${country}`);
    }

    const eligible = Array.from(this.providers.values())
      .filter(p => p.mode === 'mock_sandbox' || p.mode === 'sandbox_ready')
      .filter(p => !Array.isArray(p.supportedCurrencies) || p.supportedCurrencies.includes(currency))
      .filter(p => !Array.isArray(p.supportedCountries) || p.supportedCountries.includes(country))
      .map(p => {
        const feeBps = Number.isInteger(p.feeBps) ? p.feeBps : 100;
        const etaHours = Number.isInteger(p.etaHours) ? p.etaHours : 24;
        const feeMinor = Math.round(((request.amountMinor || 0) * feeBps) / 10000);
        return { providerId: p.providerId, feeBps, feeMinor, etaHours, mode: p.mode };
      })
      .sort((a, b) => (a.feeMinor - b.feeMinor) || (a.etaHours - b.etaHours) || a.providerId.localeCompare(b.providerId));

    if (eligible.length === 0) {
      return { ok: false, reason: 'no_eligible_payment_route', primary: null, fallback: null };
    }
    return {
      ok: true,
      primary: eligible[0],
      fallback: eligible[1] || null,
    };
  }

  async executePayment(input = {}, options = {}) {
    const idemp = input.idempotencyKey ? String(input.idempotencyKey) : null;
    if (!idemp) throw err('validation.invalid', 'idempotencyKey is required for payment intent');
    const existing = this.store.listPaymentIntents().find(pi => pi.idempotencyKey === idemp);
    if (existing) return { paymentIntent: existing, deduplicated: true };

    const rail = PAYMENT_RAILS.includes(input.rail) ? input.rail : 'bank_transfer';
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw err('money.invalid_amount', 'amountMinor must be positive safe integer');
    }

    const mon = this.complianceEngine.monitorTransaction(input);
    const route = this.selectRoute(input);
    if (!route.ok) {
      throw err('routing.no_route', route.reason);
    }

    const provider = this.providers.get(route.primary.providerId);
    const nowIso = new Date().toISOString();
    const intentId = `pi_${crypto.createHash('sha256').update(`${idemp}:${rail}:${nowIso}`).digest('hex').slice(0, 12)}`;

    const pi = {
      intentId,
      idempotencyKey: idemp,
      rail,
      providerId: route.primary.providerId,
      fallbackProviderId: route.fallback ? route.fallback.providerId : null,
      currency: String(input.currency || this.config.defaultCurrency).toUpperCase(),
      amountMinor: input.amountMinor,
      feeMinor: route.primary.feeMinor,
      countryCode: String(input.countryCode || 'US').toUpperCase(),
      complianceFlagged: mon.flagged,
      externalTxId: null,
      status: 'pending_provider_confirmation',
      createdAt: nowIso,
    };

    if (provider && typeof provider.prepareTransfer === 'function') {
      const res = await provider.prepareTransfer(pi, options);
      if (res && res.status === 'confirmed') {
        pi.status = 'confirmed';
        pi.externalTxId = res.externalTxId || null;
      } else {
        pi.status = 'submitted_awaiting_confirmation';
      }
    }

    this.store.upsertPaymentIntent(pi);
    this.store.appendAudit({ kind: 'payment_routed', intentId, rail, providerId: pi.providerId, status: pi.status });
    return { paymentIntent: pi, deduplicated: false };
  }
}

module.exports = { PaymentRoutingEngine };
