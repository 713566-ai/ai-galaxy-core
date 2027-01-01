'use strict';

class OutcomeAnalyzer {
  analyzeOutcome(experience) {
    if (!experience) return null;
    const expected = experience.expectedOutcome || {};
    const actual = experience.actualOutcome || {};

    const discrepancies = [];
    for (const key of Object.keys(expected)) {
      if (actual[key] !== undefined && actual[key] !== expected[key]) {
        discrepancies.push({ metric: key, expected: expected[key], actual: actual[key] });
      }
    }

    const isSimulated = experience.outcomeType === 'simulated_outcome';
    return {
      experienceId: experience.id,
      strategy: experience.strategy,
      outcomeType: experience.outcomeType,
      isForecastOnly: isSimulated,
      discrepancies,
      failureReasons: experience.failureReasons || [],
      successDecisions: experience.successDecisions || [],
      recommendation: discrepancies.length > 0
        ? 'revise_assumptions_and_gather_more_evidence'
        : 'continue_monitoring',
    };
  }
}

module.exports = { OutcomeAnalyzer };
