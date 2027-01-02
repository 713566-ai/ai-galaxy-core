'use strict';

const crypto = require('crypto');
const { err } = require('../../kernel/errors');
const { scoreTechnology } = require('./evaluationScorer');
const { validateEvaluationResult, EVALUATION_ALGORITHM_VERSION } = require('./evaluationSchema');
const { createEvaluationConfig } = require('./evaluationConfig');
const { evaluateProfile } = require('./evaluationScoring');
const { EvaluationStore } = require('./evaluationStore');
const { buildEvaluationReport } = require('./evaluationReport');
const { compareAlternativeReports } = require('./alternativeComparator');

class EvaluationEngine {
  constructor({ config, knowledgeStore, knowledgeBase = null, evaluationStore = null }) {
    this.config = config;
    this.evalConfig = createEvaluationConfig(config);
    this.knowledgeStore = knowledgeStore;
    this.knowledgeBase = knowledgeBase;
    this.evaluationStore = evaluationStore || new EvaluationStore(
      this.evalConfig.evaluationStorePath,
      this.evalConfig.maxHistoryPerTech
    );
    this._totalEvaluations = 0;
    this._lastEvaluatedAt = null;
  }

  _buildInputFingerprint(rec, versionTag, options = {}, context = {}) {
    const profile = context.profile || {};
    const evaluationConfig = context.evaluationConfig || {};
    const enrichment = profile.enrichment || {};
    const stableEnrichment = {
      subcategory: enrichment.subcategory || null,
      platformCompatibility: enrichment.platformCompatibility || [],
      sourceQualityRating: Number.isFinite(enrichment.sourceQualityRating) ? enrichment.sourceQualityRating : null,
      confidenceLevel: enrichment.confidenceLevel || null,
      evidenceScore: Number.isFinite(enrichment.evidenceScore) ? enrichment.evidenceScore : null,
      verificationStatus: enrichment.verificationStatus || null,
      licenseAssessment: enrichment.licenseAssessment || null,
      usedTechnologies: enrichment.usedTechnologies || [],
      architecturalFeatures: enrichment.architecturalFeatures || [],
    };
    const fingerprintInput = {
      technology: {
        id: rec.id,
        versionTag: versionTag || 'unknown',
        description: rec.description,
        purpose: rec.purpose,
        language: rec.language,
        license: rec.license,
        dependencies: rec.dependencies,
        platforms: rec.platforms,
        knownLimitations: rec.knownLimitations,
        categories: rec.categories,
        tags: rec.tags,
        capabilities: rec.capabilities,
        confirmedFacts: rec.confirmedFacts,
        provenance: rec.provenance,
      },
      knowledgeBase: {
        enrichment: stableEnrichment,
        versions: profile.versions || null,
        dependencies: profile.dependencies || null,
        related: profile.related || [],
        versionAndDependencyAnalysis: context.versionAndDependencyAnalysis || null,
      },
      evaluation: {
        scoringVersion: evaluationConfig.scoringVersion || null,
        weights: evaluationConfig.weights || null,
        maxEvidenceItems: evaluationConfig.maxEvidenceItems || null,
        measuredPerformance: options.measuredPerformance || null,
      },
    };
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(fingerprintInput))
      .digest('hex')
      .slice(0, 16);
  }

  _buildDetailedReport(rec, options = {}) {
    const profile = this.knowledgeBase
      ? this.knowledgeBase.getStructuredTechProfile(rec.id)
      : { record: rec, enrichment: {}, versions: { versions: [] }, related: [] };
    const versionAndDep = this.knowledgeBase
      ? this.knowledgeBase.analyzeVersionsAndDependencies(rec.id)
      : null;

    const latestVer = profile.versions && profile.versions.versions && profile.versions.versions.length > 0
      ? profile.versions.versions[profile.versions.versions.length - 1].version
      : 'unknown';
    const targetVersion = options.version || latestVer;
    const effectiveConfig = options.scoringVersion || options.weights
      ? createEvaluationConfig({ ...this.config, ...options })
      : this.evalConfig;
    const fingerprint = this._buildInputFingerprint(rec, targetVersion, options, {
      profile,
      versionAndDependencyAnalysis: versionAndDep,
      evaluationConfig: effectiveConfig,
    });

    if (!options.force && !options.nowMs) {
      const cached = this.evaluationStore.findCached(rec.id, fingerprint, effectiveConfig.scoringVersion);
      if (cached) return cached;
    }

    const scored = evaluateProfile(profile, versionAndDep, options, effectiveConfig);
    const alternatives = (profile.related || [])
      .filter(r => r.relationType === 'technology_alternative')
      .map(r => ({ id: r.targetId, reason: r.reason }));

    const evaluationId = `eval_${crypto.createHash('sha256')
      .update(`${rec.id}:${targetVersion}:${effectiveConfig.scoringVersion}:${fingerprint}:${scored.evaluatedAt}`)
      .digest('hex')
      .slice(0, 12)}`;

    const report = buildEvaluationReport({
      evaluationId,
      technologyId: rec.id,
      technologyVersion: targetVersion,
      inputFingerprint: fingerprint,
      scored,
      alternatives,
    });
    this.evaluationStore.appendReport(report);
    return report;
  }

  evaluateTechnology(id, options = {}) {
    const rec = this.knowledgeStore.get(id);
    if (!rec) throw err('not_found', `knowledge record not found: ${id}`);

    const evaluation = scoreTechnology(rec, options);
    const check = validateEvaluationResult(evaluation);
    if (!check.valid) {
      throw err('schema.invalid', `invalid evaluation result: ${check.errors.join(', ')}`);
    }
    const detailedReport = this._buildDetailedReport(rec, options);
    evaluation.detailedReportId = detailedReport.evaluationId;
    evaluation.detailedReport = detailedReport;

    const prevAnalysis = rec.analysis || {};
    const prevEvalHistory = Array.isArray(prevAnalysis.evaluationHistory) ? prevAnalysis.evaluationHistory : [];
    const maxHistory = this.config.maxKnowledgeHistory || 20;
    const nextEvalHistory = [...prevEvalHistory, evaluation].slice(-maxHistory);

    // Allowed status transition: indexed -> evaluated. Never auto-approve/reject/integrate.
    const nextStatus = rec.status === 'indexed' ? 'evaluated' : rec.status;
    const nextHistory = [
      ...(rec.history || []),
      {
        at: evaluation.evaluatedAt,
        action: 'evaluated',
        fields: ['analysis', 'status'],
        note: `recommendation=${evaluation.recommendation}, score=${evaluation.overallScore}, confidence=${evaluation.confidence}`,
      },
    ].slice(-maxHistory);

    const updatedRecord = {
      ...rec,
      status: nextStatus,
      updatedAt: evaluation.evaluatedAt,
      analysis: {
        ...prevAnalysis,
        summary: `${evaluation.recommendation} (score=${evaluation.overallScore}, confidence=${evaluation.confidence})`,
        evaluationStatus: 'evaluated',
        latestEvaluation: evaluation,
        evaluationHistory: nextEvalHistory,
      },
      history: nextHistory,
    };

    this.knowledgeStore.set(updatedRecord);
    this.knowledgeStore.save();
    this._totalEvaluations += 1;
    this._lastEvaluatedAt = evaluation.evaluatedAt;

    return evaluation;
  }

  evaluateAll(options = {}) {
    const records = this.knowledgeStore.values();
    const candidates = options.onlyIndexed
      ? records.filter((record) => record.status === 'indexed')
      : records;
    const requestedCount = candidates.length;
    const requestedLimit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
      ? Math.floor(Number(options.limit))
      : requestedCount;
    const boundedLimit = Math.min(
      requestedCount,
      requestedLimit,
      this.evalConfig.maxBatchSize,
    );

    const results = [];
    for (const rec of candidates.slice(0, boundedLimit)) {
      results.push(this.evaluateTechnology(rec.id, options));
    }
    return {
      requestedCount,
      evaluatedCount: results.length,
      truncated: requestedCount > boundedLimit,
      results,
    };
  }

  getEvaluation(id) {
    const rec = this.knowledgeStore.get(id);
    if (!rec) return null;
    return (rec.analysis && rec.analysis.latestEvaluation) || null;
  }

  compareTechnologies(ids = [], options = {}) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw err('validation.invalid', 'compareTechnologies requires a non-empty array of IDs');
    }
    const cappedIds = ids.slice(0, this.evalConfig.maxBatchSize);
    const items = [];
    for (const id of cappedIds) {
      let ev = this.getEvaluation(id);
      if (!ev || options.reEvaluate) {
        ev = this.evaluateTechnology(id, options);
      }
      items.push(ev);
    }
    const ranked = [...items].sort((a, b) =>
      (b.overallScore - a.overallScore) || (b.confidence - a.confidence) || a.technologyId.localeCompare(b.technologyId)
    );
    return {
      requestedCount: ids.length,
      comparedCount: ranked.length,
      truncated: ids.length > cappedIds.length,
      winnerId: ranked[0].technologyId,
      ranking: ranked.map((ev, idx) => ({
        rank: idx + 1,
        technologyId: ev.technologyId,
        technologyName: ev.technologyName,
        overallScore: ev.overallScore,
        confidence: ev.confidence,
        recommendation: ev.recommendation,
        integrationComplexity: ev.integrationComplexity,
        resourceEstimate: ev.resourceEstimate,
      })),
      evaluations: ranked,
    };
  }

  getEvaluationStatus() {
    const records = this.knowledgeStore.values();
    const evaluatedCount = records.filter(r => r.analysis && r.analysis.latestEvaluation).length;
    return {
      algorithmVersion: EVALUATION_ALGORITHM_VERSION,
      scoringVersion: this.evalConfig.scoringVersion,
      offlineCapable: true,
      autoApprovalEnabled: false,
      allowCodeExecution: false,
      totalKnowledgeRecords: records.length,
      evaluatedRecords: evaluatedCount,
      totalEvaluationsRun: this._totalEvaluations,
      lastEvaluatedAt: this._lastEvaluatedAt,
      store: this.evaluationStore.stats(),
    };
  }

  evaluateVersion(technologyId, version, options = {}) {
    return this.evaluateTechnology(technologyId, { ...options, version: String(version || 'unknown'), force: true });
  }

  evaluateTechnologies(technologyIds = [], options = {}) {
    if (!Array.isArray(technologyIds)) throw err('validation.invalid', 'technologyIds must be an array');
    const capped = technologyIds.slice(0, this.evalConfig.maxBatchSize);
    const reports = [];
    for (const id of capped) {
      const ev = this.evaluateTechnology(id, options);
      reports.push(ev.detailedReport);
    }
    return {
      requestedCount: technologyIds.length,
      evaluatedCount: reports.length,
      truncated: technologyIds.length > capped.length,
      reports,
    };
  }

  compareAlternatives(technologyIds = [], task = '', options = {}) {
    if (!Array.isArray(technologyIds) || technologyIds.length === 0) {
      throw err('validation.invalid', 'compareAlternatives requires a non-empty array of IDs');
    }
    const reports = [];
    for (const id of technologyIds.slice(0, this.evalConfig.maxBatchSize)) {
      let rep = this.evaluationStore.getLatestForTechnology(id);
      if (!rep || options.reEvaluate) {
        rep = this.evaluateTechnology(id, options).detailedReport;
      }
      reports.push({ ...rep, policyBlocked: rep.blockReasons.length > 0 });
    }
    return compareAlternativeReports(reports, task);
  }

  getEvaluationReport(evaluationIdOrTechId) {
    return this.evaluationStore.getReport(evaluationIdOrTechId)
      || this.evaluationStore.getLatestForTechnology(evaluationIdOrTechId);
  }

  getEvaluationHistory(technologyId) {
    return this.evaluationStore.getHistoryForTechnology(technologyId);
  }

  getTechnologyRisks(technologyId) {
    let rep = this.evaluationStore.getLatestForTechnology(technologyId);
    if (!rep) rep = this.evaluateTechnology(technologyId).detailedReport;
    return rep.risks;
  }

  getRecommendedTechnologies(task, options = {}) {
    if (!this.knowledgeBase) throw err('dependency.missing', 'knowledgeBase is required for task recommendations');
    const found = this.knowledgeBase.findTechnologiesForTask(task, options);
    const reports = [];
    for (const m of found.matches) {
      const rep = this.evaluateTechnology(m.id, options).detailedReport;
      if (rep.recommendation === 'recommended' || rep.recommendation === 'conditionally_recommended') {
        reports.push(rep);
      }
    }
    return {
      task,
      autoAdoptionAllowed: false,
      recommendations: reports.sort((a, b) => b.overallScore - a.overallScore),
    };
  }

  createEvaluationProposal(technologyId, options = {}) {
    const rep = this.evaluateTechnology(technologyId, options).detailedReport;
    return {
      proposalId: `sandbox_prop_${crypto.createHash('sha256').update(`${technologyId}:${rep.evaluationId}`).digest('hex').slice(0, 12)}`,
      technologyId,
      evaluationId: rep.evaluationId,
      targetStage: 'stage_5_0_d_sandbox',
      recommendation: rep.recommendation,
      blocked: rep.blockReasons.length > 0,
      blockReasons: rep.blockReasons,
      requiredChecks: rep.requiredChecks,
      autoAdoptionAllowed: false,
      createdAt: rep.evaluatedAt,
    };
  }
}

module.exports = { EvaluationEngine };
