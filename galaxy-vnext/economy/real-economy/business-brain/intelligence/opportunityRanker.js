'use strict';

class OpportunityRanker {
  constructor({ store, scorer }) {
    this.store = store;
    this.scorer = scorer;
  }

  rankOpportunities(options = {}) {
    const list = this.store.listOpportunities();
    const scored = list.map(opp => {
      const ev = opp.evaluation && !options.reEvaluate
        ? opp.evaluation
        : this.scorer.evaluateOpportunity(opp, options);
      return {
        opportunityId: opp.id,
        title: opp.title,
        opportunityScore: ev.opportunityScore,
        evidenceConfidence: ev.evidenceConfidence,
        riskScore: ev.riskScore,
        resourceFit: ev.resourceFit,
        status: ev.status,
      };
    });

    return scored.sort((a, b) =>
      (b.opportunityScore - a.opportunityScore) ||
      (b.evidenceConfidence - a.evidenceConfidence) ||
      a.opportunityId.localeCompare(b.opportunityId)
    );
  }
}

module.exports = { OpportunityRanker };
