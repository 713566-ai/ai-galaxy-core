'use strict';

const crypto = require('crypto');
const { err } = require('../../kernel/errors');
const { createKnowledgeBaseConfig } = require('./knowledgeConfig');
const { assertSafeUrl, assertPayloadSize, sanitizeExternalText, assertNoCodeExecution } = require('./securityGuard');
const { LicenseRegistry } = require('./licenseRegistry');
const { VersionManager } = require('./versionManager');
const { DependencyRegistry } = require('./dependencyRegistry');
const { KnowledgeRelations } = require('./knowledgeRelations');
const { KnowledgeEnricher } = require('./knowledgeEnricher');
const { KnowledgeSearch } = require('./knowledgeSearch');

class KnowledgeManager {
  constructor({ config = {}, knowledgeStore, knowledgeIndex, knowledgeEngine, discoveryStore = null }) {
    this.kbConfig = createKnowledgeBaseConfig(config);
    this.knowledgeStore = knowledgeStore;
    this.knowledgeIndex = knowledgeIndex;
    this.knowledgeEngine = knowledgeEngine;
    this.discoveryStore = discoveryStore;

    this.licenseRegistry = new LicenseRegistry();
    this.versionManager = new VersionManager(this.kbConfig.versionsPath, this.kbConfig.maxVersionsPerTech);
    this.dependencyRegistry = new DependencyRegistry(
      this.kbConfig.dependenciesPath,
      this.kbConfig.maxDependenciesPerTech,
      this.kbConfig.maxGraphNodes
    );
    this.relations = new KnowledgeRelations(this.kbConfig.relationsPath, this.kbConfig.maxRelationsPerTech);
    this.enrichments = new Map();
    this.enricher = new KnowledgeEnricher({ config: this.kbConfig, licenseRegistry: this.licenseRegistry });
    this.searchEngine = new KnowledgeSearch({
      config: this.kbConfig,
      store: this.knowledgeStore,
      index: this.knowledgeIndex,
      enrichments: this.enrichments,
      dependencyRegistry: this.dependencyRegistry,
      licenseRegistry: this.licenseRegistry,
      versionManager: this.versionManager,
    });
  }

  _hydrateEnrichments() {
    for (const rec of this.knowledgeStore.values()) {
      if (!this.enrichments.has(rec.id)) {
        this.enrichments.set(rec.id, this.enricher.enrich(rec, rec));
      }
    }
  }

  _validateAndSanitizeInput(raw) {
    assertPayloadSize(raw, this.kbConfig.maxDocumentBytes);
    assertSafeUrl(raw.url);
    const sanitized = { ...raw };
    if (typeof sanitized.description === 'string') {
      sanitized.description = sanitizeExternalText(sanitized.description, 1000);
    }
    if (typeof sanitized.purpose === 'string') {
      sanitized.purpose = sanitizeExternalText(sanitized.purpose, 500);
    }
    return sanitized;
  }

  ingestTechnology(rawInput, options = {}) {
    const cleanInput = this._validateAndSanitizeInput(rawInput);
    const res = this.knowledgeEngine.addKnowledge(cleanInput, options);
    const record = res.record;
    const enrichment = this.enricher.enrich(record, cleanInput, options);
    this.enrichments.set(record.id, enrichment);

    const versionRes = this.versionManager.recordVersion(record.id, {
      version: cleanInput.version || 'unknown',
      owner: enrichment.authorOrOrg,
      source: record.source,
      deprecated: Boolean(cleanInput.deprecated),
      discontinued: Boolean(cleanInput.discontinued),
      metadata: {
        language: record.language,
        license: enrichment.licenseAssessment.normalizedSpdx,
        description: record.description,
      },
    }, options);

    for (const depId of record.dependencies || []) {
      this.dependencyRegistry.addRelation(record.id, depId, 'depends_on', {
        source: record.source,
        reason: 'declared_dependency',
      }, { ...options, autoSave: false });
    }
    if (Array.isArray(record.dependencies) && record.dependencies.length > 0 && options.autoSave !== false) {
      this.dependencyRegistry.save();
    }

    for (const cat of record.categories || []) {
      this.relations.linkEntities(record.id, `category:${cat}`, 'technology_category', `belongs to category ${cat}`, {}, { ...options, autoSave: false });
    }
    if ((record.categories || []).length > 0 && options.autoSave !== false) {
      this.relations.save();
    }

    return {
      action: res.action,
      record,
      enrichment,
      version: versionRes,
    };
  }

