'use strict';

const { assertOperationAllowed } = require('../policies/operationGuard');
const { calculateProfitFromEntries } = require('./profitCalculator');

class FinancialReports {
  constructor({ config, store, profitCalculator }) {
    this.config = config;
    this.store = store;
    this.profitCalculator = profitCalculator;
  }

  _groupCurrencies(entries, filterFn = null) {
    const byCurrency = new Map();
    for (const e of entries) {
      if (filterFn && !filterFn(e)) continue;
      if (!byCurrency.has(e.currency)) byCurrency.set(e.currency, []);
      byCurrency.get(e.currency).push(e);
    }
    return byCurrency;
  }

  getFinancialSummary(options = {}) {
    assertOperationAllowed('report.read');
    const projects = this.store.listProjects();
    const entries = this.store.listLedgerEntries();
    const byCur = this._groupCurrencies(entries);
    const currencies = {};

    for (const [cur, curEntries] of Array.from(byCur.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      currencies[cur] = calculateProfitFromEntries(curEntries, cur, null, this.config.maxAmountMinor);
    }

    return {
      mode: this.config.mode,
      projectsCount: projects.length,
      ledgerEntriesCount: entries.length,
      currencies,
      currenciesSeparated: true,
      note: Object.keys(currencies).length === 0 ? 'insufficient_data' : 'ok',
    };
  }

  getProfitAndLossReport(options = {}) {
    assertOperationAllowed('report.read');
    const parseBound = (name, value) => {
      if (value === null || value === undefined) return null;
      const ms = typeof value === 'number'
        ? value
        : (typeof value === 'string' ? Date.parse(value) : NaN);
      if (!Number.isFinite(ms)) {
        throw new TypeError(`${name} must be a valid date`);
      }
      return ms;
    };
    const startMs = parseBound('startDate', options.startDate);
    const endMs = parseBound('endDate', options.endDate);

    const entries = this.store.listLedgerEntries().filter(e => {
      if (options.projectId && e.projectId !== options.projectId) return false;
      const ms = Date.parse(e.createdAt);
      if (startMs !== null && Number.isFinite(ms) && ms < startMs) return false;
      if (endMs !== null && Number.isFinite(ms) && ms > endMs) return false;
      return true;
    });

    const byCur = this._groupCurrencies(entries);
    const statementsByCurrency = {};
    for (const [cur, curEntries] of Array.from(byCur.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      statementsByCurrency[cur] = calculateProfitFromEntries(curEntries, cur, null, this.config.maxAmountMinor);
    }

    return {
      period: {
        startDate: options.startDate ?? null,
        endDate: options.endDate ?? null,
      },
      projectId: options.projectId || null,
      statementsByCurrency,
      currenciesSeparated: true,
    };
  }
}

module.exports = { FinancialReports };
