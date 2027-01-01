'use strict';

class OpportunityAnalyzer {
  constructor({ config, store, techIntelligence = null, realEconomy = null }) {
    this.config = config;
    this.store = store;
    this.techIntelligence = techIntelligence;
    this.realEconomy = realEconomy;
  }

  analyzeOpportunities(options = {}) {
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const inputs = [];

    // 1. Local test / prepared market signals (explicitly untrusted/unverified until checked)
    if (Array.isArray(options.localSignals)) {
      for (const s of options.localSignals) {
        inputs.push({ origin: 'local_signal', data: s });
      }
    }

    // 2. Read-only pull from Technology Intelligence Knowledge Base & Evaluation
    if (this.techIntelligence && typeof this.techIntelligence.knowledgeStore?.values === 'function') {
      for (const kb of this.techIntelligence.knowledgeStore.values()) {
        const ev = kb.analysis && kb.analysis.latestEvaluation;
        if (!ev || ev.recommendation === 'not_recommended') continue;
        inputs.push({
          origin: 'technology_intelligence',
          data: {
            id: `opp_ti_${kb.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
            title: `Commercial capability based on ${kb.name}`,
            description: kb.description !== 'unknown' ? kb.description : 'Technology capability candidate',
            targetAudience: 'Developers and small engineering teams',
            identifiedProblem: kb.purpose !== 'unknown' ? `Need for ${kb.purpose}` : 'insufficient_evidence',
            proposedSolution: `Productized local service/tool built on ${kb.name}`,
            businessModel: 'digital_service_or_tooling',
            requiredCapabilities: Array.isArray(kb.capabilities) ? kb.capabilities : [],
            confirmedFacts: [`Verified KB record ${kb.id} (${kb.language})`, `Evaluation score=${ev.overallScore}`],
            observations: kb.categories ? [`Categories: ${kb.categories.join(', ')}`] : [],
            hypotheses: ['Target users may pay for packaged automation or tooling'],
            forecasts: [],
            marketEvidence: Array.isArray(options.marketEvidence) ? options.marketEvidence : [],
            confidence: Math.min(ev.confidence || 30, Array.isArray(options.marketEvidence) && options.marketEvidence.length > 0 ? 75 : 35),
            sources: [{ type: 'technology_intelligence', id: kb.id }],
          },
        });
      }
    }

    const analyzed = [];
    for (const item of inputs) {
      const d = item.data || {};
      const id = String(d.id || `opp_${analyzed.length + 1}`).slice(0, 80);
      const marketEvidence = Array.isArray(d.marketEvidence) ? d.marketEvidence : [];
      const hasMarketEvidence = marketEvidence.length > 0;
      const confirmedFacts = Array.isArray(d.confirmedFacts) ? d.confirmedFacts : [];
      const observations = Array.isArray(d.observations) ? d.observations : [];
      const hypotheses = Array.isArray(d.hypotheses) ? d.hypotheses : [];
      const forecasts = Array.isArray(d.forecasts) ? d.forecasts : [];

      const confidence = Number.isFinite(Number(d.confidence))
        ? Math.max(0, Math.min(100, Number(d.confidence)))
        : (hasMarketEvidence ? 65 : 25);

      const opp = {
        id,
        title: String(d.title || 'Untitled opportunity').slice(0, 140),
        description: String(d.description || 'insufficient_evidence').slice(0, 400),
        targetAudience: String(d.targetAudience || 'insufficient_evidence').slice(0, 160),
        identifiedProblem: String(d.identifiedProblem || 'insufficient_evidence').slice(0, 240),
        proposedSolution: String(d.proposedSolution || 'insufficient_evidence').slice(0, 240),
        businessModel: String(d.businessModel || 'insufficient_evidence').slice(0, 96),
        requiredCapabilities: Array.isArray(d.requiredCapabilities) ? d.requiredCapabilities.slice(0, 16) : [],
        estimatedCosts: d.estimatedCosts || 'insufficient_evidence',
        estimatedRevenue: d.estimatedRevenue || 'insufficient_evidence',
        estimatedTimeToMarket: d.estimatedTimeToMarket || 'insufficient_evidence',
        competition: d.competition || 'insufficient_evidence',
        marketEvidence: hasMarketEvidence ? marketEvidence : ['insufficient_evidence'],
        uncertainty: hasMarketEvidence ? 'moderate' : 'high_insufficient_market_evidence',
        risks: Array.isArray(d.risks) ? d.risks : ['unvalidated_commercial_demand'],
        confidence,
        epistemicLayers: {
          confirmedFacts,
          observations,
          hypotheses,
          forecasts,
        },
        sources: Array.isArray(d.sources) ? d.sources : [{ type: item.origin }],
        createdAt: nowIso,
      };

      this.store.setOpportunity(opp);
      analyzed.push(opp);
    }

    if (analyzed.length > 0) this.store.saveAll();
    return analyzed;
  }
}

module.exports = { OpportunityAnalyzer };
