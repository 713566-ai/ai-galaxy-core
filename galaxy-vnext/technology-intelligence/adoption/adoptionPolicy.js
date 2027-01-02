'use strict';

const fs = require('fs');
const path = require('path');
const { PROTECTED_AREAS } = require('../sandbox/sandboxSchema');
const { computeProposalContentHash } = require('./adoptionSchema');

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
  task,
  knowledgeRecord,
  sandboxProposal,
  evaluationEngine,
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
        reason: 'Change Proposal flags critical_architectural_risk; controlled adoption is prohibited',
      });
    }
    if (changeProposal.autoApplyAllowed !== false || changeProposal.approvalGranted !== false) {
      violations.push({
        code: 'invalid_change_proposal_authority',
        reason: 'DevAgent Change Proposal must not grant auto-apply or approval authority',
      });
    }
  }

  if (!task || !changeProposal || task.taskId !== changeProposal.engineeringTaskId) {
    violations.push({
      code: 'missing_or_mismatched_engineering_task',
      reason: 'The Change Proposal must reference its persisted engineering task',
    });
  }

  const evaluation = knowledgeRecord && knowledgeRecord.analysis
    ? knowledgeRecord.analysis.latestEvaluation : null;
  const references = changeProposal && changeProposal.sourceReferences || {};
  if (adoption && changeProposal) {
    if (!Array.isArray(adoption.filesManifest) || !Array.isArray(adoption.filePatches) ||
        typeof adoption.workspaceRoot !== 'string' || !path.isAbsolute(adoption.workspaceRoot)) {
      violations.push({
        code: 'invalid_adoption_content_manifest',
        reason: 'Adoption must retain an absolute approved workspace and complete file manifest',
      });
    } else {
      const expectedContentHash = computeProposalContentHash(
        adoption.proposalId,
        adoption.version,
        adoption.filesManifest,
        adoption.filePatches,
        adoption.workspaceRoot,
      );
      if (expectedContentHash !== adoption.contentHash) {
        violations.push({
          code: 'adoption_content_hash_mismatch',
          reason: 'Adoption file patches, manifest or workspace root changed after the approval hash was created',
        });
      }
      const patchPaths = adoption.filePatches.map((patch) => String(patch && patch.path || '')).sort();
      const manifestPaths = [...adoption.filesManifest].map((item) => String(item || '')).sort();
      if (JSON.stringify(patchPaths) !== JSON.stringify(manifestPaths)) {
        violations.push({
          code: 'adoption_manifest_patch_mismatch',
          reason: 'Adoption file manifest must exactly match the approved patch paths',
        });
      }
    }
  }
  if (!knowledgeRecord || !evaluation) {
    violations.push({ code: 'missing_evaluation', reason: 'Technology Evaluation is required before adoption' });
  } else {
    if (evaluation.recommendation === 'not_recommended' ||
        evaluation.recommendation === 'insufficient_information' ||
        !Number.isFinite(Number(evaluation.confidence)) ||
        Number(evaluation.confidence) < 40) {
      violations.push({
        code: 'insufficient_or_rejected_evaluation',
        reason: 'The current top-level Evaluation is insufficient or rejected',
      });
    }

    const expectedEvaluationId = knowledgeRecord.id + '@' + evaluation.evaluatedAt;
    if (references.knowledgeId !== knowledgeRecord.id ||
        references.evaluationId !== expectedEvaluationId ||
        !task || task.knowledgeId !== knowledgeRecord.id ||
        task.evaluationId !== expectedEvaluationId ||
        task.integrationProposalId !== references.integrationProposalId) {
      violations.push({
        code: 'stale_or_mismatched_evaluation_reference',
        reason: 'The task and Change Proposal must reference the current Knowledge Base evaluation',
      });
    }

    const mirrored = evaluation.detailedReport;
    const detailedId = references.detailedEvaluationId;
    const inputFingerprint = references.evaluationInputFingerprint;
    if (!mirrored || typeof detailedId !== 'string' ||
        mirrored.evaluationId !== detailedId ||
        mirrored.inputFingerprint !== inputFingerprint ||
        !task || task.detailedEvaluationId !== detailedId ||
        task.evaluationInputFingerprint !== inputFingerprint) {
      violations.push({
        code: 'missing_or_mismatched_detailed_evaluation_reference',
        reason: 'Task and Change Proposal must bind to the same detailed Evaluation report and fingerprint',
      });
    }

    if (!evaluationEngine || typeof evaluationEngine.getEvaluationReport !== 'function') {
      violations.push({
        code: 'authoritative_evaluation_store_unavailable',
        reason: 'Adoption requires the authoritative Evaluation Store',
      });
    } else if (typeof detailedId === 'string') {
      const latestReport = evaluationEngine.getEvaluationReport(knowledgeRecord.id);
      const exactReport = evaluationEngine.getEvaluationReport(detailedId);
      if (!latestReport || !exactReport ||
          latestReport.evaluationId !== detailedId ||
          exactReport.evaluationId !== detailedId ||
          exactReport.technologyId !== knowledgeRecord.id ||
          exactReport.inputFingerprint !== inputFingerprint) {
        violations.push({
          code: 'stale_or_missing_authoritative_evaluation',
          reason: 'The detailed Evaluation Store report is missing, stale or mismatched',
        });
      } else if (!Array.isArray(exactReport.blockReasons) ||
          exactReport.blockReasons.length > 0 ||
          exactReport.recommendation === 'blocked' ||
          exactReport.recommendation === 'not_recommended' ||
          exactReport.grantsAdoptionPermission !== false ||
          exactReport.allowCodeExecution !== false) {
        violations.push({
          code: 'detailed_evaluation_policy_block',
          reason: 'The authoritative detailed Evaluation policy blocks adoption or violates authority boundaries',
        });
      }
    }
  }

  if (!sandboxProposal) {
    violations.push({ code: 'missing_sandbox_validation', reason: 'Sandbox validation is required before adoption' });
  } else {
    if (!sandboxProposal.validationReport || !sandboxProposal.validationReport.compatible ||
        !['validation_passed', 'simulated', 'awaiting_approval'].includes(sandboxProposal.status)) {
      violations.push({ code: 'sandbox_validation_failed', reason: 'Sandbox compatibility validation did not pass' });
    }
    if (changeProposal && (
      sandboxProposal.id !== references.integrationProposalId ||
      sandboxProposal.evaluationId !== references.evaluationId ||
      sandboxProposal.detailedEvaluationId !== references.detailedEvaluationId ||
      sandboxProposal.evaluationInputFingerprint !== references.evaluationInputFingerprint
    )) {
      violations.push({
        code: 'stale_or_mismatched_sandbox_evaluation',
        reason: 'Sandbox validation must reference the same evaluation evidence as the Change Proposal',
      });
    }
  }

  const files = (adoption && adoption.filesManifest) ||
    (changeProposal && changeProposal.affectedFiles) || [];
  if (files.length === 0) {
    violations.push({ code: 'empty_files_manifest', reason: 'At least one target file must be declared' });
  }

  const declaredFiles = new Set((changeProposal && Array.isArray(changeProposal.affectedFiles)
    ? changeProposal.affectedFiles : []).map((item) => String(item || '').replace(/\\/g, '/')));
  const seenFiles = new Set();
  for (const file of files) {
    const normalized = String(file || '').replace(/\\/g, '/');
    if (seenFiles.has(normalized)) {
      violations.push({ code: 'duplicate_target_path', path: file, reason: 'Duplicate target paths are forbidden' });
    }
    seenFiles.add(normalized);
    if (!declaredFiles.has(normalized)) {
      violations.push({
        code: 'undeclared_target_path',
        path: file,
        reason: 'Adoption may only modify files declared in the Change Proposal',
      });
    }
    const pathCheck = resolveSafeWorkspacePath(file, workspaceRoot);
    if (!pathCheck.safe) {
      violations.push({ code: 'unsafe_target_path', path: file, reason: pathCheck.reason });
      continue;
    }
    const protectedArea = isProtectedPath(pathCheck.relPath);
    if (protectedArea) {
      violations.push({
        code: 'protected_area_forbidden',
        path: file,
        area: protectedArea,
        reason: `Protected area (${protectedArea}) cannot be modified by Controlled Adoption even with operator approval`,
      });
    }
  }

  if (requireApproval) {
    const app = adoption && adoption.approval;
    if (!app || app.status !== 'approved') {
      violations.push({ code: 'missing_operator_approval', reason: 'Valid operator approval is required before applying changes' });
    } else if (app.approvedProposalId !== adoption.proposalId ||
        app.approvedVersion !== adoption.version ||
        app.approvedContentHash !== adoption.contentHash) {
      violations.push({ code: 'stale_or_mismatched_approval', reason: 'Approval does not match current proposalId, version, or contentHash' });
    }
  }

  return { allowed: violations.length === 0, violations, warnings };
}

module.exports = {
  resolveSafeWorkspacePath,
  isProtectedPath,
  evaluateAdoptionPolicy,
};
