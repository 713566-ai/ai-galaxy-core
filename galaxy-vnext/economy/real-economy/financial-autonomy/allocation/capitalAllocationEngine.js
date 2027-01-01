'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class CapitalAllocationEngine {
  constructor({ config, store, capitalManager, permissionManager }) {
    this.config = config;
    this.store = store;
    this.capitalManager = capitalManager;
    this.permissionManager = permissionManager;
  }

  allocateCapital(candidates = [], options = {}) {
    assertAutonomySafety(this.config, 'allocation.plan', options);
    if (!Array.isArray(candidates) || candidates.length === 0) {
      throw err('validation.invalid', 'at least one allocation candidate is required');
    }

    const currency = options.currency || this.config.defaultCurrency;
    const capPos = this.capitalManager.computeCapitalPosition(currency, options);
    const devCapital = capPos.actualCapital.developmentCapitalMinor;

    const ranked = candidates.map((c, idx) => {
      const requestedMinor = Number.isSafeInteger(c.requestedMinor) ? c.requestedMinor : 0;
      const expectedReturnRatio = Number.isFinite(Number(c.expectedReturnRatio)) ? Number(c.expectedReturnRatio) : 0.2;
      const uncertainty = Number.isFinite(Number(c.uncertainty)) ? Math.max(0, Math.min(1, Number(c.uncertainty))) : 0.4;
      const confidence = Number.isFinite(Number(c.confidence)) ? Math.max(0, Math.min(1, Number(c.confidence))) : 0.5;
      const score = Math.round(((expectedReturnRatio * confidence) - uncertainty * 0.3) * 1000) / 1000;
      return { c, idx, requestedMinor, expectedReturnRatio, uncertainty, confidence, score };
    }).sort((a, b) => (b.score - a.score) || a.idx - b.idx);

    let remainingMinor = devCapital;
    const decisions = [];
    const nowIso = options.nowIso || new Date().toISOString();

    for (const item of ranked) {
      const allocationId = `alloc_${crypto.createHash('sha256').update(`${item.c.projectId || item.c.name}:${nowIso}:${item.idx}`).digest('hex').slice(0, 10)}`;
      let status = 'proposed';
      let reason = 'within_development_capital_and_reserve_limits';
      let allocatedMinor = item.requestedMinor;

      if (item.requestedMinor <= 0) {
        status = 'rejected';
        allocatedMinor = 0;
        reason = 'invalid_requested_amount';
      } else if (item.requestedMinor > remainingMinor) {
        status = 'rejected_insufficient_liquidity';
        allocatedMinor = 0;
        reason = `exceeds_available_development_capital (${remainingMinor} < ${item.requestedMinor})`;
      } else {
        remainingMinor -= item.requestedMinor;
      }

      const decision = {
        allocationId,
        projectId: item.c.projectId || null,
        name: item.c.name || item.c.projectId || `Candidate ${item.idx + 1}`,
        currency,
        requestedMinor: item.requestedMinor,
        allocatedMinor,
        inputs: {
          availableDevelopmentCapitalMinor: devCapital,
          financialReserveMinor: capPos.actualCapital.financialReserveMinor,
        },
        assumptions: item.c.assumptions || ['Expected return is unguaranteed forecast only'],
        expectedOutcome: { expectedReturnRatio: item.expectedReturnRatio, isGuaranteed: false },
        risks: { uncertainty: item.uncertainty },
        confidence: item.confidence,
        reason,
        requiredPermission: 'APPROVE_LOCAL',
        status,
        createdAt: nowIso,
      };
      this.store.upsertAllocation(decision);
      decisions.push(decision);
    }

    this.store.appendAuditEvent({
      kind: 'capital_allocation_planned',
      details: { currency, candidates: decisions.length, remainingDevCapitalMinor: remainingMinor },
    });

    return {
      currency,
      developmentCapitalMinor: devCapital,
      remainingDevelopmentCapitalMinor: remainingMinor,
      decisions,
    };
  }
}

module.exports = { CapitalAllocationEngine };
