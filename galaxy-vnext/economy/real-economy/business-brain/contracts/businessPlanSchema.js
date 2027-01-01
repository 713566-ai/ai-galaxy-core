'use strict';

const PLAN_STATUSES = Object.freeze([
  'draft',
  'proposed',
  'under_review',
  'paused',
  'archived',
]);

function validateBusinessPlan(plan) {
  const errors = [];
  if (!plan || typeof plan !== 'object') return { valid: false, errors: ['plan_must_be_object'] };
  if (typeof plan.id !== 'string' || !plan.id.trim()) errors.push('invalid_id');
  if (typeof plan.businessProjectId !== 'string' || !plan.businessProjectId.trim()) errors.push('missing_business_project_id');
  if (typeof plan.opportunityId !== 'string' || !plan.opportunityId.trim()) errors.push('missing_opportunity_id');
  if (!PLAN_STATUSES.includes(plan.status)) errors.push('invalid_status');
  if (!Array.isArray(plan.milestones)) errors.push('missing_milestones');
  if (!Array.isArray(plan.risks)) errors.push('missing_risks');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  PLAN_STATUSES,
  validateBusinessPlan,
};
