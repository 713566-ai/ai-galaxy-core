'use strict';

function buildEvaluationReport({
  evaluationId,
  technologyId,
  technologyVersion,
  inputFingerprint,
  scored,
  alternatives = [],
}) {
  return {
    evaluationId,
    technologyId,
    technologyVersion: technologyVersion || 'unknown',
    evaluatedAt: scored.evaluatedAt,
    scoringVersion: scored.scoringVersion,
    inputFingerprint,
    overallScore: scored.scores.evaluationScore,
    scores: scored.scores,
    confidence: scored.scores.confidenceScore,
    unknowns: scored.unknowns,
    evidence: scored.evidence,
    risks: scored.riskProfile,
    incompatibilities: scored.analyses.compatibility.status === 'incompatible'
      ? scored.analyses.compatibility.notes
      : [],
    licenseInfo: scored.analyses.license,
    dependencyAnalysis: scored.analyses.dependencies,
    benefitAnalysis: scored.analyses.benefit,
    integrationCost: {
      score: scored.scores.integrationCostScore,
      complexity: scored.analyses.architecture.integrationComplexity,
      virtualEconomics: scored.analyses.benefit.virtualEconomicModel,
    },
    alternatives,
    recommendation: scored.policy.decision,
    blockReasons: scored.policy.blockReasons,
    warnings: scored.policy.warnings,
    requiredChecks: scored.policy.requiredChecks,
    grantsAdoptionPermission: false,
    allowCodeExecution: false,
  };
}

module.exports = { buildEvaluationReport };
