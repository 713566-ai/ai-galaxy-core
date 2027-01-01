'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class ExpansionCapitalAllocator {
  constructor({ config, store, financialAutonomy = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
  }

  allocateForVenture(venture, options = {}) {
    if (!this.financialAutonomy) {
      return { ok: false, reason: 'adapter_unavailable' };
    }

    // Prevent double-funding of the same economic opportunity
    const alreadyFunded = this.store.listAllocations().find(a => a.opportunityId === venture.opportunityId && a.status === 'funded');
    if (alreadyFunded) {
      throw err('conflict.double_funding', `opportunity ${venture.opportunityId} has already been funded (${alreadyFunded.allocationId})`);
    }

    const currency = venture.currency || this.config.defaultCurrency;
    const cap = this.financialAutonomy.computeCapitalPosition(currency, options);
    const devCap = cap.actualCapital.developmentCapitalMinor;

    if (venture.startupBudgetMinor > this.config.maxExpansionBudgetMinor) {
      throw err('limit.exceeded', `startupBudgetMinor (${venture.startupBudgetMinor}) exceeds maxExpansionBudgetMinor (${this.config.maxExpansionBudgetMinor})`);
    }
    if (venture.startupBudgetMinor > devCap) {
      throw err('limit.exceeded', `insufficient development capital above reserve (${devCap} < ${venture.startupBudgetMinor})`);
    }

    // Must pass Stage 6.4 FinancialPermissionManager
    const auth = this.financialAutonomy.checkAuthorization({
      requiredLevel: 'APPROVE_LOCAL',
      scope: 'budget',
      amountMinor: venture.startupBudgetMinor,
      currency,
      grantId: options.grantId,
    });
    if (!auth.allowed) {
      throw err('auth.forbidden', `expansion funding denied by Stage 6.4: ${auth.reason}`);
    }

    const proposed = this.financialAutonomy.proposeBudget({
      ownerUnit: venture.departmentId || venture.ventureId,
      category: 'new_projects',
      allocatedMinor: venture.startupBudgetMinor,
      currency,
      purpose: `Expansion funding for ${venture.name}`,
    }, options);
    const approved = this.financialAutonomy.approveBudget(proposed.budgetId, { grantId: options.grantId });

    const nowIso = options.nowIso || new Date().toISOString();
    const allocationId = `xalloc_${crypto.createHash('sha256').update(`${venture.ventureId}:${venture.opportunityId}:${nowIso}`).digest('hex').slice(0, 10)}`;
    const alloc = {
      allocationId,
      ventureId: venture.ventureId,
      opportunityId: venture.opportunityId,
      budgetId: approved.budgetId,
      amountMinor: venture.startupBudgetMinor,
      currency,
      grantId: auth.grantId,
      status: 'funded',
      createdAt: nowIso,
    };

    this.store.upsertAllocation(alloc);
    return { ok: true, allocation: alloc, budget: approved };
  }
}

module.exports = { ExpansionCapitalAllocator };
