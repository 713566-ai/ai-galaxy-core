'use strict';

const PERMISSIVE_SPDX = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'MPL-2.0']);
const COPYLEFT_SPDX = new Set(['GPL-2.0', 'GPL-3.0', 'AGPL-3.0', 'GPL-2.0-only', 'GPL-3.0-only', 'AGPL-3.0-only']);

function analyzeLicenseRisk(record) {
  const lic = (record.confirmedFacts && record.confirmedFacts.license) || record.license || {};
  const spdx = lic.spdxId || null;
  const status = lic.verificationStatus || 'missing';

  if (status === 'verified_spdx' && PERMISSIVE_SPDX.has(spdx)) {
    return {
      score: 90,
      riskLevel: 'low',
      classification: 'permissive_spdx_preliminary',
      spdxId: spdx,
      disclaimer: 'preliminary_technical_classification_not_legal_advice',
      explanation: `Verified permissive SPDX license (${spdx})`,
    };
  }
  if (status === 'verified_spdx' && COPYLEFT_SPDX.has(spdx)) {
    return {
      score: 35,
      riskLevel: 'high',
      classification: 'copyleft_spdx_preliminary',
      spdxId: spdx,
      disclaimer: 'preliminary_technical_classification_not_legal_advice',
      explanation: `Copyleft SPDX license (${spdx}) may restrict integration`,
    };
  }
  if (status === 'verified_spdx') {
    return {
      score: 60,
      riskLevel: 'medium',
      classification: 'other_spdx_preliminary',
      spdxId: spdx,
      disclaimer: 'preliminary_technical_classification_not_legal_advice',
      explanation: `SPDX license (${spdx}) requires manual review`,
    };
  }
  if (status === 'unverified') {
    return {
      score: 40,
      riskLevel: 'medium_high',
      classification: 'unverified_license',
      spdxId: null,
      disclaimer: 'preliminary_technical_classification_not_legal_advice',
      explanation: 'License metadata present but unverified (no standard SPDX ID)',
    };
  }
  return {
    score: 20,
    riskLevel: 'high',
    classification: 'missing_license',
    spdxId: null,
    disclaimer: 'preliminary_technical_classification_not_legal_advice',
    explanation: 'Missing license; usage permission is not granted',
  };
}

function analyzeDependencyRisk(record) {
  const deps = (record.confirmedFacts && Array.isArray(record.confirmedFacts.dependencies))
    ? record.confirmedFacts.dependencies
    : (Array.isArray(record.dependencies) ? record.dependencies : []);

  const hasExplicitDeps = deps.length > 0;
  const purposeKnown = record.purpose && record.purpose !== 'unknown';

  if (!hasExplicitDeps && !purposeKnown) {
    return {
      score: 45,
      riskLevel: 'unknown',
      dependencyCount: null,
      explanation: 'Dependencies unknown due to incomplete metadata',
    };
  }
  if (deps.length === 0) {
    return {
      score: 90,
      riskLevel: 'low',
      dependencyCount: 0,
      explanation: 'Zero declared external dependencies',
    };
  }
  if (deps.length <= 5) {
    return {
      score: 75,
      riskLevel: 'low_medium',
      dependencyCount: deps.length,
      explanation: `Small dependency footprint (${deps.length} declared)`,
    };
  }
  if (deps.length <= 15) {
    return {
      score: 55,
      riskLevel: 'medium',
      dependencyCount: deps.length,
      explanation: `Moderate dependency count (${deps.length} declared)`,
    };
  }
  return {
    score: 30,
    riskLevel: 'high',
    dependencyCount: deps.length,
    explanation: `Large dependency surface (${deps.length} declared)`,
  };
}

function analyzeSecurityRisk(record, nowMs) {
  const signals = [];
  let score = 70; // Baseline neutral-cautious; never 100 ("proven safe")

  const lic = (record.confirmedFacts && record.confirmedFacts.license) || record.license || {};
  if (!lic.verificationStatus || lic.verificationStatus === 'missing') {
    score -= 15;
    signals.push('missing_license_governance_signal');
  }

  const ts = (record.confirmedFacts && record.confirmedFacts.timestamps) || {};
  const pushedMs = ts.pushedAt ? Date.parse(ts.pushedAt) : (ts.updatedAt ? Date.parse(ts.updatedAt) : NaN);
  if (Number.isFinite(pushedMs)) {
    const ageDays = (nowMs - pushedMs) / (1000 * 60 * 60 * 24);
    if (ageDays > 730) {
      score -= 20;
      signals.push('unmaintained_over_2_years');
    }
  } else {
    score -= 10;
    signals.push('missing_maintenance_timestamp');
  }

  const limitations = Array.isArray(record.knownLimitations) ? record.knownLimitations : [];
  if (limitations.some(l => /cve|vulnerab|unsafe|deprecated|untrusted/i.test(l))) {
    score -= 25;
    signals.push('reported_security_or_deprecation_limitation');
  }

  if (record.flags && record.flags.untrustedExternalMetadata) {
    signals.push('external_metadata_untrusted');
  }

  score = Math.max(0, Math.min(85, score)); // Cap below 100: absence of known signals != proven safe

  return {
    score,
    riskLevel: score >= 65 ? 'low_observed_signals' : score >= 40 ? 'medium' : 'high',
    signals,
    provenSafe: false,
    disclaimer: 'signal_based_risk_assessment_not_security_audit',
    explanation: signals.length > 0
      ? `Observed risk signals: ${signals.join(', ')} (not a security audit)`
      : 'No negative security signals observed in metadata (not a security audit)',
  };
}

