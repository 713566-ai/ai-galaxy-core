'use strict';

const { createEconomicLearningConfig, ECONOMIC_LEARNING_MODE } = require('./config');
const { EXPERIENCE_CATEGORIES, STRATEGY_STATES, IMPROVEMENT_PHASES } = require('./contracts/learningSchema');
const { EconomicLearningStore } = require('./storage/economicLearningStore');
const { EconomicExperienceMemory } = require('./memory/economicExperienceMemory');
const { EconomicOutcomeAnalyzer } = require('./analysis/economicOutcomeAnalyzer');
const { StrategyLearningEngine } = require('./strategy/strategyLearningEngine');
const { PredictiveEconomicIntelligence } = require('./prediction/predictiveEconomicIntelligence');
const { AdaptiveBusinessManager } = require('./adaptation/adaptiveBusinessManager');
const { AutonomousImprovementLoop } = require('./loop/autonomousImprovementLoop');
const { StageLearningBridge } = require('./integration/stageLearningBridge');

function createEconomicLearning(configOverrides = {}, deps = {}) {
  const config = createEconomicLearningConfig(configOverrides);
  const store = deps.store || new EconomicLearningStore(config, { fsAdapter: deps.fsAdapter });
  const memory = new EconomicExperienceMemory({ config, store });
  const analyzer = new EconomicOutcomeAnalyzer({ config, store });
  const strategyEngine = new StrategyLearningEngine({ config, store, outcomeAnalyzer: analyzer });
  const predictor = new PredictiveEconomicIntelligence({ config, store });
  const adapter = new AdaptiveBusinessManager({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
    sales: deps.sales || null,
    selfSustaining: deps.selfSustaining || null,
  });
  const loop = new AutonomousImprovementLoop({
    config,
    store,
    memory,
    analyzer,
    strategyEngine,
    predictor,
    adapter,
  });
  const bridge = new StageLearningBridge({
    businessBrain: deps.businessBrain || null,
    productFactory: deps.productFactory || null,
    sales: deps.sales || null,
    financialAutonomy: deps.financialAutonomy || null,
    selfSustaining: deps.selfSustaining || null,
    memory,
  });

  function getLearningStatus() {
    return {
      mode: config.mode,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    // Memory
    recordExperience: (input, options) => memory.recordExperience(input, options),
    getExperiences: (filter) => memory.getExperiences(filter),
    // Outcome Analysis
    analyzeOutcomes: (options) => analyzer.analyze(options),
    // Strategy Learning
    formStrategyHypothesis: (input, options) => strategyEngine.formHypothesis(input, options),
    learnStrategiesFromHistory: (options) => strategyEngine.learnFromHistory(options),
    compareStrategies: () => strategyEngine.compareStrategies(),
    // Predictive Intelligence
    forecastEconomy: (input, options) => predictor.forecast(input, options),
    // Adaptive Business Management
    applyBusinessAdaptation: (proposal, options) => adapter.applyAdaptation(proposal, options),
    listAdaptations: () => store.listAdaptations(),
    // Autonomous Improvement Loop
    runImprovementCycle: (options) => loop.runCycle(options),
    listImprovementCycles: () => store.listCycles(),
    // Stage 6.1-6.5 Bridge
    ingestFromConnectedStages: (options) => bridge.ingestFromConnectedStages(options),
    getLearningStatus,
  };
}

module.exports = {
  createEconomicLearning,
  ECONOMIC_LEARNING_MODE,
  EXPERIENCE_CATEGORIES,
  STRATEGY_STATES,
  IMPROVEMENT_PHASES,
};
