'use strict';

const OUTCOME_TYPES = Object.freeze([
  'simulated_outcome',
  'observed_outcome',
  'externally_verified_outcome',
]);

function validateExperience(exp) {
  const errors = [];
  if (!exp || typeof exp !== 'object') return { valid: false, errors: ['experience_must_be_object'] };
  if (typeof exp.id !== 'string' || !exp.id.trim()) errors.push('invalid_id');
  if (typeof exp.hypothesis !== 'string' || !exp.hypothesis.trim()) errors.push('missing_hypothesis');
  if (typeof exp.strategy !== 'string' || !exp.strategy.trim()) errors.push('missing_strategy');
  if (!OUTCOME_TYPES.includes(exp.outcomeType)) errors.push('invalid_outcome_type');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  OUTCOME_TYPES,
  validateExperience,
};
