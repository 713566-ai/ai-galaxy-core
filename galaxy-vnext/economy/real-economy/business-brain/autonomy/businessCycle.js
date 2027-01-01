'use strict';

class BusinessCycle {
  constructor({
    config,
    store,
    goalManager,
    opportunityAnalyzer,
    ideaGenerator,
    opportunityRanker,
    businessPlanner,
    resourcePlanner,
    decisionEngine,
    strategyManager,
    learningEngine,
  }) {
    this.config = config;
    this.store = store;
    this.goalManager = goalManager;
    this.opportunityAnalyzer = opportunityAnalyzer;
    this.ideaGenerator = ideaGenerator;
    this.opportunityRanker = opportunityRanker;
    this.businessPlanner = businessPlanner;
    this.resourcePlanner = resourcePlanner;
    this.decisionEngine = decisionEngine;
    this.strategyManager = strategyManager;
    this.learningEngine = learningEngine;
    this._lastCycle = null;
    this._totalCycles = 0;
  }

  runBusinessCycle(options = {}) {
    const maxIter = Math.max(1, Math.min(this.config.maxCycleIterations, Number(options.maxIterations) || 1));
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const cycleLog = [];

    for (let i = 0; i < maxIter; i++) {
      const iterNow = nowMs + i * 1000;

      // 1. Get current goals (or propose one if none)
      let goals = this.goalManager.getBusinessGoals();
      if (goals.length === 0) {
        this.goalManager.proposeAutonomousGoal({ opportunitiesCount: this.store.listOpportunities().length }, { nowMs: iterNow });
        goals = this.goalManager.getBusinessGoals();
      }

      // 2-3. Analyze opportunities & detect information gaps
      const opportunities = this.opportunityAnalyzer.analyzeOpportunities({
        localSignals: options.localSignals,
        marketEvidence: options.marketEvidence,
        nowMs: iterNow,
      });

      // 4. Form new hypotheses / ideas
      const ideas = this.ideaGenerator.generateBusinessIdeas({ opportunities, nowMs: iterNow });

      // 5-6. Score and rank opportunities
      const ranked = this.opportunityRanker.rankOpportunities({ nowMs: iterNow });
      const top = ranked[0] || null;

      let plan = null;
      let decisionRes = null;

      if (top) {
        // 7-9. Create business plan & proposed project + evaluate resources
        if (top.evidenceConfidence >= 30 || options.allowLowConfidencePlan) {
          plan = this.businessPlanner.createBusinessPlan({ opportunityId: top.opportunityId }, { nowMs: iterNow });
          decisionRes = this.decisionEngine.makeBusinessDecision({
            id: `dec_cycle_${top.opportunityId}`,
            decisionType: 'create_business_plan',
            targetId: top.opportunityId,
            reasoning: `Selected top-ranked opportunity ${top.opportunityId} (score=${top.opportunityScore})`,
            evidence: [`opportunityScore=${top.opportunityScore}`, `confidence=${top.evidenceConfidence}`],
            confidence: top.evidenceConfidence,
          }, { ...options, nowMs: iterNow });
        } else {
          decisionRes = this.decisionEngine.makeBusinessDecision({
            id: `dec_research_${top.opportunityId}`,
            decisionType: 'research_opportunity',
            targetId: top.opportunityId,
            reasoning: `Insufficient evidence (confidence=${top.evidenceConfidence}) for ${top.opportunityId}`,
            evidence: ['insufficient_evidence'],
            confidence: top.evidenceConfidence,
          }, { ...options, nowMs: iterNow });
        }
      }

      // 11-12. Review past experiences & propose strategy tuning if needed
      const experiences = this.store.listExperiences();
      let strategyRevision = null;
      if (experiences.length > 0) {
        const evalRes = this.learningEngine.evaluateStrategy(experiences[0].strategy);
        if (evalRes.status !== 'performing_as_expected') {
          strategyRevision = this.strategyManager.recordStrategyRevision({
            strategyId: experiences[0].strategy,
            action: 'tuning_suggested',
            reason: `Cycle ${i + 1} observed strategy status: ${evalRes.status}`,
          }, { nowMs: iterNow });
        }
      }

      cycleLog.push({
        iteration: i + 1,
        goalsCount: goals.length,
        opportunitiesAnalyzed: opportunities.length,
        ideasGenerated: ideas.length,
        topOpportunityId: top ? top.opportunityId : null,
        planId: plan ? plan.id : null,
        decisionId: decisionRes ? decisionRes.decision.id : null,
        decisionAction: decisionRes ? decisionRes.action : null,
        strategyRevision,
      });
    }

    this._totalCycles += 1;
    this._lastCycle = {
      at: new Date(nowMs).toISOString(),
      iterationsRun: cycleLog.length,
      cycleLog,
    };

    return this._lastCycle;
  }

  getStatus() {
    return {
      totalCycles: this._totalCycles,
      maxCycleIterations: this.config.maxCycleIterations,
      backgroundLoopRunning: false,
      lastCycle: this._lastCycle,
    };
  }
}

module.exports = { BusinessCycle };
