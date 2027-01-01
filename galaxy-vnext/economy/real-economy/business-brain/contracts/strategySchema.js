'use strict';

const DECISION_TYPES = Object.freeze([
  'research_opportunity',
  'generate_business_idea',
  'evaluate_opportunity',
  'create_business_plan',
  'revise_strategy',
  'pause_project',
  'recommend_project',
  'analyze_outcome',
  'improve_business_model',
]);

function validateDecision(dec) {
  const errors = [];
  if (!dec || typeof dec !== 'object') return { valid: false, errors: ['decision_must_be_object'] };
  if (typeof dec.id !== 'string' || !dec.id.trim()) errors.push('invalid_id');
  if (!DECISION_TYPES.includes(dec.decisionType)) errors.push('invalid_decision_type');
  if (typeof dec.reasoning !== 'string' || !dec.reasoning.trim()) errors.push('missing_reasoning');
  if (!Array.isArray(dec.evidence)) errors.push('missing_evidence');
  if (typeof dec.confidence !== 'number' || dec.confidence < 0 || dec.confidence > 100) errors.push('invalid_confidence');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  DECISION_TYPES,
  validateDecision,
};
