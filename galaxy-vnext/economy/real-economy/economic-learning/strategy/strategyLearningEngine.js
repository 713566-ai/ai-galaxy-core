'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { validateLearnedStrategy } = require('../contracts/learningSchema');

class StrategyLearningEngine {
  constructor({ config, store, outcomeAnalyzer }) {
    this.config = config;
    this.store = store;
    this.outcomeAnalyzer = outcomeAnalyzer;
  }

  formHypothesis(input = {}, options = {}) {
    if (!input || !input.strategyName || !input.hypothesis) {
      throw err('validation.invalid', 'strategyName and hypothesis are required');
    }
    const strategyName = String(input.strategyName).trim();
    const strategyId = input.strategyId || `lstrat_${crypto.createHash('sha256').update(strategyName).digest('hex').slice(0, 10)}`;
    const existing = this.store.getStrategy(strategyId);
    const nowIso = options.nowIso || new Date().toISOString();

    const strategy = validateLearnedStrategy({
      strategyId,
      strategyName,
      hypothesis: String(input.hypothesis).trim(),
      status: existing ? existing.status : 'hypothesis',
      samples: existing ? existing.samples : 0,
      winRate: existing ? existing.winRate : 0,
      avgReturnMinor: existing ? existing.avgReturnMinor : 0,
      riskScore: existing ? existing.riskScore : 0.5,
      effectivenessScore: existing ? existing.effectivenessScore : 0.5,
      recommendedAction: existing ? existing.recommendedAction : 'test_in_bounded_scope',
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertStrategy(strategy);
    return strategy;
  }

  learnFromHistory(options = {}) {
    const analysis = this.outcomeAnalyzer.analyze(options);
    if (analysis.status === 'insufficient_data') {
      return { status: 'insufficient_data', updatedStrategies: [], deprecated: [], proven: [] };
    }

    const experiences = this.store.listExperiences();
    const grouped = new Map();
    for (const exp of experiences) {
      const k = exp.strategyName || 'default_strategy';
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(exp);
    }

    const updatedStrategies = [];
    const deprecated = [];
    const proven = [];
    const nowIso = options.nowIso || new Date().toISOString();

    for (const [sName, list] of Array.from(grouped.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      const wins = list.filter(x => x.success).length;
      const winRate = Math.round((wins / list.length) * 1000) / 1000;
      const totalNet = list.reduce((a, x) => a + (x.actualOutcomeMinor || 0), 0);
      const totalCost = list.reduce((a, x) => a + (x.costMinor || 0), 0);
      const avgReturnMinor = Math.round(totalNet / list.length);
      const lossRatio = totalCost > 0 ? totalNet / totalCost : (totalNet < 0 ? -1 : 0);

      // Risk: fraction of negative outcomes + normalized variance spread
      const riskScore = Math.round(Math.max(0.05, Math.min(0.95, 1 - winRate * 0.7)) * 1000) / 1000;
      const effectivenessScore = Math.round(Math.max(0, Math.min(1, winRate * 0.65 + (totalNet > 0 ? 0.35 : 0))) * 1000) / 1000;

      let status = 'testing';
      let recommendedAction = 'continue_monitored_execution';
      if (list.length >= 2 && (winRate < 0.35 || lossRatio <= this.config.ineffectiveThresholdRatio) && totalNet < 0) {
        status = 'deprecated';
        recommendedAction = 'retire_ineffective_strategy';
        deprecated.push(sName);
      } else if (list.length >= 2 && winRate >= 0.65 && totalNet > 0) {
        status = 'proven';
        recommendedAction = 'reuse_and_prioritize_strategy';
        proven.push(sName);
      }

      const strategyId = `lstrat_${crypto.createHash('sha256').update(sName).digest('hex').slice(0, 10)}`;
      const existing = this.store.getStrategy(strategyId);
      const rec = validateLearnedStrategy({
        strategyId,
        strategyName: sName,
        hypothesis: (existing && existing.hypothesis) || `Observed strategy ${sName} generates positive net return`,
        status,
        samples: list.length,
        winRate,
        avgReturnMinor,
        riskScore,
        effectivenessScore,
        recommendedAction,
        createdAt: (existing && existing.createdAt) || nowIso,
        updatedAt: nowIso,
      });
      this.store.upsertStrategy(rec);
      updatedStrategies.push(rec);
    }

    updatedStrategies.sort((a, b) => (b.effectivenessScore - a.effectivenessScore) || a.strategyName.localeCompare(b.strategyName));

    this.store.appendAuditEvent({
      kind: 'strategies_learned_from_history',
      details: { count: updatedStrategies.length, provenCount: proven.length, deprecatedCount: deprecated.length },
    });

    return {
      status: 'learned',
      updatedStrategies,
      proven,
      deprecated,
      bestStrategy: updatedStrategies[0] || null,
    };
  }

  compareStrategies() {
    return this.store.listStrategies()
      .sort((a, b) => (b.effectivenessScore - a.effectivenessScore) || a.strategyName.localeCompare(b.strategyName));
  }
}

module.exports = { StrategyLearningEngine };
