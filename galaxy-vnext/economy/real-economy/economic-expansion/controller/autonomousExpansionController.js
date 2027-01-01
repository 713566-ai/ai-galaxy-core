'use strict';

const { EXPANSION_CYCLE_PHASES } = require('../contracts/expansionSchema');

class AutonomousExpansionController {
  constructor({
    config,
    store,
    discovery,
    ventureCreator,
    networkExpander,
    marketIntelligence,
    capitalAllocator,
    economicLearning = null,
  }) {
    this.config = config;
    this.store = store;
    this.discovery = discovery;
    this.ventureCreator = ventureCreator;
    this.networkExpander = networkExpander;
    this.marketIntelligence = marketIntelligence;
    this.capitalAllocator = capitalAllocator;
    this.economicLearning = economicLearning;
  }

  runExpansionCycle(input = {}, options = {}) {
    const idemp = options.idempotencyKey ? String(options.idempotencyKey) : null;
    if (idemp) {
      const dup = this.store.listCycles().find(c => c.idempotencyKey === idemp);
      if (dup) return { cycle: dup, deduplicated: true };
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const cycleId = `xcyc_${this.store.listCycles().length + 1}`;

    if (this.config.expansionPaused === true) {
      const pausedCycle = {
        cycleId,
        idempotencyKey: idemp,
        status: 'paused',
        phasesExecuted: ['OBSERVE'],
        establishedVentures: [],
        createdAt: nowIso,
      };
      this.store.appendCycle(pausedCycle);
      return { cycle: pausedCycle, deduplicated: false };
    }

    // 1. OBSERVE & 2. DISCOVER
    const discoveredOpps = this.discovery.discoverOpportunities({ signals: input.signals || [] }, options);

    // 3. EVALUATE & 4. PRIORITIZE
    const markets = this.marketIntelligence.evaluateMarkets(input.markets || [], options);
    const network = this.networkExpander.analyzeAndExpandNetwork(input.network || {}, options);

    const eligible = discoveredOpps
      .filter(o => o.status === 'evaluated')
      .sort((a, b) => ((b.expectedProfitMinor * b.confidence) - (a.expectedProfitMinor * a.confidence)) || a.opportunityId.localeCompare(b.opportunityId))
      .slice(0, this.config.maxNewVenturesPerCycle);

    // 5. APPROVE, 6. ALLOCATE, 7. ESTABLISH
    const establishedVentures = [];
    const skipped = [];
    for (const opp of eligible) {
      const { venture } = this.ventureCreator.createFromOpportunity(opp.opportunityId, options);
      if (venture.stage === 'EVALUATED') {
        this.ventureCreator.transitionStage(venture.ventureId, 'APPROVED', options);
      }

      try {
        const fundRes = this.capitalAllocator.allocateForVenture(venture, options);
        if (!fundRes.ok) {
          skipped.push({ ventureId: venture.ventureId, reason: fundRes.reason });
          continue;
        }
        venture.budgetId = fundRes.budget.budgetId;
        this.ventureCreator.transitionStage(venture.ventureId, 'FUNDED', options);
        this.ventureCreator.transitionStage(venture.ventureId, 'ESTABLISHED', options);
        this.ventureCreator.transitionStage(venture.ventureId, 'OPERATING', options);
        opp.status = 'funded';
        this.store.upsertOpportunity(opp);
        establishedVentures.push(venture);
      } catch (e) {
        skipped.push({ ventureId: venture.ventureId, reason: e.message });
      }
    }

    // 8. MONITOR, 9. LEARN, 10. OPTIMIZE
    if (this.economicLearning && typeof this.economicLearning.recordExperience === 'function') {
      for (const v of establishedVentures) {
        this.economicLearning.recordExperience({
          category: 'business_decision',
          strategyName: v.businessPlan.strategyName,
          departmentId: v.departmentId,
          ventureId: v.ventureId,
          decisionSummary: `Expanded venture ${v.name}`,
          expectedOutcomeMinor: v.expectedProfitMinor,
          actualOutcomeMinor: v.actualMetrics.profitMinor,
          costMinor: v.startupBudgetMinor,
          currency: v.currency,
          success: true,
          idempotencyKey: `learn_exp_${v.ventureId}`,
        }, options);
      }
    }

    const cycle = {
      cycleId,
      idempotencyKey: idemp,
      status: 'completed',
      phasesExecuted: [...EXPANSION_CYCLE_PHASES],
      discoveredCount: discoveredOpps.length,
      marketsEvaluatedCount: markets.length,
      networkLinksCreated: network.newLinksCreated,
      establishedVentures: establishedVentures.map(v => v.ventureId),
      skipped,
      createdAt: nowIso,
    };

    this.store.appendCycle(cycle);
    return { cycle, deduplicated: false, network, markets, establishedVentures };
  }
}

module.exports = { AutonomousExpansionController };
