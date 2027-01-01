'use strict';

const path = require('path');

const ECONOMIC_LEARNING_MODE = 'CONTINUOUS_LOCAL_LEARNING';

const DEFAULT_CONFIG = Object.freeze({
  mode: ECONOMIC_LEARNING_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'economic-learning'),
  defaultCurrency: 'USD',
  minSamplesForHighConfidence: 5,
  ineffectiveThresholdRatio: -0.15,
  maxPriceAdjustmentRatio: 0.20,
  maxBudgetShiftRatio: 0.25,
  maxEntriesPerCollection: 1000,
  maxStoreFileBytes: 4 * 1024 * 1024,
});

function createEconomicLearningConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: ECONOMIC_LEARNING_MODE,
    dataDir,
    defaultCurrency: typeof overrides.defaultCurrency === 'string' ? overrides.defaultCurrency : DEFAULT_CONFIG.defaultCurrency,
    minSamplesForHighConfidence: clampInt(overrides.minSamplesForHighConfidence, DEFAULT_CONFIG.minSamplesForHighConfidence, 2, 50),
    ineffectiveThresholdRatio: Number.isFinite(Number(overrides.ineffectiveThresholdRatio))
      ? Number(overrides.ineffectiveThresholdRatio)
      : DEFAULT_CONFIG.ineffectiveThresholdRatio,
    maxPriceAdjustmentRatio: Number.isFinite(Number(overrides.maxPriceAdjustmentRatio))
      ? Math.max(0.01, Math.min(0.5, Number(overrides.maxPriceAdjustmentRatio)))
      : DEFAULT_CONFIG.maxPriceAdjustmentRatio,
    maxBudgetShiftRatio: Number.isFinite(Number(overrides.maxBudgetShiftRatio))
      ? Math.max(0.01, Math.min(0.5, Number(overrides.maxBudgetShiftRatio)))
      : DEFAULT_CONFIG.maxBudgetShiftRatio,
    maxEntriesPerCollection: clampInt(overrides.maxEntriesPerCollection, DEFAULT_CONFIG.maxEntriesPerCollection, 10, 5000),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  ECONOMIC_LEARNING_MODE,
  DEFAULT_CONFIG,
  createEconomicLearningConfig,
};
