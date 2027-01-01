'use strict';

const { err } = require('../../kernel/errors');
const { cleanText } = require('../discovery/normalizer');
const { FIELD_LIMITS, KNOWLEDGE_STATUSES } = require('./knowledgeSchema');
const { normalizeKnowledgeInput, normalizeStringArray } = require('./knowledgeNormalizer');

function appendHistory(existingHistory, entry, maxHistory) {
  const next = [...(existingHistory || []), entry];
  return next.slice(-Math.max(1, maxHistory || 20));
}

function mergeRecords(existing, incoming, maxHistory, nowIso) {
  const mergedCategories = Array.from(new Set([...(existing.categories || []), ...(incoming.categories || [])])).slice(0, FIELD_LIMITS.maxArrayItems).sort();
  const mergedTags = Array.from(new Set([...(existing.tags || []), ...(incoming.tags || [])])).slice(0, FIELD_LIMITS.maxArrayItems);
  const mergedQueries = Array.from(new Set([
    ...((existing.discoveryMetadata && existing.discoveryMetadata.matchedQueries) || []),
    ...((incoming.discoveryMetadata && incoming.discoveryMetadata.matchedQueries) || []),
  ])).slice(0, 12);

  const changedFields = [];
  if (incoming.description !== 'unknown' && incoming.description !== existing.description) changedFields.push('description');
  if (mergedCategories.length !== (existing.categories || []).length) changedFields.push('categories');
  if (mergedTags.length !== (existing.tags || []).length) changedFields.push('tags');

  return {
    ...existing,
    name: incoming.name || existing.name,
    description: incoming.description !== 'unknown' ? incoming.description : existing.description,
    language: incoming.language !== 'unknown' ? incoming.language : existing.language,
    categories: mergedCategories,
    tags: mergedTags,
    license: incoming.license.verificationStatus !== 'missing' ? incoming.license : existing.license,
    discoveryRef: incoming.discoveryRef || existing.discoveryRef,
    confirmedFacts: {
      ...existing.confirmedFacts,
      ...incoming.confirmedFacts,
      description: incoming.description !== 'unknown' ? incoming.description : existing.confirmedFacts.description,
      language: incoming.language !== 'unknown' ? incoming.language : existing.confirmedFacts.language,
    },
    discoveryMetadata: {
      ...existing.discoveryMetadata,
      ...incoming.discoveryMetadata,
      categories: mergedCategories,
      matchedQueries: mergedQueries,
    },
    updatedAt: nowIso,
    history: appendHistory(existing.history, {
      at: nowIso,
      action: 're_ingested_deduplicated',
      fields: changedFields,
      note: 'merged without creating duplicate',
    }, maxHistory),
  };
}

class KnowledgeEngine {
  constructor({ config, store, index, discoveryStore = null }) {
    this.config = config;
    this.store = store;
    this.index = index;
    this.discoveryStore = discoveryStore;
  }

  ingestDiscoveryResults(input = null, options = {}) {
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();

    let sourceRecords = [];
    if (Array.isArray(input)) {
      sourceRecords = input;
    } else if (input && Array.isArray(input.records)) {
      sourceRecords = input.records;
    } else if (this.discoveryStore) {
      sourceRecords = this.discoveryStore.query(input && typeof input === 'object' ? input : {});
    }

    let inserted = 0;
    let deduplicated = 0;
    let skipped = 0;
    const processedIds = [];

    for (const raw of sourceRecords) {
      let normalized;
      try {
        normalized = normalizeKnowledgeInput(raw, { nowMs, nowIso, originType: 'discovery_import' });
      } catch (_) {
        skipped += 1;
        continue;
      }

      const dupId = this.store.findDuplicateId(normalized);
      if (dupId) {
        const existing = this.store.get(dupId);
        const merged = mergeRecords(existing, normalized, this.config.maxKnowledgeHistory, nowIso);
        this.store.set(merged);
        deduplicated += 1;
        processedIds.push(dupId);
      } else {
        this.store.set(normalized);
        inserted += 1;
        processedIds.push(normalized.id);
      }
    }

    this.store.save();
    return {
      processed: sourceRecords.length,
      inserted,
      deduplicated,
      skipped,
      ids: processedIds,
      totalEntries: this.store.stats().totalEntries,
    };
  }

  addKnowledge(input, options = {}) {
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const normalized = normalizeKnowledgeInput(input, { nowMs, nowIso, note: options.note });
    const dupId = this.store.findDuplicateId(normalized);
    if (dupId) {
      const existing = this.store.get(dupId);
      const merged = mergeRecords(existing, normalized, this.config.maxKnowledgeHistory, nowIso);
      this.store.set(merged);
      this.store.save();
      return { action: 'deduplicated', record: this.store.get(dupId) };
    }
    this.store.set(normalized);
    this.store.save();
    return { action: 'created', record: this.store.get(normalized.id) };
  }

