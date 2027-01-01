'use strict';

const { createSelfSustainingConfig, SELF_SUSTAINING_MODE } = require('./config');
const { DEPARTMENT_SPECIALIZATIONS, DEPARTMENT_STATUSES } = require('./contracts/organizationSchema');
const { VENTURE_STAGES } = require('./contracts/ventureSchema');
const { PROCESS_STATUSES, SCALING_DECISIONS, RESILIENCE_SCENARIOS } = require('./contracts/operationSchema');
const { assertSelfSustainingAllowed } = require('./safety/selfSustainingPolicy');
const { SelfSustainingStore } = require('./storage/selfSustainingStore');
const { EconomicOrganizationManager } = require('./organization/economicOrganizationManager');
const { DepartmentManager } = require('./departments/departmentManager');
const { VentureFactory } = require('./ventures/ventureFactory');
const { EconomicPortfolioManager } = require('./portfolio/economicPortfolioManager');
const { EconomicResourceAllocator } = require('./resource-allocation/economicResourceAllocator');
const { InternalEconomicCoordinator, BusinessOperationsCoordinator } = require('./coordination/businessOperationsCoordinator');
const { EconomicPerformanceEngine } = require('./performance/economicPerformanceEngine');
const { AutonomousReinvestmentEngine } = require('./reinvestment/autonomousReinvestmentEngine');
const { BusinessScalingEngine } = require('./restructuring/businessScalingEngine');
const { BusinessRestructuringEngine } = require('./restructuring/businessRestructuringEngine');
const { EconomicResilienceEngine } = require('./resilience/economicResilienceEngine');

function createSelfSustainingEconomy(configOverrides = {}, deps = {}) {
  const config = createSelfSustainingConfig(configOverrides);
  const store = deps.store || new SelfSustainingStore(config, { fsAdapter: deps.fsAdapter });

  const orgManager = new EconomicOrganizationManager({ config, store });
  const deptManager = new DepartmentManager({ config, store, agentRegistry: deps.agentRegistry || null });
  const ventureFactory = new VentureFactory({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
    productFactory: deps.productFactory || null,
  });
  const portfolioManager = new EconomicPortfolioManager({ config, store });
  const resourceAllocator = new EconomicResourceAllocator({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
  });
  const internalCoordinator = new InternalEconomicCoordinator({ config, store });
  const operationsCoordinator = new BusinessOperationsCoordinator({
    config,
    store,
    ventureFactory,
    productFactory: deps.productFactory || null,
    sales: deps.sales || null,
    financialAutonomy: deps.financialAutonomy || null,
    businessBrain: deps.businessBrain || null,
  });
  const performanceEngine = new EconomicPerformanceEngine({
    config,
    store,
    realEconomy: deps.realEconomy || null,
    sales: deps.sales || null,
    businessBrain: deps.businessBrain || null,
  });
  const reinvestmentEngine = new AutonomousReinvestmentEngine({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
  });
  const scalingEngine = new BusinessScalingEngine({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
    productFactory: deps.productFactory || null,
  });
  const restructuringEngine = new BusinessRestructuringEngine({
    config,
    store,
    ventureFactory,
  });
  const resilienceEngine = new EconomicResilienceEngine({
    config,
    store,
    financialAutonomy: deps.financialAutonomy || null,
  });

  function getSelfSustainingStatus() {
    assertSelfSustainingAllowed(config, 'economy.status', { isWrite: false, allowDuringEmergency: true });
    return {
      mode: config.mode,
      readOnlyMode: config.readOnlyMode,
      emergencyStop: config.emergencyStop,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    // Organization & Departments
    initializeOrganization: (input, options) => orgManager.initializeOrganization(input, options),
    addBusinessLine: (input, options) => orgManager.addBusinessLine(input, options),
    getOrganization: () => orgManager.getOrganization(),
    createDepartment: (input, options) => deptManager.createDepartment(input, options),
    assignAgentToDepartment: (deptId, agentId, options) => deptManager.assignAgent(deptId, agentId, options),
    assignDepartmentTask: (deptId, task, options) => deptManager.assignTask(deptId, task, options),
    mergeDepartments: (srcId, dstId, options) => deptManager.mergeDepartments(srcId, dstId, options),
    closeDepartment: (deptId, options) => deptManager.closeDepartment(deptId, options),
    getDepartment: (id) => store.getDepartment(id),
    listDepartments: () => store.listDepartments(),
    // Ventures & Portfolio
    createVenture: (input, options) => ventureFactory.createVenture(input, options),
    transitionVenture: (id, toStage, options) => ventureFactory.transitionVenture(id, toStage, options),
    getVenture: (id) => store.getVenture(id),
    listVentures: () => store.listVentures(),
    evaluatePortfolio: (options) => portfolioManager.evaluatePortfolio(options),
    // Resource Allocation & Coordination
    allocateResource: (input, options) => resourceAllocator.allocateResource(input, options),
    coordinateInternalTransfer: (input, options) => internalCoordinator.coordinateInternalTransfer(input, options),
    listCoordinationEvents: () => store.listCoordinationEvents(),
    executeBusinessCycleForVenture: (id, options) => operationsCoordinator.executeBusinessCycleForVenture(id, options),
    // Performance, Reinvestment, Scaling, Restructuring, Resilience
    evaluateDepartmentPerformance: (deptId) => performanceEngine.evaluateDepartmentPerformance(deptId),
    evaluatePortfolioPerformance: () => performanceEngine.evaluatePortfolioPerformance(),
    sendFeedbackToBusinessBrain: (ventureId, options) => performanceEngine.sendFeedbackToBusinessBrain(ventureId, options),
    planReinvestmentFromProfit: (input, options) => reinvestmentEngine.planReinvestmentFromProfit(input, options),
    evaluateScaling: (ventureId, options) => scalingEngine.evaluateScaling(ventureId, options),
    evaluateRestructuring: (ventureId, options) => restructuringEngine.evaluateRestructuring(ventureId, options),
    safelyCloseVenture: (ventureId, options) => restructuringEngine.safelyCloseVenture(ventureId, options),
    assessResilience: (scenario, options) => resilienceEngine.assessResilience(scenario, options),
    getSelfSustainingStatus,
  };
}

module.exports = {
  createSelfSustainingEconomy,
  SELF_SUSTAINING_MODE,
  DEPARTMENT_SPECIALIZATIONS,
  DEPARTMENT_STATUSES,
  VENTURE_STAGES,
  PROCESS_STATUSES,
  SCALING_DECISIONS,
  RESILIENCE_SCENARIOS,
};
