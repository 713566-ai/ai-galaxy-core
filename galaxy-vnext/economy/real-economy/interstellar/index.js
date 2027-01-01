'use strict';

const { createInterstellarConfig, INTERSTELLAR_MODE } = require('./config');
const { InterstellarStore } = require('./storage/interstellarStore');
const { RegionalEconomyManager } = require('./regional/regionalEconomyManager');
const { InterstellarTradeManager } = require('./trade/interstellarTradeManager');
const { CorporationAndColonyManager } = require('./corporations/corporationAndColonyManager');

function createInterstellarEconomy(configOverrides = {}, deps = {}) {
  const config = createInterstellarConfig(configOverrides);
  const store = deps.store || new InterstellarStore(config, { fsAdapter: deps.fsAdapter });
  const regional = new RegionalEconomyManager({ config, store });
  const trade = new InterstellarTradeManager({
    config,
    store,
    kernel: deps.kernel || null,
    kernelOpAuth: deps.kernelOpAuth || null,
  });
  const corpColony = new CorporationAndColonyManager({ config, store });

  return {
    mode: config.mode,
    config,
    registerStarSystem: (inData) => regional.registerStarSystem(inData),
    createEconomicRegion: (inData) => regional.createEconomicRegion(inData),
    evaluateRegionalMarket: (regId) => regional.evaluateRegionalMarket(regId),
    listSystems: () => store.listSystems(),
    registerJumpGate: (inData) => trade.registerJumpGate(inData),
    findRoute: (from, to) => trade.findRoute(from, to),
    createTradeContract: (inData) => trade.createTradeContract(inData),
    executeTradeContract: (id, opts) => trade.executeTradeContract(id, opts),
    listContracts: () => store.listContracts(),
    createCorporation: (inData) => corpColony.createCorporation(inData),
    listCorporations: () => store.listCorporations(),
    planAndEstablishColony: (inData) => corpColony.planAndEstablishColony(inData),
    listColonies: () => store.listColonies(),
    getInterstellarStatus: () => ({ mode: config.mode, counts: store.stats() }),
  };
}

module.exports = { createInterstellarEconomy, INTERSTELLAR_MODE };
