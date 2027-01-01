'use strict';

class PredictiveEconomicIntelligence {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  forecast(input = {}, options = {}) {
    const experiences = this.store.listExperiences();
    const filtered = input.strategyName
      ? experiences.filter(e => e.strategyName === input.strategyName)
      : experiences;

    const sampleCount = filtered.length;
    if (sampleCount === 0) {
      return {
        status: 'insufficient_data',
        sampleCount: 0,
        confidence: 0.1,
        isVerifiedFact: false,
        projectedProfitMinor: 0,
        demandOutlook: 'unknown',
        projectFailureProbability: 'unknown',
        reinvestmentEfficiency: 'unknown',
      };
    }

    const wins = filtered.filter(e => e.success).length;
    const winRate = wins / sampleCount;
    const avgNetMinor = Math.round(filtered.reduce((a, e) => a + (e.actualOutcomeMinor || 0), 0) / sampleCount);
    const avgCostMinor = Math.round(filtered.reduce((a, e) => a + (e.costMinor || 0), 0) / sampleCount);
    const avgEff = Math.round((filtered.reduce((a, e) => a + (e.resourceEfficiency || 1), 0) / sampleCount) * 100) / 100;

    // Confidence explicitly bounded by sample count & quality
    const dataCoverage = Math.min(1, sampleCount / this.config.minSamplesForHighConfidence);
    const confidence = Math.round((0.15 + dataCoverage * 0.70) * 1000) / 1000;

    const failureProb = Math.round((1 - winRate) * 1000) / 1000;
    const demandOutlook = avgNetMinor > 0 && winRate >= 0.6 ? 'growing'
      : avgNetMinor >= 0 ? 'stable'
      : 'weak';

    const prediction = {
      predictionId: `epred_${this.store.listPredictions().length + 1}`,
      strategyName: input.strategyName || 'portfolio_aggregate',
      sampleCount,
      confidence,
      isVerifiedFact: false, // Forecasts are NEVER treated as verified facts
      projectedProfitMinor: avgNetMinor,
      estimatedResourceNeedMinor: avgCostMinor,
      demandOutlook,
      projectFailureProbability: failureProb,
      financialRiskLevel: failureProb >= 0.5 ? 'high' : failureProb >= 0.25 ? 'medium' : 'low',
      expansionViability: winRate >= 0.6 && avgNetMinor > 0 ? 'favorable' : 'hold',
      reinvestmentEfficiency: avgEff,
      createdAt: options.nowIso || new Date().toISOString(),
    };

    this.store.appendPrediction(prediction);
    return prediction;
  }
}

module.exports = { PredictiveEconomicIntelligence };
