'use strict';

const { err } = require('../../../../kernel/errors');

class BusinessPlanner {
  constructor({ config, store, realEconomy = null, resourcePlanner }) {
    this.config = config;
    this.store = store;
    this.realEconomy = realEconomy;
    this.resourcePlanner = resourcePlanner;
  }

  createBusinessPlan(input = {}, options = {}) {
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'plan input must be an object');
    const opportunityId = typeof input.opportunityId === 'string' ? input.opportunityId.trim() : '';
    if (!opportunityId) throw err('validation.invalid', 'opportunityId is required');

    const opp = this.store.getOpportunity(opportunityId);
    if (!opp) throw err('not_found', `opportunity not found: ${opportunityId}`);

    const resourceReq = this.resourcePlanner.evaluateResources({
      ...(Object.prototype.hasOwnProperty.call(input, 'estimatedCostMinor')
        ? { estimatedCostMinor: input.estimatedCostMinor }
        : {}),
      currency: input.currency || 'USD',
      budgetId: input.budgetId,
      nowMs: options.nowMs,
    });

    const planId = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 80)
      : `plan_${opportunityId}`;
    const existing = this.store.getPlan(planId);
    if (existing) return existing;

    let businessProjectId = input.businessProjectId || `biz_${opportunityId}`.slice(0, 64);
    if (this.realEconomy) {
      const existingProj = this.realEconomy.getBusinessProject(businessProjectId);
      if (!existingProj) {
        const createdProj = this.realEconomy.createBusinessProject({
          id: businessProjectId,
          name: input.projectName || opp.title,
          description: opp.description,
          businessType: input.businessType || 'digital_product',
          currency: input.currency || 'USD',
          initialBudgetMinor: Number.isSafeInteger(input.initialBudgetMinor) ? input.initialBudgetMinor : 0,
          metadata: { createdBy: 'business_brain', opportunityId },
        }, { nowMs: options.nowMs });
        businessProjectId = createdProj.id;
      }
    }

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const plan = {
      id: planId,
      businessProjectId,
      opportunityId,
      businessModel: opp.businessModel,
      customerProfile: opp.targetAudience,
      productDescription: opp.proposedSolution,
      valueProposition: opp.identifiedProblem,
      productionPlan: ['Build local MVP', 'Verify with automated tests', 'Package documentation'],
      marketingPlan: 'Manual operator-approved outreach only (no automated campaigns)',
      salesPlan: 'Accounting-only proposal; no automated external sales in Stage 6.1',
      resourceRequirements: resourceReq,
      costEstimate: opp.estimatedCosts || 'insufficient_evidence',
      revenueHypotheses: Array.isArray(opp.epistemicLayers?.hypotheses) ? opp.epistemicLayers.hypotheses : [],
      milestones: [
        { id: 'm1', title: 'Validate customer problem', status: 'pending' },
        { id: 'm2', title: 'Build local prototype', status: 'pending' },
      ],
      risks: opp.risks || [],
      successMetrics: ['validated_problem_fit', 'positive_unit_economics_estimate'],
      validationPlan: 'Local prototype evaluation + operator review',
      createdAt: nowIso,
      version: 1,
      status: 'proposed', // Never auto-approved
    };

    this.store.setPlan(plan);
    this.store.saveAll();
    return this.store.getPlan(planId);
  }

  getBusinessPlan(id) {
    return this.store.getPlan(id);
  }

  listBusinessPlans(options = {}) {
    let list = this.store.listPlans();
    if (options.status) list = list.filter(p => p.status === options.status);
    if (options.opportunityId) list = list.filter(p => p.opportunityId === options.opportunityId);
    return list;
  }
}

module.exports = { BusinessPlanner };
