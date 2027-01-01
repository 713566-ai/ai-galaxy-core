'use strict';

const EVALUATION_ALGORITHM_VERSION = '5.0-c.1';

const EVALUATION_RECOMMENDATIONS = Object.freeze([
  'investigate_further',
  'potentially_useful',
  'suitable_for_prototype',
  'not_recommended',
  'insufficient_information',
]);

const EVALUATION_WEIGHTS = Object.freeze({
  galaxyUtility: 0.18,
  architecturalCompatibility: 0.18,
  technicalMaturity: 0.10,
  maintenanceActivity: 0.10,
  dependencyRisk: 0.08,
  licenseRisk: 0.10,
  securityRisk: 0.10,
  resourceCost: 0.06,
  integrationComplexity: 0.05,
  evidenceConfidence: 0.05,
});

const CRITERION_KEYS = Object.freeze(Object.keys(EVALUATION_WEIGHTS));

function validateEvaluationResult(ev) {
  const errors = [];
  if (!ev || typeof ev !== 'object') return { valid: false, errors: ['evaluation_must_be_object'] };
  if (typeof ev.technologyId !== 'string' || !ev.technologyId) errors.push('missing_technology_id');
  if (typeof ev.overallScore !== 'number' || ev.overallScore < 0 || ev.overallScore > 100) {
    errors.push('invalid_overall_score');
  }
  if (typeof ev.confidence !== 'number' || ev.confidence < 0 || ev.confidence > 100) {
    errors.push('invalid_confidence');
  }
  if (!EVALUATION_RECOMMENDATIONS.includes(ev.recommendation)) {
    errors.push('invalid_recommendation');
  }
  if (!ev.componentScores || typeof ev.componentScores !== 'object') {
    errors.push('missing_component_scores');
  } else {
    for (const key of CRITERION_KEYS) {
      const c = ev.componentScores[key];
      if (!c || typeof c.score !== 'number' || typeof c.explanation !== 'string' || !Array.isArray(c.dataSources)) {
        errors.push(`invalid_component_${key}`);
      }
    }
  }
  if (!Array.isArray(ev.positiveFactors) || !Array.isArray(ev.negativeFactors)) {
    errors.push('missing_factors');
  }
  if (!Array.isArray(ev.knownRisks) || !Array.isArray(ev.unknowns)) {
    errors.push('missing_risks_or_unknowns');
  }
  if (!ev.compatibilityReport || typeof ev.compatibilityReport !== 'object') {
    errors.push('missing_compatibility_report');
  }
  if (typeof ev.evaluatedAt !== 'string' || !ev.evaluatedAt) {
    errors.push('missing_evaluated_at');
  }
  return { valid: errors.length === 0, errors };
}

module.exports = {
  EVALUATION_ALGORITHM_VERSION,
  EVALUATION_RECOMMENDATIONS,
  EVALUATION_WEIGHTS,
  CRITERION_KEYS,
  validateEvaluationResult,
};
