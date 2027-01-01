'use strict';

const { analyzeCompatibility } = require('./compatibilityAnalyzer');

function analyzeArchitecture(profile, depAnalysis = {}, nowMs = Date.now()) {
  const rec = profile.record || {};
  const enr = profile.enrichment || {};
  const baseCompat = analyzeCompatibility(rec);
  const nowIso = new Date(nowMs).toISOString();
  const evidence = [];
  const notes = [...baseCompat.notes];

  const text = [
    rec.name || '',
    rec.description !== 'unknown' ? rec.description : '',
    rec.purpose !== 'unknown' ? rec.purpose : '',
    ...(rec.knownLimitations || []),
    ...(enr.architecturalFeatures || []),
  ].join(' ').toLowerCase();

  let score = baseCompat.score;
  let worldStateConflict = false;
  let kernelBypassRisk = false;

  // Protect SimulationKernel as sole owner of WorldState
  if (/direct worldstate mutation|bypass kernel|replace simulationkernel|alternative worldstate/i.test(text)) {
    worldStateConflict = true;
    kernelBypassRisk = true;
    score = Math.max(0, score - 50);
    notes.push('violates_single_writer_worldstate_invariant');
    evidence.push({
      claim: 'Technology description indicates direct WorldState or SimulationKernel bypass risk',
      evidenceType: 'inferred',
      sourceRef: rec.id,
      sourceUrl: rec.url,
      observedAt: nowIso,
      confidence: 0.85,
      verificationStatus: 'inferred',
    });
  }

  // Cyclic dependencies penalty
  const cycleCount = Array.isArray(depAnalysis.cycles) ? depAnalysis.cycles.length : 0;
  if (cycleCount > 0) {
    score = Math.max(0, score - Math.min(30, cycleCount * 15));
    notes.push(`cyclic_dependencies_detected:${cycleCount}`);
  }

  // Modular fit bonus
  if (baseCompat.matchedDirections.length > 0) {
    evidence.push({
      claim: `Matches ${baseCompat.matchedDirections.length} Galaxy architectural directions`,
      evidenceType: 'inferred',
      sourceRef: rec.id,
      sourceUrl: rec.url,
      observedAt: nowIso,
      confidence: 0.75,
      verificationStatus: 'inferred',
    });
  }

  const integrationComplexity = worldStateConflict ? 'high' : (score >= 70 ? 'low' : (score >= 45 ? 'medium' : 'high'));

  return {
    architectureScore: Math.max(0, Math.min(100, score)),
    matchedDirections: baseCompat.matchedDirections,
    worldStateConflict,
    kernelBypassRisk,
    integrationComplexity,
    notes,
    evidence,
  };
}

module.exports = { analyzeArchitecture };
