'use strict';

const { err } = require('../../kernel/errors');
const { isProtectedPath } = require('./adoptionPolicy');

function buildApprovalSummary(adoption, changeProposal) {
  const protectedFlagged = (adoption.filesManifest || [])
    .map(f => isProtectedPath(f))
    .filter(Boolean);

  return {
    proposalId: adoption.proposalId,
    version: adoption.version,
    files: [...adoption.filesManifest],
    proposedChanges: adoption.filePatches.map(p => ({ path: p.path, sizeBytes: Buffer.byteLength(p.content || '', 'utf8') })),
    expectedBenefits: (changeProposal && changeProposal.expectedBenefits) || [],
    knownRisks: (changeProposal && changeProposal.risks) || [],
    compatibilityReport: (changeProposal && changeProposal.compatibilityReport) || {},
    testPlan: (changeProposal && changeProposal.testPlan) || [],
    rollbackPlan: (changeProposal && changeProposal.rollbackPlan) || [],
    contentHash: adoption.contentHash,
    protectedAreasFlagged: Array.from(new Set(protectedFlagged)),
  };
}

function verifyOperatorApproval(adoption, approvalInput, options = {}) {
  if (!approvalInput || typeof approvalInput !== 'object') {
    throw err('validation.invalid', 'approval payload is required');
  }

  const adapter = options.operatorAuthAdapter;
  if (!adapter || typeof adapter.verifyOperator !== 'function') {
    throw err(
      'auth.forbidden',
      'no real operator authorization adapter configured; cannot verify operator identity'
    );
  }

  const authResult = adapter.verifyOperator(options.authContext || approvalInput.authContext || {}, {
    proposalId: adoption.proposalId,
    version: adoption.version,
    contentHash: adoption.contentHash,
  });

  if (!authResult || authResult.authorized !== true) {
    throw err('auth.forbidden', (authResult && authResult.reason) || 'operator authorization rejected');
  }

  const role = String(authResult.role || '').toLowerCase();
  const sourceKind = String(authResult.sourceKind || '').toLowerCase();
  if ((role !== 'operator' && role !== 'admin') || sourceKind === 'agent' || sourceKind === 'dev') {
    throw err('auth.forbidden', 'only an explicitly verified operator/admin (never DevAgent) can approve changes');
  }

  if (approvalInput.proposalId !== adoption.proposalId) {
    throw err('validation.invalid', 'approval proposalId does not match target adoption');
  }
  if (approvalInput.version !== adoption.version) {
    throw err('validation.invalid', 'approval version does not match target adoption');
  }
  if (approvalInput.contentHash !== adoption.contentHash) {
    throw err('validation.invalid', 'approval contentHash does not match current proposal contentHash');
  }

  return {
    status: 'approved',
    actorId: String(authResult.actorId || 'verified-operator'),
    role,
    approvedProposalId: adoption.proposalId,
    approvedVersion: adoption.version,
    approvedFiles: [...adoption.filesManifest],
    approvedContentHash: adoption.contentHash,
    approvedAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
    note: typeof approvalInput.note === 'string' ? approvalInput.note.slice(0, 240) : null,
  };
}

function getApprovalValidity(adoption) {
  const app = adoption && adoption.approval;
  if (!app) return { status: 'none', valid: false, stale: false };
  if (app.status === 'rejected') return { status: 'rejected', valid: false, stale: false, reason: app.reason || null };
  if (app.status !== 'approved') return { status: app.status, valid: false, stale: false };

  const hashMatch = app.approvedContentHash === adoption.contentHash;
  const versionMatch = app.approvedVersion === adoption.version;
  const proposalMatch = app.approvedProposalId === adoption.proposalId;
  const valid = hashMatch && versionMatch && proposalMatch;

  return {
    status: valid ? 'approved' : 'invalidated',
    valid,
    stale: !valid,
    actorId: app.actorId,
    role: app.role,
    approvedAt: app.approvedAt,
    approvedContentHash: app.approvedContentHash,
    currentContentHash: adoption.contentHash,
  };
}

module.exports = {
  buildApprovalSummary,
  verifyOperatorApproval,
  getApprovalValidity,
};
