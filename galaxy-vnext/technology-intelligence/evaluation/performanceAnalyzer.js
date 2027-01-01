'use strict';

function analyzePerformance(profile, options = {}) {
  const rec = profile.record || {};
  const depsCount = Array.isArray(rec.dependencies) ? rec.dependencies.length : 0;
  const lang = String(rec.language || 'unknown').toLowerCase();
  const measured = options.measuredPerformance && typeof options.measuredPerformance === 'object'
    ? options.measuredPerformance
    : null;

  let projectedScore = 60;
  if (lang === 'rust' || lang === 'c' || lang === 'c++') projectedScore += 20;
  else if (lang === 'javascript' || lang === 'typescript') projectedScore += 15;
  if (depsCount === 0) projectedScore += 10;
  else if (depsCount > 15) projectedScore -= 20;

  const benchmarked = Boolean(measured && Number.isFinite(measured.latencyMs));
  const performanceScore = benchmarked
    ? Math.max(0, Math.min(100, Math.round(100 - Math.min(80, measured.latencyMs / 5))))
    : Math.max(0, Math.min(100, projectedScore));

  return {
    performanceScore,
    benchmarked,
    status: benchmarked ? 'measured' : 'not_benchmarked',
    measuredMetrics: measured || null,
    projectedProfile: {
      arm64Suitability: lang === 'unknown' ? 'unknown' : (depsCount <= 10 ? 'good' : 'moderate'),
      memoryFootprintEstimate: depsCount <= 5 ? 'low' : 'moderate_or_high',
      ioAndNetworkImpact: /network|http|distributed|p2p/i.test(rec.description || '') ? 'medium' : 'low',
    },
    isRealMeasurement: benchmarked, // Never claim projected performance is a real benchmark
  };
}

module.exports = { analyzePerformance };
