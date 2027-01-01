'use strict';

const path = require('path');

const SCORING_VERSION = '5.0-c.2';

const DEFAULT_EVAL_WEIGHTS = Object.freeze({
  qualityScore: 0.14,
  securityScore: 0.16,
  architectureScore: 0.14,
  compatibilityScore: 0.12,
  licenseScore: 0.10,
  dependencyScore: 0.08,
  performanceScore: 0.08,
  benefitScore: 0.10,
  maintenanceScore: 0.04,
  integrationCostScore: 0.04,
});

function createEvaluationConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const baseDir = typeof overrides.knowledgeStorePath === 'string' && overrides.knowledgeStorePath.trim()
    ? path.join(path.dirname(path.resolve(overrides.knowledgeStorePath)), 'evaluation')
    : path.join(__dirname, '..', '..', 'data', 'technology-intelligence', 'evaluation');

  const weights = overrides.weights && typeof overrides.weights === 'object'
    ? Object.freeze({ ...DEFAULT_EVAL_WEIGHTS, ...overrides.weights })
    : DEFAULT_EVAL_WEIGHTS;

  return Object.freeze({
    scoringVersion: typeof overrides.scoringVersion === 'string' && overrides.scoringVersion.trim()
      ? overrides.scoringVersion.trim()
      : SCORING_VERSION,
    evaluationStorePath: typeof overrides.evaluationStorePath === 'string' && overrides.evaluationStorePath.trim()
      ? path.resolve(overrides.evaluationStorePath)
      : path.join(baseDir, 'evaluations.json'),
    maxBatchSize: clampInt(overrides.maxBatchSize, 50, 1, 200),
    maxEvidenceItems: clampInt(overrides.maxEvidenceItems, 40, 5, 200),
    maxHistoryPerTech: clampInt(overrides.maxHistoryPerTech || overrides.maxKnowledgeHistory, 30, 5, 200),
    analyzerTimeoutMs: clampInt(overrides.analyzerTimeoutMs, 2000, 100, 10000),
    weights,
    allowCodeExecution: false, // Mandatory safety invariant
    allowAutoAdoption: false,  // Mandatory safety invariant
  });
}

module.exports = {
  SCORING_VERSION,
  DEFAULT_EVAL_WEIGHTS,
  createEvaluationConfig,
};
