'use strict';

const { err } = require('../../kernel/errors');
const { cleanText } = require('../discovery/normalizer');
const { normalizeStringArray } = require('../knowledge/knowledgeNormalizer');
const { canTransitionStatus } = require('./sandboxSchema');

class ProposalManager {
  constructor({ config, sandboxStore, knowledgeStore }) {
    this.config = config;
    this.sandboxStore = sandboxStore;
    this.knowledgeStore = knowledgeStore;
  }

  _makeProposalId(knowledgeId, targetSubsystem) {
    const cleanKid = String(knowledgeId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const cleanTarget = String(targetSubsystem).toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    return `prop_${cleanKid}_${cleanTarget}`.slice(0, 128);
  }

  createProposal(knowledgeId, options = {}) {
    if (typeof knowledgeId !== 'string' || !knowledgeId.trim()) {
      throw err('validation.invalid', 'knowledgeId must be a non-empty string');
    }

    const knowledgeRecord = this.knowledgeStore.get(knowledgeId);
    if (!knowledgeRecord) {
      throw err('not_found', `knowledge record not found: ${knowledgeId}`);
    }

    const evaluation = knowledgeRecord.analysis && knowledgeRecord.analysis.latestEvaluation;
    if (!evaluation) {
      throw err('validation.invalid', `technology ${knowledgeId} must be evaluated before creating an integration proposal`);
    }

    const isInsufficient = evaluation.recommendation === 'insufficient_information';
    const targetSubsystem = cleanText(options.targetSubsystem || '', 96);
    if (!targetSubsystem) {
      throw err('validation.invalid', 'targetSubsystem is required for integration proposal');
    }

    const existingDup = this.sandboxStore.findDuplicate(knowledgeId, targetSubsystem);
    if (existingDup) {
      return { action: 'deduplicated', proposal: existingDup };
    }

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const id = this._makeProposalId(knowledgeId, targetSubsystem);

    const proposal = {
      id,
      knowledgeId: knowledgeRecord.id,
      evaluationId: `${knowledgeRecord.id}@${evaluation.evaluatedAt}`,
      detailedEvaluationId: evaluation.detailedReport && evaluation.detailedReport.evaluationId || null,
      evaluationInputFingerprint: evaluation.detailedReport && evaluation.detailedReport.inputFingerprint || null,
      evaluationPolicyBlockReasons: evaluation.detailedReport && Array.isArray(evaluation.detailedReport.blockReasons)
        ? [...evaluation.detailedReport.blockReasons] : [],
      evaluationRecommendation: evaluation.recommendation,
      insufficientInformation: isInsufficient,
      technologyName: knowledgeRecord.name,
      goal: cleanText(options.goal || `Evaluate integration of ${knowledgeRecord.name} into ${targetSubsystem}`, 400),
      targetSubsystem,
      affectedComponents: normalizeStringArray(options.affectedComponents || [], 128, 24, false),
      proposedDependencies: normalizeStringArray(
        options.proposedDependencies || (knowledgeRecord.confirmedFacts && knowledgeRecord.confirmedFacts.dependencies) || [],
        64,
        24,
        false
      ),
      architecturalRequirements: normalizeStringArray(options.architecturalRequirements || [], 160, 16, false),
      constraints: normalizeStringArray(options.constraints || knowledgeRecord.knownLimitations || [], 160, 16, false),
      knownRisks: Array.isArray(evaluation.knownRisks) ? evaluation.knownRisks : [],
      estimatedResources: evaluation.resourceEstimate || 'unknown',
      testPlan: normalizeStringArray(options.testPlan || ['Mock boundary simulation', 'Protected area check'], 160, 16, false),
      successCriteria: normalizeStringArray(options.successCriteria || [], 160, 16, false),
      provenance: {
        knowledgeSource: knowledgeRecord.provenance && knowledgeRecord.provenance.source,
        evaluationAlgorithm: evaluation.algorithmVersion,
        evaluatedAt: evaluation.evaluatedAt,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
      status: 'proposed',
      approvalGranted: false,
      statusHistory: [
        {
          from: null,
          to: 'proposed',
          at: nowIso,
          reason: isInsufficient ? 'created_with_insufficient_information_flag' : 'proposal_created',
        },
      ],
      plan: null,
      validationReport: null,
      policyReport: null,
      simulationReport: null,
    };

    this.sandboxStore.set(proposal);
    this.sandboxStore.save();
    return { action: 'created', proposal: this.sandboxStore.get(id) };
  }

  transitionStatus(proposal, toStatus, reason, nowIso) {
    if (toStatus === 'approved') {
      throw err('auth.forbidden', 'automatic transition to approved is prohibited in Sandbox');
    }
    if (!canTransitionStatus(proposal.status, toStatus)) {
      throw err('validation.invalid', `invalid sandbox status transition: ${proposal.status} -> ${toStatus}`);
    }
    const maxHistory = this.config.maxSandboxHistory || 30;
    return {
      ...proposal,
      status: toStatus,
      updatedAt: nowIso,
      statusHistory: [
        ...(proposal.statusHistory || []),
        { from: proposal.status, to: toStatus, at: nowIso, reason: reason || null },
      ].slice(-maxHistory),
    };
  }
}

module.exports = { ProposalManager };
