'use strict';

const { sanitizeExternalText, wrapUntrustedExternalContent } = require('./securityGuard');

function extractGithubRepo(record, rawInput = {}) {
  if (typeof rawInput.githubRepo === 'string' && rawInput.githubRepo.includes('/')) {
    return sanitizeExternalText(rawInput.githubRepo, 160);
  }
  const url = String(record.url || '');
  const m = url.match(/^https:\/\/github\.com\/([^/\s]+\/[^/\s?#]+)/i);
  if (m) return m[1].replace(/\.git$/i, '');
  if (typeof rawInput.fullName === 'string' && rawInput.fullName.includes('/')) {
    return sanitizeExternalText(rawInput.fullName, 160);
  }
  return 'unknown';
}

function extractAuthorOrOrg(record, rawInput = {}, githubRepo = 'unknown') {
  if (typeof rawInput.author === 'string' && rawInput.author.trim()) {
    return sanitizeExternalText(rawInput.author, 96);
  }
  if (typeof rawInput.organization === 'string' && rawInput.organization.trim()) {
    return sanitizeExternalText(rawInput.organization, 96);
  }
  if (githubRepo !== 'unknown' && githubRepo.includes('/')) {
    return githubRepo.split('/')[0];
  }
  return 'unknown';
}

class KnowledgeEnricher {
  constructor({ config, licenseRegistry }) {
    this.config = config;
    this.licenseRegistry = licenseRegistry;
  }

  enrich(record, rawInput = {}, options = {}) {
    const nowIso = options.nowIso || new Date(options.nowMs || Date.now()).toISOString();
    const githubRepo = extractGithubRepo(record, rawInput);
    const authorOrOrg = extractAuthorOrOrg(record, rawInput, githubRepo);

    const licenseAssessment = this.licenseRegistry.registerForTechnology(
      record.id,
      rawInput.license || record.license
    );

    const subcategory = typeof rawInput.subcategory === 'string' && rawInput.subcategory.trim()
      ? sanitizeExternalText(rawInput.subcategory, 64).toLowerCase()
      : 'unknown';

    const usedTechnologies = Array.isArray(rawInput.usedTechnologies) && rawInput.usedTechnologies.length > 0
      ? rawInput.usedTechnologies.map(x => sanitizeExternalText(String(x), 64)).filter(Boolean).slice(0, 24)
      : [];

    const architecturalFeatures = Array.isArray(rawInput.architecturalFeatures) && rawInput.architecturalFeatures.length > 0
      ? rawInput.architecturalFeatures.map(x => sanitizeExternalText(String(x), 96)).filter(Boolean).slice(0, 24)
      : [];

    const platformCompatibility = Array.isArray(record.platforms) && record.platforms.length > 0
      ? [...record.platforms]
      : (Array.isArray(rawInput.platformCompatibility)
        ? rawInput.platformCompatibility.map(x => sanitizeExternalText(String(x), 48).toLowerCase()).filter(Boolean).slice(0, 16)
        : []);

    const sourceKey = String(record.source || 'unknown').toLowerCase();
    const sourceQualityRating = Number(
      this.config.trustedSources[sourceKey] !== undefined
        ? this.config.trustedSources[sourceKey]
        : this.config.trustedSources.unknown
    );

    let evidenceScore = 0;
    if (record.description && record.description !== 'unknown') evidenceScore += 0.25;
    if (record.language && record.language !== 'unknown') evidenceScore += 0.2;
    if (record.purpose && record.purpose !== 'unknown') evidenceScore += 0.2;
    if (licenseAssessment.known) evidenceScore += 0.2;
    if (Array.isArray(record.dependencies) && record.dependencies.length > 0) evidenceScore += 0.15;

    const confidenceLevel = evidenceScore >= 0.75 ? 'high' : (evidenceScore >= 0.4 ? 'medium' : 'low');
    const verificationStatus = record.status === 'approved' || record.status === 'integrated'
      ? 'verified'
      : (licenseAssessment.known && record.description !== 'unknown' ? 'partially_verified' : 'unverified');

    const safeExternalSummary = wrapUntrustedExternalContent(
      sourceKey,
      record.description !== 'unknown' ? record.description : '',
      500
    );

    return {
      techId: record.id,
      subcategory,
      githubRepo,
      authorOrOrg,
      usedTechnologies,
      architecturalFeatures,
      platformCompatibility,
      sourceQualityRating,
      confidenceLevel,
      evidenceScore: Number(evidenceScore.toFixed(2)),
      verificationStatus,
      licenseAssessment,
      discoveredAt: record.createdAt || nowIso,
      lastCheckedAt: nowIso,
      safeExternalSummary,
    };
  }
}

module.exports = { KnowledgeEnricher };
