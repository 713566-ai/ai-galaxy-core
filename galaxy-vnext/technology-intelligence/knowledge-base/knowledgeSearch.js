'use strict';

class KnowledgeSearch {
  constructor({ config, store, index, enrichments, dependencyRegistry, licenseRegistry, versionManager }) {
    this.config = config;
    this.store = store;
    this.index = index;
    this.enrichments = enrichments;
    this.dependencyRegistry = dependencyRegistry;
    this.licenseRegistry = licenseRegistry;
    this.versionManager = versionManager;
  }

  search(filters = {}) {
    this.store.values(); // ensure loaded & indexed
    const query = typeof filters.query === 'string' ? filters.query.trim() : '';
    const category = filters.category ? String(filters.category).toLowerCase() : null;
    const subcategory = filters.subcategory ? String(filters.subcategory).toLowerCase() : null;
    const language = filters.language ? String(filters.language).toLowerCase() : null;
    const purpose = filters.purpose ? String(filters.purpose).toLowerCase() : null;
    const license = filters.license ? String(filters.license).toLowerCase() : null;
    const dependency = filters.dependency ? String(filters.dependency).toLowerCase() : null;
    const compatibility = filters.compatibility ? String(filters.compatibility).toLowerCase() : null;
    const source = filters.source ? String(filters.source).toLowerCase() : null;
    const verificationStatus = filters.verificationStatus ? String(filters.verificationStatus).toLowerCase() : null;
    const status = filters.status ? String(filters.status).toLowerCase() : null;

    let candidateRecords;
    const relevanceRank = new Map();
    if (query) {
      const ids = this.index.searchIds(query);
      candidateRecords = [];
      for (let i = 0; i < ids.length; i += 1) {
        const rec = this.store.get(ids[i]);
        if (rec) {
          candidateRecords.push(rec);
          relevanceRank.set(rec.id, ids.length - i);
        }
      }
    } else if (category) {
      const ids = this.index.getIdsByCategory(category);
      candidateRecords = ids.map(id => this.store.get(id)).filter(Boolean);
    } else {
      candidateRecords = this.store.values();
    }

    const matched = [];
    for (const rec of candidateRecords) {
      const enr = this.enrichments.get(rec.id) || null;
      if (category && !(rec.categories || []).includes(category)) continue;
      if (subcategory && (!enr || enr.subcategory !== subcategory)) continue;
      if (language && String(rec.language || '').toLowerCase() !== language) continue;
      if (purpose && !String(rec.purpose || '').toLowerCase().includes(purpose)) continue;
      if (source && String(rec.source || '').toLowerCase() !== source) continue;
      if (status && String(rec.status || '').toLowerCase() !== status) continue;
      if (verificationStatus && (!enr || enr.verificationStatus !== verificationStatus)) continue;
      if (compatibility && !(rec.platforms || []).includes(compatibility) && !(enr && enr.platformCompatibility.includes(compatibility))) continue;

      if (license) {
        const lic = (enr && enr.licenseAssessment) || this.licenseRegistry.getForTechnology(rec.id);
        if (String(lic.normalizedSpdx || '').toLowerCase() !== license && String(lic.rawLicense || '').toLowerCase() !== license) {
          continue;
        }
      }

      if (dependency) {
        const rawDeps = (rec.dependencies || []).some(d => String(d).toLowerCase() === dependency);
        const graphDeps = this.dependencyRegistry
          ? this.dependencyRegistry.getDirectDependencies(rec.id, ['depends_on']).some(e => e.toId.toLowerCase() === dependency)
          : false;
        if (!rawDeps && !graphDeps) continue;
      }

      matched.push({ record: rec, enrichment: enr, relevance: relevanceRank.get(rec.id) || 0 });
    }

    const sortBy = filters.sortBy || (query ? 'relevance' : 'updatedAt');
    const sortOrder = filters.sortOrder === 'asc' ? 1 : -1;
    matched.sort((a, b) => {
      if (sortBy === 'relevance') {
        const diff = (a.relevance - b.relevance) * sortOrder;
        if (diff !== 0) return diff;
      } else if (sortBy === 'name') {
        const diff = a.record.name.localeCompare(b.record.name) * sortOrder;
        if (diff !== 0) return diff;
      } else if (sortBy === 'quality') {
        const qa = a.enrichment ? a.enrichment.sourceQualityRating : 0;
        const qb = b.enrichment ? b.enrichment.sourceQualityRating : 0;
        if (qa !== qb) return (qa - qb) * sortOrder;
      } else {
        const ta = Date.parse(a.record.updatedAt || '') || 0;
        const tb = Date.parse(b.record.updatedAt || '') || 0;
        if (ta !== tb) return (ta - tb) * sortOrder;
      }
      return a.record.id.localeCompare(b.record.id);
    });

    const limit = Math.min(
      this.config.maxSearchResults,
      Math.max(1, Number(filters.limit) || 20)
    );
    const page = Math.max(1, Number(filters.page) || 1);
    const offset = Number.isFinite(Number(filters.offset)) && Number(filters.offset) >= 0
      ? Math.floor(Number(filters.offset))
      : (page - 1) * limit;

    const items = matched.slice(offset, offset + limit).map(m => ({
      ...m.record,
      enrichment: m.enrichment,
    }));

    return {
      total: matched.length,
      page,
      limit,
      offset,
      items,
    };
  }

  findTechnologiesForTask(taskDescription, options = {}) {
    const tokens = String(taskDescription || '')
      .toLowerCase()
      .split(/[^a-z0-9_+-]+/)
      .filter(t => t.length >= 2);
    if (tokens.length === 0) return { task: taskDescription, matches: [] };

    const res = this.search({
      query: tokens.join(' '),
      category: options.category,
      language: options.language,
      limit: options.limit || 10,
      sortBy: 'relevance',
    });

    return {
      task: String(taskDescription),
      autoAdoptionAllowed: false,
      matches: res.items.map(item => ({
        id: item.id,
        name: item.name,
        purpose: item.purpose,
        categories: item.categories,
        language: item.language,
        license: (item.enrichment && item.enrichment.licenseAssessment) || this.licenseRegistry.getForTechnology(item.id),
        confidenceLevel: item.enrichment ? item.enrichment.confidenceLevel : 'low',
        verificationStatus: item.enrichment ? item.enrichment.verificationStatus : 'unverified',
        deprecated: this.versionManager ? this.versionManager.isDeprecated(item.id) : false,
      })),
    };
  }
}

module.exports = { KnowledgeSearch };
