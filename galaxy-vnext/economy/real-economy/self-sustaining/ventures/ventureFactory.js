'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { VENTURE_STAGES, VENTURE_TRANSITIONS, validateVenture } = require('../contracts/ventureSchema');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class VentureFactory {
  constructor({ config, store, financialAutonomy = null, productFactory = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
    this.productFactory = productFactory;
  }

  createVenture(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'venture.create', options);
    if (this.store.listVentures().length >= this.config.maxVentures) {
      throw err('limit.exceeded', 'maxVentures limit reached');
    }
    const dept = this.store.getDepartment(input.departmentId);
    if (!dept || dept.status !== 'active') {
      throw err('conflict.invalid_state', `active department required for venture (got ${input.departmentId})`);
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const ventureId = input.ventureId ||
      `vent_${crypto.createHash('sha256').update(`${input.name || 'venture'}:${dept.departmentId}:${nowIso}:${this.store.listVentures().length}`).digest('hex').slice(0, 10)}`;

    const venture = validateVenture({
      ventureId,
      name: String(input.name || 'Unnamed Venture').trim(),
      businessModel: String(input.businessModel || 'one_time_local_license').trim(),
      productDescription: String(input.productDescription || 'Deterministic local digital product'),
      targetSegment: String(input.targetSegment || 'solo_developer'),
      valueProposition: String(input.valueProposition || 'Local zero-dependency workflow utility'),
      departmentId: dept.departmentId,
      opportunityId: input.opportunityId || null,
      productId: input.productId || null,
      catalogItemId: input.catalogItemId || null,
      budgetId: input.budgetId || null,
      businessProjectId: input.businessProjectId || null,
      currency: input.currency || this.config.defaultCurrency,
      estimatedCostMinor: Number.isSafeInteger(input.estimatedCostMinor) ? input.estimatedCostMinor : 2500,
      requiredCapitalMinor: Number.isSafeInteger(input.requiredCapitalMinor) ? input.requiredCapitalMinor : 5000,
      launchPlan: Array.isArray(input.launchPlan) ? input.launchPlan : ['Specify product', 'Build & QA', 'Register catalog', 'Draft sales offers'],
      financialRisks: Array.isArray(input.financialRisks) ? input.financialRisks : ['Unvalidated demand'],
      // Strictly separated forecasts vs confirmed metrics
      expectedForecast: {
        projectedOrders: Number.isInteger(input.projectedOrders) ? input.projectedOrders : 2,
        isConfirmed: false,
      },
      actualMetrics: {
        confirmedRevenueMinor: 0,
        confirmedExpenseMinor: 0,
        confirmedOrdersCount: 0,
        openObligationsCount: 0,
      },
      successCriteria: input.successCriteria || { minConfirmedOrders: 1 },
      stopCriteria: input.stopCriteria || { maxConsecutiveLossMinor: 20000 },
      stage: 'idea',
      history: [{ stage: 'idea', at: nowIso, reason: 'venture_created' }],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertVenture(venture);
    this.store.appendAuditEvent({ kind: 'venture_created', details: { ventureId, departmentId: dept.departmentId } });
    return venture;
  }

  checkLaunchReadiness(venture) {
    const missing = [];
    if (!venture.departmentId) missing.push('missing_department');
    if (!venture.budgetId) missing.push('missing_approved_budget');
    else if (this.financialAutonomy && typeof this.financialAutonomy.getBudget === 'function') {
      const b = this.financialAutonomy.getBudget(venture.budgetId);
      if (!b || b.status !== 'active') missing.push('budget_not_active');
    }
    if (!venture.productId) missing.push('missing_product');
    else if (this.productFactory && typeof this.productFactory.getProduct === 'function') {
      const p = this.productFactory.getProduct(venture.productId);
      if (!p || p.status !== 'ready_for_release') missing.push('product_not_ready_for_release');
    }
    return { ready: missing.length === 0, missing };
  }

  transitionVenture(ventureId, toStage, options = {}) {
    assertSelfSustainingAllowed(this.config, 'venture.transition', options);
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `venture not found: ${ventureId}`);
    if (!VENTURE_STAGES.includes(toStage)) throw err('schema.invalid', `invalid venture stage: ${toStage}`);
    if (v.stage === toStage) return v;

    const allowed = VENTURE_TRANSITIONS[v.stage] || [];
    if (!allowed.includes(toStage)) {
      throw err('conflict.invalid_transition', `cannot transition venture from ${v.stage} to ${toStage}`);
    }

    if (toStage === 'operating') {
      const readiness = this.checkLaunchReadiness(v);
      if (!readiness.ready) {
        throw err('conflict.not_ready', `venture ${ventureId} cannot enter operating: ${readiness.missing.join(', ')}`);
      }
    }

    if (toStage === 'closed') {
      if ((v.actualMetrics && v.actualMetrics.openObligationsCount > 0) && options.obligationsHandled !== true) {
        throw err('policy.forbidden', `cannot close venture ${ventureId} with unhandled open client obligations`);
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    v.stage = toStage;
    v.updatedAt = nowIso;
    v.history.push({ stage: toStage, at: nowIso, reason: options.reason || toStage });
    this.store.upsertVenture(v);
    this.store.appendAuditEvent({ kind: 'venture_transitioned', details: { ventureId, toStage } });
    return v;
  }
}

module.exports = { VentureFactory };
