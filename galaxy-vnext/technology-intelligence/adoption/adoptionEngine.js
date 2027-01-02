'use strict';

const { err } = require('../../kernel/errors');
const { canTransitionAdoptionStatus, computeProposalContentHash } = require('./adoptionSchema');
const { evaluateAdoptionPolicy } = require('./adoptionPolicy');
const { buildApprovalSummary, verifyOperatorApproval, getApprovalValidity } = require('./approvalManager');
const { dryRunPatches, applyApprovedPatches } = require('./changeApplier');
const { runVerification } = require('./verificationRunner');
const { checkCanaryConstraints, evaluateCanaryStage } = require('./canaryManager');
const { executeRollback } = require('./rollbackManager');

class AdoptionEngine {
  constructor({ config, adoptionStore, devAgentStore, knowledgeStore, sandboxStore, evaluationEngine, operatorAuthAdapter = null }) {
    this.config = config;
    this.adoptionStore = adoptionStore;
    this.devAgentStore = devAgentStore;
    this.knowledgeStore = knowledgeStore;
    this.sandboxStore = sandboxStore;
    this.evaluationEngine = evaluationEngine || null;
    this.operatorAuthAdapter = operatorAuthAdapter;
  }

  _requireAdoption(id) {
    const rec = this.adoptionStore.get(id);
    if (!rec) throw err('not_found', `adoption record not found: ${id}`);
    return rec;
  }

  _transition(rec, toStatus, reason, nowIso) {
    if (!canTransitionAdoptionStatus(rec.status, toStatus)) {
      throw err('validation.invalid', `invalid adoption status transition: ${rec.status} -> ${toStatus}`);
    }
    return {
      ...rec,
      status: toStatus,
      updatedAt: nowIso,
      history: [
        ...(rec.history || []),
        { from: rec.status, to: toStatus, at: nowIso, reason: reason || null },
      ].slice(-50),
    };
  }

  _resolveContext(changeProposal) {
    const task = changeProposal ? this.devAgentStore.getTask(changeProposal.engineeringTaskId) : null;
    const knowledgeId = (changeProposal && changeProposal.sourceReferences && changeProposal.sourceReferences.knowledgeId)
      || (task && task.knowledgeId)
      || null;
    const sandboxId = (changeProposal && changeProposal.sourceReferences && changeProposal.sourceReferences.integrationProposalId)
      || (task && task.integrationProposalId)
      || null;
    const knowledgeRecord = knowledgeId ? this.knowledgeStore.get(knowledgeId) : null;
    const sandboxProposal = sandboxId ? this.sandboxStore.get(sandboxId) : null;
    return { task, knowledgeRecord, sandboxProposal };
  }

  _evaluateCurrentPolicy(adoption, changeProposal, requireApproval = false) {
    const { task, knowledgeRecord, sandboxProposal } = this._resolveContext(changeProposal);
    return evaluateAdoptionPolicy({
      adoption,
      changeProposal,
      task,
      knowledgeRecord,
      sandboxProposal,
      evaluationEngine: this.evaluationEngine,
      workspaceRoot: adoption.workspaceRoot,
      requireApproval,
    });
  }

