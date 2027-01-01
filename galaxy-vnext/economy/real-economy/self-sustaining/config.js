'use strict';

const path = require('path');

const SELF_SUSTAINING_MODE = 'LOCAL_AUTONOMOUS_ECONOMY';

const DEFAULT_CONFIG = Object.freeze({
  mode: SELF_SUSTAINING_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'self-sustaining'),
  defaultCurrency: 'USD',
  readOnlyMode: false,
  emergencyStop: false,
  minReserveRatio: 0.20,
  maxDepartments: 50,
  maxVentures: 200,
  maxEntriesPerCollection: 1000,
  maxStoreFileBytes: 4 * 1024 * 1024,
});

function createSelfSustainingConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: SELF_SUSTAINING_MODE,
    dataDir,
    defaultCurrency: typeof overrides.defaultCurrency === 'string' ? overrides.defaultCurrency : DEFAULT_CONFIG.defaultCurrency,
    readOnlyMode: Boolean(overrides.readOnlyMode === true),
    emergencyStop: Boolean(overrides.emergencyStop === true),
    minReserveRatio: Number.isFinite(Number(overrides.minReserveRatio))
      ? Math.max(0, Math.min(0.9, Number(overrides.minReserveRatio)))
      : DEFAULT_CONFIG.minReserveRatio,
    maxDepartments: clampInt(overrides.maxDepartments, DEFAULT_CONFIG.maxDepartments, 1, 500),
    maxVentures: clampInt(overrides.maxVentures, DEFAULT_CONFIG.maxVentures, 1, 2000),
    maxEntriesPerCollection: clampInt(overrides.maxEntriesPerCollection, DEFAULT_CONFIG.maxEntriesPerCollection, 10, 5000),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  SELF_SUSTAINING_MODE,
  DEFAULT_CONFIG,
  createSelfSustainingConfig,
};
