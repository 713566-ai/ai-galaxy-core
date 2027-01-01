'use strict';

function validateBudget(budget) {
  const errors = [];
  if (!budget || typeof budget !== 'object') return { valid: false, errors: ['budget_must_be_object'] };
  if (typeof budget.id !== 'string' || !budget.id.trim()) errors.push('invalid_budget_id');
  if (typeof budget.projectId !== 'string' || !budget.projectId.trim()) errors.push('invalid_project_id');
  if (typeof budget.currency !== 'string' || !/^[A-Z]{3}$/.test(budget.currency)) errors.push('invalid_currency');

  for (const field of ['allocated', 'reserved', 'spent', 'available']) {
    if (!Number.isSafeInteger(budget[field]) || budget[field] < 0) {
      errors.push(`invalid_${field}`);
    }
  }
  if (
    Number.isSafeInteger(budget.allocated) &&
    Number.isSafeInteger(budget.reserved) &&
    Number.isSafeInteger(budget.spent) &&
    Number.isSafeInteger(budget.available) &&
    budget.available !== (budget.allocated - budget.reserved - budget.spent)
  ) {
    errors.push('budget_invariant_violated');
  }
  if (!Array.isArray(budget.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

module.exports = { validateBudget };
