'use strict';

const { IMPROVEMENT_PHASES } = require('../contracts/learningSchema');

class AutonomousImprovementLoop {
  constructor({ config, store, memory, analyzer, strategyEngine, predictor, adapter }) {
    this.config = config;
    this.store = store;
    this.memory = memory;
    this.analyzer = analyzer;
    this.strategyEngine = strategyEngine;
    this.predictor = predictor;
    this.adapter = adapter;
  }

  runCycle(options = {}) {
    const nowIso = options.nowIso || new Date().toISOString();
    const cycleId = options.cycleId || `lcyc_${this.store.listCycles().length + 1}`;
    const cycleKey = options.idempotencyKey || cycleId;

    // 1. OBSERVE
    const experiences = this.memory.getExperiences();
    // 2. ANALYZE
    const analysis = this.analyzer.analyze({ nowIso });
    // 3. LEARN
    const learning = this.strategyEngine.learnFromHistory({ nowIso });
    // 4. PLAN
    const forecast = this.predictor.forecast({}, { nowIso });
    // 5. EVALUATE
    const plannedAdaptations = [];
    if (learning.deprecated && learning.deprecated.length > 0) {
      plannedAdaptations.push({
        idempotencyKey: `${cycleKey}:retire:${learning.deprecated[0]}`,
        kind: 'priority_shift',
        targetId: learning.deprecated[0],
        rationale: `Deprioritize ineffective strategy ${learning.deprecated[0]}`,
        parameters: { action: 'deprioritize' },
      });
    }
    if (learning.proven && learning.proven.length > 0) {
      plannedAdaptations.push({
        idempotencyKey: `${cycleKey}:boost:${learning.proven[0]}`,
        kind: 'production_plan_adjustment',
        targetId: learning.proven[0],
        rationale: `Prioritize proven strategy ${learning.proven[0]}`,
        parameters: { action: 'increase_priority' },
      });
    }

    // 6. ADAPT
    const appliedAdaptations = [];
    for (const p of plannedAdaptations) {
      try {
        const res = this.adapter.applyAdaptation(p, options);
        appliedAdaptations.push(res);
      } catch (e) {
        appliedAdaptations.push({ blocked: true, reason: e.message });
      }
    }

    // 7. VERIFY
    const verified = appliedAdaptations.every(a => a.blocked !== true);
    const cycleRecord = {
      cycleId,
      phasesExecuted: [...IMPROVEMENT_PHASES],
      observedCount: experiences.length,
      analysisStatus: analysis.status,
      learningStatus: learning.status,
      forecastStatus: forecast.status || 'computed',
      adaptationsCount: appliedAdaptations.length,
      verified,
      createdAt: nowIso,
    };

    this.store.appendCycle(cycleRecord);
    return {
      cycle: cycleRecord,
      analysis,
      learning,
      forecast,
      appliedAdaptations,
    };
  }
}

module.exports = { AutonomousImprovementLoop };
