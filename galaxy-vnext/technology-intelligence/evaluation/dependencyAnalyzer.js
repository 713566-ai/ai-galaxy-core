'use strict';

function analyzeDependencies(profile, versionAndDepAnalysis = null) {
  const rec = profile.record || {};
  const direct = versionAndDepAnalysis && Array.isArray(versionAndDepAnalysis.direct)
    ? versionAndDepAnalysis.direct
    : (Array.isArray(rec.dependencies) ? rec.dependencies.map(d => ({ toId: d, type: 'depends_on' })) : []);
  const transitive = versionAndDepAnalysis && Array.isArray(versionAndDepAnalysis.transitive)
    ? versionAndDepAnalysis.transitive
    : [];
  const cycles = versionAndDepAnalysis && Array.isArray(versionAndDepAnalysis.cycles)
    ? versionAndDepAnalysis.cycles
    : [];
  const conflicts = versionAndDepAnalysis && Array.isArray(versionAndDepAnalysis.conflicts)
    ? versionAndDepAnalysis.conflicts
    : [];
  const deprecatedDependencies = versionAndDepAnalysis && Array.isArray(versionAndDepAnalysis.deprecatedDependencies)
    ? versionAndDepAnalysis.deprecatedDependencies
    : [];

  let score = 90;
  if (direct.length > 15) score -= 35;
  else if (direct.length > 5) score -= 15;
  if (transitive.length > 20) score -= 15;
  if (cycles.length > 0) score -= 30;
  if (conflicts.length > 0) score -= 35;
  if (deprecatedDependencies.length > 0) score -= 20;

  return {
    dependencyScore: Math.max(0, Math.min(100, score)),
    directCount: direct.length,
    transitiveCount: transitive.length,
    cycles,
    conflicts,
    deprecatedDependencies,
    supplyChainRisk: (cycles.length > 0 || conflicts.length > 0 || deprecatedDependencies.length > 0 || direct.length > 15)
      ? 'high'
      : (direct.length > 5 ? 'medium' : 'low'),
  };
}

module.exports = { analyzeDependencies };
