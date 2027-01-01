'use strict';

const { err } = require('../../../kernel/errors');
const { assertValidCurrency, createMoney } = require('../contracts/moneySchema');
const { assertOperationAllowed } = require('../policies/operationGuard');

class BudgetManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  _requireBudget(id) {
    const b = this.store.getBudget(id);
    if (!b) throw err('not_found', `budget not found: ${id}`);
    return b;
  }

  createBudget(input = {}, options = {}) {
    assertOperationAllowed('budget.create', options);
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'budget input must be an object');

    const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
    if (!projectId) throw err('validation.invalid', 'projectId is required');
    const project = this.store.getProject(projectId);
    if (!project) throw err('not_found', `business project not found: ${projectId}`);

    const currency = assertValidCurrency(input.currency || project.currency, this.config.supportedCurrencies);
    if (currency !== project.currency) {
      throw err('money.currency_mismatch', `budget currency (${currency}) must match project currency (${project.currency})`);
    }

    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 64) : `bud_${projectId}`;
    if (this.store.getBudget(id)) {
      throw err('validation.conflict', `budget already exists: ${id}`);
    }

    const allocated = input.allocatedMinor !== undefined
      ? createMoney(input.allocatedMinor, currency, { maxAmountMinor: this.config.maxAmountMinor }).amountMinor
      : 0;

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const budget = {
      id,
      projectId,
      currency,
      scale: 2,
      allocated,
      reserved: 0,
      spent: 0,
      available: allocated,
      budgetPeriod: typeof input.budgetPeriod === 'string' ? input.budgetPeriod.slice(0, 32) : 'monthly',
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [{ at: nowIso, action: 'created', allocated, available: allocated }],
    };

    this.store.setBudget(budget);
    this.store.saveAll();
    return this.store.getBudget(id);
  }

  getBudget(id) {
    assertOperationAllowed('budget.read');
    return this.store.getBudget(id);
  }

  getBudgetStatus(id) {
    assertOperationAllowed('budget.read');
    const b = this._requireBudget(id);
    return {
      id: b.id,
      projectId: b.projectId,
      currency: b.currency,
      allocated: createMoney(b.allocated, b.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      reserved: createMoney(b.reserved, b.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      spent: createMoney(b.spent, b.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      available: createMoney(b.available, b.currency, { maxAmountMinor: this.config.maxAmountMinor }),
      invariantValid: b.available === (b.allocated - b.reserved - b.spent),
      accountingOnly: true,
    };
  }

  allocateBudget(budgetId, amountInput, options = {}) {
    assertOperationAllowed('budget.allocate', options);
    const idemp = options.idempotencyKey;
    if (idemp && this.store.hasIdempotencyKey(idemp)) {
      return this._requireBudget(budgetId);
    }

    const b = this._requireBudget(budgetId);
    const money = createMoney(
      typeof amountInput === 'object' ? amountInput.amountMinor : amountInput,
      typeof amountInput === 'object' ? amountInput.currency : b.currency,
      { maxAmountMinor: this.config.maxAmountMinor, allowZero: false }
    );
    if (money.currency !== b.currency) {
      throw err('money.currency_mismatch', `cannot allocate ${money.currency} to ${b.currency} budget`);
    }

    const nextAllocated = b.allocated + money.amountMinor;
    if (!Number.isSafeInteger(nextAllocated) || nextAllocated > this.config.maxAmountMinor) {
      throw err('money.overflow', 'allocated budget exceeds maxAmountMinor');
    }
    const nextAvailable = nextAllocated - b.reserved - b.spent;
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const updated = {
      ...b,
      allocated: nextAllocated,
      available: nextAvailable,
      updatedAt: nowIso,
      history: [
        ...(b.history || []),
        { at: nowIso, action: 'allocate', amountMinor: money.amountMinor, idempotencyKey: idemp || null },
      ].slice(-this.config.maxHistoryPerEntity),
    };

    if (idemp) this.store.registerIdempotencyKey(idemp);
    this.store.setBudget(updated);
    this.store.saveAll();
    return this.store.getBudget(budgetId);
  }

  reserveBudget(budgetId, amountInput, options = {}) {
    assertOperationAllowed('budget.reserve', options);
    const idemp = options.idempotencyKey;
    if (idemp && this.store.hasIdempotencyKey(idemp)) {
      return this._requireBudget(budgetId);
    }

    const b = this._requireBudget(budgetId);
    const money = createMoney(
      typeof amountInput === 'object' ? amountInput.amountMinor : amountInput,
      typeof amountInput === 'object' ? amountInput.currency : b.currency,
      { maxAmountMinor: this.config.maxAmountMinor, allowZero: false }
    );
    if (money.currency !== b.currency) {
      throw err('money.currency_mismatch', `cannot reserve ${money.currency} in ${b.currency} budget`);
    }
    if (money.amountMinor > b.available) {
      throw err('budget.insufficient_available', `cannot reserve ${money.amountMinor}; available is ${b.available}`);
    }

    const nextReserved = b.reserved + money.amountMinor;
    const nextAvailable = b.allocated - nextReserved - b.spent;
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const updated = {
      ...b,
      reserved: nextReserved,
      available: nextAvailable,
      updatedAt: nowIso,
      history: [
        ...(b.history || []),
        { at: nowIso, action: 'reserve', amountMinor: money.amountMinor, idempotencyKey: idemp || null },
      ].slice(-this.config.maxHistoryPerEntity),
    };

    if (idemp) this.store.registerIdempotencyKey(idemp);
    this.store.setBudget(updated);
    this.store.saveAll();
    return this.store.getBudget(budgetId);
  }

  releaseBudget(budgetId, amountInput, options = {}) {
    assertOperationAllowed('budget.release', options);
    const idemp = options.idempotencyKey;
    if (idemp && this.store.hasIdempotencyKey(idemp)) {
      return this._requireBudget(budgetId);
    }

    const b = this._requireBudget(budgetId);
    const money = createMoney(
      typeof amountInput === 'object' ? amountInput.amountMinor : amountInput,
      typeof amountInput === 'object' ? amountInput.currency : b.currency,
      { maxAmountMinor: this.config.maxAmountMinor, allowZero: false }
    );
    if (money.currency !== b.currency) {
      throw err('money.currency_mismatch', `cannot release ${money.currency} from ${b.currency} budget`);
    }
    if (money.amountMinor > b.reserved) {
      throw err('budget.insufficient_reserved', `cannot release ${money.amountMinor}; reserved is ${b.reserved}`);
    }

    const nextReserved = b.reserved - money.amountMinor;
    const nextAvailable = b.allocated - nextReserved - b.spent;
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const updated = {
      ...b,
      reserved: nextReserved,
      available: nextAvailable,
      updatedAt: nowIso,
      history: [
        ...(b.history || []),
        { at: nowIso, action: 'release', amountMinor: money.amountMinor, idempotencyKey: idemp || null },
      ].slice(-this.config.maxHistoryPerEntity),
    };

    if (idemp) this.store.registerIdempotencyKey(idemp);
    this.store.setBudget(updated);
    this.store.saveAll();
    return this.store.getBudget(budgetId);
  }

  recordBudgetSpend(projectId, amountMinor, currency, options = {}) {
    const b = this.validateBudgetSpend(projectId, amountMinor, currency);
    if (!b) return null;

    const nextSpent = b.spent + amountMinor;
    const nextAvailable = b.allocated - b.reserved - nextSpent;
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const updated = {
      ...b,
      spent: nextSpent,
      available: nextAvailable,
      updatedAt: nowIso,
      history: [
        ...(b.history || []),
        { at: nowIso, action: 'spend_recorded', amountMinor, idempotencyKey: options.idempotencyKey || null },
      ].slice(-this.config.maxHistoryPerEntity),
    };
    this.store.setBudget(updated);
    return updated;
  }

  validateBudgetSpend(projectId, amountMinor, currency) {
    const b = this.store.getBudgetByProject(projectId);
    if (!b) return null;
    if (currency !== b.currency) {
      throw err('money.currency_mismatch', `expense currency ${currency} does not match budget currency ${b.currency}`);
    }
    if (amountMinor > b.available) {
      throw err('budget.overspend_forbidden', `expense ${amountMinor} exceeds available budget ${b.available}`);
    }
    return b;
  }
}

module.exports = { BudgetManager };
