'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { validateGatewayOperation } = require('../contracts/financialSchema');

class FinancialGateway {
  constructor({ config, store, registry, normalizer, reconciler, permissionGuard, riskEngine, auditLogger }) {
    this.config = config;
    this.store = store;
    this.registry = registry;
    this.normalizer = normalizer;
    this.reconciler = reconciler;
    this.permissionGuard = permissionGuard;
    this.riskEngine = riskEngine;
    this.auditLogger = auditLogger;
    this._exchangeRates = new Map();
  }

  _requireProvider(providerId) {
    const p = this.registry.get(providerId);
    if (!p) throw err('not_found', `unregistered financial provider: ${providerId}`);
    return p;
  }

  async getBalances(providerId) {
    this.permissionGuard.assertReadAllowed();
    this.riskEngine.assertCircuitClosed(providerId);
    this.riskEngine.checkRateLimit(providerId);
    const p = this._requireProvider(providerId);
    if (typeof p.getBalance !== 'function') {
      return { ok: false, reason: 'operation_unsupported_by_provider', providerId };
    }
    try {
      const res = await p.getBalance();
      this.riskEngine.recordProviderSuccess(providerId);
      return res;
    } catch (e) {
      this.riskEngine.recordProviderFailure(providerId);
      this.auditLogger.log('provider_error', { providerId, op: 'getBalance', error: e.message });
      throw e;
    }
  }

  async getTransactions(providerId, query = {}) {
    this.permissionGuard.assertReadAllowed();
    this.riskEngine.assertCircuitClosed(providerId);
    this.riskEngine.checkRateLimit(providerId);
    const p = this._requireProvider(providerId);
    if (typeof p.getTransactions !== 'function') {
      return { ok: false, reason: 'operation_unsupported_by_provider', providerId };
    }
    try {
      const rawList = await p.getTransactions(query);
      this.riskEngine.recordProviderSuccess(providerId);
      const normalized = (Array.isArray(rawList) ? rawList : []).map(r =>
        this.normalizer.normalize(r, { providerId, assetClass: p.assetClass })
      );
      for (const n of normalized) this.store.appendEvent(n);
      return { ok: true, providerId, transactions: normalized };
    } catch (e) {
      this.riskEngine.recordProviderFailure(providerId);
      this.auditLogger.log('provider_error', { providerId, op: 'getTransactions', error: e.message });
      throw e;
    }
  }

  async prepareOperation(input = {}, options = {}) {
    const idemp = input.idempotencyKey ? String(input.idempotencyKey) : null;
    if (!idemp) throw err('validation.invalid', 'idempotencyKey is required for gateway operation');
    const existing = this.store.listOperations().find(o => o.idempotencyKey === idemp);
    if (existing) return { operation: existing, deduplicated: true };

    const p = this._requireProvider(input.providerId);
    this.permissionGuard.assertPrepareOperationAllowed(input, options);

    const nowIso = options.nowIso || new Date().toISOString();
    const operationId = `gwop_${crypto.createHash('sha256').update(`${p.providerId}:${idemp}`).digest('hex').slice(0, 12)}`;
    const op = validateGatewayOperation({
      operationId,
      idempotencyKey: idemp,
      providerId: p.providerId,
      externalTxId: null,
      assetClass: p.assetClass || 'EXTERNAL_SETTLEMENT',
      currency: String(input.currency || 'USD').toUpperCase(),
      amountMinor: input.amountMinor,
      status: 'prepared',
      source: p.providerId,
      reconciliationResult: 'pending',
      statusHistory: [{ status: 'prepared', at: nowIso }],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    if (typeof p.prepareTransfer === 'function' && options.callProviderPrepare) {
      const prep = await p.prepareTransfer(op, options);
      if (prep && prep.externalTxId) op.externalTxId = prep.externalTxId;
    }

    this.store.upsertOperation(op);
    this.auditLogger.log('gateway_operation_prepared', { operationId, providerId: p.providerId, amountMinor: op.amountMinor, currency: op.currency });
    return { operation: op, deduplicated: false };
  }

  verifyAndIngestWebhook(providerId, payload, signatureHeader, options = {}) {
    const p = this._requireProvider(providerId);
    if (typeof p.verifyWebhook !== 'function') {
      throw err('policy.unsupported', `provider ${providerId} does not support webhook verification`);
    }
    const verified = p.verifyWebhook(payload, signatureHeader, options);
    if (!verified || verified.valid !== true) {
      this.auditLogger.log('webhook_signature_rejected', { providerId });
      throw err('security.invalid_signature', 'webhook signature verification failed');
    }

    this.riskEngine.assertWebhookNotReplayed(providerId, payload.eventId, payload.timestampMs || Date.now());
    const normalized = this.normalizer.normalize(payload, {
      providerId,
      assetClass: p.assetClass,
      signatureVerified: true,
    });
    this.store.appendEvent(normalized);
    this.auditLogger.log('webhook_ingested', { providerId, eventId: normalized.eventId });
    return { ok: true, event: normalized };
  }

  recordExchangeRate(baseCurrency, quoteCurrency, rateDecimalString, source, options = {}) {
    if (!baseCurrency || !quoteCurrency || !rateDecimalString || !source) {
      throw err('validation.invalid', 'baseCurrency, quoteCurrency, rateDecimalString, and source are required');
    }
    const rec = {
      pair: `${baseCurrency.toUpperCase()}/${quoteCurrency.toUpperCase()}`,
      rateDecimalString: String(rateDecimalString),
      source: String(source),
      timestamp: options.timestamp || new Date().toISOString(),
      trustStatus: options.trustStatus || 'observed_source',
    };
    this._exchangeRates.set(rec.pair, rec);
    return rec;
  }

  getExchangeRate(baseCurrency, quoteCurrency) {
    return this._exchangeRates.get(`${baseCurrency.toUpperCase()}/${quoteCurrency.toUpperCase()}`) || null;
  }
}

module.exports = { FinancialGateway };
