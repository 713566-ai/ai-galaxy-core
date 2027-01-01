'use strict';

const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class BusinessBrainFeedback {
  constructor({ config, store, businessBrain = null }) {
    this.config = config;
    this.store = store;
    this.businessBrain = businessBrain;
  }

  reportSalesOutcome(input = {}, options = {}) {
    assertSalesOperationAllowed('sales.learning_feedback', this.config, options);
    if (!this.businessBrain || typeof this.businessBrain.recordBusinessExperience !== 'function') {
      return { ok: false, reason: 'adapter_unavailable' };
    }

    // Never pass simulated sales as externally_verified_outcome
    const outcomeType = input.isSimulated === true
      ? 'simulated_outcome'
      : 'observed_outcome';

    const exp = this.businessBrain.recordBusinessExperience({
      hypothesis: input.hypothesis || `Sales strategy ${input.strategyName || 'autonomous_sales'} fits observed demand`,
      strategy: input.strategy || input.strategyName || 'autonomous_sales_strategy',
      outcomeType,
      revenueDeltaMinor: Number.isInteger(input.revenueDeltaMinor) ? input.revenueDeltaMinor : 0,
      costDeltaMinor: Number.isInteger(input.costDeltaMinor) ? input.costDeltaMinor : 0,
      currency: input.currency || this.config.defaultCurrency,
      lessonsLearned: Array.isArray(input.lessonsLearned) && input.lessonsLearned.length > 0
        ? input.lessonsLearned
        : ['Observed sales pipeline outcome recorded'],
      evidence: input.evidence || 'sales_pipeline_observation',
    }, options);

    this.store.appendEvent({
      kind: 'business_brain_feedback_sent',
      details: { experienceId: exp.id, outcomeType },
    });
    return { ok: true, experience: exp };
  }
}

module.exports = { BusinessBrainFeedback };
