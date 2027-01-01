'use strict';

const { EVALUATION_WEIGHTS, EVALUATION_ALGORITHM_VERSION } = require('./evaluationSchema');
const { analyzeCompatibility } = require('./compatibilityAnalyzer');
const {
  analyzeLicenseRisk,
  analyzeDependencyRisk,
  analyzeSecurityRisk,
  analyzeResourceAndComplexity,
} = require('./riskAnalyzer');

function computeConfidenceAndUnknowns(record) {
  const facts = record.confirmedFacts || {};
  const unknowns = [];
  let points = 0;

  if (facts.description && facts.description !== 'unknown') points += 15;
  else unknowns.push('description');

  if (record.purpose && record.purpose !== 'unknown') points += 15;
  else unknowns.push('purpose');

  if (Array.isArray(record.capabilities) && record.capabilities.length > 0) points += 15;
  else unknowns.push('capabilities');

  if (facts.language && facts.language !== 'unknown') points += 10;
  else unknowns.push('language');

  if (Array.isArray(facts.platforms) && facts.platforms.length > 0) points += 10;
  else unknowns.push('platforms');

  if (Array.isArray(facts.dependencies) && (facts.dependencies.length > 0 || (record.purpose && record.purpose !== 'unknown'))) {
    points += 10;
  } else {
    unknowns.push('dependencies');
  }

  if (facts.license && facts.license.verificationStatus === 'verified_spdx') points += 15;
  else unknowns.push('verified_license');

  const ts = facts.timestamps || {};
  if (ts.pushedAt || ts.updatedAt) points += 10;
  else unknowns.push('maintenance_timestamps');

  return { confidence: Math.max(0, Math.min(100, points)), unknowns };
}

