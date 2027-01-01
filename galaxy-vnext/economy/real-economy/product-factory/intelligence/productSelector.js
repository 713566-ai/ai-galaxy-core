'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { PRODUCT_TYPES } = require('../contracts/productSchema');

function _deterministicId(prefix, seed) {
  const h = crypto.createHash('sha256').update(String(seed)).digest('hex').slice(0, 12);
  return `${prefix}_${h}`;
}

function _inferProductType(candidate) {
  if (candidate.productType && PRODUCT_TYPES.includes(candidate.productType)) {
    return candidate.productType;
  }
  const text = `${candidate.name || ''} ${candidate.description || ''} ${candidate.direction || ''}`.toLowerCase();
  if (text.includes('api') || text.includes('endpoint')) return 'api';
  if (text.includes('library') || text.includes('sdk')) return 'software_library';
  if (text.includes('automation') || text.includes('workflow')) return 'automation_tool';
  if (text.includes('data') || text.includes('analytics')) return 'data_processing_tool';
  if (text.includes('ai') || text.includes('llm')) return 'ai_service';
  if (text.includes('web')) return 'web_app';
  if (text.includes('saas')) return 'saas';
  if (text.includes('cli') || text.includes('dev')) return 'developer_tool';
  return 'digital_utility';
}

class ProductSelector {
  constructor({ config, store, businessBrain = null, realEconomy = null, techIntelligence = null }) {
    this.config = config;
    this.store = store;
    this.businessBrain = businessBrain;
    this.realEconomy = realEconomy;
    this.techIntelligence = techIntelligence;
  }

  _gatherCandidates(input = {}) {
    const candidates = [];
    if (Array.isArray(input.candidates)) {
      for (const c of input.candidates) candidates.push({ source: 'explicit', ...c });
    }
    if (input.idea) candidates.push({ source: 'business_idea', ...input.idea });
    if (input.opportunity) candidates.push({ source: 'business_opportunity', ...input.opportunity });

    if (this.businessBrain && typeof this.businessBrain.rankOpportunities === 'function') {
      try {
        const ranked = this.businessBrain.rankOpportunities({ limit: 10 });
        for (const opp of ranked || []) {
          candidates.push({
            source: 'business_brain_opportunity',
            sourceOpportunityId: opp.opportunityId || opp.id,
            name: opp.title || opp.name || 'Galaxy Utility Opportunity',
            description: opp.summary || opp.description || '',
            customerProblem: opp.problem || opp.customerProblem || '',
            evidenceConfidence: opp.confidence ?? opp.evidenceConfidence ?? 0.35,
            commercialPotential: opp.opportunityScore ? opp.opportunityScore / 100 : 0.55,
            technicalFeasibility: opp.technicalFeasibility ?? 0.7,
            estimatedCostMinor: opp.estimatedCostMinor ?? 5000,
          });
        }
      } catch (_) {}
    }

    if (this.realEconomy && typeof this.realEconomy.listBusinessProjects === 'function') {
      try {
        const projects = this.realEconomy.listBusinessProjects({ limit: 10 });
        for (const proj of projects || []) {
          if (proj.status === 'proposed' || proj.status === 'approved') {
            candidates.push({
              source: 'real_economy_project',
              businessProjectId: proj.projectId || proj.id,
              name: proj.name || proj.title,
              description: proj.description || '',
              customerProblem: proj.customerProblem || proj.description || '',
              evidenceConfidence: proj.evidenceConfidence ?? 0.65,
              commercialPotential: 0.65,
              technicalFeasibility: 0.75,
            });
          }
        }
      } catch (_) {}
    }

    return candidates;
  }

