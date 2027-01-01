'use strict';

const { validateDecision } = require('../contracts/strategySchema');
const { checkAutonomyPolicy } = require('./autonomyPolicy');

function validateBusinessDecisionRecord(decision, options = {}) {
  const schemaCheck = validateDecision(decision);
  const violations = [...schemaCheck.errors];

  try {
    checkAutonomyPolicy(decision && decision.decisionType, options);
  } catch (e) {
    violations.push(e.message);
  }

  if (decision && decision.status === 'executed' && decision.plannedOnly === true) {
    violations.push('cannot_mark_planned_only_decision_as_executed');
  }
  if (decision && decision.decisionType === 'create_business_plan' && decision.confidence < 30 && !options.allowLowConfidencePlan) {
    violations.push('confidence_too_low_for_business_plan');
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

module.exports = { validateBusinessDecisionRecord };
