'use strict';

const { createEconomicExpansionConfig, ECONOMIC_EXPANSION_MODE } = require('./config');
const { OPPORTUNITY_STATUSES, EXPANSION_VENTURE_STAGES, EXPANSION_CYCLE_PHASES } = require('./contracts/expansionSchema');
const { ExpansionStore } = require('./storage/expansionStore');
const { EconomicOpportunityDiscovery } = require('./discovery/economicOpportunityDiscovery');
const { AutonomousVentureCreator } = require('./ventures/autonomousVentureCreator');
const { ProductionNetworkExpander } = require('./network/productionNetworkExpander');
const { MarketExpansionIntelligence } = require('./markets/marketExpansionIntelligence');
const { ExpansionCapitalAllocator } = require('./capital/expansionCapitalAllocator');
const { AutonomousExpansionController } = require('./controller/autonomousExpansionController');

function createEconomicExpansion(configOverrides = {}, deps = {}) {
  const config = createEconomicExpansionConfig(configOverrides);
  const store = deps.store || new ExpansionStore(config, { fsAdapter: deps.fsAdapter });
  const discovery = new EconomicOpportunityDiscovery({
    config,
    store,
    businessBrain: deps.businessBrain || null,
    sales: deps.sales || null,
    economicLearning: deps.economicLearning || null,
  });
  const ventureCreator = new AutonomousVentureCreator({
    config,
    store,
    selfSustaining: deps.selfSustaining || null,
    agentRegistry: deps.agentRegistry || null,
  });
  const networkExpander = new ProductionNetworkExpander({ config, store });
  const marketIntelligence = new MarketExpansionIntelligence({
    config,
    store,
    sales: deps.sales || null,
    economicLearning: deps.economicLearning || null,
  });
  const capitalAllocator = new ExpansionCapitalAllocator({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
  });
  const controller = new AutonomousExpansionController({
    config,
    store,
    discovery,
    ventureCreator,
    networkExpander,
    marketIntelligence,
    capitalAllocator,
    economicLearning: deps.economicLearning || null,
  });

  function getExpansionStatus() {
    return {
      mode: config.mode,
      expansionPaused: config.expansionPaused,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    discoverOpportunities: (signals, options) => discovery.discoverOpportunities(signals, options),
    listOpportunities: () => store.listOpportunities(),
    createVentureFromOpportunity: (oppId, options) => ventureCreator.createFromOpportunity(oppId, options),
    transitionVentureStage: (vId, toStage, options) => ventureCreator.transitionStage(vId, toStage, options),
    listVentures: () => store.listVentures(),
    analyzeAndExpandNetwork: (netInput, options) => networkExpander.analyzeAndExpandNetwork(netInput, options),
    evaluateMarkets: (markets, options) => marketIntelligence.evaluateMarkets(markets, options),
    allocateCapitalForVenture: (venture, options) => capitalAllocator.allocateForVenture(venture, options),
    runExpansionCycle: (input, options) => controller.runExpansionCycle(input, options),
    listCycles: () => store.listCycles(),
    getExpansionStatus,
  };
}

module.exports = {
  createEconomicExpansion,
  ECONOMIC_EXPANSION_MODE,
  OPPORTUNITY_STATUSES,
  EXPANSION_VENTURE_STAGES,
  EXPANSION_CYCLE_PHASES,
};
