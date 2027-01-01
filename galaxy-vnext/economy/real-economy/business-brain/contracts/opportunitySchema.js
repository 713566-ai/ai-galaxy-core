'use strict';

const IDEA_DIRECTIONS = Object.freeze([
  'ai_software',
  'saas',
  'api_services',
  'automation',
  'digital_products',
  'developer_tools',
  'research_services',
  'content_production',
  'data_services',
  'productivity_tools',
]);

function validateOpportunity(opp) {
  const errors = [];
  if (!opp || typeof opp !== 'object') return { valid: false, errors: ['opportunity_must_be_object'] };
  if (typeof opp.id !== 'string' || !opp.id.trim()) errors.push('invalid_id');
  if (typeof opp.title !== 'string' || !opp.title.trim()) errors.push('invalid_title');
  if (!opp.epistemicLayers || typeof opp.epistemicLayers !== 'object') {
    errors.push('missing_epistemic_layers');
  } else {
    for (const k of ['confirmedFacts', 'observations', 'hypotheses', 'forecasts']) {
      if (!Array.isArray(opp.epistemicLayers[k])) errors.push(`missing_${k}`);
    }
  }
  if (typeof opp.confidence !== 'number' || opp.confidence < 0 || opp.confidence > 100) {
    errors.push('invalid_confidence');
  }
  return { valid: errors.length === 0, errors };
}

function validateBusinessIdea(idea) {
  const errors = [];
  if (!idea || typeof idea !== 'object') return { valid: false, errors: ['idea_must_be_object'] };
  if (typeof idea.id !== 'string' || !idea.id.trim()) errors.push('invalid_id');
  if (!IDEA_DIRECTIONS.includes(idea.direction)) errors.push('invalid_direction');
  if (typeof idea.customerProblem !== 'string' || !idea.customerProblem.trim()) errors.push('missing_customer_problem');
  if (typeof idea.proposedSolution !== 'string' || !idea.proposedSolution.trim()) errors.push('missing_proposed_solution');
  if (idea.marketValidated !== false) errors.push('idea_cannot_claim_market_validated');
  return { valid: errors.length === 0, errors };
}

module.exports = {
  IDEA_DIRECTIONS,
  validateOpportunity,
  validateBusinessIdea,
};
