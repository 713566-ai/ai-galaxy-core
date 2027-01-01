'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { createMoney } = require('../../contracts/moneySchema');
const { AUTONOMY_BUDGET_CATEGORIES, validateAutonomousBudget } = require('../contracts/budgetSchema');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class AutonomousBudgetManager {
  constructor({ config, store, permissionManager }) {
    this.config = config;
    this.store = store;
    this.permissionManager = permissionManager;
  }

  proposeBudget(input = {}, options = {}) {
    assertAutonomySafety(this.config, 'budget.propose', options);
    const category = input.category || 'product';
    if (!AUTONOMY_BUDGET_CATEGORIES.includes(category)) {
      throw err('validation.invalid', `invalid budget category: ${category}`);
    }
    const currency = input.currency || this.config.defaultCurrency;
    createMoney(input.allocatedMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies, maxAmountMinor: this.config.maxAmountMinor });

    const nowIso = options.nowIso || new Date().toISOString();
    const budgetId = input.budgetId || `abud_${category}_${crypto.createHash('sha256').update(`${input.ownerUnit || 'core'}:${category}:${nowIso}:${this.store.listBudgets().length}`).digest('hex').slice(0, 8)}`;

    const budget = validateAutonomousBudget({
      budgetId,
      ownerUnit: String(input.ownerUnit || 'galaxy_core'),
      category,
      currency,
      allocatedMinor: input.allocatedMinor,
      reservedMinor: 0,
      spentMinor: 0,
      availableMinor: input.allocatedMinor,
      purpose: String(input.purpose || `Budget for ${category}`),
      rationale: String(input.rationale || 'Autonomous operational allocation proposal'),
      expiresAt: input.expiresAt || null,
      status: 'proposed',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertBudget(budget);
    this.store.appendAuditEvent({ kind: 'budget_proposed', details: { budgetId, category, allocatedMinor: budget.allocatedMinor, currency } });
    return budget;
  }

  approveBudget(budgetId, options = {}) {
    assertAutonomySafety(this.config, 'budget.approve', options);
    const budget = this.store.getBudget(budgetId);
    if (!budget) throw err('not_found', `budget not found: ${budgetId}`);

    const auth = this.permissionManager.checkAuthorization({
      requiredLevel: 'APPROVE_LOCAL',
      scope: 'budget',
      amountMinor: budget.allocatedMinor,
      currency: budget.currency,
      grantId: options.grantId,
      apiToken: options.apiToken,
    });
    if (!auth.allowed) {
      throw err('auth.forbidden', `budget approval denied: ${auth.reason}`);
    }

    budget.status = 'active';
    budget.approvedByGrantId = auth.grantId;
    budget.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertBudget(budget);
    this.store.appendAuditEvent({ kind: 'budget_approved', details: { budgetId, grantId: auth.grantId } });
    return budget;
  }

  spendFromBudget(budgetId, amountMinor, currency, options = {}) {
    assertAutonomySafety(this.config, 'budget.spend', options);
    const budget = this.store.getBudget(budgetId);
    if (!budget) throw err('not_found', `budget not found: ${budgetId}`);
    if (budget.status !== 'active') throw err('conflict.invalid_state', `budget ${budgetId} must be active to spend`);
    if (budget.currency !== currency) throw err('money.currency_mismatch', `currency mismatch: ${currency} vs ${budget.currency}`);
    createMoney(amountMinor, currency, { allowZero: false, supportedCurrencies: this.config.supportedCurrencies });

    if (budget.availableMinor < amountMinor) {
      throw err('budget.exceeded', `budget ${budgetId} exceeded (available ${budget.availableMinor} < ${amountMinor})`);
    }

    budget.spentMinor += amountMinor;
    budget.availableMinor = budget.allocatedMinor - budget.reservedMinor - budget.spentMinor;
    if (budget.availableMinor === 0) budget.status = 'exhausted';
    budget.updatedAt = options.nowIso || new Date().toISOString();
    validateAutonomousBudget(budget);
    this.store.upsertBudget(budget);
    return budget;
  }
}

module.exports = { AutonomousBudgetManager };
