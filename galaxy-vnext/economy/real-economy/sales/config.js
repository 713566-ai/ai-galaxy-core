'use strict';

const path = require('path');

const SALES_MODE = 'LOCAL_SALES_DRAFT_ONLY';

const DEFAULT_CONFIG = Object.freeze({
  mode: SALES_MODE,
  dataDir: path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'sales'),
  communicationMode: 'DRAFT_ONLY',
  externalDiscoveryEnabled: false,
  externalSendAllowed: false,
  realPaymentsAllowed: false,
  externalPublishAllowed: false,
  emergencyStopExternal: false,
  allowedChannelAdapters: Object.freeze([]),
  allowedDiscoveryAdapters: Object.freeze(['fixture_discovery']),
  defaultCurrency: 'USD',
  supportedCurrencies: Object.freeze(['USD', 'EUR', 'UAH', 'GBP']),
  maxContactsPerLead: 3,
  maxCustomers: 500,
  maxLeads: 500,
  maxCatalogItems: 200,
  maxStrategies: 200,
  maxCampaigns: 200,
  maxCommunications: 1000,
  maxProposals: 500,
  maxOrders: 500,
  maxFulfillments: 500,
  maxEvents: 1000,
  maxStoreFileBytes: 4 * 1024 * 1024,
});

function createSalesConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : DEFAULT_CONFIG.dataDir;

  return Object.freeze({
    mode: SALES_MODE,
    dataDir,
    communicationMode: overrides.communicationMode === 'ALLOWLISTED_ADAPTER' && overrides.externalSendAllowed === true
      ? 'ALLOWLISTED_ADAPTER'
      : 'DRAFT_ONLY',
    externalDiscoveryEnabled: Boolean(overrides.externalDiscoveryEnabled === true),
    externalSendAllowed: Boolean(overrides.externalSendAllowed === true),
    // Hard safety invariants for Stage 6.3
    realPaymentsAllowed: false,
    externalPublishAllowed: false,
    emergencyStopExternal: Boolean(overrides.emergencyStopExternal === true),
    allowedChannelAdapters: Object.freeze(
      Array.isArray(overrides.allowedChannelAdapters)
        ? overrides.allowedChannelAdapters.map(String)
        : []
    ),
    allowedDiscoveryAdapters: Object.freeze(
      Array.isArray(overrides.allowedDiscoveryAdapters)
        ? overrides.allowedDiscoveryAdapters.map(String)
        : [...DEFAULT_CONFIG.allowedDiscoveryAdapters]
    ),
    defaultCurrency: DEFAULT_CONFIG.supportedCurrencies.includes(overrides.defaultCurrency)
      ? overrides.defaultCurrency
      : DEFAULT_CONFIG.defaultCurrency,
    supportedCurrencies: DEFAULT_CONFIG.supportedCurrencies,
    maxContactsPerLead: clampInt(overrides.maxContactsPerLead, DEFAULT_CONFIG.maxContactsPerLead, 1, 10),
    maxCustomers: clampInt(overrides.maxCustomers, DEFAULT_CONFIG.maxCustomers, 1, 5000),
    maxLeads: clampInt(overrides.maxLeads, DEFAULT_CONFIG.maxLeads, 1, 5000),
    maxCatalogItems: clampInt(overrides.maxCatalogItems, DEFAULT_CONFIG.maxCatalogItems, 1, 2000),
    maxStrategies: clampInt(overrides.maxStrategies, DEFAULT_CONFIG.maxStrategies, 1, 2000),
    maxCampaigns: clampInt(overrides.maxCampaigns, DEFAULT_CONFIG.maxCampaigns, 1, 2000),
    maxCommunications: clampInt(overrides.maxCommunications, DEFAULT_CONFIG.maxCommunications, 1, 5000),
    maxProposals: clampInt(overrides.maxProposals, DEFAULT_CONFIG.maxProposals, 1, 5000),
    maxOrders: clampInt(overrides.maxOrders, DEFAULT_CONFIG.maxOrders, 1, 5000),
    maxFulfillments: clampInt(overrides.maxFulfillments, DEFAULT_CONFIG.maxFulfillments, 1, 5000),
    maxEvents: clampInt(overrides.maxEvents, DEFAULT_CONFIG.maxEvents, 1, 5000),
    maxStoreFileBytes: clampInt(overrides.maxStoreFileBytes, DEFAULT_CONFIG.maxStoreFileBytes, 4096, 32 * 1024 * 1024),
  });
}

module.exports = {
  SALES_MODE,
  DEFAULT_CONFIG,
  createSalesConfig,
};
