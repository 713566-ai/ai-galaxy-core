'use strict';

const POLICY_DECISIONS = Object.freeze([
  'recommended',
  'conditionally_recommended',
  'needs_review',
  'needs_more_evidence',
  'not_recommended',
  'blocked',
]);

function evaluatePolicy({
  scores,
  securityAnalysis,
  compatibilityAnalysis,
  licenseAnalysis,
  performanceAnalysis,
  riskProfile,
  evidenceSummary,
}) {
  const blockReasons = [];
  const warnings = [];
  const requiredChecks = [];

  // 1. Critical security risk -> blocked
  if (securityAnalysis.criticalCount > 0 || (riskProfile && riskProfile.criticalCount > 0 && securityAnalysis.severity === 'critical')) {
    blockReasons.push('critical_security_risk_detected');
  }

  // 2. Confirmed incompatibility -> blocked
  if (compatibilityAnalysis.status === 'incompatible') {
    blockReasons.push('confirmed_platform_or_runtime_incompatibility');
  }

  // 3. Unknown or unsuitable license -> needs_review
  if (!licenseAnalysis.known || licenseAnalysis.requiresManualReview || licenseAnalysis.autoAdoptionBlocked) {
    warnings.push(`license_requires_review:${licenseAnalysis.normalizedSpdx}`);
    requiredChecks.push('manual_license_review');
  }

  // 4. Missing performance benchmarks -> not_benchmarked
  if (!performanceAnalysis.benchmarked) {
    warnings.push('not_benchmarked');
    requiredChecks.push('sandbox_performance_benchmark');
  }

  // 5. High integration cost -> warning
  if (scores.integrationCostScore < 45) {
    warnings.push('high_integration_cost');
  }

  // 6. Insufficient evidence -> needs_more_evidence
  const insufficientEvidence = scores.confidenceScore < 45 || (evidenceSummary && evidenceSummary.unknownRatio > 0.5);
  if (insufficientEvidence) {
    requiredChecks.push('gather_additional_evidence');
  }

  let decision;
  if (blockReasons.length > 0) {
    decision = 'blocked';
  } else if (insufficientEvidence) {
    decision = 'needs_more_evidence';
  } else if (!licenseAnalysis.known || licenseAnalysis.severity === 'high') {
    decision = 'needs_review';
  } else if (scores.evaluationScore >= 70 && warnings.length === 0) {
    decision = 'recommended';
  } else if (scores.evaluationScore >= 50) {
    decision = 'conditionally_recommended';
  } else {
    decision = 'not_recommended';
  }

  return {
    decision,
    blocked: blockReasons.length > 0,
    blockReasons,
    warnings,
    requiredChecks: Array.from(new Set(requiredChecks)),
    grantsAdoptionPermission: false, // Policy NEVER grants adoption permission
    allowAutoAdoption: false,
  };
}

module.exports = {
  POLICY_DECISIONS,
  evaluatePolicy,
};
