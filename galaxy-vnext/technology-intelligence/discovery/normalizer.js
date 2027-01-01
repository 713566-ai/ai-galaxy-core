'use strict';

function cleanText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isValidHttpsUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && Boolean(u.hostname);
  } catch (_) {
    return false;
  }
}

function safeNonNegInt(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function safeIsoDate(v) {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function normalizeCandidate(raw, meta = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const source = cleanText(meta.source || 'github', 32).toLowerCase() || 'github';
  const repoIdNum = Number(raw.repoId ?? raw.id);
  const hasNumericId = Number.isInteger(repoIdNum) && repoIdNum > 0;
  const fullName = cleanText(raw.fullName || raw.full_name || '', 160);
  const url = cleanText(raw.url || raw.html_url || '', 300);

  // Reject records without identifiable stable ID or valid HTTPS URL
  if (!hasNumericId || !fullName || !isValidHttpsUrl(url)) return null;

  const stableId = `${source}:${repoIdNum}`;
  const topics = Array.isArray(raw.topics)
    ? raw.topics.map(t => cleanText(String(t), 48).toLowerCase()).filter(Boolean).slice(0, 16)
    : [];

  let license = null;
  if (raw.license && typeof raw.license === 'object') {
    const spdx = cleanText(raw.license.spdxId || raw.license.spdx_id || '', 48);
    const key = cleanText(raw.license.key || '', 48);
    const name = cleanText(raw.license.name || '', 96);
    if (spdx || key || name) {
      license = {
        key: key || null,
        name: name || null,
        spdxId: (spdx && spdx !== 'NOASSERTION') ? spdx : null,
      };
    }
  }
  const hasLicense = Boolean(license && (license.spdxId || (license.key && license.key !== 'other')));

  const rawRelease = raw.latestRelease || raw.latest_release;
  const rawTag = rawRelease && typeof rawRelease === 'object' ? (rawRelease.tagName || rawRelease.tag_name) : null;
  const latestRelease = rawTag
    ? {
        tagName: cleanText(String(rawTag), 64),
        publishedAt: safeIsoDate(rawRelease.publishedAt ?? rawRelease.published_at),
      }
    : null;

  const discoveredAt = safeIsoDate(meta.discoveredAt) || new Date(meta.nowMs || Date.now()).toISOString();

  return {
    id: stableId,
    externalId: String(repoIdNum),
    source,
    name: fullName,
    description: cleanText(raw.description || '', 500),
    url,
    language: cleanText(raw.language || '', 48) || null,
    topics,
    metrics: {
      stars: safeNonNegInt(raw.stars ?? raw.stargazers_count),
      forks: safeNonNegInt(raw.forks ?? raw.forks_count),
    },
    timestamps: {
      createdAt: safeIsoDate(raw.createdAt ?? raw.created_at),
      updatedAt: safeIsoDate(raw.updatedAt ?? raw.updated_at),
      pushedAt: safeIsoDate(raw.pushedAt ?? raw.pushed_at),
    },
    license,
    hasLicense,
    // Missing license never implies permission to use or copy the project
    permissionGranted: false,
    latestRelease,
    flags: {
      archived: Boolean(raw.archived),
      fork: Boolean(raw.fork),
      untrustedExternalMetadata: true,
    },
    categories: meta.category ? [meta.category] : [],
    matchedQueries: meta.query ? [cleanText(meta.query, 160)] : [],
    provenance: {
      source,
      fetchedAt: discoveredAt,
      query: cleanText(meta.query || '', 160),
      category: meta.category || null,
    },
    status: 'discovered',
    relevance: null,
  };
}

module.exports = {
  normalizeCandidate,
  isValidHttpsUrl,
  cleanText,
};
