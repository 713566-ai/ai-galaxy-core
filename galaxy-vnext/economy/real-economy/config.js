'use strict';

const path = require('path');

const REAL_ECONOMY_MODE = 'accounting_only';

const DEFAULT_CONFIG = Object.freeze({
  mode: REAL_ECONOMY_MODE,
  dataDir: path.join(__dirname, '..', '..', 'data', 'real-economy'),
  supportedCurrencies: Object.freeze(['USD', 'EUR', 'UAH', 'GBP']),
  defaultScale: 2,
  maxAmountMinor: 1_000_000_000_00, // 1,000,000,000.00 in minor units (safe integer)
  maxProjects: 500,
  maxBudgets: 500,
  maxLedgerEntries: 5000,
  maxHistoryPerEntity: 50,
  maxFileBytes: 4 * 1024 * 1024, // 4 MB Android/Termux safe cap
});

function createEconomyConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  return Object.freeze({
    // Stage 6.0 is strictly accounting_only; no switch can enable real payments.
    mode: REAL_ECONOMY_MODE,
    dataDir: typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
      ? path.resolve(overrides.dataDir)
      : DEFAULT_CONFIG.dataDir,
    supportedCurrencies: Object.freeze(
      Array.isArray(overrides.supportedCurrencies) && overrides.supportedCurrencies.length > 0
        ? overrides.supportedCurrencies.map(c => String(c).toUpperCase())
        : [...DEFAULT_CONFIG.supportedCurrencies]
    ),
    defaultScale: DEFAULT_CONFIG.defaultScale,
    maxAmountMinor: clampInt(overrides.maxAmountMinor, DEFAULT_CONFIG.maxAmountMinor, 100, Number.MAX_SAFE_INTEGER),
    maxProjects: clampInt(overrides.maxProjects, DEFAULT_CONFIG.maxProjects, 1, 5000),
    maxBudgets: clampInt(overrides.maxBudgets, DEFAULT_CONFIG.maxBudgets, 1, 5000),
    maxLedgerEntries: clampInt(overrides.maxLedgerEntries, DEFAULT_CONFIG.maxLedgerEntries, 1, 50000),
    maxHistoryPerEntity: clampInt(overrides.maxHistoryPerEntity, DEFAULT_CONFIG.maxHistoryPerEntity, 1, 200),
    maxFileBytes: clampInt(overrides.maxFileBytes, DEFAULT_CONFIG.maxFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  REAL_ECONOMY_MODE,
  DEFAULT_CONFIG,
  createEconomyConfig,
};
