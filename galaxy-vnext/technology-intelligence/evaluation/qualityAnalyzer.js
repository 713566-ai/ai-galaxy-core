'use strict';

function analyzeQuality(profile, nowMs = Date.now()) {
  const rec = profile.record || {};
  const enr = profile.enrichment || {};
  const facts = rec.confirmedFacts || {};
  const versions = (profile.versions && Array.isArray(profile.versions.versions)) ? profile.versions.versions : [];
  const evidence = [];
  const nowIso = new Date(nowMs).toISOString();

  let score = 0;
  const unknowns = [];

  // Documentation completeness (never uses GitHub stars)
  const hasDesc = facts.description && facts.description !== 'unknown' && facts.description.length >= 20;
  if (hasDesc) {
    score += 20;
    evidence.push({ claim: 'Documented description present', evidenceType: 'source_reported', sourceRef: rec.id, sourceUrl: rec.url, observedAt: nowIso, confidence: 0.8, verificationStatus: 'source_reported' });
  } else {
    unknowns.push('description');
  }

  if (rec.purpose && rec.purpose !== 'unknown') {
    score += 15;
    evidence.push({ claim: `Documented purpose: ${rec.purpose}`, evidenceType: 'source_reported', sourceRef: rec.id, sourceUrl: rec.url, observedAt: nowIso, confidence: 0.75, verificationStatus: 'source_reported' });
  } else {
    unknowns.push('purpose');
  }

  // Version & release stability
  if (versions.length >= 2) {
    score += 20;
    evidence.push({ claim: `Multiple tracked versions (${versions.length})`, evidenceType: 'verified', sourceRef: 'knowledge_base:versions', observedAt: nowIso, confidence: 0.9, verificationStatus: 'verified' });
  } else if (versions.length === 1 && versions[0].version !== 'unknown') {
    score += 10;
  } else {
    unknowns.push('version_stability');
  }

  // Source changes are evidence; prior evaluation events are outputs of this
  // analyzer and must not increase the next evaluation's quality score.
  const historyLen = Array.isArray(rec.history)
    ? rec.history.filter(item => item && item.action !== 'evaluated').length
    : 0;
  if (historyLen >= 2) score += 10;

  const ts = facts.timestamps || {};
  const pushedMs = ts.pushedAt ? Date.parse(ts.pushedAt) : (ts.updatedAt ? Date.parse(ts.updatedAt) : Date.parse(rec.updatedAt || ''));
  let maintenanceScore = 35;
  if (Number.isFinite(pushedMs)) {
    const ageDays = Math.max(0, (nowMs - pushedMs) / 86400000);
    if (ageDays <= 90) { score += 20; maintenanceScore = 90; }
    else if (ageDays <= 365) { score += 12; maintenanceScore = 70; }
    else { score += 4; maintenanceScore = 30; }
  } else {
    unknowns.push('maintenance_activity');
  }

  if (profile.versions && (profile.versions.deprecated || profile.versions.discontinued)) {
    score = Math.max(0, score - 25);
    maintenanceScore = 10;
    evidence.push({ claim: 'Project marked deprecated or discontinued', evidenceType: 'verified', sourceRef: 'knowledge_base:versions', observedAt: nowIso, confidence: 0.95, verificationStatus: 'verified' });
  }

  // Source quality rating (explicitly ignores raw stars popularity)
  const sourceQuality = Number(enr.sourceQualityRating || 0.5);
  score += Math.round(sourceQuality * 15);

  return {
    qualityScore: Math.max(0, Math.min(100, score)),
    maintenanceScore,
    unknowns,
    starsIgnored: true,
    evidence,
  };
}

module.exports = { analyzeQuality };
