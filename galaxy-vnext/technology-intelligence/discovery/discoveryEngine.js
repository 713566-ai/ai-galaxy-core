'use strict';

const { err } = require('../../kernel/errors');
const { normalizeCandidate } = require('./normalizer');
const { deduplicateCandidates } = require('./deduplicator');
const { rankCandidates } = require('./relevanceScorer');

class DiscoveryEngine {
  constructor({ config, planner, registry, store }) {
    this.config = config;
    this.planner = planner;
    this.registry = registry;
    this.store = store;
    this._lastRun = null;
    this._totalRuns = 0;
  }

  async _executePlan(plan, options = {}) {
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const sourceId = (options.source || 'github').toLowerCase();
    const source = this.registry.getSource(sourceId);
    if (!source) throw err('not_found', `unregistered discovery source: ${sourceId}`);

    if (!this.config.networkEnabled || options.networkEnabled === false) {
      const cached = this.store.query({
        category: plan.category || undefined,
        limit: options.maxResults || this.config.maxResultsPerQuery,
      });
      const report = {
        mode: plan.mode,
        offline: true,
        source: sourceId,
        category: plan.category,
        queriesExecuted: [],
        fetchedCount: 0,
        normalizedCount: 0,
        duplicatesRemoved: 0,
        stored: this.store.stats().totalEntries,
        results: cached,
        warnings: ['network_disabled_returning_cached_results'],
      };
      this._lastRun = { at: new Date(nowMs).toISOString(), mode: plan.mode, offline: true, count: cached.length };
      this._totalRuns += 1;
      return report;
    }

    const maxRequests = Math.max(1, Math.min(this.config.maxRequestsPerCycle, Number(options.maxRequests) || this.config.maxRequestsPerCycle));
    const queries = plan.queries.slice(0, maxRequests);
    const maxPerQuery = Math.max(1, Math.min(this.config.maxResultsPerQuery, Number(options.maxResults) || this.config.maxResultsPerQuery));

    const normalized = [];
    const warnings = [];
    let fetchedCount = 0;

    for (const q of queries) {
      const rawItems = await source.search(q, {
        maxResults: maxPerQuery,
        token: options.token,
        networkEnabled: options.networkEnabled,
      });
      if (!Array.isArray(rawItems)) {
        warnings.push(`invalid_items_from_${sourceId}`);
        continue;
      }
      fetchedCount += rawItems.length;
      for (const raw of rawItems.slice(0, maxPerQuery)) {
        const norm = normalizeCandidate(raw, {
          source: sourceId,
          query: q,
          category: plan.category,
          nowMs,
          discoveredAt: new Date(nowMs).toISOString(),
        });
        if (norm) normalized.push(norm);
        else warnings.push('dropped_invalid_candidate');
      }
    }

    const existingMap = this.store.getMap();
    const { items: deduped, duplicatesRemoved } = deduplicateCandidates(normalized, existingMap);
    const ranked = rankCandidates(deduped, { keywords: plan.keywords, nowMs });
    const storeRes = this.store.upsertMany(ranked);

    this._lastRun = {
      at: new Date(nowMs).toISOString(),
      mode: plan.mode,
      offline: false,
      category: plan.category,
      queries: queries.length,
      count: ranked.length,
    };
    this._totalRuns += 1;

    return {
      mode: plan.mode,
      offline: false,
      source: sourceId,
      category: plan.category,
      queriesExecuted: queries,
      fetchedCount,
      normalizedCount: normalized.length,
      duplicatesRemoved,
      storeSummary: storeRes,
      results: ranked,
      warnings,
    };
  }

  async searchTechnologies(query, options = {}) {
    const maxReq = Math.max(1, Math.min(this.config.maxRequestsPerCycle, Number(options.maxRequests) || this.config.maxRequestsPerCycle));
    const plan = this.planner.planSearch(query, options, maxReq);
    return this._executePlan(plan, options);
  }

  async discoverByCategory(category, options = {}) {
    const maxReq = Math.max(1, Math.min(this.config.maxRequestsPerCycle, Number(options.maxRequests) || this.config.maxRequestsPerCycle));
    const plan = this.planner.planCategory(category, maxReq);
    return this._executePlan(plan, options);
  }

  getDiscoveryResults(options = {}) {
    return this.store.query(options);
  }

  getDiscoveryStatus() {
    return {
      networkEnabled: this.config.networkEnabled,
      sources: this.registry.listSources(),
      categories: this.planner.listCategories(),
      limits: {
        maxRequestsPerCycle: this.config.maxRequestsPerCycle,
        maxResultsPerQuery: this.config.maxResultsPerQuery,
        maxResponseBytes: this.config.maxResponseBytes,
        requestTimeoutMs: this.config.requestTimeoutMs,
        maxStoreEntries: this.config.maxStoreEntries,
        minRequestIntervalMs: this.config.minRequestIntervalMs,
        maxRetries: this.config.maxRetries,
      },
      store: this.store.stats(),
      totalRuns: this._totalRuns,
      lastRun: this._lastRun,
    };
  }
}

module.exports = { DiscoveryEngine };
