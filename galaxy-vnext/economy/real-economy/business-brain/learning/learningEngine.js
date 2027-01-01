'use strict';

const { err } = require('../../../../kernel/errors');
const { BusinessExperienceStore } = require('./businessExperienceStore');
const { OutcomeAnalyzer } = require('./outcomeAnalyzer');
const { StrategyEvaluator } = require('./strategyEvaluator');

class LearningEngine {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
    this.experienceStore = new BusinessExperienceStore({ config, store });
    this.outcomeAnalyzer = new OutcomeAnalyzer();
    this.strategyEvaluator = new StrategyEvaluator();
  }

  recordBusinessExperience(input, options = {}) {
    return this.experienceStore.recordExperience(input, options);
  }

  analyzeBusinessOutcome(experienceId) {
    const exp = this.store.getExperience(experienceId);
    if (!exp) throw err('not_found', `business experience not found: ${experienceId}`);
    return this.outcomeAnalyzer.analyzeOutcome(exp);
  }

  evaluateStrategy(strategyName) {
    if (typeof strategyName !== 'string' || !strategyName.trim()) {
      throw err('validation.invalid', 'strategyName is required');
    }
    return this.strategyEvaluator.evaluateStrategy(strategyName.trim(), this.store.listExperiences());
  }
}

module.exports = { LearningEngine };
