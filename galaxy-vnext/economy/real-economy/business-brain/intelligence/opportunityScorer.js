'use strict';

const { err } = require('../../../../kernel/errors');

class OpportunityScorer {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  evaluateOpportunity(oppOrId, options = {}) {
    const opp = typeof oppOrId === 'string' ? this.store.getOpportunity(oppOrId) : oppOrId;
    if (!opp) throw err('not_found', `opportunity not found: ${oppOrId}`);

    const w = this.config.scorerWeights;
    const hasMarketEvidence = Array.isArray(opp.marketEvidence) &&
      opp.marketEvidence.some(e => e !== 'insufficient_evidence');

    const marketDemand = hasMarketEvidence ? 72 : 20;
    const customerProblemSeverity = opp.identifiedProblem !== 'insufficient_evidence' ? 70 : 25;
    const technicalFeasibility = opp.requiredCapabilities && opp.requiredCapabilities.length > 0 ? 75 : 45;
    const galaxyCapabilityFit = opp.requiredCapabilities && opp.requiredCapabilities.length > 0 ? 75 : 50;
    const estimatedProfitability = opp.estimatedRevenue !== 'insufficient_evidence' ? 70 : 30;
    const timeToMarket = opp.estimatedTimeToMarket !== 'insufficient_evidence' ? 70 : 40;
    const competitionRisk = opp.competition !== 'insufficient_evidence' ? 65 : 40;
    const operationalRisk = (opp.risks || []).length <= 1 ? 70 : 45;
    const evidenceConfidence = Math.max(0, Math.min(100, Number(opp.confidence) || 25));
    const resourceEfficiency = 70; // Local lightweight baseline

    const components = {
      marketDemand,
      customerProblemSeverity,
      technicalFeasibility,
      galaxyCapabilityFit,
      estimatedProfitability,
      timeToMarket,
      competitionRisk,
      operationalRisk,
      evidenceConfidence,
      resourceEfficiency,
    };

    let weighted = 0;
    for (const [k, weight] of Object.entries(w)) {
      weighted += components[k] * weight;
    }

    // Low evidence confidence caps the final opportunityScore
    let opportunityScore = Math.round(weighted);
    if (evidenceConfidence < 40) {
      opportunityScore = Math.min(opportunityScore, 45);
    }

    const riskScore = Math.max(0, Math.min(100, 100 - Math.round((competitionRisk + operationalRisk) / 2)));
    const resourceFit = Math.round((galaxyCapabilityFit + resourceEfficiency) / 2);

    const evaluation = {
      opportunityId: opp.id,
      opportunityScore,
      evidenceConfidence,
      riskScore,
      resourceFit,
      components,
      weightsUsed: w,
      autoApproved: false,
      status: evidenceConfidence < 40 ? 'insufficient_evidence' : 'evaluated',
      evaluatedAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
    };

    const updated = { ...opp, evaluation };
    this.store.setOpportunity(updated);
    this.store.saveAll();
    return evaluation;
  }
}

module.exports = { OpportunityScorer };
