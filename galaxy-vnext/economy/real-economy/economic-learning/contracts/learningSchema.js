'use strict';

const { err } = require('../../../../kernel/errors');

const EXPERIENCE_CATEGORIES = Object.freeze([
  'business_decision',
  'project_lifecycle',
  'investment',
  'production',
  'sales',
  'department_performance',
  'reinvestment',
]);

const STRATEGY_STATES = Object.freeze([
  'hypothesis',
  'testing',
  'proven',
  'deprecated',
]);

const IMPROVEMENT_PHASES = Object.freeze([
  'OBSERVE',
  'ANALYZE',
  'LEARN',
  'PLAN',
  'EVALUATE',
  'ADAPT',
  'VERIFY',
]);

function validateExperienceRecord(rec) {
  if (!rec || typeof rec !== 'object') throw err('schema.invalid', 'experience record must be an object');
  if (typeof rec.experienceId !== 'string' || !rec.experienceId.trim()) {
    throw err('schema.invalid', 'experience.experienceId is required');
  }
  if (!EXPERIENCE_CATEGORIES.includes(rec.category)) {
    throw err('schema.invalid', `invalid experience category: ${rec.category}`);
  }
  if (typeof rec.decisionSummary !== 'string' || !rec.decisionSummary.trim()) {
    throw err('schema.invalid', 'experience.decisionSummary is required');
  }
  return rec;
}

function validateLearnedStrategy(st) {
  if (!st || typeof st !== 'object') throw err('schema.invalid', 'strategy must be an object');
  if (typeof st.strategyId !== 'string' || !st.strategyId.trim()) {
    throw err('schema.invalid', 'strategy.strategyId is required');
  }
  if (!STRATEGY_STATES.includes(st.status)) {
    throw err('schema.invalid', `invalid strategy status: ${st.status}`);
  }
  return st;
}

module.exports = {
  EXPERIENCE_CATEGORIES,
  STRATEGY_STATES,
  IMPROVEMENT_PHASES,
  validateExperienceRecord,
  validateLearnedStrategy,
};
