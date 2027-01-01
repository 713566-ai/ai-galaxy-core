'use strict';

const path = require('path');

const GLOBAL_PLATFORM_MODE = 'SANDBOX_AND_CONTRACT_PLATFORM';

const DEFAULT_CONFIG = Object.freeze({
  mode: GLOBAL_PLATFORM_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'global-platform'),
  defaultCurrency: 'USD',
  supportedCurrencies: Object.freeze(['USD', 'EUR', 'GBP', 'UAH', 'PLN']),
  restrictedJurisdictions: Object.freeze(['KP', 'IR', 'SY', 'CU', 'RU', 'BY']),
  liveExecutionEnabled: false,
  cardIssuingLiveEnabled: false,
  maxAccounts: 1000,
  maxCardsPerAccount: 10,
  maxPaymentIntents: 2000,
  maxStoreFileBytes: 4 * 1024 * 1024,
  apiVersion: 'v1',
});

function createGlobalPlatformConfig(overrides = {}) {
  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: GLOBAL_PLATFORM_MODE,
    dataDir,
    defaultCurrency: DEFAULT_CONFIG.supportedCurrencies.includes(overrides.defaultCurrency)
      ? overrides.defaultCurrency
      : DEFAULT_CONFIG.defaultCurrency,
    supportedCurrencies: DEFAULT_CONFIG.supportedCurrencies,
    restrictedJurisdictions: Object.freeze(
      Array.isArray(overrides.restrictedJurisdictions)
        ? overrides.restrictedJurisdictions.map(c => String(c).toUpperCase())
        : [...DEFAULT_CONFIG.restrictedJurisdictions]
    ),
    liveExecutionEnabled: Boolean(overrides.liveExecutionEnabled === true),
    cardIssuingLiveEnabled: Boolean(overrides.cardIssuingLiveEnabled === true),
    maxAccounts: Math.max(10, Number(overrides.maxAccounts) || DEFAULT_CONFIG.maxAccounts),
    maxCardsPerAccount: Math.max(1, Number(overrides.maxCardsPerAccount) || DEFAULT_CONFIG.maxCardsPerAccount),
    maxPaymentIntents: Math.max(10, Number(overrides.maxPaymentIntents) || DEFAULT_CONFIG.maxPaymentIntents),
    maxStoreFileBytes: Math.max(4096, Number(overrides.maxStoreFileBytes) || DEFAULT_CONFIG.maxStoreFileBytes),
    apiVersion: DEFAULT_CONFIG.apiVersion,
  });
}

module.exports = {
  GLOBAL_PLATFORM_MODE,
  DEFAULT_CONFIG,
  createGlobalPlatformConfig,
};
