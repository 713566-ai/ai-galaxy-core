'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class AdaptiveBusinessManager {
  constructor({ config, store, financialAutonomy = null, sales = null, selfSustaining = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
    this.sales = sales;
    this.selfSustaining = selfSustaining;
  }

  applyAdaptation(proposal = {}, options = {}) {
    const idemp = proposal.idempotencyKey ? String(proposal.idempotencyKey) : null;
    if (!idemp) throw err('validation.invalid', 'idempotencyKey is required for economic adaptation');

    // Prevent re-applying the same economic adaptation decision
    const existing = this.store.listAdaptations().find(a => a.idempotencyKey === idemp);
    if (existing) {
      return { adaptation: existing, deduplicated: true };
    }

    const kind = String(proposal.kind || 'priority_shift');
    const nowIso = options.nowIso || new Date().toISOString();

    // Enforce bounded parameter changes (no uncontrolled price/budget jumps)
    if (kind === 'price_adjustment') {
      const ratio = Math.abs(Number(proposal.adjustmentRatio || 0));
      if (!Number.isFinite(ratio) || ratio > this.config.maxPriceAdjustmentRatio) {
        throw err('policy.limit_exceeded', `price adjustment ratio ${ratio} exceeds maxPriceAdjustmentRatio (${this.config.maxPriceAdjustmentRatio})`);
      }
    }

    if (kind === 'budget_optimization') {
      const shiftRatio = Math.abs(Number(proposal.shiftRatio || 0));
      if (!Number.isFinite(shiftRatio) || shiftRatio > this.config.maxBudgetShiftRatio) {
        throw err('policy.limit_exceeded', `budget shift ratio ${shiftRatio} exceeds maxBudgetShiftRatio (${this.config.maxBudgetShiftRatio})`);
      }
      // Enforce Stage 6.4 permission check if financialAutonomy is attached
      if (this.financialAutonomy && typeof this.financialAutonomy.checkAuthorization === 'function') {
        const auth = this.financialAutonomy.checkAuthorization({
          requiredLevel: 'APPROVE_LOCAL',
          scope: 'budget',
          amountMinor: Number(proposal.amountMinor || 0),
          currency: proposal.currency || this.config.defaultCurrency,
          grantId: options.grantId,
        });
        if (!auth.allowed) {
          throw err('auth.forbidden', `budget adaptation denied by Stage 6.4: ${auth.reason}`);
        }
      }
    }

    const adaptationId = `eadapt_${crypto.createHash('sha256').update(`${kind}:${idemp}`).digest('hex').slice(0, 12)}`;
    const adaptation = {
      adaptationId,
      idempotencyKey: idemp,
      kind,
      targetId: proposal.targetId || null,
      rationale: String(proposal.rationale || 'Strategy learning feedback'),
      parameters: proposal.parameters || {},
      applied: true,
      financialConstraintsChecked: true,
      createdAt: nowIso,
    };

    this.store.upsertAdaptation(adaptation);
    this.store.appendAuditEvent({
      kind: 'business_adaptation_applied',
      details: { adaptationId, kind, idempotencyKey: idemp },
    });

    return { adaptation, deduplicated: false };
  }
}

module.exports = { AdaptiveBusinessManager };
