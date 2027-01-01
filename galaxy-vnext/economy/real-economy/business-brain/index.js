'use strict';

const { createBusinessBrainConfig, AUTONOMY_LEVELS } = require('./config');
const { BusinessBrainStore } = require('./storage/businessBrainStore');
const { BusinessGoalManager } = require('./intelligence/businessGoalManager');
const { OpportunityAnalyzer } = require('./intelligence/opportunityAnalyzer');
const { BusinessIdeaGenerator } = require('./intelligence/businessIdeaGenerator');
const { OpportunityScorer } = require('./intelligence/opportunityScorer');
const { OpportunityRanker } = require('./intelligence/opportunityRanker');
const { ResourcePlanner } = require('./planning/resourcePlanner');
const { BusinessPlanner } = require('./planning/businessPlanner');
const { StrategyManager } = require('./planning/strategyManager');
const { ExecutionPlanner } = require('./planning/executionPlanner');
const { DecisionEngine } = require('./autonomy/decisionEngine');
const { validateBusinessDecisionRecord } = require('./autonomy/decisionValidator');
const { BusinessCycle } = require('./autonomy/businessCycle');
const { LearningEngine } = require('./learning/learningEngine');

function createBusinessBrain(configOverrides = {}, deps = {}) {
  const config = createBusinessBrainConfig(configOverrides);
  const store = deps.store || new BusinessBrainStore(config, { fsAdapter: deps.fsAdapter });
  const realEconomy = deps.realEconomy || null;
  const techIntelligence = deps.techIntelligence || null;

  const goalManager = new BusinessGoalManager({ config, store });
  const opportunityAnalyzer = new OpportunityAnalyzer({ config, store, techIntelligence, realEconomy });
  const ideaGenerator = new BusinessIdeaGenerator({ config, store });
  const scorer = new OpportunityScorer({ config, store });
  const ranker = new OpportunityRanker({ store, scorer });
  const resourcePlanner = new ResourcePlanner({ realEconomy });
  const businessPlanner = new BusinessPlanner({ config, store, realEconomy, resourcePlanner });
  const strategyManager = new StrategyManager({ store });
  const executionPlanner = new ExecutionPlanner({ techIntelligence });
  const decisionEngine = new DecisionEngine({ config, store, resourcePlanner });
  const learningEngine = new LearningEngine({ config, store });

  const businessCycle = new BusinessCycle({
    config,
    store,
    goalManager,
    opportunityAnalyzer,
    ideaGenerator,
    opportunityRanker: ranker,
    businessPlanner,
    resourcePlanner,
    decisionEngine,
    strategyManager,
    learningEngine,
  });

  function getBusinessBrainStatus() {
    const s = store.stats();
    return {
      maxAutonomyLevel: config.maxAutonomyLevel,
      externalCommercialOperationsAllowed: false,
      realPaymentsEnabled: false,
      counts: s,
      cycle: businessCycle.getStatus(),
    };
  }

  return {
    // Goals
    createBusinessGoal: (input, options) => goalManager.createBusinessGoal(input, options),
    updateBusinessGoal: (id, patch, options) => goalManager.updateBusinessGoal(id, patch, options),
    getBusinessGoals: (options) => goalManager.getBusinessGoals(options),
    // Opportunities & Ideas
    analyzeOpportunities: (options) => opportunityAnalyzer.analyzeOpportunities(options),
    generateBusinessIdeas: (options) => ideaGenerator.generateBusinessIdeas(options),
    evaluateOpportunity: (oppOrId, options) => scorer.evaluateOpportunity(oppOrId, options),
    rankOpportunities: (options) => ranker.rankOpportunities(options),
    // Business Plans & Execution Proposals
    createBusinessPlan: (input, options) => businessPlanner.createBusinessPlan(input, options),
    getBusinessPlan: (id) => businessPlanner.getBusinessPlan(id),
    listBusinessPlans: (options) => businessPlanner.listBusinessPlans(options),
    proposeDevAgentTask: (plan, options) => executionPlanner.proposeDevAgentTask(plan, options),
    // Resources & Decisions
    evaluateResources: (input) => resourcePlanner.evaluateResources(input),
    makeBusinessDecision: (input, options) => decisionEngine.makeBusinessDecision(input, options),
    validateBusinessDecision: (decision, options) => validateBusinessDecisionRecord(decision, options),
    // Business Cycle
    runBusinessCycle: (options) => businessCycle.runBusinessCycle(options),
    getBusinessCycleStatus: () => businessCycle.getStatus(),
    // Learning
    recordBusinessExperience: (input, options) => learningEngine.recordBusinessExperience(input, options),
    analyzeBusinessOutcome: (id) => learningEngine.analyzeBusinessOutcome(id),
    evaluateStrategy: (name) => learningEngine.evaluateStrategy(name),
    getBusinessBrainStatus,
  };
}

module.exports = {
  createBusinessBrain,
  AUTONOMY_LEVELS,
};