function analyzeResourceAndComplexity(record, compatibility) {
  const text = [
    record.name || '',
    record.description || '',
    record.purpose || '',
    ...(record.tags || []),
    ...(record.knownLimitations || []),
  ].join(' ').toLowerCase();

  const deps = (record.confirmedFacts && record.confirmedFacts.dependencies) || record.dependencies || [];
  const lang = String((record.confirmedFacts && record.confirmedFacts.language) || record.language || 'unknown').toLowerCase();

  let resourceScore = 60;
  let resourceEstimate = 'medium';
  if (/lightweight|embedded|edge|arm64|minimal|zero-dep/.test(text)) {
    resourceScore = 85;
    resourceEstimate = 'low';
  } else if (/gpu|cuda|cluster|kubernetes|heavy|jvm/.test(text)) {
    resourceScore = 30;
    resourceEstimate = 'high';
  } else if (lang === 'unknown' && (!record.description || record.description === 'unknown')) {
    resourceScore = 45;
    resourceEstimate = 'unknown';
  }

  let complexityScore = 60;
  let integrationComplexity = 'medium';
  if (lang === 'javascript' && deps.length <= 5) {
    complexityScore = 85;
    integrationComplexity = 'low';
  } else if (lang === 'unknown' || compatibility.score < 35) {
    complexityScore = 35;
    integrationComplexity = 'high';
  } else if (deps.length > 15) {
    complexityScore = 40;
    integrationComplexity = 'high';
  }

  return {
    resourceScore,
    resourceEstimate,
    complexityScore,
    integrationComplexity,
  };
}

function buildRiskProfile({ profile, quality, arch, compat, security, license, dep, perf }) {
  const rec = (profile && profile.record) || {};
  const risks = [];

  if (security && (security.criticalCount > 0 || security.highCount > 0)) {
    risks.push({
      category: 'security',
      description: `Security signals detected (${security.criticalCount} critical, ${security.highCount} high)`,
      probability: 'medium',
      impact: 'high',
      severity: security.criticalCount > 0 ? 'critical' : 'high',
      evidenceSource: rec.id || 'knowledge_base',
      mitigation: 'Perform manual security audit and sandbox isolation before any integration',
    });
  }
  if (arch && (arch.worldStateConflict || arch.kernelBypassRisk)) {
    risks.push({
      category: 'architecture',
      description: 'Potential conflict with SimulationKernel single-writer WorldState invariant',
      probability: 'high',
      impact: 'critical',
      severity: 'critical',
      evidenceSource: rec.id || 'architectureAnalyzer',
      mitigation: 'Wrap behind kernel-safe read-only adapter or reject',
    });
  }
  if (compat && compat.status === 'incompatible') {
    risks.push({
      category: 'compatibility',
      description: `Incompatible with target platform/runtime (${compat.notes.join(', ')})`,
      probability: 'high',
      impact: 'high',
      severity: 'critical',
      evidenceSource: 'compatibilityAnalyzer',
      mitigation: 'Select an ARM64/Android/Node.js compatible alternative',
    });
  }
  if (license && (!license.known || license.requiresManualReview)) {
    risks.push({
      category: 'licensing',
      description: `License ${license.normalizedSpdx} requires manual review`,
      probability: 'medium',
      impact: 'high',
      severity: license.known ? 'medium' : 'high',
      evidenceSource: 'licenseRegistry',
      mitigation: 'Obtain legal/operator review before adoption',
    });
  }
  if (dep && (dep.cycles.length > 0 || dep.conflicts.length > 0 || dep.deprecatedDependencies.length > 0)) {
    risks.push({
      category: 'dependencies',
      description: `Dependency issues: cycles=${dep.cycles.length}, conflicts=${dep.conflicts.length}, deprecated=${dep.deprecatedDependencies.length}`,
      probability: 'medium',
      impact: 'medium',
      severity: dep.conflicts.length > 0 ? 'high' : 'medium',
      evidenceSource: 'dependencyRegistry',
      mitigation: 'Resolve dependency conflicts and replace deprecated dependencies',
    });
  }
  if (profile && profile.versions && (profile.versions.deprecated || profile.versions.discontinued)) {
    risks.push({
      category: 'maintenance',
      description: 'Technology is marked deprecated or discontinued',
      probability: 'high',
      impact: 'medium',
      severity: 'high',
      evidenceSource: 'versionManager',
      mitigation: 'Prefer actively maintained alternatives',
    });
  }
  if (perf && !perf.benchmarked) {
    risks.push({
      category: 'performance',
      description: 'No real ARM64/Termux benchmark measurements available (not_benchmarked)',
      probability: 'low',
      impact: 'medium',
      severity: 'low',
      evidenceSource: 'performanceAnalyzer',
      mitigation: 'Run isolated benchmark in Stage 5.0-D sandbox',
    });
  }
  if (dep && dep.supplyChainRisk === 'high') {
    risks.push({
      category: 'supply_chain',
      description: 'Elevated supply-chain surface due to dependency count or issues',
      probability: 'medium',
      impact: 'medium',
      severity: 'medium',
      evidenceSource: 'dependencyAnalyzer',
      mitigation: 'Pin versions and verify hashes',
    });
  }

  return {
    totalRisks: risks.length,
    criticalCount: risks.filter(r => r.severity === 'critical').length,
    highCount: risks.filter(r => r.severity === 'high').length,
    risks,
  };
}

module.exports = {
  analyzeLicenseRisk,
  analyzeDependencyRisk,
  analyzeSecurityRisk,
  analyzeResourceAndComplexity,
  buildRiskProfile,
};
