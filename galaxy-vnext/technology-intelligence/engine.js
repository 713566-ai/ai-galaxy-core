'use strict';

const { createConfig, DISCOVERY_STATUSES } = require('./config');
const { QueryPlanner, DEFAULT_CATEGORIES } = require('./discovery/queryPlanner');
const { SourceRegistry } = require('./discovery/sourceRegistry');
const { GitHubSource } = require('./discovery/sources/githubSource');
const { DiscoveryStore } = require('./storage/discoveryStore');
const { DiscoveryEngine } = require('./discovery/discoveryEngine');
const { KnowledgeIndex } = require('./knowledge/knowledgeIndex');
const { KnowledgeStore } = require('./knowledge/knowledgeStore');
const { KnowledgeEngine } = require('./knowledge/knowledgeEngine');
const { KNOWLEDGE_STATUSES } = require('./knowledge/knowledgeSchema');
const { createKnowledgeBase } = require('./knowledge-base');
const { EvaluationEngine } = require('./evaluation/evaluationEngine');
const { EVALUATION_RECOMMENDATIONS } = require('./evaluation/evaluationSchema');
const { SandboxStore } = require('./sandbox/sandboxStore');
const { SandboxEngine } = require('./sandbox/sandboxEngine');
const { SANDBOX_STATUSES } = require('./sandbox/sandboxSchema');
const { DevAgentStore } = require('./devagent/devAgentStore');
const { DevAgentBridge } = require('./devagent/devAgentBridge');
const { ENGINEERING_TASK_STATUSES, CHANGE_PROPOSAL_STATUSES } = require('./devagent/devAgentIntegrationSchema');
const { AdoptionStore } = require('./adoption/adoptionStore');
const { AdoptionEngine } = require('./adoption/adoptionEngine');
const { ADOPTION_STATUSES } = require('./adoption/adoptionSchema');
const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('../agents/engineering/gatewayIntegration');

