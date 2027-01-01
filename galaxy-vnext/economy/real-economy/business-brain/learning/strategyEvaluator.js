'use strict';

class StrategyEvaluator {
  evaluateStrategy(strategyName, experiences = []) {
    const matching = experiences.filter(e => e.strategy === strategyName);
    if (matching.length === 0) {
      return {
        strategy: strategyName,
        sampleCount: 0,
        status: 'insufficient_data',
        modelInvalidated: false,
      };
    }

    const simulatedOnly = matching.every(e => e.outcomeType === 'simulated_outcome');
    const failures = matching.filter(e => (e.failureReasons || []).length > 0).length;
    const observedFailures = matching.filter(
      e => e.outcomeType === 'observed_outcome' && (e.failureReasons || []).length > 0
    ).length;

    // A single failed simulation never proves a business model is non-viable
    const modelInvalidated = observedFailures >= 2;
    const status = modelInvalidated
      ? 'needs_major_revision'
      : (failures > 0 ? 'needs_tuning' : 'performing_as_expected');

    return {
      strategy: strategyName,
      sampleCount: matching.length,
      simulatedOnly,
      failures,
      observedFailures,
      modelInvalidated,
      status,
    };
  }
}

module.exports = { StrategyEvaluator };
