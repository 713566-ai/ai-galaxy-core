'use strict';

const { SCORING_VERSION, DEFAULT_EVAL_WEIGHTS, createEvaluationConfig } = require('./evaluationConfig');
const { EVALUATION_ALGORITHM_VERSION, EVALUATION_RECOMMENDATIONS, EVALUATION_WEIGHTS, CRITERION_KEYS, validateEvaluationResult } = require('./evaluationSchema');
const { POLICY_DECISIONS, evaluatePolicy } = require('./evaluationPolicy');
const { analyzeQuality } = require('./qualityAnalyzer');
const { analyzeArchitecture } = require('./architectureAnalyzer');
const { analyzeCompatibility, analyzeDetailedCompatibility } = require('./compatibilityAnalyzer');
const { analyzeSecurity } = require('./securityAnalyzer');
const { analyzeLicense } = require('./licenseAnalyzer');
const { analyzeDependencies } = require('./dependencyAnalyzer');
const { analyzePerformance } = require('./performanceAnalyzer');
const { estimateBenefitsAndEconomics } = require('./benefitEstimator');
const { buildRiskProfile } = require('./riskAnalyzer');
const { computeWeightedScore, evaluateProfile } = require('./evaluationScoring');
const { compareAlternativeReports } = require('./alternativeComparator');
const { buildEvaluationReport } = require('./evaluationReport');
const { EvaluationStore } = require('./evaluationStore');
const { EvaluationEngine } = require('./evaluationEngine');

module.exports = {
  SCORING_VERSION,
  DEFAULT_EVAL_WEIGHTS,
  createEvaluationConfig,
  EVALUATION_ALGORITHM_VERSION,
  EVALUATION_RECOMMENDATIONS,
  EVALUATION_WEIGHTS,
  CRITERION_KEYS,
  validateEvaluationResult,
  POLICY_DECISIONS,
  evaluatePolicy,
  analyzeQuality,
  analyzeArchitecture,
  analyzeCompatibility,
  analyzeDetailedCompatibility,
  analyzeSecurity,
  analyzeLicense,
  analyzeDependencies,
  analyzePerformance,
  estimateBenefitsAndEconomics,
  buildRiskProfile,
  computeWeightedScore,
  evaluateProfile,
  compareAlternativeReports,
  buildEvaluationReport,
  EvaluationStore,
  EvaluationEngine,
};
