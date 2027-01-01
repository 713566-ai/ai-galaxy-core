'use strict';

const fs = require('fs');
const path = require('path');
const { PROTECTED_AREAS } = require('../sandbox/sandboxSchema');

function resolveSafeWorkspacePath(relPath, workspaceRoot) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    return { safe: false, reason: 'empty_path' };
  }
  if (path.isAbsolute(relPath)) {
    return { safe: false, reason: 'absolute_path_forbidden' };
  }
  const normalized = path.normalize(relPath);
  if (normalized.startsWith('..') || normalized.includes(`..${path.sep}`)) {
    return { safe: false, reason: 'path_traversal_forbidden' };
  }

  const rootReal = fs.existsSync(workspaceRoot) ? fs.realpathSync(workspaceRoot) : path.resolve(workspaceRoot);
  const absTarget = path.resolve(rootReal, normalized);
  if (absTarget !== rootReal && !absTarget.startsWith(rootReal + path.sep)) {
    return { safe: false, reason: 'outside_workspace_root' };
  }

  // Check symlinks along existing path segments
  const parts = normalized.split(path.sep).filter(Boolean);
  let cursor = rootReal;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor)) {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        return { safe: false, reason: 'symlink_forbidden' };
      }
      const real = fs.realpathSync(cursor);
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
        return { safe: false, reason: 'symlink_escape_forbidden' };
      }
    }
  }

  return { safe: true, absPath: absTarget, relPath: normalized.replace(/\\/g, '/') };
}

function isProtectedPath(relPath) {
  const lower = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  for (const area of PROTECTED_AREAS) {
    if (lower.includes(area.toLowerCase())) return area;
  }
  return null;
}

function evaluateAdoptionPolicy({
  adoption,
  changeProposal,
  knowledgeRecord,
  sandboxProposal,
  workspaceRoot,
  requireApproval = false,
}) {
  const violations = [];
  const warnings = [];

  if (!changeProposal) {
    violations.push({ code: 'missing_change_proposal', reason: 'Change Proposal does not exist' });
  } else {
    if (changeProposal.status === 'rejected' || changeProposal.status === 'archived') {
      violations.push({ code: 'invalid_proposal_status', reason: `Change Proposal status is ${changeProposal.status}` });
    }
    if (!Array.isArray(changeProposal.testPlan) || changeProposal.testPlan.length === 0) {
      violations.push({ code: 'missing_test_plan', reason: 'Change Proposal must include a testPlan' });
    }
    if (!Array.isArray(changeProposal.rollbackPlan) || changeProposal.rollbackPlan.length === 0) {
      violations.push({ code: 'missing_rollback_plan', reason: 'Change Proposal must include a rollbackPlan' });
    }
    if (changeProposal.criticalArchitecturalRisk) {
      violations.push({
        code: 'critical_architectural_risk',
        reason: 'Change Proposal flags critical_architectural_risk; automated adoption is prohibited',
      });
    }
  }

  const evaluation = knowledgeRecord && knowledgeRecord.analysis ? knowledgeRecord.analysis.latestEvaluation : null;
  if (!evaluation) {
    violations.push({ code: 'missing_evaluation', reason: 'Technology Evaluation is required before adoption' });
  } else if (evaluation.recommendation === 'not_recommended' || evaluation.recommendation === 'insufficient_information') {
    violations.push({
      code: 'insufficient_or_rejected_evaluation',
      reason: `Evaluation recommendation (${evaluation.recommendation}) does not permit adoption`,
    });
  }

  if (!sandboxProposal) {
    violations.push({ code: 'missing_sandbox_validation', reason: 'Sandbox validation is required before adoption' });
  } else if (!sandboxProposal.validationReport || !sandboxProposal.validationReport.compatible) {
    violations.push({ code: 'sandbox_validation_failed', reason: 'Sandbox compatibility validation did not pass' });
  }

  const files = (adoption && adoption.filesManifest) || (changeProposal && changeProposal.affectedFiles) || [];
  if (files.length === 0) {
    violations.push({ code: 'empty_files_manifest', reason: 'At least one target file must be declared' });
  }

  for (const f of files) {
    const pathCheck = resolveSafeWorkspacePath(f, workspaceRoot);
    if (!pathCheck.safe) {
      violations.push({ code: 'unsafe_target_path', path: f, reason: pathCheck.reason });
      continue;
    }
    const protectedArea = isProtectedPath(pathCheck.relPath);
    if (protectedArea) {
      violations.push({
        code: 'protected_area_forbidden',
        path: f,
        area: protectedArea,
        reason: `Protected area (${protectedArea}) cannot be modified by Controlled Adoption even with operator approval`,
      });
    }
  }

  if (requireApproval) {
    const app = adoption && adoption.approval;
    if (!app || app.status !== 'approved') {
      violations.push({ code: 'missing_operator_approval', reason: 'Valid operator approval is required before applying changes' });
    } else if (app.approvedProposalId !== adoption.proposalId || app.approvedVersion !== adoption.version || app.approvedContentHash !== adoption.contentHash) {
      violations.push({ code: 'stale_or_mismatched_approval', reason: 'Approval does not match current proposalId, version, or contentHash' });
    }
  }

  return {
    allowed: violations.length === 0,
    violations,
    warnings,
  };
}

module.exports = {
  resolveSafeWorkspacePath,
  isProtectedPath,
  evaluateAdoptionPolicy,
};
