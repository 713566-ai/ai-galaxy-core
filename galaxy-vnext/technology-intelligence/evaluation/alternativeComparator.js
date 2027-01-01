'use strict';

function compareAlternativeReports(reports = [], task = '') {
  if (!Array.isArray(reports) || reports.length === 0) {
    return {
      task: String(task || ''),
      winnerId: null,
      status: 'needs_more_evidence',
      reason: 'no_technologies_provided',
      table: [],
    };
  }

  const ranked = [...reports].sort((a, b) => {
    if (a.policyBlocked !== b.policyBlocked) return a.policyBlocked ? 1 : -1;
    return (b.overallScore - a.overallScore) || (b.confidence - a.confidence) || a.technologyId.localeCompare(b.technologyId);
  });

  const table = ranked.map((r, idx) => ({
    rank: idx + 1,
    technologyId: r.technologyId,
    version: r.technologyVersion,
    overallScore: r.overallScore,
    confidence: r.confidence,
    recommendation: r.recommendation,
    qualityScore: r.scores.qualityScore,
    securityScore: r.scores.securityScore,
    compatibilityScore: r.scores.compatibilityScore,
    licenseScore: r.scores.licenseScore,
    dependencyScore: r.scores.dependencyScore,
    performanceScore: r.scores.performanceScore,
    benefitScore: r.scores.benefitScore,
    integrationCostScore: r.scores.integrationCostScore,
    blockReasons: r.blockReasons,
  }));

  const top = ranked[0];
  const hasEnoughEvidence = top.confidence >= 45 && top.recommendation !== 'needs_more_evidence';
  const eligible = !top.blockReasons.length && hasEnoughEvidence && top.recommendation !== 'not_recommended';

  return {
    task: String(task || ''),
    winnerId: eligible ? top.technologyId : null,
    status: eligible ? top.recommendation : (top.blockReasons.length ? 'blocked' : 'needs_more_evidence'),
    reason: eligible
      ? `${top.technologyId} leads on overallScore=${top.overallScore} and confidence=${top.confidence}`
      : 'No automatic winner selected due to policy blocks or insufficient evidence',
    table,
  };
}

module.exports = { compareAlternativeReports };