  scoreCandidate(candidate, context = {}) {
    const devAgentAvailable = Boolean(context.devAgentAvailable);
    const evidenceConfidence = Number.isFinite(Number(candidate.evidenceConfidence))
      ? Math.max(0, Math.min(1, Number(candidate.evidenceConfidence)))
      : (candidate.customerProblem && candidate.description ? 0.6 : 0.25);

    const commercialPotential = Number.isFinite(Number(candidate.commercialPotential))
      ? Math.max(0, Math.min(1, Number(candidate.commercialPotential)))
      : 0.55;
    const customerFit = candidate.customerProblem ? 0.75 : 0.35;
    const technicalFeasibility = Number.isFinite(Number(candidate.technicalFeasibility))
      ? Math.max(0, Math.min(1, Number(candidate.technicalFeasibility)))
      : (devAgentAvailable ? 0.8 : 0.65);
    const devCostScore = (Number(candidate.estimatedCostMinor) || 5000) <= 20000 ? 0.8 : 0.5;
    const timeToMarket = candidate.complexity === 'high' ? 0.45 : 0.78;
    const maintenanceComplexity = candidate.complexity === 'high' ? 0.4 : 0.75;
    const repeatability = candidate.repeatable !== false ? 0.8 : 0.4;
    const riskPenalty = evidenceConfidence < 0.4 ? 0.2 : 0.05;

    const rawScore = (
      commercialPotential * 0.20 +
      customerFit * 0.16 +
      technicalFeasibility * 0.20 +
      devCostScore * 0.12 +
      timeToMarket * 0.10 +
      maintenanceComplexity * 0.08 +
      repeatability * 0.14
    ) - riskPenalty;

    const totalScore = Math.max(0, Math.min(100, Math.round(rawScore * 100)));
    const sufficientEvidence = evidenceConfidence >= 0.45 && Boolean(candidate.customerProblem || candidate.description);

    return {
      totalScore,
      evidenceConfidence,
      sufficientEvidence,
      breakdown: {
        commercialPotential,
        customerFit,
        technicalFeasibility,
        devCostScore,
        timeToMarket,
        maintenanceComplexity,
        repeatability,
        riskPenalty,
      },
    };
  }

  selectProduct(input = {}, options = {}) {
    const candidates = this._gatherCandidates(input);
    if (candidates.length === 0) {
      throw err('validation.invalid', 'no product candidates or business opportunities provided');
    }

    const context = {
      devAgentAvailable: Boolean(options.devAgentAdapter || this.techIntelligence),
    };

    const evaluated = candidates.map((cand, idx) => {
      const score = this.scoreCandidate(cand, context);
      const productType = _inferProductType(cand);
      return { cand, idx, score, productType };
    }).sort((a, b) => (b.score.totalScore - a.score.totalScore) || a.idx - b.idx);

    const best = evaluated[0];
    const c = best.cand;
    const productId = c.productId || _deterministicId('prod', `${c.name || 'product'}:${c.sourceOpportunityId || best.idx}`);
    const status = best.score.sufficientEvidence ? 'proposed' : 'needs_validation';

    const product = {
      productId,
      businessProjectId: c.businessProjectId || null,
      sourceOpportunityId: c.sourceOpportunityId || c.ideaId || null,
      name: String(c.name || 'Unnamed Galaxy Utility').trim().slice(0, 120),
      description: String(c.description || c.summary || 'Local deterministic digital utility').trim().slice(0, 500),
      targetAudience: String(c.targetAudience || 'developers_and_small_teams').slice(0, 160),
      customerProblem: String(c.customerProblem || '').trim().slice(0, 300),
      valueProposition: String(c.valueProposition || 'Deterministic local automation without external dependencies').slice(0, 300),
      productType: best.productType,
      selectionScore: best.score.totalScore,
      selectionBreakdown: best.score.breakdown,
      evidenceConfidence: best.score.evidenceConfidence,
      status,
      version: '0.1.0',
      createdAt: options.nowIso || new Date().toISOString(),
      updatedAt: options.nowIso || new Date().toISOString(),
    };

    this.store.upsertProduct(product);
    this.store.appendHistory({
      productId: product.productId,
      kind: 'product_selected',
      details: { status: product.status, score: product.selectionScore, productType: product.productType },
    });

    return {
      product,
      alternativesConsidered: evaluated.length,
      needsValidation: status === 'needs_validation',
    };
  }
}

module.exports = { ProductSelector };
