'use strict';

const path = require('path');

const FINANCIAL_AUTONOMY_MODE = 'FINANCIAL_SANDBOX_ONLY';

const DEFAULT_CONFIG = Object.freeze({
  mode: FINANCIAL_AUTONOMY_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'financial-autonomy'),
  defaultCurrency: 'USD',
  supportedCurrencies: Object.freeze(['USD', 'EUR', 'UAH', 'GBP']),
  readOnlyMode: false,
  emergencyStopExternal: false,
  externalExecutionEnabled: false,
  allowedProviders: Object.freeze(['mock_sandbox_provider']),
  allowedRecipients: Object.freeze([]),
  singleOpLimitMinor: 100000, // $1,000.00
  dailyLimitMinor: 250000,    // $2,500.00
  monthlyLimitMinor: 1000000, // $10,000.00
  minReserveRatio: 0.20,
  maxAmountMinor: 1_000_000_000_00,
  maxEntriesPerCollection: 1000,
  maxStoreFileBytes: 4 * 1024 * 1024,
});

function createFinancialAutonomyConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: FINANCIAL_AUTONOMY_MODE,
    dataDir,
    defaultCurrency: DEFAULT_CONFIG.supportedCurrencies.includes(overrides.defaultCurrency)
      ? overrides.defaultCurrency
      : DEFAULT_CONFIG.defaultCurrency,
    supportedCurrencies: DEFAULT_CONFIG.supportedCurrencies,
    readOnlyMode: Boolean(overrides.readOnlyMode === true),
    emergencyStopExternal: Boolean(overrides.emergencyStopExternal === true),
    externalExecutionEnabled: Boolean(overrides.externalExecutionEnabled === true),
    allowedProviders: Object.freeze(
      Array.isArray(overrides.allowedProviders)
        ? overrides.allowedProviders.map(String)
        : [...DEFAULT_CONFIG.allowedProviders]
    ),
    allowedRecipients: Object.freeze(
      Array.isArray(overrides.allowedRecipients)
        ? overrides.allowedRecipients.map(String)
        : [...DEFAULT_CONFIG.allowedRecipients]
    ),
    singleOpLimitMinor: clampInt(overrides.singleOpLimitMinor, DEFAULT_CONFIG.singleOpLimitMinor, 100, DEFAULT_CONFIG.maxAmountMinor),
    dailyLimitMinor: clampInt(overrides.dailyLimitMinor, DEFAULT_CONFIG.dailyLimitMinor, 100, DEFAULT_CONFIG.maxAmountMinor),
    monthlyLimitMinor: clampInt(overrides.monthlyLimitMinor, DEFAULT_CONFIG.monthlyLimitMinor, 100, DEFAULT_CONFIG.maxAmountMinor),
    minReserveRatio: Number.isFinite(Number(overrides.minReserveRatio))
      ? Math.max(0, Math.min(0.9, Number(overrides.minReserveRatio)))
      : DEFAULT_CONFIG.minReserveRatio,
    maxAmountMinor: DEFAULT_CONFIG.maxAmountMinor,
    maxEntriesPerCollection: clampInt(overrides.maxEntriesPerCollection, DEFAULT_CONFIG.maxEntriesPerCollection, 10, 5000),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  FINANCIAL_AUTONOMY_MODE,
  DEFAULT_CONFIG,
  createFinancialAutonomyConfig,
};
