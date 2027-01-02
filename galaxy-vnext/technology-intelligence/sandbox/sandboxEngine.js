'use strict';

const { err } = require('../../kernel/errors');
const { ProposalManager } = require('./proposalManager');
const { evaluatePolicyGuard } = require('./policyGuard');
const { buildIntegrationPlan } = require('./integrationPlanner');
const { validateArchitecturalCompatibility } = require('./compatibilityValidator');
const { runMockSimulation } = require('./simulationRunner');

class SandboxEngine {
  constructor({ config, sandboxStore, knowledgeStore, evaluationEngine = null }) {
    this.config = config;
    this.sandboxStore = sandboxStore;
    this.knowledgeStore = knowledgeStore;
    this.evaluationEngine = evaluationEngine;
    this.proposalManager = new ProposalManager({ config, sandboxStore, knowledgeStore });
  }

  _requireProposal(id) {
    const p = this.sandboxStore.get(id);
    if (!p) throw err('not_found', `integration proposal not found: ${id}`);
    return p;
  }

  _resolveEvaluation(proposal, knowledgeRecord) {
    const evaluation = knowledgeRecord && knowledgeRecord.analysis
      ? knowledgeRecord.analysis.latestEvaluation : null;
    if (!evaluation) return null;

    const expectedEvaluationId = `${knowledgeRecord.id}@${evaluation.evaluatedAt}`;
    if (!this.evaluationEngine || typeof this.evaluationEngine.getEvaluationReport !== 'function') {
      return { ...evaluation, detailedReport: null };
    }

    const latestDetailedReport = this.evaluationEngine.getEvaluationReport(knowledgeRecord.id);
    const exactDetailedReport = this.evaluationEngine.getEvaluationReport(proposal.detailedEvaluationId);
    const evaluationIsCurrent = proposal.evaluationId === expectedEvaluationId;
    const detailedReportIsCurrent = Boolean(
      latestDetailedReport &&
      exactDetailedReport &&
      latestDetailedReport.evaluationId === proposal.detailedEvaluationId &&
      exactDetailedReport.evaluationId === proposal.detailedEvaluationId &&
      exactDetailedReport.technologyId === knowledgeRecord.id &&
      exactDetailedReport.inputFingerprint === proposal.evaluationInputFingerprint
    );

    return {
      ...evaluation,
      detailedReport: detailedReportIsCurrent ? exactDetailedReport : (latestDetailedReport || null),
      // The compatibility validator compares the top-level reference and the
      // detailed report identity independently; a stale reference remains fail-closed.
      evaluationReferenceCurrent: evaluationIsCurrent,
    };
  }

  createIntegrationProposal(knowledgeId, options = {}) {
    return this.proposalManager.createProposal(knowledgeId, options);
  }

  getIntegrationProposal(id) {
    return this.sandboxStore.get(id);
  }

  listIntegrationProposals(options = {}) {
    return this.sandboxStore.list(options);
  }

  planIntegration(id, options = {}) {
    const proposal = this._requireProposal(id);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const policy = evaluatePolicyGuard(proposal, options);
    if (!policy.allowed) {
      let rejected = this.proposalManager.transitionStatus(proposal, 'rejected', 'policy_guard_violation_during_planning', nowIso);
      rejected = { ...rejected, policyReport: policy };
      this.sandboxStore.set(rejected);
      this.sandboxStore.save();
      throw err('auth.forbidden', `Policy Guard blocked planning: ${policy.violations.map(v => v.rule).join(', ')}`, { policy });
    }

    const knowledgeRecord = this.knowledgeStore.get(proposal.knowledgeId);
    const evaluation = this._resolveEvaluation(proposal, knowledgeRecord);
    const plan = buildIntegrationPlan(proposal, knowledgeRecord, evaluation);

    let next = this.proposalManager.transitionStatus(proposal, 'planning', 'integration_plan_generated', nowIso);
    next = { ...next, plan, policyReport: policy };
    this.sandboxStore.set(next);
    this.sandboxStore.save();
    return this.sandboxStore.get(id);
  }

