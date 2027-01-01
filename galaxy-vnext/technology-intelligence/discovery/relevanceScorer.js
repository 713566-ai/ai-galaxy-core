'use strict';

const GALAXY_ALIGNMENT_TERMS = Object.freeze([
  'agent', 'multi-agent', 'simulation', 'deterministic', 'distributed',
  'memory', 'knowledge', 'p2p', 'consensus', 'wal', 'storage', 'llm', 'ast', 'sandbox',
]);

function scoreCandidate(candidate, context = {}) {
  const nowMs = Number.isFinite(context.nowMs) ? context.nowMs : Date.now();
  const keywords = Array.isArray(context.keywords) ? context.keywords.map(k => String(k).toLowerCase()) : [];
  const text = [
    candidate.name || '',
    candidate.description || '',
    candidate.language || '',
    ...(candidate.topics || []),
  ].join(' ').toLowerCase();

  const positiveReasons = [];
  const negativeReasons = [];

  // 1. Thematic match (0..30)
  let keywordHits = 0;
  for (const kw of keywords) {
    if (kw && text.includes(kw)) keywordHits += 1;
  }
  const thematicMatch = keywords.length > 0
    ? Math.min(30, Math.round((keywordHits / Math.min(keywords.length, 4)) * 30))
    : 10;
  if (keywordHits > 0) positiveReasons.push(`thematic_keywords:${keywordHits}`);
  else negativeReasons.push('low_thematic_match');

  // 2. Potential utility for Galaxy (0..25)
  let galaxyHits = 0;
  for (const term of GALAXY_ALIGNMENT_TERMS) {
    if (text.includes(term)) galaxyHits += 1;
  }
  const galaxyUtility = Math.min(25, galaxyHits * 5);
  if (galaxyHits > 0) positiveReasons.push(`galaxy_alignment:${galaxyHits}`);

  // 3. Technology specialization (0..15)
  let techSpecialization = 0;
  if (candidate.language) techSpecialization += 7;
  if (Array.isArray(candidate.topics) && candidate.topics.length >= 2) techSpecialization += 8;
  else if (Array.isArray(candidate.topics) && candidate.topics.length === 1) techSpecialization += 4;
  if (techSpecialization >= 10) positiveReasons.push('clear_tech_specialization');

  // 4. Project activity (0..15) & abandonment penalty
  let activity = 0;
  let abandonmentPenalty = 0;
  const pushedMs = candidate.timestamps && candidate.timestamps.pushedAt
    ? Date.parse(candidate.timestamps.pushedAt)
    : (candidate.timestamps && candidate.timestamps.updatedAt ? Date.parse(candidate.timestamps.updatedAt) : NaN);
  if (Number.isFinite(pushedMs)) {
    const ageDays = Math.max(0, (nowMs - pushedMs) / (1000 * 60 * 60 * 24));
    if (ageDays <= 90) {
      activity = 15;
      positiveReasons.push('active_recently');
    } else if (ageDays <= 365) {
      activity = 10;
      positiveReasons.push('maintained_within_year');
    } else if (ageDays <= 730) {
      activity = 4;
    } else {
      abandonmentPenalty = -15;
      negativeReasons.push('stale_over_2_years');
    }
  } else {
    negativeReasons.push('missing_activity_timestamp');
  }

  // 5. Documentation & description (0..10)
  const descLen = (candidate.description || '').length;
  const documentation = descLen >= 40 ? 10 : descLen >= 12 ? 5 : 0;
  if (documentation >= 10) positiveReasons.push('has_description');
  else if (documentation === 0) negativeReasons.push('missing_description');

  // 6. Licensing (0..10 or penalty)
  let licensing = 0;
  if (candidate.hasLicense && candidate.license && candidate.license.spdxId) {
    licensing = 10;
    positiveReasons.push(`license:${candidate.license.spdxId}`);
  } else if (candidate.hasLicense) {
    licensing = 5;
    positiveReasons.push('license_present');
  } else {
    licensing = -5;
    negativeReasons.push('missing_or_unclear_license');
  }

  // 7. Penalties: archived, fork, alreadyDiscovered
  let archivedPenalty = 0;
  if (candidate.flags && candidate.flags.archived) {
    archivedPenalty = -25;
    negativeReasons.push('repository_archived');
  }
  let forkPenalty = 0;
  if (candidate.flags && candidate.flags.fork) {
    forkPenalty = -5;
    negativeReasons.push('repository_is_fork');
  }
  let duplicatePenalty = 0;
  if (candidate.flags && candidate.flags.alreadyDiscovered) {
    duplicatePenalty = -5;
    negativeReasons.push('already_discovered');
  }

  const rawTotal = thematicMatch + galaxyUtility + techSpecialization + activity + documentation + licensing
    + abandonmentPenalty + archivedPenalty + forkPenalty + duplicatePenalty;
  const total = Math.max(0, Math.min(100, rawTotal));

  return {
    total,
    components: {
      thematicMatch,
      galaxyUtility,
      techSpecialization,
      activity,
      documentation,
      licensing,
      abandonmentPenalty,
      archivedPenalty,
      forkPenalty,
      duplicatePenalty,
    },
    positiveReasons,
    negativeReasons,
    disclaimer: 'heuristic_relevance_only_not_security_audit',
  };
}

function rankCandidates(candidates = [], context = {}) {
  return candidates
    .map(c => ({
      ...c,
      relevance: scoreCandidate(c, context),
    }))
    .sort((a, b) => (b.relevance.total - a.relevance.total) || a.id.localeCompare(b.id));
}

module.exports = {
  scoreCandidate,
  rankCandidates,
  GALAXY_ALIGNMENT_TERMS,
};