  createAdoptionPlan(proposalId, options = {}) {
    const changeProposal = this.devAgentStore.getProposal(proposalId);
    if (!changeProposal) {
      throw err('not_found', `change proposal not found: ${proposalId}`);
    }

    const adoptionId = `adopt_${proposalId}`.slice(0, 128);
    const existing = this.adoptionStore.get(adoptionId);
    if (existing && existing.status !== 'rolled_back' && existing.status !== 'rejected') {
      return { action: 'deduplicated', adoption: existing };
    }

    const filePatches = Array.isArray(options.filePatches) && options.filePatches.length > 0
      ? options.filePatches.map(p => ({
          path: String(p.path || ''),
          content: typeof p.content === 'string' ? p.content : '',
          expectedBaseHash: p.expectedBaseHash || null,
        }))
      : (changeProposal.affectedFiles || []).map(f => ({ path: f, content: '', expectedBaseHash: null }));

    const filesManifest = filePatches.map(p => p.path);
    const version = Number.isFinite(Number(options.version)) ? Math.floor(Number(options.version)) : 1;
    const contentHash = computeProposalContentHash(proposalId, version, filesManifest, filePatches, this.config.workspaceRoot);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();

    let rec = {
      adoptionId,
      proposalId,
      version,
      filesManifest,
      filePatches,
      contentHash,
      workspaceRoot: this.config.workspaceRoot,
      status: 'proposed',
      approval: null,
      policyReport: null,
      dryRunReport: null,
      backupId: null,
      backupManifest: [],
      appliedFiles: [],
      verificationReport: null,
      canaryReport: null,
      rollbackReport: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [{ from: null, to: 'proposed', at: nowIso, reason: 'adoption_plan_created' }],
    };

    const policy = this._evaluateCurrentPolicy(rec, changeProposal, false);

    rec = this._transition(rec, 'policy_check', 'evaluating_adoption_policy', nowIso);
    rec.policyReport = policy;
    if (!policy.allowed) {
      rec = this._transition(rec, 'blocked', `policy_blocked: ${policy.violations.map(v => v.code).join(', ')}`, nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      throw err('auth.forbidden', `Adoption policy blocked plan: ${policy.violations.map(v => v.code).join(', ')}`, { policy });
    }

    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return { action: 'created', adoption: this.adoptionStore.get(adoptionId) };
  }

  getAdoptionPlan(id) {
    return this.adoptionStore.get(id);
  }

  requestApproval(id, options = {}) {
    let rec = this._requireAdoption(id);
    const changeProposal = this.devAgentStore.getProposal(rec.proposalId);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const policy = this._evaluateCurrentPolicy(rec, changeProposal, false);
    if (!policy.allowed) {
      throw err('auth.forbidden', 'Adoption policy no longer permits approval: ' +
        policy.violations.map((violation) => violation.code).join(', '), { policy });
    }

    if (rec.status === 'policy_check' || rec.status === 'rejected') {
      rec = this._transition(rec, 'awaiting_approval', 'approval_requested', nowIso);
    } else if (rec.status !== 'awaiting_approval') {
      throw err('validation.invalid', `cannot request approval from status ${rec.status}`);
    }

    const summary = buildApprovalSummary(rec, changeProposal);
    rec.approvalSummary = summary;
    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return summary;
  }

  approveChange(id, approval, options = {}) {
    let rec = this._requireAdoption(id);
    if (rec.status !== 'awaiting_approval') {
      throw err('validation.invalid', `adoption must be awaiting_approval before approving (current: ${rec.status})`);
    }
    const changeProposal = this.devAgentStore.getProposal(rec.proposalId);
    const policy = this._evaluateCurrentPolicy(rec, changeProposal, false);
    if (!policy.allowed) {
      throw err('auth.forbidden', 'Adoption policy no longer permits approval: ' +
        policy.violations.map((violation) => violation.code).join(', '), { policy });
    }

    const verifiedApproval = verifyOperatorApproval(rec, approval, {
      authContext: options.authContext || approval && approval.authContext,
      operatorAuthAdapter: this.operatorAuthAdapter,
    });

    const nowIso = verifiedApproval.approvedAt;
    rec = this._transition(rec, 'approved', `approved by ${verifiedApproval.actorId}`, nowIso);
    rec.approval = verifiedApproval;

    this.adoptionStore.appendAudit({
      at: nowIso,
      action: 'approved',
      adoptionId: rec.adoptionId,
      proposalId: rec.proposalId,
      version: rec.version,
      contentHash: rec.contentHash,
      actorId: verifiedApproval.actorId,
      role: verifiedApproval.role,
    });

    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return this.adoptionStore.get(id);
  }

  rejectChange(id, reason, options = {}) {
    let rec = this._requireAdoption(id);
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    rec = this._transition(rec, 'rejected', reason || 'rejected_by_operator', nowIso);
    rec.approval = { status: 'rejected', reason: reason || 'rejected_by_operator', rejectedAt: nowIso };

    this.adoptionStore.appendAudit({
      at: nowIso,
      action: 'rejected',
      adoptionId: rec.adoptionId,
      proposalId: rec.proposalId,
      reason: reason || 'rejected_by_operator',
    });

    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return this.adoptionStore.get(id);
  }

  getApprovalStatus(id) {
    const rec = this._requireAdoption(id);
    return getApprovalValidity(rec);
  }

  dryRunAdoption(id, options = {}) {
    const rec = this._requireAdoption(id);
    const workspaceRoot = rec.workspaceRoot;
    const dry = dryRunPatches(rec, workspaceRoot, this.config.maxAdoptionChangeBytes);
    rec.dryRunReport = dry;
    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return dry;
  }

  applyApprovedChange(id, options = {}) {
    let rec = this._requireAdoption(id);
    if (rec.status === 'completed') {
      throw err('validation.invalid', 'completed adoption cannot be re-applied without a new approval cycle');
    }
    if (rec.status !== 'approved') {
      throw err('auth.forbidden', `adoption must be approved before applying (current: ${rec.status})`);
    }

    const changeProposal = this.devAgentStore.getProposal(rec.proposalId);
    const workspaceRoot = rec.workspaceRoot;
    const policy = this._evaluateCurrentPolicy(rec, changeProposal, true);
    if (!policy.allowed) {
      throw err('auth.forbidden', `Adoption policy blocked apply: ${policy.violations.map(v => v.code).join(', ')}`, { policy });
    }

    const dry = dryRunPatches(rec, workspaceRoot, this.config.maxAdoptionChangeBytes);
    checkCanaryConstraints(rec, this.adoptionStore.list(), this.config, dry);

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    rec = this._transition(rec, 'staging', 'staging_approved_changes', nowIso);
    rec = this._transition(rec, 'applying', 'applying_verified_staged_changes', nowIso);

    const backupRoot = this.config.adoptionBackupDir;
    const applied = applyApprovedPatches(rec, workspaceRoot, backupRoot, this.config.maxAdoptionChangeBytes, nowMs);

    rec.dryRunReport = dry;
    rec.backupId = applied.backupId;
    rec.backupManifest = applied.backupManifest;
    rec.appliedFiles = applied.appliedFiles;
    rec = this._transition(rec, 'verification', 'changes_applied_pending_verification', nowIso);

    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return this.adoptionStore.get(id);
  }

  verifyAdoption(id, options = {}) {
    let rec = this._requireAdoption(id);
    if (rec.status !== 'verification' && rec.status !== 'verification_incomplete') {
      throw err('validation.invalid', `adoption must be in verification status (current: ${rec.status})`);
    }

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const changeProposal = this.devAgentStore.getProposal(rec.proposalId);
    const policy = this._evaluateCurrentPolicy(rec, changeProposal, true);
    if (!policy.allowed) {
      rec.policyReport = policy;
      rec = this._transition(rec, 'failed', 'policy_revalidation_failed_before_verification', nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      return this.adoptionStore.get(id);
    }
    const workspaceRoot = rec.workspaceRoot;
    const verificationReport = runVerification(rec, workspaceRoot, {
      targetedTests: Array.isArray(options.targetedTests) ? options.targetedTests : [],
      nowMs: options.nowMs,
    });
    rec.verificationReport = verificationReport;

    if (verificationReport.status === 'failed') {
      rec = this._transition(rec, 'failed', 'verification_failed', nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      return this.adoptionStore.get(id);
    }
    if (verificationReport.status === 'verification_incomplete') {
      rec = this._transition(rec, 'verification_incomplete', 'verification_incomplete', nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      return this.adoptionStore.get(id);
    }

    rec = this._transition(rec, 'canary', 'running_canary_stage_checks', nowIso);
    const canaryReport = evaluateCanaryStage(rec, verificationReport, {
      nowMs: options.nowMs,
      canaryCheck: typeof options.canaryCheck === 'function' ? options.canaryCheck : undefined,
    });
    rec.canaryReport = canaryReport;

    if (!canaryReport.passed) {
      rec = this._transition(rec, 'failed', 'canary_criterion_failed', nowIso);
    } else {
      rec = this._transition(rec, 'completed', 'verification_and_canary_passed', nowIso);
    }

    this.adoptionStore.set(rec);
    this.adoptionStore.save();
    return this.adoptionStore.get(id);
  }

  rollbackAdoption(id, options = {}) {
    let rec = this._requireAdoption(id);
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const workspaceRoot = rec.workspaceRoot;

    if (rec.status !== 'rollback_pending') {
      rec = this._transition(rec, 'rollback_pending', options.reason || 'rollback_requested', nowIso);
    }

    try {
      const rb = executeRollback(rec, workspaceRoot, nowMs);
      rec.rollbackReport = rb;
      rec = this._transition(rec, 'rolled_back', 'rollback_completed', nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      return this.adoptionStore.get(id);
    } catch (e) {
      rec.rollbackReport = { rolledBack: false, error: e.message, code: e.code };
      rec = this._transition(rec, 'failed', `rollback_failed: ${e.message}`, nowIso);
      this.adoptionStore.set(rec);
      this.adoptionStore.save();
      throw e;
    }
  }

  getAdoptionReport(id) {
    const rec = this._requireAdoption(id);
    return {
      adoptionId: rec.adoptionId,
      proposalId: rec.proposalId,
      version: rec.version,
      status: rec.status,
      contentHash: rec.contentHash,
      approval: getApprovalValidity(rec),
      policyReport: rec.policyReport,
      dryRunReport: rec.dryRunReport,
      backupId: rec.backupId,
      appliedFiles: rec.appliedFiles,
      verificationReport: rec.verificationReport,
      canaryReport: rec.canaryReport,
      rollbackReport: rec.rollbackReport,
      history: rec.history,
    };
  }

  listAdoptions(options = {}) {
    return this.adoptionStore.list(options);
  }

  getAdoptionStatus() {
    return {
      autoApprovalEnabled: false,
      protectedAreasModifiable: false,
      gitCommitAllowed: false,
      operatorAuthConfigured: Boolean(this.operatorAuthAdapter),
      store: this.adoptionStore.stats(),
    };
  }
}

module.exports = { AdoptionEngine };
