'use strict';

const { err } = require('../../../kernel/errors');
const { createMoney } = require('../contracts/moneySchema');
const { LEDGER_ENTRY_STATUSES, EVIDENCE_STATUSES } = require('../contracts/ledgerSchema');

class FinancialLedger {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  appendEntry(input, options = {}) {
    const idemp = input.idempotencyKey || options.idempotencyKey || null;
    if (idemp) {
      const existing = this.store.findLedgerByIdempotencyKey(idemp);
      if (existing) {
        return { action: 'deduplicated', entry: existing };
      }
    }

    const operationId = input.operationId || `op_${Date.now()}_${this.store.listLedgerEntries().length + 1}`;
    if (this.store.hasOperationId(operationId)) {
      throw err('validation.conflict', `duplicate operationId: ${operationId}`);
    }

    const project = this.store.getProject(input.projectId);
    if (!project) throw err('not_found', `business project not found: ${input.projectId}`);

    const money = createMoney(
      input.amountMinor,
      input.currency || project.currency,
      {
        maxAmountMinor: this.config.maxAmountMinor,
        supportedCurrencies: this.config.supportedCurrencies,
        allowZero: false,
        allowNegative: input.type === 'adjustment',
      }
    );
    if (money.currency !== project.currency) {
      throw err('money.currency_mismatch', `entry currency (${money.currency}) does not match project currency (${project.currency})`);
    }

    const status = LEDGER_ENTRY_STATUSES.includes(input.status) ? input.status : 'confirmed';
    const evidenceStatus = input.evidenceStatus === 'simulated' ? 'simulated' : 'manually_recorded';
    if (!EVIDENCE_STATUSES.includes(evidenceStatus)) {
      throw err('validation.invalid', 'invalid evidenceStatus');
    }

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const id = `led_${this.store.listLedgerEntries().length + 1}_${operationId}`.slice(0, 96);

    const entry = {
      id,
      operationId,
      projectId: project.id,
      type: input.type,
      expenseCategory: input.expenseCategory || (input.type === 'expense' ? 'operating' : null),
      amount: money,
      currency: money.currency,
      status,
      evidenceStatus,
      source: typeof input.source === 'string' && input.source.trim() ? input.source.trim().slice(0, 64) : 'operator',
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 300) : '',
      createdAt: nowIso,
      metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
      idempotencyKey: idemp,
    };

    this.store.appendLedgerEntry(entry);
    return { action: 'recorded', entry };
  }

  getEntries(options = {}) {
    let entries = this.store.listLedgerEntries();
    if (options.projectId) entries = entries.filter(e => e.projectId === options.projectId);
    if (options.type) entries = entries.filter(e => e.type === options.type);
    if (options.status) entries = entries.filter(e => e.status === options.status);
    if (options.currency) entries = entries.filter(e => e.currency === options.currency);
    return entries;
  }
}

module.exports = { FinancialLedger };