function scoreTechnology(record, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const evaluatedAt = new Date(nowMs).toISOString();
  const facts = record.confirmedFacts || {};
  const { confidence, unknowns } = computeConfidenceAndUnknowns(record);

  const compatibility = analyzeCompatibility(record);
  const license = analyzeLicenseRisk(record);
  const dependency = analyzeDependencyRisk(record);
  const security = analyzeSecurityRisk(record, nowMs);
  const resComp = analyzeResourceAndComplexity(record, compatibility);

  // 1. Galaxy Utility
  const dirCount = compatibility.matchedDirections.length;
  const capCount = Array.isArray(record.capabilities) ? record.capabilities.length : 0;
  const galaxyUtilityScore = Math.min(100, dirCount * 20 + Math.min(25, capCount * 8) + (record.purpose !== 'unknown' ? 15 : 0));

  // 3. Technical Maturity (based on release/timestamps/docs, NEVER stars)
  const ts = facts.timestamps || {};
  let maturityScore = 30;
  if (ts.createdAt && ts.pushedAt) {
    const spanDays = Math.max(0, (Date.parse(ts.pushedAt) - Date.parse(ts.createdAt)) / (1000 * 60 * 60 * 24));
    if (spanDays >= 180) maturityScore += 30;
    else if (spanDays >= 30) maturityScore += 15;
  }
  if (facts.license && facts.license.verificationStatus === 'verified_spdx') maturityScore += 20;
  if (facts.description && facts.description !== 'unknown' && facts.description.length >= 30) maturityScore += 20;
  maturityScore = Math.min(100, maturityScore);

  // 4. Maintenance Activity
  let maintenanceScore = 30;
  const pushedMs = ts.pushedAt ? Date.parse(ts.pushedAt) : (ts.updatedAt ? Date.parse(ts.updatedAt) : NaN);
  if (Number.isFinite(pushedMs)) {
    const ageDays = Math.max(0, (nowMs - pushedMs) / (1000 * 60 * 60 * 24));
    if (ageDays <= 90) maintenanceScore = 95;
    else if (ageDays <= 365) maintenanceScore = 75;
    else if (ageDays <= 730) maintenanceScore = 45;
    else maintenanceScore = 15;
  }

  const componentScores = {
    galaxyUtility: {
      score: galaxyUtilityScore,
      explanation: `Matched ${dirCount} Galaxy directions and ${capCount} documented capabilities`,
      dataSources: ['categories', 'tags', 'purpose', 'capabilities'],
    },
    architecturalCompatibility: {
      score: compatibility.score,
      explanation: `Compatibility notes: ${compatibility.notes.join(', ') || 'none'}`,
      dataSources: ['confirmedFacts.language', 'confirmedFacts.platforms', 'knownLimitations'],
    },
    technicalMaturity: {
      score: maturityScore,
      explanation: 'Evaluated from project lifespan, verified license, and documentation (stars excluded)',
      dataSources: ['confirmedFacts.timestamps', 'confirmedFacts.license', 'confirmedFacts.description'],
    },
    maintenanceActivity: {
      score: maintenanceScore,
      explanation: Number.isFinite(pushedMs) ? 'Based on latest push/update timestamp' : 'Maintenance timestamp unknown',
      dataSources: ['confirmedFacts.timestamps.pushedAt', 'confirmedFacts.timestamps.updatedAt'],
    },
    dependencyRisk: {
      score: dependency.score,
      explanation: dependency.explanation,
      dataSources: ['confirmedFacts.dependencies'],
    },
    licenseRisk: {
      score: license.score,
      explanation: license.explanation,
      dataSources: ['confirmedFacts.license'],
    },
    securityRisk: {
      score: security.score,
      explanation: security.explanation,
      dataSources: ['confirmedFacts.license', 'confirmedFacts.timestamps', 'knownLimitations'],
    },
    resourceCost: {
      score: resComp.resourceScore,
      explanation: `Estimated resource cost: ${resComp.resourceEstimate}`,
      dataSources: ['confirmedFacts.language', 'tags', 'knownLimitations'],
    },
    integrationComplexity: {
      score: resComp.complexityScore,
      explanation: `Estimated integration complexity: ${resComp.integrationComplexity}`,
      dataSources: ['confirmedFacts.language', 'confirmedFacts.dependencies', 'compatibilityReport'],
    },
    evidenceConfidence: {
      score: confidence,
      explanation: unknowns.length > 0 ? `Missing evidence: ${unknowns.join(', ')}` : 'Complete core metadata available',
      dataSources: ['confirmedFacts', 'purpose', 'capabilities', 'knownLimitations'],
    },
  };

  let weighted = 0;
  for (const [k, w] of Object.entries(EVALUATION_WEIGHTS)) {
    weighted += componentScores[k].score * w;
  }
  const overallScore = Math.max(0, Math.min(100, Math.round(weighted)));

  const positiveFactors = [];
  const negativeFactors = [];
  if (galaxyUtilityScore >= 60) positiveFactors.push('strong_galaxy_alignment');
  if (compatibility.score >= 65) positiveFactors.push('high_architectural_compatibility');
  if (maintenanceScore >= 75) positiveFactors.push('active_maintenance');
  if (license.riskLevel === 'low') positiveFactors.push(`permissive_license:${license.spdxId}`);
  if (dependency.riskLevel === 'low') positiveFactors.push('low_dependency_footprint');

  if (license.riskLevel === 'high') negativeFactors.push(`license_risk:${license.classification}`);
  if (maintenanceScore <= 20) negativeFactors.push('stale_or_missing_maintenance');
  if (compatibility.score < 40) negativeFactors.push('low_architectural_compatibility');
  if (confidence < 40) negativeFactors.push('low_evidence_confidence');

  const knownRisks = [];
  if (license.riskLevel !== 'low') knownRisks.push({ area: 'license', level: license.riskLevel, detail: license.explanation });
  if (dependency.riskLevel === 'high' || dependency.riskLevel === 'unknown') {
    knownRisks.push({ area: 'dependency', level: dependency.riskLevel, detail: dependency.explanation });
  }
  if (security.signals.length > 0) {
    knownRisks.push({ area: 'security_signals', level: security.riskLevel, detail: security.explanation });
  }

  let recommendation = 'investigate_further';
  if (confidence < 40) {
    recommendation = 'insufficient_information';
  } else if (overallScore < 40 || license.classification === 'copyleft_spdx_preliminary' || security.score < 30) {
    recommendation = 'not_recommended';
  } else if (overallScore >= 75 && confidence >= 70 && license.riskLevel === 'low') {
    recommendation = 'suitable_for_prototype';
  } else if (overallScore >= 55) {
    recommendation = 'potentially_useful';
  }

  return {
    algorithmVersion: EVALUATION_ALGORITHM_VERSION,
    technologyId: record.id,
    technologyName: record.name,
    overallScore,
    confidence,
    componentScores,
    positiveFactors,
    negativeFactors,
    knownRisks,
    unknowns,
    compatibilityReport: compatibility,
    resourceEstimate: resComp.resourceEstimate,
    integrationComplexity: resComp.integrationComplexity,
    recommendation,
    approvalGranted: false,
    evaluatedAt,
    evidenceReferences: [
      { type: 'knowledge_record', id: record.id, updatedAt: record.updatedAt },
      { type: 'provenance', source: record.provenance && record.provenance.source, fetchedAt: record.provenance && record.provenance.fetchedAt },
    ],
  };
}

module.exports = {
  scoreTechnology,
  computeConfidenceAndUnknowns,
};
