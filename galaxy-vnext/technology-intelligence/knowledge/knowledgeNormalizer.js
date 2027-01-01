'use strict';

const { cleanText, isValidHttpsUrl } = require('../discovery/normalizer');
const { err } = require('../../kernel/errors');
const { FIELD_LIMITS, KNOWLEDGE_STATUSES, PROVENANCE_SCHEMA_VERSION, validateProvenanceEnvelope } = require('./knowledgeSchema');

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function safeMetadata(value) {
  if (value === undefined) return null;
  try {
    return JSON.parse(stableStringify(value));
  } catch (_) {
    return null;
  }
}

function normalizeStringArray(arr, itemMax = FIELD_LIMITS.arrayItem, maxItems = FIELD_LIMITS.maxArrayItems, lower = false) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    if (typeof raw !== 'string') continue;
    let cleaned = cleanText(raw, itemMax);
    if (lower) cleaned = cleaned.toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function safeIso(v, fallback) {
  if (typeof v !== 'string') return fallback;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function normalizeLicense(rawLicense, hasLicenseFlag) {
  if (!rawLicense || typeof rawLicense !== 'object') {
    return {
      key: null,
      name: null,
      spdxId: null,
      verificationStatus: 'missing',
      permissionGranted: false,
    };
  }
  const spdxId = cleanText(rawLicense.spdxId || rawLicense.spdx_id || '', 48) || null;
  const key = cleanText(rawLicense.key || '', 48) || null;
  const name = cleanText(rawLicense.name || '', 96) || null;
  let verificationStatus = 'missing';
  if (spdxId && spdxId !== 'NOASSERTION') verificationStatus = 'verified_spdx';
  else if (hasLicenseFlag || key || name) verificationStatus = 'unverified';

  return {
    key,
    name,
    spdxId: spdxId === 'NOASSERTION' ? null : spdxId,
    verificationStatus,
    permissionGranted: false,
  };
}

function normalizeKnowledgeInput(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw err('validation.invalid', 'knowledge input must be an object');
  }
  if (input.provenance && input.provenance.schemaVersion !== undefined) {
    const check = validateProvenanceEnvelope(input.provenance);
    if (!check.valid) throw err('validation.invalid', check.errors[0]);
  }

  const nowIso = safeIso(options.nowIso, new Date(options.nowMs || Date.now()).toISOString());
  const isDiscoveryRecord = Boolean(
    input.provenance && input.flags && typeof input.flags === 'object' && input.status === 'discovered'
  );

  const source = cleanText(
    input.source || (input.provenance && input.provenance.source) || options.source || 'manual',
    FIELD_LIMITS.source
  ).toLowerCase() || 'manual';

  const externalId = cleanText(
    String(input.externalId ?? input.repoId ?? ''),
    FIELD_LIMITS.externalId
  );

  const rawId = cleanText(input.id || '', FIELD_LIMITS.id);
  const id = rawId || (externalId ? `${source}:${externalId}` : '');
  const name = cleanText(input.name || input.fullName || '', FIELD_LIMITS.name);
  const url = cleanText(input.url || '', FIELD_LIMITS.url);

  if (!id) throw err('validation.invalid', 'knowledge record requires stable id or externalId');
  if (!name) throw err('validation.invalid', 'knowledge record requires name');
  if (!isValidHttpsUrl(url)) throw err('validation.invalid', 'knowledge record requires valid https url');

  const description = cleanText(input.description || '', FIELD_LIMITS.description) || 'unknown';
  const categories = normalizeStringArray(input.categories, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
  const tags = normalizeStringArray(input.tags || input.topics, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
  const purpose = cleanText(input.purpose || '', FIELD_LIMITS.purpose) || 'unknown';
  const capabilities = normalizeStringArray(input.capabilities, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
  const knownLimitations = normalizeStringArray(input.knownLimitations, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
  const language = cleanText(input.language || '', FIELD_LIMITS.language) || 'unknown';
  const platforms = normalizeStringArray(input.platforms, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
  const dependencies = normalizeStringArray(input.dependencies, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
  const license = normalizeLicense(input.license, input.hasLicense);

  const fetchedAt = safeIso(
    (input.provenance && input.provenance.fetchedAt) || input.fetchedAt,
    nowIso
  );

  const status = KNOWLEDGE_STATUSES.includes(input.status) ? input.status : 'indexed';

  const discoveryRef = isDiscoveryRecord || input.discoveryRef
    ? {
        discoveryId: cleanText((input.discoveryRef && input.discoveryRef.discoveryId) || input.id || id, FIELD_LIMITS.id),
        discoveryStatus: cleanText((input.discoveryRef && input.discoveryRef.discoveryStatus) || input.status || 'discovered', 32),
        discoveredAt: safeIso((input.discoveryRef && input.discoveryRef.discoveredAt) || fetchedAt, fetchedAt),
        relevanceScore: Number.isFinite(Number(input.relevance && input.relevance.total))
          ? Number(input.relevance.total)
          : (input.discoveryRef && Number.isFinite(Number(input.discoveryRef.relevanceScore))
              ? Number(input.discoveryRef.relevanceScore)
              : null),
      }
    : null;

  const confirmedFacts = {
    name,
    description,
    url,
    language,
    platforms,
    dependencies,
    license,
    metrics: input.metrics && typeof input.metrics === 'object'
      ? {
          stars: Number.isFinite(Number(input.metrics.stars)) ? Math.max(0, Math.floor(Number(input.metrics.stars))) : null,
          forks: Number.isFinite(Number(input.metrics.forks)) ? Math.max(0, Math.floor(Number(input.metrics.forks))) : null,
        }
      : { stars: null, forks: null },
    timestamps: input.timestamps && typeof input.timestamps === 'object'
      ? {
          createdAt: safeIso(input.timestamps.createdAt, null),
          updatedAt: safeIso(input.timestamps.updatedAt, null),
          pushedAt: safeIso(input.timestamps.pushedAt, null),
        }
      : { createdAt: null, updatedAt: null, pushedAt: null },
  };

  const discoveryMetadata = {
    discoveryId: discoveryRef ? discoveryRef.discoveryId : null,
    categories,
    matchedQueries: normalizeStringArray(input.matchedQueries, 160, 12, false),
    relevanceScore: discoveryRef ? discoveryRef.relevanceScore : null,
    discoveredAt: discoveryRef ? discoveryRef.discoveredAt : null,
  };

  const analysis = {
    summary: 'unknown',
    evaluationStatus: 'pending',
    notes: [],
  };

  return {
    id,
    source,
    externalId: externalId || id,
    name,
    description,
    url,
    categories,
    tags,
    purpose,
    capabilities,
    knownLimitations,
    language,
    platforms,
    dependencies,
    license,
    discoveryRef,
    provenance: {
      schemaVersion: PROVENANCE_SCHEMA_VERSION,
      source,
      fetchedAt,
      ingestedAt: nowIso,
      originType: isDiscoveryRecord ? 'discovery_import' : (cleanText(options.originType || 'direct', 32) || 'direct'),
      fieldProvenance: {
        source: isDiscoveryRecord ? 'source-reported' : 'caller-asserted',
        externalId: isDiscoveryRecord ? 'source-reported' : 'caller-asserted',
        name: isDiscoveryRecord ? 'source-reported' : 'caller-asserted',
        description: isDiscoveryRecord ? 'source-reported' : 'caller-asserted',
        url: isDiscoveryRecord ? 'source-reported' : 'caller-asserted',
        fetchedAt: input.provenance && input.provenance.fetchedAt ? 'source-reported' : 'local-observed',
        ingestedAt: 'local-observed',
      },
      untrustedMetadata: safeMetadata(
        input.provenance && input.provenance.untrustedMetadata !== undefined
          ? input.provenance.untrustedMetadata
          : (input.untrustedMetadata !== undefined ? input.untrustedMetadata : null)
      ),
    },
    updatedAt: nowIso,
    status,
    confirmedFacts,
    discoveryMetadata,
    analysis,
    history: [
      {
        at: nowIso,
        action: isDiscoveryRecord ? 'ingested_from_discovery' : 'created',
        fields: ['confirmedFacts', 'discoveryMetadata'],
        note: cleanText(options.note || '', FIELD_LIMITS.note) || null,
      },
    ],
    flags: {
      untrustedExternalMetadata: true,
      hasSecrets: false,
    },
  };
}

module.exports = {
  normalizeKnowledgeInput,
  normalizeStringArray,
  stableStringify,
};
