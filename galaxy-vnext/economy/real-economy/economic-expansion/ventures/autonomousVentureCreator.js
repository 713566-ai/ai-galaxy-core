'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { EXPANSION_TRANSITIONS, validateExpandedVenture } = require('../contracts/expansionSchema');

class AutonomousVentureCreator {
  constructor({ config, store, selfSustaining = null, agentRegistry = null }) {
    this.config = config;
    this.store = store;
    this.selfSustaining = selfSustaining;
    this.agentRegistry = agentRegistry;
  }

  _pickExistingAgents(options = {}) {
    const list = Array.isArray(options.availableAgents)
      ? options.availableAgents
      : (this.agentRegistry && typeof this.agentRegistry.listAgents === 'function' ? this.agentRegistry.listAgents() : []);
    return Array.isArray(list) ? list : [];
  }

  createFromOpportunity(opportunityId, options = {}) {
    const opp = this.store.getOpportunity(opportunityId);
    if (!opp) throw err('not_found', `opportunity not found: ${opportunityId}`);
    if (opp.status === 'rejected') {
      throw err('policy.forbidden', `cannot create venture from rejected opportunity ${opportunityId}`);
    }
    if (this.store.listVentures().length >= this.config.maxExpandedVentures) {
      throw err('limit.exceeded', 'maxExpandedVentures limit reached');
    }

    const existing = this.store.listVentures().find(v => v.opportunityId === opportunityId);
    if (existing) return { venture: existing, deduplicated: true };

    const agents = this._pickExistingAgents(options);
    const leadAgent = agents.length > 0 ? (agents[0].agentId || agents[0].id) : null;
    const nowIso = options.nowIso || new Date().toISOString();
    const ventureId = `xvent_${crypto.createHash('sha256').update(`${opportunityId}:${nowIso}`).digest('hex').slice(0, 10)}`;

    const venture = validateExpandedVenture({
      ventureId,
      opportunityId,
      name: String(options.name || `Expansion: ${opp.type}`),
      specialization: opp.specialization || 'engineering',
      organizationId: options.organizationId || null,
      departmentId: options.departmentId || null,
      selfSustainingVentureId: null,
      leadAgentId: leadAgent,
      assignedAgentIds: leadAgent ? [leadAgent] : [],
      startupBudgetMinor: opp.startupBudgetMinor,
      expectedProfitMinor: opp.expectedProfitMinor,
      currency: opp.currency || this.config.defaultCurrency,
      businessPlan: {
        rationale: opp.rationale,
        strategyName: opp.strategyName || opp.type,
        riskScore: opp.riskScore,
        confidence: opp.confidence,
      },
      actualMetrics: {
        revenueMinor: 0,
        expenseMinor: 0,
        profitMinor: 0,
      },
      stage: 'EVALUATED',
      history: [{ stage: 'PROPOSED', at: nowIso }, { stage: 'EVALUATED', at: nowIso }],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    this.store.upsertVenture(venture);
    this.store.appendAuditEvent({ kind: 'expansion_venture_created', details: { ventureId, opportunityId } });
    return { venture, deduplicated: false };
  }

  transitionStage(ventureId, toStage, options = {}) {
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `expanded venture not found: ${ventureId}`);
    if (v.stage === toStage) return v;
    const allowed = EXPANSION_TRANSITIONS[v.stage] || [];
    if (!allowed.includes(toStage)) {
      throw err('conflict.invalid_transition', `cannot transition venture from ${v.stage} to ${toStage}`);
    }

    if (toStage === 'ESTABLISHED' && this.selfSustaining) {
      if (!v.departmentId && typeof this.selfSustaining.createDepartment === 'function') {
        const dept = this.selfSustaining.createDepartment({
          name: `Dept ${v.name}`.slice(0, 80),
          specialization: v.specialization,
          needReason: v.businessPlan.rationale,
          leadAgentId: v.leadAgentId || undefined,
        }, { availableAgents: this._pickExistingAgents(options) });
        v.departmentId = dept.departmentId;
      }
      if (!v.selfSustainingVentureId && v.departmentId && typeof this.selfSustaining.createVenture === 'function') {
        const ssV = this.selfSustaining.createVenture({
          name: v.name,
          businessModel: v.businessPlan.strategyName,
          departmentId: v.departmentId,
          opportunityId: v.opportunityId,
          budgetId: v.budgetId || null,
          estimatedCostMinor: v.startupBudgetMinor,
          requiredCapitalMinor: v.startupBudgetMinor,
        });
        v.selfSustainingVentureId = ssV.ventureId;
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    v.stage = toStage;
    v.updatedAt = nowIso;
    v.history.push({ stage: toStage, at: nowIso, reason: options.reason || toStage });
    this.store.upsertVenture(v);
    return v;
  }
}

module.exports = { AutonomousVentureCreator };
