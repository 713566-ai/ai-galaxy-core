'use strict';

const { createEconomyConfig, REAL_ECONOMY_MODE } = require('./config');
const { EconomyStore } = require('./storage/economyStore');
const { BusinessManager } = require('./domain/businessManager');
const { BudgetManager } = require('./domain/budgetManager');
const { FinancialLedger } = require('./domain/financialLedger');
const { TransactionManager } = require('./domain/transactionManager');
const { ProfitCalculator } = require('./domain/profitCalculator');
const { FinancialReports } = require('./domain/financialReports');
const { assertOperationAllowed } = require('./policies/operationGuard');
const { BUSINESS_STATUSES } = require('./contracts/businessSchema');
const { LEDGER_ENTRY_TYPES, LEDGER_ENTRY_STATUSES, EVIDENCE_STATUSES } = require('./contracts/ledgerSchema');
const { FUTURE_INTEGRATION_PORTS } = require('./contracts/financeSchema');

function createRealEconomy(configOverrides = {}, deps = {}) {
  const config = createEconomyConfig(configOverrides);
  const store = deps.store || new EconomyStore(config, { fsAdapter: deps.fsAdapter });
  const businessManager = new BusinessManager({ config, store });
  const budgetManager = new BudgetManager({ config, store });
  const ledger = new FinancialLedger({ config, store });
  const transactionManager = new TransactionManager({ config, store, ledger, budgetManager });
  const profitCalculator = new ProfitCalculator({ config, store });
  const financialReports = new FinancialReports({ config, store, profitCalculator });

  function getEconomyStatus() {
    assertOperationAllowed('economy.status');
    const s = store.stats();
    return {
      mode: config.mode,
      realPaymentsEnabled: false,
      autoSpendEnabled: false,
      supportedCurrencies: config.supportedCurrencies,
      counts: {
        projects: s.projectsCount,
        budgets: s.budgetsCount,
        ledgerEntries: s.ledgerCount,
        corruptedSkipped: s.corruptedSkipped,
      },
      futureIntegrationPorts: FUTURE_INTEGRATION_PORTS,
    };
  }

  return {
    mode: config.mode,
    // Business Projects
    createBusinessProject: (input, options) => businessManager.createBusinessProject(input, options),
    getBusinessProject: (id) => businessManager.getBusinessProject(id),
    listBusinessProjects: (options) => businessManager.listBusinessProjects(options),
    updateBusinessProject: (id, patch, options) => businessManager.updateBusinessProject(id, patch, options),
    transitionBusinessProject: (id, toStatus, options) => businessManager.transitionBusinessProject(id, toStatus, options),
    // Budgets
    createBudget: (input, options) => budgetManager.createBudget(input, options),
    getBudget: (id) => budgetManager.getBudget(id),
    allocateBudget: (id, amount, options) => budgetManager.allocateBudget(id, amount, options),
    reserveBudget: (id, amount, options) => budgetManager.reserveBudget(id, amount, options),
    releaseBudget: (id, amount, options) => budgetManager.releaseBudget(id, amount, options),
    getBudgetStatus: (id) => budgetManager.getBudgetStatus(id),
    // Ledger & Transactions
    recordRevenue: (input, options) => transactionManager.recordRevenue(input, options),
    recordExpense: (input, options) => transactionManager.recordExpense(input, options),
    recordRefund: (input, options) => transactionManager.recordRefund(input, options),
    recordAdjustment: (input, options) => transactionManager.recordAdjustment(input, options),
    getLedgerEntries: (options) => ledger.getEntries(options),
    // Profit & Reports
    calculateProjectProfit: (projectId) => profitCalculator.calculateProjectProfit(projectId),
    getFinancialSummary: (options) => financialReports.getFinancialSummary(options),
    getProfitAndLossReport: (options) => financialReports.getProfitAndLossReport(options),
    getEconomyStatus,
    // Guarded policy check helper
    assertOperationAllowed,
  };
}

module.exports = {
  createRealEconomy,
  REAL_ECONOMY_MODE,
  BUSINESS_STATUSES,
  LEDGER_ENTRY_TYPES,
  LEDGER_ENTRY_STATUSES,
  EVIDENCE_STATUSES,
  FUTURE_INTEGRATION_PORTS,
};
