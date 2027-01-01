'use strict';

const { err } = require('../../../../kernel/errors');
const { IDEA_DIRECTIONS } = require('../contracts/opportunitySchema');

class BusinessIdeaGenerator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  generateBusinessIdeas(options = {}) {
    const opportunities = Array.isArray(options.opportunities)
      ? options.opportunities
      : this.store.listOpportunities();

    const direction = options.direction && IDEA_DIRECTIONS.includes(options.direction)
      ? options.direction
      : 'developer_tools';

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const generated = [];

    for (const opp of opportunities.slice(0, options.limit || 10)) {
      const id = `idea_${opp.id}_${direction}`.slice(0, 96);
      const existing = this.store.getIdea(id);
      if (existing) {
        generated.push(existing);
        continue;
      }

      const idea = {
        id,
        opportunityId: opp.id,
        direction,
        title: `${opp.title} (${direction})`,
        customerProblem: opp.identifiedProblem,
        proposedSolution: opp.proposedSolution,
        targetAudience: opp.targetAudience,
        businessModel: opp.businessModel !== 'insufficient_evidence' ? opp.businessModel : 'subscription_or_one_time_license',
        requiredTechnologies: opp.requiredCapabilities || [],
        productionPlan: ['Define bounded MVP scope', 'Implement locally with unit tests', 'Package documentation'],
        acquisitionChannel: 'Direct developer community & technical documentation (no automated outreach)',
        preliminaryCostEstimate: opp.estimatedCosts || 'insufficient_evidence',
        mainRisks: opp.risks || ['unvalidated_demand'],
        demandValidationMethod: 'Landing page / local interview / pilot inquiry (manual operator approval required)',
        marketValidated: false, // Creating an idea NEVER proves market existence
        createdAt: nowIso,
      };

      this.store.setIdea(idea);
      generated.push(idea);
    }

    if (generated.length > 0) this.store.saveAll();
    return generated;
  }
}

module.exports = { BusinessIdeaGenerator };