  updateKnowledge(id, patch = {}, options = {}) {
    const existing = this.store.get(id);
    if (!existing) throw err('not_found', `knowledge record not found: ${id}`);
    if (!patch || typeof patch !== 'object') throw err('validation.invalid', 'patch must be an object');

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const updated = { ...existing, confirmedFacts: { ...existing.confirmedFacts } };
    const changedFields = [];

    if (typeof patch.description === 'string') {
      updated.description = cleanText(patch.description, FIELD_LIMITS.description) || 'unknown';
      updated.confirmedFacts.description = updated.description;
      changedFields.push('description');
    }
    if (typeof patch.purpose === 'string') {
      updated.purpose = cleanText(patch.purpose, FIELD_LIMITS.purpose) || 'unknown';
      changedFields.push('purpose');
    }
    if (Array.isArray(patch.capabilities)) {
      updated.capabilities = normalizeStringArray(patch.capabilities, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
      changedFields.push('capabilities');
    }
    if (Array.isArray(patch.knownLimitations)) {
      updated.knownLimitations = normalizeStringArray(patch.knownLimitations, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
      changedFields.push('knownLimitations');
    }
    if (Array.isArray(patch.platforms)) {
      updated.platforms = normalizeStringArray(patch.platforms, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
      updated.confirmedFacts.platforms = updated.platforms;
      changedFields.push('platforms');
    }
    if (Array.isArray(patch.dependencies)) {
      updated.dependencies = normalizeStringArray(patch.dependencies, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, false);
      updated.confirmedFacts.dependencies = updated.dependencies;
      changedFields.push('dependencies');
    }
    if (Array.isArray(patch.categories)) {
      updated.categories = normalizeStringArray(patch.categories, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
      updated.discoveryMetadata = { ...updated.discoveryMetadata, categories: updated.categories };
      changedFields.push('categories');
    }
    if (Array.isArray(patch.tags)) {
      updated.tags = normalizeStringArray(patch.tags, FIELD_LIMITS.arrayItem, FIELD_LIMITS.maxArrayItems, true);
      changedFields.push('tags');
    }
    if (patch.status !== undefined) {
      if (!KNOWLEDGE_STATUSES.includes(patch.status)) {
        throw err('validation.invalid', `invalid knowledge status: ${patch.status}`);
      }
      updated.status = patch.status;
      changedFields.push('status');
    }

    updated.updatedAt = nowIso;
    updated.history = appendHistory(existing.history, {
      at: nowIso,
      action: 'updated',
      fields: changedFields,
      note: cleanText(options.note || '', FIELD_LIMITS.note) || null,
    }, this.config.maxKnowledgeHistory);

    this.store.set(updated);
    this.store.save();
    return this.store.get(id);
  }

  getKnowledge(id) {
    return this.store.get(id);
  }

  searchKnowledge(query, options = {}) {
    this.store.values(); // ensure loaded & indexed
    const clean = cleanText(query || '', 160);
    if (!clean) return [];

    const matchedIds = this.index.searchIds(clean);
    const categoryFilter = options.category ? String(options.category).toLowerCase() : null;
    const statusFilter = options.status ? String(options.status).toLowerCase() : null;
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.config.maxKnowledgeEntries, Math.floor(Number(options.limit)))
      : matchedIds.length;

    const results = [];
    for (const id of matchedIds) {
      const rec = this.store.get(id);
      if (!rec) continue;
      if (categoryFilter && !(rec.categories || []).includes(categoryFilter)) continue;
      if (statusFilter && rec.status !== statusFilter) continue;
      results.push(rec);
      if (results.length >= limit) break;
    }
    return results;
  }

  getKnowledgeByCategory(category, options = {}) {
    this.store.values(); // ensure loaded & indexed
    const cat = String(category || '').toLowerCase();
    const ids = this.index.getIdsByCategory(cat);
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.min(this.config.maxKnowledgeEntries, Math.floor(Number(options.limit)))
      : ids.length;
    const results = [];
    for (const id of ids.sort()) {
      const rec = this.store.get(id);
      if (!rec) continue;
      if (options.status && rec.status !== options.status) continue;
      results.push(rec);
      if (results.length >= limit) break;
    }
    return results;
  }

  getKnowledgeHistory(id) {
    const rec = this.store.get(id);
    if (!rec) throw err('not_found', `knowledge record not found: ${id}`);
    return [...(rec.history || [])];
  }

  getKnowledgeStatus() {
    const storeStats = this.store.stats();
    const indexStats = this.index.stats();
    return {
      offlineCapable: true,
      store: storeStats,
      index: indexStats,
    };
  }
}

module.exports = { KnowledgeEngine };
