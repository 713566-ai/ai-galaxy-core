'use strict';

const GALAXY_IMPROVEMENT_AREAS = Object.freeze([
  { id: 'simulation', terms: ['simulation', 'deterministic', 'world', 'kernel', 'tick'] },
  { id: 'ai_agents', terms: ['agent', 'autonomous', 'planning', 'decision', 'reasoning'] },
  { id: 'memory', terms: ['memory', 'episodic', 'semantic', 'vector', 'retrieval', 'knowledge'] },
  { id: 'technology_intelligence', terms: ['discovery', 'evaluation', 'crawler', 'registry', 'spdx'] },
  { id: 'developer_agents', terms: ['ast', 'lint', 'test', 'sandbox', 'codegen', 'refactor'] },
  { id: 'economy', terms: ['economy', 'ledger', 'trade', 'pricing', 'market', 'budget'] },
  { id: 'networking', terms: ['p2p', 'network', 'http', 'rpc', 'gossip', 'mesh'] },
  { id: 'security', terms: ['security', 'crypto', 'signature', 'audit', 'isolation', 'ssrf'] },
  { id: 'storage', terms: ['storage', 'wal', 'database', 'kv', 'sqlite', 'snapshot', 'queue'] },
  { id: 'performance', terms: ['fast', 'throughput', 'cache', 'index', 'arm64', 'lightweight'] },
  { id: 'observability', terms: ['metrics', 'trace', 'log', 'telemetry', 'monitor'] },
  { id: 'user_interface', terms: ['ui', 'cli', 'terminal', 'dashboard', 'visualization'] },
]);

function estimateBenefitsAndEconomics(profile, archAnalysis = {}, depAnalysis = {}) {
  const rec = profile.record || {};
  const text = [
    rec.name || '',
    rec.description !== 'unknown' ? rec.description : '',
    rec.purpose !== 'unknown' ? rec.purpose : '',
    ...(rec.categories || []),
    ...(rec.tags || []),
    ...(rec.capabilities || []),
  ].join(' ').toLowerCase();

  const improvedAreas = [];
  for (const area of GALAXY_IMPROVEMENT_AREAS) {
    const matchedTerms = area.terms.filter(t => text.includes(t));
    if (matchedTerms.length > 0) {
      improvedAreas.push({
        area: area.id,
        matchedTerms,
        expectedOutcome: `Enhances ${area.id} capabilities via ${rec.name}`,
        verificationMethod: `Run targeted ${area.id} regression and sandbox validation`,
      });
    }
  }

  const capCount = Array.isArray(rec.capabilities) ? rec.capabilities.length : 0;
  const functionalBenefit = Math.min(100, improvedAreas.length * 18 + capCount * 8 + (rec.purpose !== 'unknown' ? 15 : 0));
  const integrationComplexityPenalty = archAnalysis.integrationComplexity === 'high' ? 40 : (archAnalysis.integrationComplexity === 'medium' ? 20 : 5);
  const depPenalty = Math.min(35, (depAnalysis.directCount || 0) * 3);
  const integrationCostScore = Math.max(0, Math.min(100, 90 - integrationComplexityPenalty - depPenalty));

  const benefitScore = Math.max(0, Math.min(100, Math.round(functionalBenefit * 0.75 + (improvedAreas.length > 0 ? 25 : 0))));

  // Virtual internal economic model (strictly NOT real money revenue)
  const estimatedIntegrationEffortUnits = Math.max(1, Math.round((100 - integrationCostScore) / 10));
  const estimatedMaintenanceUnitsPerCycle = Math.max(1, Math.round(((depAnalysis.directCount || 0) + 2) / 3));
  const expectedResourceSavingsIndex = Math.round(benefitScore * 0.6);
  const expectedInternalRoi = Number(
    ((expectedResourceSavingsIndex - estimatedMaintenanceUnitsPerCycle) / estimatedIntegrationEffortUnits).toFixed(2)
  );

  return {
    benefitScore,
    integrationCostScore,
    improvedAreas,
    dimensions: {
      functionalBenefit,
      potentialPerformanceGain: improvedAreas.some(a => a.area === 'performance') ? 75 : 40,
      complexityReduction: capCount > 0 ? 60 : 30,
      technicalDebtReduction: improvedAreas.some(a => a.area === 'developer_agents' || a.area === 'security') ? 70 : 35,
      securityImprovement: improvedAreas.some(a => a.area === 'security') ? 80 : 30,
      newCapabilitiesCount: capCount,
      integrationCostScore,
      maintenanceBurden: depAnalysis.supplyChainRisk || 'low',
    },
    virtualEconomicModel: {
      modelType: 'virtual_internal_estimate_not_real_money',
      estimatedIntegrationEffortUnits,
      estimatedMaintenanceUnitsPerCycle,
      expectedResourceSavingsIndex,
      expectedInternalRoi,
    },
  };
}

module.exports = {
  GALAXY_IMPROVEMENT_AREAS,
  estimateBenefitsAndEconomics,
};
