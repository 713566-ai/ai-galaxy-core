'use strict';

const { err } = require('../../../../kernel/errors');

const AUTONOMY_BUDGET_STATUSES = Object.freeze([
  'draft',
  'proposed',
  'approved',
  'active',
  'suspended',
  'exhausted',
  'closed',
]);

const AUTONOMY_BUDGET_CATEGORIES = Object.freeze([
  'business_line',
  'product',
  'production',
  'marketing',
  'infrastructure',
  'research',
  'new_projects',
  'reserve_fund',
]);

function validateAutonomousBudget(b) {
  if (!b || typeof b !== 'object') throw err('schema.invalid', 'budget must be an object');
  if (typeof b.budgetId !== 'string' || !b.budgetId.trim()) throw err('schema.invalid', 'budget.budgetId is required');
  if (!AUTONOMY_BUDGET_STATUSES.includes(b.status)) throw err('schema.invalid', `invalid budget status: ${b.status}`);
  if (!AUTONOMY_BUDGET_CATEGORIES.includes(b.category)) throw err('schema.invalid', `invalid budget category: ${b.category}`);
  for (const f of ['allocatedMinor', 'reservedMinor', 'spentMinor', 'availableMinor']) {
    if (!Number.isSafeInteger(b[f]) || b[f] < 0) throw err('money.invalid_amount', `budget.${f} must be a non-negative safe integer`);
  }
  if (b.availableMinor !== b.allocatedMinor - b.reservedMinor - b.spentMinor) {
    throw err('budget.invariant_violation', 'budget invariant violated: available != allocated - reserved - spent');
  }
  return b;
}

module.exports = {
  AUTONOMY_BUDGET_STATUSES,
  AUTONOMY_BUDGET_CATEGORIES,
  validateAutonomousBudget,
};
