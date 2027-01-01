'use strict';

const { createFinancialAutonomyConfig, FINANCIAL_AUTONOMY_MODE } = require('./config');
const { PERMISSION_LEVELS } = require('./contracts/permissionSchema');
const { AUTONOMY_BUDGET_STATUSES, AUTONOMY_BUDGET_CATEGORIES } = require('./contracts/budgetSchema');
const { TX_STATUSES } = require('./contracts/transactionSchema');
const { FINANCIAL_EVIDENCE_CLASSIFICATIONS } = require('./contracts/evidenceSchema');
const { assertAutonomySafety } = require('./safety/autonomySafetyPolicy');
const { FinancialAutonomyStore } = require('./storage/financialAutonomyStore');
const { FinancialPermissionManager } = require('./permissions/financialPermissionManager');
const { TreasuryManager } = require('./treasury/treasuryManager');
const { CapitalManager } = require('./capital/capitalManager');
const { AutonomousBudgetManager } = require('./budgeting/autonomousBudgetManager');
const { CapitalAllocationEngine } = require('./allocation/capitalAllocationEngine');
const { createMockSandboxProviderAdapter, PROVIDER_PORT_CONTRACTS } = require('./providers/providerAdapters');
const { TransactionExecutionManager } = require('./transactions/transactionExecutionManager');
const { FinancialEvidenceManager } = require('./reconciliation/financialEvidenceManager');
const { ReconciliationEngine } = require('./reconciliation/reconciliationEngine');
const { FinancialRiskEngine } = require('./risk/financialRiskEngine');
const { FinancialPlanningEngine } = require('./planning/financialPlanningEngine');
const { ReinvestmentPlanner } = require('./planning/reinvestmentPlanner');
const { FinancialAutonomyAnalytics } = require('./analytics/financialAutonomyAnalytics');
const { StageBridge } = require('./integration/stageBridge');

function createFinancialAutonomy(configOverrides = {}, deps = {}) {
  const config = createFinancialAutonomyConfig(configOverrides);
  const store = deps.store || new FinancialAutonomyStore(config, { fsAdapter: deps.fsAdapter });
  const permissionManager = new FinancialPermissionManager({ config, store });
  const treasuryManager = new TreasuryManager({ config, store, exchangeRateAdapter: deps.exchangeRateAdapter || null });
  const capitalManager = new CapitalManager({ config, store, treasuryManager, realEconomy: deps.realEconomy || null });
  const budgetManager = new AutonomousBudgetManager({ config, store, permissionManager });
  const allocationEngine = new CapitalAllocationEngine({ config, store, capitalManager, permissionManager });
  const txManager = new TransactionExecutionManager({
    config,
    store,
    treasuryManager,
    budgetManager,
    permissionManager,
    providers: deps.providers || { mock_sandbox_provider: createMockSandboxProviderAdapter() },
  });
  const evidenceManager = new FinancialEvidenceManager({ config, store });
  const reconciliationEngine = new ReconciliationEngine({ config, store });
  const riskEngine = new FinancialRiskEngine({ config, store, treasuryManager });
  const planningEngine = new FinancialPlanningEngine({ config, store, capitalManager });
  const reinvestmentPlanner = new ReinvestmentPlanner({ config, store, capitalManager, permissionManager });
  const analytics = new FinancialAutonomyAnalytics({ config, store, treasuryManager, capitalManager });
  const stageBridge = new StageBridge({
    realEconomy: deps.realEconomy || null,
    businessBrain: deps.businessBrain || null,
    productFactory: deps.productFactory || null,
    sales: deps.sales || null,
  });

  function getFinancialAutonomyStatus() {
    assertAutonomySafety(config, 'autonomy.status', { isWrite: false });
    return {
      mode: config.mode,
      readOnlyMode: config.readOnlyMode,
      emergencyStopExternal: config.emergencyStopExternal,
      externalExecutionEnabled: config.externalExecutionEnabled,
      providerContracts: PROVIDER_PORT_CONTRACTS,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    // Permissions
    grantPermission: (input, options) => permissionManager.grantPermission(input, options),
    checkAuthorization: (req) => permissionManager.checkAuthorization(req),
    // Treasury & Capital
    createTreasuryAccount: (input, options) => treasuryManager.createAccount(input, options),
    depositTreasuryCapital: (acctId, amt, cur, src, options) => treasuryManager.depositCapital(acctId, amt, cur, src, options),
    getTreasurySummary: () => treasuryManager.getSummaryByCurrency(),
    computeCapitalPosition: (cur, options) => capitalManager.computeCapitalPosition(cur, options),
    // Budgets & Allocation
    proposeBudget: (input, options) => budgetManager.proposeBudget(input, options),
    approveBudget: (budgetId, options) => budgetManager.approveBudget(budgetId, options),
    getBudget: (id) => store.getBudget(id),
    allocateCapital: (candidates, options) => allocationEngine.allocateCapital(candidates, options),
    // Transactions & Providers
    registerProvider: (ad) => txManager.registerProvider(ad),
    executeTransaction: (input, options) => txManager.executeTransaction(input, options),
    reconcileUncertainTransaction: (txId, options) => txManager.reconcileUncertainTransaction(txId, options),
    getTransaction: (id) => store.getTransaction(id),
    // Evidence & Reconciliation
    recordFinancialEvidence: (input, options) => evidenceManager.recordEvidence(input, options),
    reconcileFinancialRecords: (options) => reconciliationEngine.reconcile(options),
    // Risk, Planning & Reinvestment
    assessFinancialRisks: (options) => riskEngine.assessRisks(options),
    createFinancialPlan: (input, options) => planningEngine.createFinancialPlan(input, options),
    planReinvestment: (input, options) => reinvestmentPlanner.planReinvestment(input, options),
    // Analytics & Stage Integration
    getAnalyticsSummary: (cur) => analytics.getSummary(cur),
    collectStageIntegrationContext: (cur) => stageBridge.collectIntegrationContext(cur),
    getFinancialAutonomyStatus,
  };
}

module.exports = {
  createFinancialAutonomy,
  createMockSandboxProviderAdapter,
  FINANCIAL_AUTONOMY_MODE,
  PERMISSION_LEVELS,
  AUTONOMY_BUDGET_STATUSES,
  AUTONOMY_BUDGET_CATEGORIES,
  TX_STATUSES,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
  PROVIDER_PORT_CONTRACTS,
};
