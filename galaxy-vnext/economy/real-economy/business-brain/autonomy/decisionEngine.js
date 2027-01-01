'use strict';

const { err } = require('../../../../kernel/errors');
const { DECISION_TYPES } = require('../contracts/strategySchema');
const { checkAutonomyPolicy } = require('./autonomyPolicy');
const { validateBusinessDecisionRecord } = require('./decisionValidator');

class DecisionEngine {
  constructor({ config, store, resourcePlanner }) {
    this.config = config;
    this.store = store;
    this.resourcePlanner = resourcePlanner;
  }

  makeBusinessDecision(input = {}, options = {}) {
    checkAutonomyPolicy(input.decisionType || 'research_opportunity', options);

    const decisionType = input.decisionType;
    if (!DECISION_TYPES.includes(decisionType)) {
      throw err('validation.invalid', `invalid decisionType: ${decisionType}`);
    }
    const reasoning = typeof input.reasoning === 'string' ? input.reasoning.trim() : '';
    if (!reasoning) throw err('validation.invalid', 'decision reasoning is required');

    const evidence = Array.isArray(input.evidence) ? [...input.evidence] : [];
    const confidence = Number.isFinite(Number(input.confidence))
      ? Math.max(0, Math.min(100, Number(input.confidence)))
      : (evidence.length > 0 ? 60 : 25);

    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 80)
      : `dec_${decisionType}_${input.targetId || (this.store.listDecisions().length + 1)}`;

    // Deduplicate identical decisions
    const existing = this.store.getDecision(id);
    if (existing) {
      return { action: 'deduplicated', decision: existing };
    }

    const requiredResources = this.resourcePlanner.evaluateResources({
      estimatedCostMinor: input.estimatedCostMinor || 0,
      currency: input.currency || 'USD',
      nowMs: options.nowMs,
    });

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const draft = {
      id,
      decisionType,
      targetId: input.targetId || null,
      reasoning,
      evidence,
      confidence,
      expectedOutcome: input.expectedOutcome || 'planned_local_step',
      risks: Array.isArray(input.risks) ? [...input.risks] : [],
      requiredResources,
      plannedOnly: true,
      policyResult: null,
      createdAt: nowIso,
      status: 'planned', // Never claims a planned action is executed
    };

    const validation = validateBusinessDecisionRecord(draft, options);
    draft.policyResult = validation;
    if (!validation.valid) {
      draft.status = 'rejected';
    }

    this.store.setDecision(draft);
    this.store.saveAll();
    return { action: 'created', decision: this.store.getDecision(id) };
  }
}

module.exports = { DecisionEngine };
