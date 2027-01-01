'use strict';

const path = require('path');

const ECONOMIC_EXPANSION_MODE = 'BOUNDED_AUTONOMOUS_EXPANSION';

const DEFAULT_CONFIG = Object.freeze({
  mode: ECONOMIC_EXPANSION_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'economic-expansion'),
  defaultCurrency: 'USD',
  expansionPaused: false,
  maxNewVenturesPerCycle: 2,
  maxExpandedVentures: 50,
  maxExpansionBudgetMinor: 50000,
  minReserveRatio: 0.20,
  maxRiskScore: 0.65,
  minConfidence: 0.45,
  maxSingleConcentrationShare: 0.60,
  maxEntriesPerCollection: 1000,
  maxStoreFileBytes: 4 * 1024 * 1024,
});

function createEconomicExpansionConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: ECONOMIC_EXPANSION_MODE,
    dataDir,
    defaultCurrency: typeof overrides.defaultCurrency === 'string' ? overrides.defaultCurrency : DEFAULT_CONFIG.defaultCurrency,
    expansionPaused: Boolean(overrides.expansionPaused === true),
    maxNewVenturesPerCycle: clampInt(overrides.maxNewVenturesPerCycle, DEFAULT_CONFIG.maxNewVenturesPerCycle, 1, 10),
    maxExpandedVentures: clampInt(overrides.maxExpandedVentures, DEFAULT_CONFIG.maxExpandedVentures, 1, 500),
    maxExpansionBudgetMinor: clampInt(overrides.maxExpansionBudgetMinor, DEFAULT_CONFIG.maxExpansionBudgetMinor, 100, 100_000_000),
    minReserveRatio: Number.isFinite(Number(overrides.minReserveRatio))
      ? Math.max(0.05, Math.min(0.9, Number(overrides.minReserveRatio)))
      : DEFAULT_CONFIG.minReserveRatio,
    maxRiskScore: Number.isFinite(Number(overrides.maxRiskScore))
      ? Math.max(0.1, Math.min(1, Number(overrides.maxRiskScore)))
      : DEFAULT_CONFIG.maxRiskScore,
    minConfidence: Number.isFinite(Number(overrides.minConfidence))
      ? Math.max(0, Math.min(1, Number(overrides.minConfidence)))
      : DEFAULT_CONFIG.minConfidence,
    maxSingleConcentrationShare: Number.isFinite(Number(overrides.maxSingleConcentrationShare))
      ? Math.max(0.2, Math.min(1, Number(overrides.maxSingleConcentrationShare)))
      : DEFAULT_CONFIG.maxSingleConcentrationShare,
    maxEntriesPerCollection: clampInt(overrides.maxEntriesPerCollection, DEFAULT_CONFIG.maxEntriesPerCollection, 10, 5000),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  ECONOMIC_EXPANSION_MODE,
  DEFAULT_CONFIG,
  createEconomicExpansionConfig,
};
