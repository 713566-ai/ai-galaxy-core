'use strict';

const path = require('path');
const { err } = require('../../../kernel/errors');

const AUTONOMY_LEVELS = Object.freeze([
  'OBSERVE',
  'PLAN',
  'SIMULATE',
  'EXECUTE_LOCAL',
]);

const DEFAULT_SCORER_WEIGHTS = Object.freeze({
  marketDemand: 0.14,
  customerProblemSeverity: 0.12,
  technicalFeasibility: 0.12,
  galaxyCapabilityFit: 0.12,
  estimatedProfitability: 0.10,
  timeToMarket: 0.08,
  competitionRisk: 0.08,
  operationalRisk: 0.08,
  evidenceConfidence: 0.08,
  resourceEfficiency: 0.08,
});

function validateWeights(weights) {
  const keys = Object.keys(DEFAULT_SCORER_WEIGHTS);
  let sum = 0;
  for (const k of keys) {
    const v = Number(weights[k]);
    if (!Number.isFinite(v) || v < 0 || v > 1) {
      throw err('validation.invalid', `invalid weight for ${k}: ${weights[k]}`);
    }
    sum += v;
  }
  if (Math.abs(sum - 1.0) > 1e-6) {
    throw err('validation.invalid', `scorer weights must sum to 1.0 (got ${sum.toFixed(6)})`);
  }
  return Object.freeze({ ...weights });
}

const DEFAULT_CONFIG = Object.freeze({
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'business-brain'),
  maxAutonomyLevel: 'EXECUTE_LOCAL',
  scorerWeights: DEFAULT_SCORER_WEIGHTS,
  maxGoals: 200,
  maxOpportunities: 300,
  maxIdeas: 300,
  maxPlans: 200,
  maxDecisions: 500,
  maxExperiences: 500,
  maxStrategyHistory: 200,
  maxCycleIterations: 5,
  maxFileBytes: 4 * 1024 * 1024,
});

function createBusinessBrainConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const weights = overrides.scorerWeights
    ? validateWeights({ ...DEFAULT_SCORER_WEIGHTS, ...overrides.scorerWeights })
    : DEFAULT_SCORER_WEIGHTS;

  const requestedLevel = overrides.maxAutonomyLevel || DEFAULT_CONFIG.maxAutonomyLevel;
  const maxAutonomyLevel = AUTONOMY_LEVELS.includes(requestedLevel)
    ? requestedLevel
    : DEFAULT_CONFIG.maxAutonomyLevel;

  return Object.freeze({
    dataDir: typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
      ? path.resolve(overrides.dataDir)
      : DEFAULT_CONFIG.dataDir,
    maxAutonomyLevel,
    scorerWeights: weights,
    maxGoals: clampInt(overrides.maxGoals, DEFAULT_CONFIG.maxGoals, 1, 2000),
    maxOpportunities: clampInt(overrides.maxOpportunities, DEFAULT_CONFIG.maxOpportunities, 1, 2000),
    maxIdeas: clampInt(overrides.maxIdeas, DEFAULT_CONFIG.maxIdeas, 1, 2000),
    maxPlans: clampInt(overrides.maxPlans, DEFAULT_CONFIG.maxPlans, 1, 2000),
    maxDecisions: clampInt(overrides.maxDecisions, DEFAULT_CONFIG.maxDecisions, 1, 5000),
    maxExperiences: clampInt(overrides.maxExperiences, DEFAULT_CONFIG.maxExperiences, 1, 5000),
    maxStrategyHistory: clampInt(overrides.maxStrategyHistory, DEFAULT_CONFIG.maxStrategyHistory, 1, 2000),
    maxCycleIterations: clampInt(overrides.maxCycleIterations, DEFAULT_CONFIG.maxCycleIterations, 1, 20),
    maxFileBytes: clampInt(overrides.maxFileBytes, DEFAULT_CONFIG.maxFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  AUTONOMY_LEVELS,
  DEFAULT_SCORER_WEIGHTS,
  DEFAULT_CONFIG,
  validateWeights,
  createBusinessBrainConfig,
};
