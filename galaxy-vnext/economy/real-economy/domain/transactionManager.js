'use strict';

const { assertOperationAllowed } = require('../policies/operationGuard');
const { createMoney } = require('../contracts/moneySchema');
const { LEDGER_ENTRY_STATUSES } = require('../contracts/ledgerSchema');

class TransactionManager {
  constructor({ config, store, ledger, budgetManager }) {
    this.config = config;
    this.store = store;
    this.ledger = ledger;
    this.budgetManager = budgetManager;
  }

  _syncProjectTotals(projectId) {
    const project = this.store.getProject(projectId);
    if (!project) return;
    const entries = this.ledger.getEntries({ projectId, status: 'confirmed' });
    let rev = 0;
    let ref = 0;
    let exp = 0;
    let adj = 0;
    for (const e of entries) {
      if (e.type === 'revenue') rev += e.amount.amountMinor;
      else if (e.type === 'refund') ref += e.amount.amountMinor;
      else if (e.type === 'expense') exp += e.amount.amountMinor;
      else if (e.type === 'adjustment') adj += e.amount.amountMinor;
    }
    const netRev = rev - ref;
    const netProfit = netRev - exp + adj;
    const updated = {
      ...project,
      revenueTotal: createMoney(Math.max(0, netRev), project.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      expenseTotal: createMoney(Math.max(0, exp), project.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      netProfit: createMoney(netProfit, project.currency, { maxAmountMinor: this.config.maxAmountMinor, allowNegative: true }),
    };
    this.store.setProject(updated);
  }

  recordRevenue(input, options = {}) {
    assertOperationAllowed('ledger.record_revenue', { ...options, evidenceStatus: input.evidenceStatus });
    const res = this.ledger.appendEntry({ ...input, type: 'revenue' }, options);
    if (res.action === 'recorded') {
      this._syncProjectTotals(res.entry.projectId);
      this.store.saveAll();
    }
    return res.entry;
  }

  recordExpense(input, options = {}) {
    assertOperationAllowed('ledger.record_expense', { ...options, evidenceStatus: input.evidenceStatus });
    const idemp = input.idempotencyKey || options.idempotencyKey || null;
    if (idemp) {
      const existing = this.store.findLedgerByIdempotencyKey(idemp);
      if (existing) return existing;
    }

    const status = LEDGER_ENTRY_STATUSES.includes(input.status) ? input.status : 'confirmed';
    if (status === 'confirmed') {
      const project = this.store.getProject(input.projectId);
      if (project) {
        this.budgetManager.validateBudgetSpend(
          project.id,
          input.amountMinor,
          input.currency || project.currency
        );
      }
    }

    const res = this.ledger.appendEntry({ ...input, type: 'expense' }, options);
    if (res.action === 'recorded' && res.entry.status === 'confirmed') {
      this.budgetManager.recordBudgetSpend(
        res.entry.projectId,
        res.entry.amount.amountMinor,
        res.entry.currency,
        { ...options, idempotencyKey: idemp }
      );
      this._syncProjectTotals(res.entry.projectId);
      this.store.saveAll();
    } else if (res.action === 'recorded') {
      this.store.saveAll();
    }
    return res.entry;
  }

  recordRefund(input, options = {}) {
    assertOperationAllowed('ledger.record_refund', { ...options, evidenceStatus: input.evidenceStatus });
    const res = this.ledger.appendEntry({ ...input, type: 'refund' }, options);
    if (res.action === 'recorded') {
      this._syncProjectTotals(res.entry.projectId);
      this.store.saveAll();
    }
    return res.entry;
  }

  recordAdjustment(input, options = {}) {
    assertOperationAllowed('ledger.record_adjustment', { ...options, evidenceStatus: input.evidenceStatus });
    const res = this.ledger.appendEntry({ ...input, type: 'adjustment' }, options);
    if (res.action === 'recorded') {
      this._syncProjectTotals(res.entry.projectId);
      this.store.saveAll();
    }
    return res.entry;
  }
}

module.exports = { TransactionManager };