  validateIntegration(id, options = {}) {
    let proposal = this._requireProposal(id);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const policy = evaluatePolicyGuard(proposal, options);
    if (!policy.allowed) {
      let rejected = this.proposalManager.transitionStatus(proposal, 'rejected', 'policy_guard_violation_during_validation', nowIso);
      rejected = { ...rejected, policyReport: policy };
      this.sandboxStore.set(rejected);
      this.sandboxStore.save();
      throw err('auth.forbidden', `Policy Guard blocked validation: ${policy.violations.map(v => v.rule).join(', ')}`, { policy });
    }

    if (proposal.status === 'proposed') {
      proposal = this.planIntegration(id, options);
    }

    if (proposal.status === 'planning') {
      proposal = this.proposalManager.transitionStatus(proposal, 'validation_pending', 'starting_architectural_validation', nowIso);
    }

    const knowledgeRecord = this.knowledgeStore.get(proposal.knowledgeId);
    const evaluation = this._resolveEvaluation(proposal, knowledgeRecord);
    const validationReport = validateArchitecturalCompatibility(proposal, knowledgeRecord, evaluation);

    const targetStatus = validationReport.compatible ? 'validation_passed' : 'validation_failed';
    const reason = validationReport.compatible ? 'architectural_validation_passed' : 'architectural_conflicts_or_critical_risks_found';

    let next = this.proposalManager.transitionStatus(proposal, targetStatus, reason, nowIso);
    next = { ...next, validationReport, policyReport: policy };
    this.sandboxStore.set(next);
    this.sandboxStore.save();
    return this.sandboxStore.get(id);
  }

  simulateIntegration(id, options = {}) {
    let proposal = this._requireProposal(id);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    const policy = evaluatePolicyGuard(proposal, options);
    if (!policy.allowed) {
      throw err('auth.forbidden', `Policy Guard blocked simulation: ${policy.violations.map(v => v.rule).join(', ')}`, { policy });
    }

    if (proposal.status !== 'validation_passed') {
      throw err('validation.invalid', `proposal must be in validation_passed status before simulation (current: ${proposal.status})`);
    }

    const knowledgeRecord = this.knowledgeStore.get(proposal.knowledgeId);
    const evaluation = this._resolveEvaluation(proposal, knowledgeRecord);
    const validationReport = validateArchitecturalCompatibility(proposal, knowledgeRecord, evaluation);
    if (!validationReport.compatible) {
      let rejected = this.proposalManager.transitionStatus(
        proposal,
        'rejected',
        'evaluation_or_architectural_evidence_changed_before_simulation',
        nowIso,
      );
      rejected = { ...rejected, validationReport, policyReport: policy };
      this.sandboxStore.set(rejected);
      this.sandboxStore.save();
      throw err('validation.invalid', 'Sandbox simulation refused because its validation evidence is stale or blocked', {
        validation: validationReport,
      });
    }

    const simulationReport = runMockSimulation(proposal, options);
    let next = this.proposalManager.transitionStatus(proposal, 'simulated', 'mock_simulation_completed', nowIso);
    next = { ...next, simulationReport, policyReport: policy };

    if (options.requestApprovalReview && simulationReport.allCriteriaMet) {
      next = this.proposalManager.transitionStatus(next, 'awaiting_approval', 'ready_for_human_governance_review', nowIso);
    }

    this.sandboxStore.set(next);
    this.sandboxStore.save();
    return this.sandboxStore.get(id);
  }

  getIntegrationReport(id) {
    const proposal = this._requireProposal(id);
    return {
      proposalId: proposal.id,
      knowledgeId: proposal.knowledgeId,
      technologyName: proposal.technologyName,
      targetSubsystem: proposal.targetSubsystem,
      status: proposal.status,
      approvalGranted: false,
      insufficientInformation: Boolean(proposal.insufficientInformation),
      plan: proposal.plan,
      validationReport: proposal.validationReport,
      policyReport: proposal.policyReport,
      simulationReport: proposal.simulationReport,
      statusHistory: proposal.statusHistory,
      updatedAt: proposal.updatedAt,
    };
  }

  getSandboxStatus() {
    const all = this.sandboxStore.list();
    const byStatus = {};
    for (const p of all) {
      byStatus[p.status] = (byStatus[p.status] || 0) + 1;
    }
    return {
      offlineCapable: true,
      autoApprovalEnabled: false,
      externalCodeExecutionAllowed: false,
      store: this.sandboxStore.stats(),
      proposalsByStatus: byStatus,
    };
  }
}

module.exports = { SandboxEngine };