function createTechnologyIntelligence(configOverrides = {}, deps = {}) {
  const config = createConfig(configOverrides);
  let inferenceGateway = deps.inferenceGateway || null;
  let inferenceResultStore = deps.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  const planner = deps.planner || new QueryPlanner();
  const registry = deps.registry || new SourceRegistry(config.allowedHosts);
  const store = deps.store || new DiscoveryStore(config.storePath, config.maxStoreEntries);

  if (!registry.getSource('github')) {
    registry.registerSource(new GitHubSource(config, { requestImpl: deps.requestImpl }));
  }

  const engine = new DiscoveryEngine({ config, planner, registry, store });
  const knowledgeIndex = deps.knowledgeIndex || new KnowledgeIndex();
  const knowledgeStore = deps.knowledgeStore || new KnowledgeStore(
    config.knowledgeStorePath,
    config.maxKnowledgeEntries,
    knowledgeIndex
  );
  const knowledgeEngine = deps.knowledgeEngine || new KnowledgeEngine({
    config,
    store: knowledgeStore,
    index: knowledgeIndex,
    discoveryStore: store,
  });
  const knowledgeBase = deps.knowledgeBase || createKnowledgeBase({
    config,
    knowledgeStore,
    knowledgeIndex,
    knowledgeEngine,
    discoveryStore: store,
  });
  const evaluationEngine = deps.evaluationEngine || new EvaluationEngine({
    config,
    knowledgeStore,
    knowledgeBase,
  });
  const sandboxStore = deps.sandboxStore || new SandboxStore(
    config.sandboxStorePath,
    config.maxSandboxProposals
  );
  const sandboxEngine = deps.sandboxEngine || new SandboxEngine({
    config,
    sandboxStore,
    knowledgeStore,
  });
  const devAgentStore = deps.devAgentStore || new DevAgentStore(
    config.devAgentStorePath,
    config.maxEngineeringTasks,
    config.maxChangeProposals
  );
  const devAgentBridge = deps.devAgentBridge || new DevAgentBridge({
    config,
    devAgentStore,
    knowledgeStore,
    sandboxStore,
    devAgentAdapter: deps.devAgentAdapter || null,
  });
  const adoptionStore = deps.adoptionStore || new AdoptionStore(
    config.adoptionStorePath,
    config.maxAdoptions
  );
  const adoptionEngine = deps.adoptionEngine || new AdoptionEngine({
    config,
    adoptionStore,
    devAgentStore,
    knowledgeStore,
    sandboxStore,
    operatorAuthAdapter: deps.operatorAuthAdapter || null,
  });

  function setInferenceGateway(gateway, resultStore = null) {
    if (!gateway || typeof gateway.submitInference !== 'function') {
      throw new TypeError('inferenceGateway must expose submitInference');
    }
    if (resultStore !== null && (!resultStore || typeof resultStore.get !== 'function')) {
      throw new TypeError('inferenceResultStore must expose get');
    }
    inferenceGateway = gateway;
    inferenceResultStore = resultStore;
    return getInferenceIntegrationStatus();
  }

  function getInferenceIntegrationStatus() {
    return {
      attached: Boolean(inferenceGateway),
      resultStoreAttached: Boolean(inferenceResultStore),
      execution: 'request-scoped',
    };
  }

  return {
    config,
    planner,
    setInferenceGateway,
    getInferenceIntegrationStatus,
    registry,
    store,
    knowledgeStore,
    knowledgeIndex,
    knowledgeBase,
    evaluationEngine,
    sandboxStore,
    devAgentStore,
    adoptionStore,
    searchTechnologies: (query, options) => engine.searchTechnologies(query, options),
    discoverByCategory: (category, options) => engine.discoverByCategory(category, options),
    getDiscoveryResults: (options) => engine.getDiscoveryResults(options),
    getDiscoveryStatus: () => engine.getDiscoveryStatus(),
    ingestDiscoveryResults: (input, options) => knowledgeEngine.ingestDiscoveryResults(input, options),
    addKnowledge: (input, options) => knowledgeEngine.addKnowledge(input, options),
    updateKnowledge: (id, patch, options) => knowledgeEngine.updateKnowledge(id, patch, options),
    getKnowledge: (id) => knowledgeEngine.getKnowledge(id),
    searchKnowledge: (query, options) => knowledgeEngine.searchKnowledge(query, options),
    getKnowledgeByCategory: (category, options) => knowledgeEngine.getKnowledgeByCategory(category, options),
    getKnowledgeHistory: (id) => knowledgeEngine.getKnowledgeHistory(id),
    getKnowledgeStatus: () => knowledgeEngine.getKnowledgeStatus(),
    ingestToKnowledgeBase: (input, options) => knowledgeBase.ingestFromDiscovery(input, options),
    ingestTechnology: (input, options) => knowledgeBase.ingestTechnology(input, options),
    searchKnowledgeBase: (filters) => knowledgeBase.search(filters),
    findTechnologiesForTask: (task, options) => knowledgeBase.findTechnologiesForTask(task, options),
    getStructuredTechProfile: (id) => knowledgeBase.getStructuredTechProfile(id),
    analyzeVersionsAndDependencies: (id) => knowledgeBase.analyzeVersionsAndDependencies(id),
    compareAlternatives: (ids) => knowledgeBase.compareAlternatives(ids),
    getLicenseInfo: (id) => knowledgeBase.getLicenseInfo(id),
    getProvenanceAndConfidence: (id) => knowledgeBase.getProvenanceAndConfidence(id),
    createEvaluationProposal: (id, options) => knowledgeBase.createEvaluationProposal(id, options),
    createSandboxEvaluationProposal: (id, options) => evaluationEngine.createEvaluationProposal(id, options),
    getKnowledgeBaseStatus: () => knowledgeBase.getStatus(),
    evaluateTechnology: (id, options) => evaluationEngine.evaluateTechnology(id, options),
    evaluateVersion: (id, version, options) => evaluationEngine.evaluateVersion(id, version, options),
    evaluateTechnologies: (ids, options) => evaluationEngine.evaluateTechnologies(ids, options),
    evaluateAll: (options) => evaluationEngine.evaluateAll(options),
    getEvaluation: (id) => evaluationEngine.getEvaluation(id),
    getEvaluationReport: (id) => evaluationEngine.getEvaluationReport(id),
    getEvaluationHistory: (id) => evaluationEngine.getEvaluationHistory(id),
    getTechnologyRisks: (id) => evaluationEngine.getTechnologyRisks(id),
    getRecommendedTechnologies: (task, options) => evaluationEngine.getRecommendedTechnologies(task, options),
    compareTechnologies: (ids, options) => evaluationEngine.compareTechnologies(ids, options),
    compareAlternatives: (ids, task, options) => evaluationEngine.compareAlternatives(ids, task, options),
    getEvaluationStatus: () => evaluationEngine.getEvaluationStatus(),
    createIntegrationProposal: (knowledgeId, options) => sandboxEngine.createIntegrationProposal(knowledgeId, options),
    getIntegrationProposal: (id) => sandboxEngine.getIntegrationProposal(id),
    listIntegrationProposals: (options) => sandboxEngine.listIntegrationProposals(options),
    planIntegration: (id, options) => sandboxEngine.planIntegration(id, options),
    validateIntegration: (id, options) => sandboxEngine.validateIntegration(id, options),
    simulateIntegration: (id, options) => sandboxEngine.simulateIntegration(id, options),
    getIntegrationReport: (id) => sandboxEngine.getIntegrationReport(id),
    getSandboxStatus: () => sandboxEngine.getSandboxStatus(),
    analyzeTechnologyOpportunities: (options) => devAgentBridge.analyzeTechnologyOpportunities(options),
    createEngineeringTasks: (options) => devAgentBridge.createEngineeringTasks(options),
    getEngineeringTasks: (options) => devAgentBridge.getEngineeringTasks(options),
    getEngineeringTask: (id) => devAgentBridge.getEngineeringTask(id),
    assignEngineeringTask: (id, options) => devAgentBridge.assignEngineeringTask(id, options),
    planEngineeringTask: (id, options) => devAgentBridge.planEngineeringTask(id, options),
    createChangeProposal: (id, options) => devAgentBridge.createChangeProposal(id, options),
    getChangeProposal: (id) => devAgentBridge.getChangeProposal(id),
    listChangeProposals: (options) => devAgentBridge.listChangeProposals(options),
    getDevAgentIntegrationStatus: () => devAgentBridge.getDevAgentIntegrationStatus(),
    createAdoptionPlan: (id, options) => adoptionEngine.createAdoptionPlan(id, options),
    getAdoptionPlan: (id) => adoptionEngine.getAdoptionPlan(id),
    requestApproval: (id, options) => adoptionEngine.requestApproval(id, options),
    approveChange: (id, approval, options) => adoptionEngine.approveChange(id, approval, options),
    rejectChange: (id, reason, options) => adoptionEngine.rejectChange(id, reason, options),
    getApprovalStatus: (id) => adoptionEngine.getApprovalStatus(id),
    dryRunAdoption: (id, options) => adoptionEngine.dryRunAdoption(id, options),
    applyApprovedChange: (id, options) => adoptionEngine.applyApprovedChange(id, options),
    verifyAdoption: (id, options) => adoptionEngine.verifyAdoption(id, options),
    rollbackAdoption: (id, options) => adoptionEngine.rollbackAdoption(id, options),
    getAdoptionReport: (id) => adoptionEngine.getAdoptionReport(id),
    listAdoptions: (options) => adoptionEngine.listAdoptions(options),
    getAdoptionStatus: () => adoptionEngine.getAdoptionStatus(),
    async analyzeTechnologyWithInference(input = {}) {
      if (!inferenceGateway) {
        throw Object.assign(new TypeError('inferenceGateway is required for technology review'), {
          code: 'technologyIntelligence.inference_unavailable',
        });
      }
      const taskId = typeof input.taskId === 'string' && input.taskId.trim()
        ? input.taskId : 'technology-intelligence-review';
      const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
        ? input.attemptCount : 1;
      const knowledgeIds = Array.isArray(input.knowledgeIds) ? input.knowledgeIds.slice(0, 64) : [];
      const prompt = [
        'Review the bounded technology-intelligence context. Do not invent evaluations or approvals.',
        `Query: ${String(input.query || input.objective || 'technology opportunity review').slice(0, 2048)}`,
        `Knowledge ids: ${JSON.stringify(knowledgeIds)}`,
        `Status: ${JSON.stringify(knowledgeEngine.getKnowledgeStatus())}`,
      ].join('\n');
      let result;
      try {
        result = await inferenceGateway.submitInference({
          taskId,
          sessionId: gatewaySessionId(taskId, attemptCount),
          attemptCount,
          agentId: 'galaxy-technology-intelligence',
          title: String(input.title || 'Technology intelligence review').slice(0, 256),
          prompt,
          contextRef: String(input.query || input.objective || 'technology opportunity review').slice(0, 8192),
          allowedFileScope: [],
          acceptanceCriteria: ['Return a bounded technology intelligence review.'],
          requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
            ? input.requiredCapabilities.slice() : ['completion'],
        });
      } catch (error) {
        throw wrapGatewayError('technologyIntelligence.inference_failed', error);
      }
      assertGatewayResult(result, 'technologyIntelligence.inference_failed');
      return Object.freeze({
        query: input.query || input.objective || null,
        knowledgeIds,
        inference: gatewayInferenceView(result, inferenceResultStore),
      });
    },
  };
}

module.exports = {
  createTechnologyIntelligence,
  DISCOVERY_STATUSES,
  KNOWLEDGE_STATUSES,
  EVALUATION_RECOMMENDATIONS,
  SANDBOX_STATUSES,
  ENGINEERING_TASK_STATUSES,
  CHANGE_PROPOSAL_STATUSES,
  ADOPTION_STATUSES,
  DEFAULT_CATEGORIES,
};
