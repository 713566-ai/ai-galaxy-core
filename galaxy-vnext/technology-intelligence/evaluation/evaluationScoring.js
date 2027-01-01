'use strict';

const { DEFAULT_EVAL_WEIGHTS, SCORING_VERSION } = require('./evaluationConfig');
const { analyzeQuality } = require('./qualityAnalyzer');
const { analyzeArchitecture } = require('./architectureAnalyzer');
const { analyzeDetailedCompatibility } = require('./compatibilityAnalyzer');
const { analyzeSecurity } = require('./securityAnalyzer');
const { analyzeLicense } = require('./licenseAnalyzer');
const { analyzeDependencies } = require('./dependencyAnalyzer');
const { analyzePerformance } = require('./performanceAnalyzer');
const { estimateBenefitsAndEconomics } = require('./benefitEstimator');
const { buildRiskProfile } = require('./riskAnalyzer');
const { evaluatePolicy } = require('./evaluationPolicy');

function computeWeightedScore(scores, weights) {
  let total = 0;
  let weightSum = 0;
  for (const [k, w] of Object.entries(weights)) {
    const val = Number(scores[k]);
    if (Number.isFinite(val) && Number.isFinite(w) && w > 0) {
      total += val * w;
      weightSum += w;
    }
  }
  return weightSum > 0 ? Math.round(total / weightSum) : 0;
}

function evaluateProfile(profile, versionAndDepAnalysis, options = {}, evalConfig = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const scoringVersion = evalConfig.scoringVersion || SCORING_VERSION;
  const weights = evalConfig.weights || DEFAULT_EVAL_WEIGHTS;

  const quality = analyzeQuality(profile, nowMs);
  const dep = analyzeDependencies(profile, versionAndDepAnalysis);
  const arch = analyzeArchitecture(profile, dep, nowMs);
  const compat = analyzeDetailedCompatibility(profile);
  const security = analyzeSecurity(profile, nowMs);
  const license = analyzeLicense(profile);
  const perf = analyzePerformance(profile, options);
  const benefit = estimateBenefitsAndEconomics(profile, arch, dep);
  const riskProfile = buildRiskProfile({
    profile,
    quality,
    arch,
    compat,
    security,
    license,
    dep,
    perf,
  });

  const unknowns = Array.from(new Set([
    ...quality.unknowns,
    ...(compat.status === 'unknown' ? ['platform_compatibility'] : []),
    ...(security.assessmentStatus === 'not_assessed' ? ['security_assessment'] : []),
    ...(!license.known ? ['license'] : []),
    ...(!perf.benchmarked ? ['performance_benchmark'] : []),
  ]));

  const unknownPenalty = unknowns.length * 10;
  const baseConfidence = profile.enrichment && Number.isFinite(profile.enrichment.evidenceScore)
    ? Math.round(profile.enrichment.evidenceScore * 100)
    : 50;
  const confidenceScore = Math.max(0, Math.min(100, Math.round((baseConfidence + (100 - unknownPenalty)) / 2)));

  const scores = {
    qualityScore: quality.qualityScore,
    securityScore: security.securityScore,
    architectureScore: arch.architectureScore,
    compatibilityScore: compat.score,
    licenseScore: license.licenseScore,
    dependencyScore: dep.dependencyScore,
    performanceScore: perf.performanceScore,
    benefitScore: benefit.benefitScore,
    maintenanceScore: quality.maintenanceScore,
    integrationCostScore: benefit.integrationCostScore,
    confidenceScore,
  };

  let evaluationScore = computeWeightedScore(scores, weights);

  // Policy-based score cap: high benefit/popularity must NOT override critical risk, unknown license, or incompatibility
  if (security.criticalCount > 0 || compat.status === 'incompatible' || arch.worldStateConflict) {
    evaluationScore = Math.min(evaluationScore, 25);
  } else if (!license.known) {
    evaluationScore = Math.min(evaluationScore, 55);
  }

  scores.evaluationScore = evaluationScore;

  const evidence = [
    ...quality.evidence,
    ...arch.evidence,
    ...security.evidence,
  ].slice(0, evalConfig.maxEvidenceItems || 40);

  const policy = evaluatePolicy({
    scores,
    securityAnalysis: security,
    compatibilityAnalysis: compat,
    licenseAnalysis: license,
    performanceAnalysis: perf,
    riskProfile,
    evidenceSummary: { unknownRatio: unknowns.length / 8 },
  });

  return {
    scoringVersion,
    evaluatedAt: new Date(nowMs).toISOString(),
    scores,
    unknowns,
    evidence,
    analyses: {
      quality,
      architecture: arch,
      compatibility: compat,
      security,
      license,
      dependencies: dep,
      performance: perf,
      benefit,
    },
    riskProfile,
    policy,
  };
}

module.exports = {
  computeWeightedScore,
  evaluateProfile,
};
