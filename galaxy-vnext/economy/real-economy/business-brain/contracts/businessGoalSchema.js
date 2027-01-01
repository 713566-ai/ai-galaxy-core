'use strict';

const GOAL_CATEGORIES = Object.freeze([
  'market_research',
  'product_creation',
  'service_development',
  'customer_acquisition',
  'revenue_growth',
  'cost_reduction',
  'business_validation',
  'diversification',
  'profitability',
  'operational_efficiency',
]);

const GOAL_STATUSES = Object.freeze([
  'proposed',
  'active',
  'paused',
  'completed',
  'revised',
  'archived',
]);

function validateBusinessGoal(goal) {
  const errors = [];
  if (!goal || typeof goal !== 'object') return { valid: false, errors: ['goal_must_be_object'] };
  if (typeof goal.id !== 'string' || !goal.id.trim()) errors.push('invalid_id');
  if (typeof goal.title !== 'string' || !goal.title.trim()) errors.push('invalid_title');
  if (!GOAL_CATEGORIES.includes(goal.category)) errors.push('invalid_category');
  if (!GOAL_STATUSES.includes(goal.status)) errors.push('invalid_status');
  if (typeof goal.targetMetric !== 'string' || !goal.targetMetric.trim()) errors.push('missing_target_metric');
  if (typeof goal.targetValue !== 'number' || !Number.isFinite(goal.targetValue)) errors.push('invalid_target_value');
  if (typeof goal.currentValue !== 'number' || !Number.isFinite(goal.currentValue)) errors.push('invalid_current_value');
  if (!Array.isArray(goal.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  GOAL_CATEGORIES,
  GOAL_STATUSES,
  validateBusinessGoal,
};