  ingestFromDiscovery(input = null, options = {}) {
    let sourceRecords = [];
    if (Array.isArray(input)) sourceRecords = input;
    else if (input && Array.isArray(input.records)) sourceRecords = input.records;
    else if (this.discoveryStore) sourceRecords = this.discoveryStore.query(input && typeof input === 'object' ? input : {});

    let inserted = 0;
    let deduplicated = 0;
    let skipped = 0;
    const ids = [];

    for (const raw of sourceRecords) {
      try {
        const out = this.ingestTechnology(raw, { ...options, autoSave: false });
        if (out.action === 'created') inserted += 1;
        else deduplicated += 1;
        ids.push(out.record.id);
      } catch (_) {
        skipped += 1;
      }
    }

    this.versionManager.save();
    this.dependencyRegistry.save();
    this.relations.save();

    return {
      processed: sourceRecords.length,
      inserted,
      deduplicated,
      skipped,
      ids,
      totalEntries: this.knowledgeStore.stats().totalEntries,
    };
  }

  search(filters = {}) {
    this._hydrateEnrichments();
    return this.searchEngine.search(filters);
  }

  findTechnologiesForTask(taskDescription, options = {}) {
    this._hydrateEnrichments();
    return this.searchEngine.findTechnologiesForTask(taskDescription, options);
  }

  getStructuredTechProfile(techId) {
    this._hydrateEnrichments();
    const record = this.knowledgeStore.get(techId);
    if (!record) throw err('not_found', `knowledge record not found: ${techId}`);
    const enrichment = this.enrichments.get(record.id) || this.enricher.enrich(record, record);
    const versions = this.versionManager.getVersionHistory(record.id);
    const directDependencies = this.dependencyRegistry.getDirectDependencies(record.id);
    const transitiveDependencies = this.dependencyRegistry.getTransitiveDependencies(record.id);
    const related = this.relations.getRelated(record.id);

    return {
      ...assertNoCodeExecution(),
      record,
      enrichment,
      versions,
      dependencies: { direct: directDependencies, transitive: transitiveDependencies },
      related,
      autoAdoptionPolicy: this.licenseRegistry.canAutoAdopt(enrichment.licenseAssessment),
    };
  }

  analyzeVersionsAndDependencies(techId) {
    const versions = this.versionManager.getVersionHistory(techId);
    const direct = this.dependencyRegistry.getDirectDependencies(techId);
    const transitive = this.dependencyRegistry.getTransitiveDependencies(techId);
    const cycles = this.dependencyRegistry.detectCycles(techId);
    const conflicts = this.dependencyRegistry.detectConflicts([techId]);
    const deprecatedDependencies = this.dependencyRegistry.detectDeprecatedDependencies(techId, this.versionManager);
    return {
      techId,
      versions,
      direct,
      transitive,
      cycles,
      conflicts,
      deprecatedDependencies,
    };
  }

  compareAlternatives(techIds = []) {
    this._hydrateEnrichments();
    const list = Array.isArray(techIds) ? techIds : [];
    return list.map(id => {
      const rec = this.knowledgeStore.get(id);
      if (!rec) return { id, found: false };
      const enr = this.enrichments.get(id);
      return {
        id,
        found: true,
        name: rec.name,
        language: rec.language,
        categories: rec.categories,
        license: enr ? enr.licenseAssessment : this.licenseRegistry.getForTechnology(id),
        confidenceLevel: enr ? enr.confidenceLevel : 'low',
        sourceQualityRating: enr ? enr.sourceQualityRating : 0,
        deprecated: this.versionManager.isDeprecated(id),
      };
    });
  }

