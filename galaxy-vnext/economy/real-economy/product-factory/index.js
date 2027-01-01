'use strict';

const { createProductFactoryConfig, PRODUCT_FACTORY_MODE } = require('./config');
const { PRODUCT_TYPES, PRODUCT_STATUSES } = require('./contracts/productSchema');
const { assertBuildOperationAllowed } = require('./safety/buildPolicy');
const { WorkspaceGuard } = require('./safety/workspaceGuard');
const { ExecutionGuard } = require('./safety/executionGuard');
const { ProductFactoryStore } = require('./storage/productFactoryStore');
const { ProductSelector } = require('./intelligence/productSelector');
const { ProductSpecGenerator } = require('./intelligence/productSpecGenerator');
const { ArchitecturePlanner } = require('./engineering/architecturePlanner');
const { TaskDecomposer } = require('./engineering/taskDecomposer');
const { AgentCoordinator } = require('./engineering/agentCoordinator');
const { ArtifactManager } = require('./engineering/artifactManager');
const { BuildManager, createLocalFileBuildAdapter } = require('./engineering/buildManager');
const { DefectAnalyzer } = require('./quality/defectAnalyzer');
const { ReleaseValidator } = require('./quality/releaseValidator');
const { ProductEconomics } = require('./economics/productEconomics');

function createProductFactory(configOverrides = {}, deps = {}) {
  const config = createProductFactoryConfig(configOverrides);
  const store = deps.store || new ProductFactoryStore(config, { fsAdapter: deps.fsAdapter });
  const workspaceGuard = deps.workspaceGuard || new WorkspaceGuard(config);
  const executionGuard = deps.executionGuard || new ExecutionGuard(config, workspaceGuard);

  const selector = new ProductSelector({
    config,
    store,
    businessBrain: deps.businessBrain || null,
    realEconomy: deps.realEconomy || null,
    techIntelligence: deps.techIntelligence || null,
  });
  const specGen = new ProductSpecGenerator({ config, store });
  const archPlanner = new ArchitecturePlanner({ config, store });
  const taskDecomposer = new TaskDecomposer({ config, store });
  const agentCoordinator = new AgentCoordinator({
    config,
    store,
    techIntelligence: deps.techIntelligence || null,
    devAgentAdapter: deps.devAgentAdapter || null,
  });
  const artifactManager = new ArtifactManager({ config, store, workspaceGuard });
  const buildManager = new BuildManager({
    config,
    store,
    agentCoordinator,
    artifactManager,
    workspaceGuard,
  });
  const defectAnalyzer = new DefectAnalyzer({
    config,
    store,
    agentCoordinator,
    artifactManager,
    workspaceGuard,
  });
  const releaseValidator = new ReleaseValidator({
    config,
    store,
    artifactManager,
    workspaceGuard,
    executionGuard,
  });
  const economics = new ProductEconomics({ config, store });

  function getProductFactoryStatus() {
    assertBuildOperationAllowed('factory.status');
    return {
      mode: config.mode,
      allowExternalPublish: false,
      allowDependencyInstall: false,
      allowRealPayments: false,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    workspaceGuard,
    executionGuard,
    selectProduct: (input, options = {}) => {
      assertBuildOperationAllowed('factory.select', options);
      return selector.selectProduct(input, options);
    },
    createProductSpecification: (productId, input, options = {}) => {
      assertBuildOperationAllowed('factory.specify', options);
      return specGen.createSpecification(productId, input, options);
    },
    getProductSpecification: (productId) => specGen.getSpecification(productId),
    planProductArchitecture: (productId, options = {}) => {
      assertBuildOperationAllowed('factory.plan', options);
      return archPlanner.planArchitecture(productId, options);
    },
    decomposeProductTasks: (productId, options = {}) => {
      assertBuildOperationAllowed('factory.decompose', options);
      return taskDecomposer.decompose(productId, options);
    },
    assignEngineeringTask: (taskId, options = {}) => {
      assertBuildOperationAllowed('factory.assign', options);
      return agentCoordinator.assignTask(taskId, { ...options, workspaceGuard });
    },
    getEngineeringTasks: (productId = null) => store.listTasks(productId),
    startBuild: (productId, options = {}) => buildManager.startBuild(productId, options),
    getBuildStatus: (buildIdOrProductId) => buildManager.getBuildStatus(buildIdOrProductId),
    recordBuildResult: (buildId, result, options = {}) => buildManager.recordBuildResult(buildId, result, options),
    runQualityChecks: (productId, options = {}) => {
      assertBuildOperationAllowed('factory.quality', options);
      return releaseValidator.runQualityChecks(productId, options);
    },
    analyzeDefects: (productId, testRunResult = null, options = {}) => {
      assertBuildOperationAllowed('factory.defects', options);
      return defectAnalyzer.analyze(productId, testRunResult, options);
    },
    estimateProductionCost: (productId, options = {}) => {
      assertBuildOperationAllowed('factory.economics', options);
      return economics.estimateProductionCost(productId, options);
    },
    getProductArtifacts: (productId) => artifactManager.getProductArtifacts(productId),
    validateProductRelease: (productId, options = {}) => {
      assertBuildOperationAllowed('factory.validate_release', options);
      return releaseValidator.validateRelease(productId, options);
    },
    getProductFactoryStatus,
    // Helpers exposed for safe integration & testing
    verifyProductArtifacts: (productId) => artifactManager.verifyProductArtifacts(productId),
    getProduct: (productId) => store.getProduct(productId),
    listHistory: (productId = null) => store.listHistory(productId),
    createLocalFileBuildAdapter,
  };
}

module.exports = {
  createProductFactory,
  createLocalFileBuildAdapter,
  PRODUCT_FACTORY_MODE,
  PRODUCT_TYPES,
  PRODUCT_STATUSES,
};
