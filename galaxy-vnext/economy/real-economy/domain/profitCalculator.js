'use strict';

const { err } = require('../../../kernel/errors');
const { createMoney } = require('../contracts/moneySchema');

function calculateProfitFromEntries(entries, currency, budget = null, maxAmountMinor = 1_000_000_000_00) {
  let grossRevenue = 0;
  let refunds = 0;
  let directExpenses = 0;
  let operatingExpenses = 0;
  let adjustments = 0;
  let pendingCount = 0;

  for (const e of entries) {
    if (e.currency !== currency) continue;
    if (e.status === 'pending') {
      pendingCount += 1;
      continue;
    }
    if (e.status !== 'confirmed') continue;

    const amt = e.amount.amountMinor;
    if (e.type === 'revenue') grossRevenue += amt;
    else if (e.type === 'refund') refunds += amt;
    else if (e.type === 'expense') {
      if (e.expenseCategory === 'direct') directExpenses += amt;
      else operatingExpenses += amt;
    } else if (e.type === 'adjustment') {
      adjustments += amt;
    }
  }

  const netRevenue = grossRevenue - refunds;
  const totalExpenses = directExpenses + operatingExpenses;
  const grossProfit = netRevenue - directExpenses;
  const netProfit = netRevenue - totalExpenses + adjustments;

  const profitMargin = netRevenue > 0
    ? Number((netProfit / netRevenue).toFixed(4))
    : 'not_applicable';

  let budgetUtilization = 'unknown';
  if (budget && budget.currency === currency) {
    budgetUtilization = budget.allocated > 0
      ? Number((budget.spent / budget.allocated).toFixed(4))
      : 'not_applicable';
  }

  const m = (val, allowNeg = false) => createMoney(val, currency, { maxAmountMinor, allowNegative: allowNeg });

  return {
    currency,
    grossRevenue: m(grossRevenue),
    refunds: m(refunds),
    netRevenue: m(netRevenue, true),
    directExpenses: m(directExpenses),
    operatingExpenses: m(operatingExpenses),
    totalExpenses: m(totalExpenses),
    adjustments: m(adjustments, true),
    grossProfit: m(grossProfit, true),
    netProfit: m(netProfit, true),
    budgetUtilization,
    profitMargin,
    pendingEntriesExcluded: pendingCount,
    disclaimer: 'accounting_estimate_only_not_tax_or_legal_report',
  };
}

class ProfitCalculator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  calculateProjectProfit(projectId) {
    const project = this.store.getProject(projectId);
    if (!project) throw err('not_found', `business project not found: ${projectId}`);
    const entries = this.store.listLedgerEntries().filter(e => e.projectId === projectId);
    const budget = this.store.getBudgetByProject(projectId);
    return {
      projectId,
      projectName: project.name,
      projectStatus: project.status,
      ...calculateProfitFromEntries(entries, project.currency, budget, this.config.maxAmountMinor),
    };
  }
}

module.exports = {
  calculateProfitFromEntries,
  ProfitCalculator,
};