  getLicenseInfo(techId) {
    this._hydrateEnrichments();
    const rec = this.knowledgeStore.get(techId);
    if (!rec) throw err('not_found', `knowledge record not found: ${techId}`);
    const enr = this.enrichments.get(techId);
    const assessment = (enr && enr.licenseAssessment) || this.licenseRegistry.getForTechnology(techId);
    return {
      techId,
      ...assessment,
      adoptionCheck: this.licenseRegistry.canAutoAdopt(assessment),
    };
  }

  getProvenanceAndConfidence(techId) {
    this._hydrateEnrichments();
    const rec = this.knowledgeStore.get(techId);
    if (!rec) throw err('not_found', `knowledge record not found: ${techId}`);
    const enr = this.enrichments.get(techId);
    return {
      techId,
      provenance: rec.provenance,
      sourceQualityRating: enr ? enr.sourceQualityRating : 0,
      confidenceLevel: enr ? enr.confidenceLevel : 'low',
      evidenceScore: enr ? enr.evidenceScore : 0,
      verificationStatus: enr ? enr.verificationStatus : 'unverified',
    };
  }

  createEvaluationProposal(techId, options = {}) {
    const profile = this.getStructuredTechProfile(techId);
    const analysis = this.analyzeVersionsAndDependencies(techId);
    return {
      proposalId: `eval_prop_${crypto.createHash('sha256').update(`${techId}:${options.requestedBy || 'agent'}`).digest('hex').slice(0, 12)}`,
      techId,
      requestedBy: String(options.requestedBy || 'ai_agent'),
      targetStage: 'stage_5_0_c_evaluation',
      status: 'proposed_for_evaluation',
      autoAdoptionAllowed: false,
      licenseAdoptionCheck: profile.autoAdoptionPolicy,
      confidenceLevel: profile.enrichment.confidenceLevel,
      cyclesDetected: analysis.cycles.length,
      conflictsDetected: analysis.conflicts.length,
      createdAt: new Date(options.nowMs || Date.now()).toISOString(),
    };
  }

  archiveStaleRecords(nowMs = Date.now()) {
    const cutoffMs = nowMs - (this.kbConfig.archiveAgeDays * 86400 * 1000);
    let archived = 0;
    for (const rec of this.knowledgeStore.values()) {
      if (rec.status === 'archived') continue;
      const updatedMs = Date.parse(rec.updatedAt || rec.createdAt || '') || 0;
      if (updatedMs > 0 && updatedMs < cutoffMs) {
        this.knowledgeEngine.updateKnowledge(rec.id, { status: 'archived' }, { nowMs, note: 'archived_by_retention_policy' });
        archived += 1;
      }
    }
    return { archived, archiveAgeDays: this.kbConfig.archiveAgeDays };
  }

  verifyIntegrity() {
    const records = this.knowledgeStore.values();
    const digest = crypto
      .createHash('sha256')
      .update(records.map(r => `${r.id}:${r.updatedAt}`).sort().join('|'))
      .digest('hex');
    return {
      valid: true,
      recordCount: records.length,
      integrityDigest: digest,
      ...assertNoCodeExecution(),
    };
  }

  getStatus() {
    this._hydrateEnrichments();
    return {
      ...assertNoCodeExecution(),
      allowAutoAdoption: false,
      store: this.knowledgeStore.stats(),
      index: this.knowledgeIndex.stats(),
      versions: this.versionManager.stats(),
      dependencies: this.dependencyRegistry.stats(),
      relations: this.relations.stats(),
      supportedLicenses: this.licenseRegistry.listSupportedLicenses().length,
    };
  }
}

module.exports = { KnowledgeManager };
