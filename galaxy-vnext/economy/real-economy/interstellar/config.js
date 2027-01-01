'use strict';

const path = require('path');

const INTERSTELLAR_MODE = 'CONTROLLED_INTERSTELLAR_ECONOMY';

function createInterstellarConfig(overrides = {}) {
  const dataDir = typeof overrides.dataDir === 'string' && overrides.dataDir.trim()
    ? path.resolve(overrides.dataDir.trim())
    : path.join(__dirname, '..', '..', '..', 'data', 'real-economy', 'interstellar');

  return Object.freeze({
    mode: INTERSTELLAR_MODE,
    dataDir,
    defaultCurrency: 'USD',
    maxSystems: 128,
    maxRoutes: 512,
    maxContracts: 500,
    maxCorporations: 100,
    maxColonies: 200,
    maxStoreFileBytes: 4 * 1024 * 1024,
  });
}

module.exports = { INTERSTELLAR_MODE, createInterstellarConfig };
