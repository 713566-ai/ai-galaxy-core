'use strict';

const path = require('path');

const GATEWAY_MODE = 'SANDBOX_AND_READONLY_GATEWAY';

function createFinancialGatewayConfig(overrides = {}) {
  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'financial-gateway');

  return Object.freeze({
    mode: GATEWAY_MODE,
    dataDir,
    realTransfersEnabled: Boolean(overrides.realTransfersEnabled === true),
    circuitBreakerMaxFailures: Math.max(1, Number(overrides.circuitBreakerMaxFailures) || 3),
    circuitBreakerCooldownMs: Math.max(100, Number(overrides.circuitBreakerCooldownMs) || 30000),
    rateLimitPerMinute: Math.max(1, Number(overrides.rateLimitPerMinute) || 60),
    replayWindowMs: Math.max(1000, Number(overrides.replayWindowMs) || 300000),
    maxStoreFileBytes: 4 * 1024 * 1024,
  });
}

module.exports = { GATEWAY_MODE, createFinancialGatewayConfig };
