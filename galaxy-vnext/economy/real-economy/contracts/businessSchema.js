'use strict';

const BUSINESS_STATUSES = Object.freeze([
  'proposed',
  'under_review',
  'approved',
  'active',
  'paused',
  'completed',
  'rejected',
  'archived',
]);

const ALLOWED_BUSINESS_TRANSITIONS = Object.freeze({
  proposed: Object.freeze(['under_review', 'rejected', 'archived']),
  under_review: Object.freeze(['approved', 'rejected', 'archived']),
  approved: Object.freeze(['active', 'paused', 'rejected', 'archived']),
  active: Object.freeze(['paused', 'completed', 'archived']),
  paused: Object.freeze(['active', 'completed', 'archived']),
  completed: Object.freeze(['archived']),
  rejected: Object.freeze(['archived']),
  archived: Object.freeze([]),
});

function canTransitionBusinessStatus(fromStatus, toStatus) {
  const allowed = ALLOWED_BUSINESS_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

function validateBusinessProject(proj) {
  const errors = [];
  if (!proj || typeof proj !== 'object') return { valid: false, errors: ['project_must_be_object'] };
  if (typeof proj.id !== 'string' || !proj.id.trim()) errors.push('invalid_id');
  if (typeof proj.name !== 'string' || !proj.name.trim()) errors.push('invalid_name');
  if (typeof proj.businessType !== 'string' || !proj.businessType.trim()) errors.push('invalid_business_type');
  if (!BUSINESS_STATUSES.includes(proj.status)) errors.push('invalid_status');
  if (typeof proj.currency !== 'string' || !/^[A-Z]{3}$/.test(proj.currency)) errors.push('invalid_currency');
  if (!Array.isArray(proj.history)) errors.push('missing_history');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  BUSINESS_STATUSES,
  ALLOWED_BUSINESS_TRANSITIONS,
  canTransitionBusinessStatus,
  validateBusinessProject,
};
