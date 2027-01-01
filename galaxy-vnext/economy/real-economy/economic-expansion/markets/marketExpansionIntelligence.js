'use strict';

const crypto = require('crypto');

class MarketExpansionIntelligence {
  constructor({ config, store, sales = null, economicLearning = null }) {
    this.config = config;
    this.store = store;
    this.sales = sales;
    this.economicLearning = economicLearning;
  }

  evaluateMarkets(marketInputs = [], options = {}) {
    const nowIso = options.nowIso || new Date().toISOString();
    const forecast = this.economicLearning && typeof this.economicLearning.forecastEconomy === 'function'
      ? this.economicLearning.forecastEconomy({}, options)
      : null;

    const evaluated = [];
    for (const m of marketInputs) {
      const demandScore = Math.max(0, Math.min(1, Number(m.demandScore) || 0.5));
      const competitionScore = Math.max(0, Math.min(1, Number(m.competitionScore) || 0.4));
      const avgPriceMinor = Number.isSafeInteger(m.avgPriceMinor) ? m.avgPriceMinor : 5000;
      const unitCostMinor = Number.isSafeInteger(m.unitCostMinor) ? m.unitCostMinor : 2000;
      const transportCostMinor = Number.isSafeInteger(m.transportCostMinor) ? m.transportCostMinor : 300;

      const unitMarginMinor = avgPriceMinor - unitCostMinor - transportCostMinor;
      const entryScore = Math.round(((demandScore * 0.5) + ((1 - competitionScore) * 0.3) + (unitMarginMinor > 0 ? 0.2 : 0)) * 1000) / 1000;

      const marketId = m.marketId || `mkt_${crypto.createHash('sha256').update(String(m.name || 'market')).digest('hex').slice(0, 10)}`;
      const record = {
        marketId,
        name: String(m.name || marketId),
        segment: String(m.segment || 'solo_developer'),
        demandScore,
        competitionScore,
        unitMarginMinor,
        entryScore,
        recommended: entryScore >= 0.55 && unitMarginMinor > 0,
        learningOutlook: forecast ? forecast.demandOutlook : 'unknown',
        evaluatedAt: nowIso,
      };
      this.store.upsertMarket(record);
      evaluated.push(record);
    }

    evaluated.sort((a, b) => (b.entryScore - a.entryScore) || a.marketId.localeCompare(b.marketId));
    return evaluated;
  }
}

module.exports = { MarketExpansionIntelligence };
