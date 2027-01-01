'use strict';

const { err } = require('../../../../kernel/errors');
const { OUTCOME_TYPES } = require('../contracts/learningSchema');

class BusinessExperienceStore {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  recordExperience(input = {}, options = {}) {
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'experience input must be an object');
    const hypothesis = typeof input.hypothesis === 'string' ? input.hypothesis.trim().slice(0, 300) : '';
    const strategy = typeof input.strategy === 'string' ? input.strategy.trim().slice(0, 120) : '';
    if (!hypothesis) throw err('validation.invalid', 'hypothesis is required');
    if (!strategy) throw err('validation.invalid', 'strategy is required');

    const outcomeType = input.outcomeType || 'simulated_outcome';
    if (!OUTCOME_TYPES.includes(outcomeType)) {
      throw err('validation.invalid', `invalid outcomeType: ${outcomeType}`);
    }
    if (outcomeType === 'externally_verified_outcome' && !options.externalVerifier) {
      throw err('auth.forbidden', 'externally_verified_outcome is unavailable in Stage 6.1 without external verifier');
    }

    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 64)
      : `exp_${this.store.listExperiences().length + 1}`;
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const exp = {
      id,
      hypothesis,
      strategy,
      dataUsed: Array.isArray(input.dataUsed) ? [...input.dataUsed] : [],
      expectedOutcome: input.expectedOutcome || {},
      actualOutcome: input.actualOutcome || {},
      outcomeType,
      isForecast: outcomeType === 'simulated_outcome',
      failureReasons: Array.isArray(input.failureReasons) ? [...input.failureReasons] : [],
      successDecisions: Array.isArray(input.successDecisions) ? [...input.successDecisions] : [],
      recommendations: Array.isArray(input.recommendations) ? [...input.recommendations] : [],
      createdAt: nowIso,
    };

    this.store.setExperience(exp);
    this.store.saveAll();
    return this.store.getExperience(id);
  }
}

module.exports = { BusinessExperienceStore };
