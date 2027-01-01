'use strict';

const path = require('path');

const PRODUCT_FACTORY_MODE = 'LOCAL_FACTORY_ONLY';

const DEFAULT_CONFIG = Object.freeze({
  mode: PRODUCT_FACTORY_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'product-factory'),
  workspaceRoot: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'product-factory', 'workspaces'),
  defaultCurrency: 'USD',
  supportedCurrencies: Object.freeze(['USD', 'EUR', 'UAH', 'GBP']),
  maxProducts: 200,
  maxSpecifications: 200,
  maxTasks: 1000,
  maxTasksPerProduct: 24,
  maxBuilds: 300,
  maxArtifacts: 1000,
  maxArtifactsPerProduct: 32,
  maxQualityReports: 300,
  maxHistory: 500,
  maxFileBytes: 128 * 1024,
  maxStoreFileBytes: 4 * 1024 * 1024,
  maxRepairAttempts: 2,
  commandTimeoutMs: 5000,
  allowExternalPublish: false,
  allowDependencyInstall: false,
  allowRealPayments: false,
});

function createProductFactoryConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  const workspaceRoot = typeof overrides.workspaceRoot === 'string' && overrides.workspaceRoot.trim()
    ? path.resolve(overrides.workspaceRoot.trim())
    : path.join(dataDir, 'workspaces');

  return Object.freeze({
    mode: PRODUCT_FACTORY_MODE,
    dataDir,
    workspaceRoot,
    defaultCurrency: DEFAULT_CONFIG.supportedCurrencies.includes(overrides.defaultCurrency)
      ? overrides.defaultCurrency
      : DEFAULT_CONFIG.defaultCurrency,
    supportedCurrencies: DEFAULT_CONFIG.supportedCurrencies,
    maxProducts: clampInt(overrides.maxProducts, DEFAULT_CONFIG.maxProducts, 1, 2000),
    maxSpecifications: clampInt(overrides.maxSpecifications, DEFAULT_CONFIG.maxSpecifications, 1, 2000),
    maxTasks: clampInt(overrides.maxTasks, DEFAULT_CONFIG.maxTasks, 1, 5000),
    maxTasksPerProduct: clampInt(overrides.maxTasksPerProduct, DEFAULT_CONFIG.maxTasksPerProduct, 1, 64),
    maxBuilds: clampInt(overrides.maxBuilds, DEFAULT_CONFIG.maxBuilds, 1, 2000),
    maxArtifacts: clampInt(overrides.maxArtifacts, DEFAULT_CONFIG.maxArtifacts, 1, 5000),
    maxArtifactsPerProduct: clampInt(overrides.maxArtifactsPerProduct, DEFAULT_CONFIG.maxArtifactsPerProduct, 1, 64),
    maxQualityReports: clampInt(overrides.maxQualityReports, DEFAULT_CONFIG.maxQualityReports, 1, 2000),
    maxHistory: clampInt(overrides.maxHistory, DEFAULT_CONFIG.maxHistory, 1, 5000),
    maxFileBytes: clampInt(overrides.maxFileBytes, DEFAULT_CONFIG.maxFileBytes, 1024, 1024 * 1024),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
    maxRepairAttempts: clampInt(overrides.maxRepairAttempts, DEFAULT_CONFIG.maxRepairAttempts, 0, 5),
    commandTimeoutMs: clampInt(overrides.commandTimeoutMs, DEFAULT_CONFIG.commandTimeoutMs, 500, 30000),
    // Hard safety invariants
    allowExternalPublish: false,
    allowDependencyInstall: false,
    allowRealPayments: false,
  });
}

module.exports = {
  PRODUCT_FACTORY_MODE,
  DEFAULT_CONFIG,
  createProductFactoryConfig,
};
