'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { TX_STATUSES, TX_TRANSITIONS } = require('../contracts/transactionSchema');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class TransactionExecutionManager {
  constructor({ config, store, treasuryManager, budgetManager, permissionManager, providers = {} }) {
    this.config = config;
    this.store = store;
    this.treasuryManager = treasuryManager;
    this.budgetManager = budgetManager;
    this.permissionManager = permissionManager;
    this.providers = new Map(Object.entries(providers));
  }

  registerProvider(adapter) {
    if (adapter && adapter.id) this.providers.set(adapter.id, adapter);
  }

  executeTransaction(input = {}, options = {}) {
    const isExternal = Boolean(input.isExternal === true || options.isExternal === true);
    assertAutonomySafety(this.config, 'tx.execute', { ...options, isExternal, isWrite: true });

    const idemp = input.idempotencyKey ? String(input.idempotencyKey) : null;
    if (!idemp) throw err('validation.invalid', 'idempotencyKey is required for financial transaction');

    // Duplicate / replay protection
    const existing = this.store.listTransactions().find(t => t.idempotencyKey === idemp);
    if (existing) {
      if (existing.status === 'submitted' && existing.requiresReconciliation) {
        return { tx: existing, deduplicated: true, requiresReconciliation: true };
      }
      return { tx: existing, deduplicated: true, requiresReconciliation: false };
    }

    const currency = input.currency || this.config.defaultCurrency;
    const requiredLevel = isExternal ? 'EXTERNAL_EXECUTION' : 'EXECUTE_LOCAL';
    const auth = this.permissionManager.checkAuthorization({
      requiredLevel,
      scope: input.scope || 'transaction_local',
      amountMinor: input.amountMinor,
      currency,
      grantId: options.grantId,
      apiToken: options.apiToken,
      isExternal,
      ownerConfirmed: options.ownerConfirmed,
      providerId: input.providerId,
      recipient: input.recipient,
    });
    if (!auth.allowed) {
      throw err('auth.forbidden', `transaction denied: ${auth.reason}`);
    }

    if (input.budgetId) {
      const budget = this.store.getBudget(input.budgetId);
      if (!budget || budget.status !== 'active') throw err('conflict.invalid_state', 'active budget required');
      if (budget.availableMinor < input.amountMinor) throw err('budget.exceeded', 'transaction exceeds budget availableMinor');
    }

    const providerId = input.providerId || 'mock_sandbox_provider';
    const provider = this.providers.get(providerId);
    if (!provider || typeof provider.submitPayment !== 'function') {
      throw err('not_found', `provider adapter not available: ${providerId}`);
    }
    if (!provider.isSandbox && this.config.externalExecutionEnabled !== true) {
      throw err('policy.forbidden', 'non-sandbox provider blocked in FINANCIAL_SANDBOX_ONLY mode');
    }

    // Reserve funds in treasury before submitting
    this.treasuryManager.reserveFunds(input.accountId, input.amountMinor, currency, options);

    const nowIso = options.nowIso || new Date().toISOString();
    const txId = `ftx_${crypto.createHash('sha256').update(`${idemp}:${nowIso}`).digest('hex').slice(0, 12)}`;

    const tx = {
      txId,
      idempotencyKey: idemp,
      grantId: auth.grantId,
      accountId: input.accountId,
      budgetId: input.budgetId || null,
      providerId,
      recipient: input.recipient || 'local_sandbox_target',
      operationType: input.operationType || 'local_expense',
      amountMinor: input.amountMinor,
      currency,
      status: 'submitted',
      requiresReconciliation: false,
      providerTxId: null,
      isExternal,
      history: [
        { status: 'proposed', at: nowIso },
        { status: 'authorized', at: nowIso },
        { status: 'prepared', at: nowIso },
        { status: 'submitted', at: nowIso },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const provRes = provider.submitPayment(tx);
    if (provRes && provRes.status === 'uncertain_timeout') {
      // Do NOT mark failed or auto-retry; require reconciliation by idempotencyKey
      tx.status = 'submitted';
      tx.requiresReconciliation = true;
      tx.providerTxId = provRes.providerTxId || null;
      this.store.upsertTransaction(tx);
      this.store.appendAuditEvent({
        kind: 'tx_uncertain_requires_reconciliation',
        details: { txId, idempotencyKey: idemp, providerTxId: tx.providerTxId },
      });
      return { tx, deduplicated: false, requiresReconciliation: true };
    }

    if (provRes && provRes.status === 'confirmed') {
      tx.status = 'confirmed';
      tx.providerTxId = provRes.providerTxId || null;
      tx.history.push({ status: 'confirmed', at: nowIso });
      this.treasuryManager.settleReservedSpend(input.accountId, input.amountMinor, currency, options);
      if (input.budgetId) {
        this.budgetManager.spendFromBudget(input.budgetId, input.amountMinor, currency, options);
      }
      this.permissionManager.recordUsage(auth.grantId, input.amountMinor);
    } else {
      tx.status = 'failed';
      tx.history.push({ status: 'failed', at: nowIso });
      this.treasuryManager.releaseReserved(input.accountId, input.amountMinor, currency, options);
    }

    this.store.upsertTransaction(tx);
    this.store.appendAuditEvent({
      kind: `tx_${tx.status}`,
      details: { txId, amountMinor: tx.amountMinor, currency, providerId },
    });
    return { tx, deduplicated: false, requiresReconciliation: false };
  }

  reconcileUncertainTransaction(txId, options = {}) {
    const tx = this.store.getTransaction(txId);
    if (!tx) throw err('not_found', `transaction not found: ${txId}`);
    if (tx.status !== 'submitted') return { tx, reconciled: false };

    const provider = this.providers.get(tx.providerId);
    if (!provider || typeof provider.reconcileByIdempotencyKey !== 'function') {
      return { tx, reconciled: false, reason: 'provider_unavailable' };
    }
    const res = provider.reconcileByIdempotencyKey(tx.idempotencyKey);
    const nowIso = options.nowIso || new Date().toISOString();
    if (res && res.status === 'confirmed') {
      tx.status = 'confirmed';
      tx.requiresReconciliation = false;
      tx.history.push({ status: 'confirmed', at: nowIso, via: 'reconciliation' });
      this.treasuryManager.settleReservedSpend(tx.accountId, tx.amountMinor, tx.currency, options);
      if (tx.budgetId) this.budgetManager.spendFromBudget(tx.budgetId, tx.amountMinor, tx.currency, options);
      this.permissionManager.recordUsage(tx.grantId, tx.amountMinor);
      this.store.upsertTransaction(tx);
      return { tx, reconciled: true };
    }
    return { tx, reconciled: false, providerStatus: res ? res.status : 'unknown' };
  }
}

module.exports = { TransactionExecutionManager, TX_STATUSES, TX_TRANSITIONS };
