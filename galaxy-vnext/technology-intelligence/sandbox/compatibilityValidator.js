'use strict';

const { PROTECTED_AREAS } = require('./sandboxSchema');

function validateArchitecturalCompatibility(proposal, knowledgeRecord, evaluation) {
  const conflicts = [];
  const criticalRisks = [];
  const warnings = [];

  const components = Array.isArray(proposal.affectedComponents) ? proposal.affectedComponents : [];
  const target = String(proposal.targetSubsystem || '').toLowerCase();

  // 1. Protected area check
  for (const area of PROTECTED_AREAS) {
    const areaLower = area.toLowerCase();
    const hitsComponent = components.some(c => String(c).toLowerCase().includes(areaLower));
    const hitsTarget = target.includes(areaLower);
    if (hitsComponent || hitsTarget) {
      criticalRisks.push({
        type: 'critical_architectural_risk',
        area,
        reason: `Proposal targets protected area (${area}); direct modification is prohibited`,
      });
    }
  }

  // 2. Evidence completeness check — never claim compatibility if info is missing
  if (!knowledgeRecord || !evaluation) {
    conflicts.push({
      type: 'missing_evidence',
      reason: 'Missing Knowledge Base record or Evaluation result; compatibility cannot be confirmed',
    });
  } else {
    const expectedEvaluationId = `${knowledgeRecord.id}@${evaluation.evaluatedAt}`;
    if (proposal.evaluationId !== expectedEvaluationId) {
      conflicts.push({
        type: 'stale_evaluation_reference',
        reason: 'The proposal references a different Knowledge Base evaluation than the current record.',
      });
    }

    const detailed = evaluation.detailedReport;
    if (!detailed || typeof detailed.evaluationId !== 'string' ||
        typeof detailed.inputFingerprint !== 'string' ||
        !Array.isArray(detailed.blockReasons)) {
      conflicts.push({
        type: 'missing_detailed_evaluation_evidence',
        reason: 'A complete detailed evaluation report is required before sandbox validation.',
      });
    } else {
      if (proposal.detailedEvaluationId !== detailed.evaluationId ||
          proposal.evaluationInputFingerprint !== detailed.inputFingerprint) {
        conflicts.push({
          type: 'stale_detailed_evaluation_reference',
          reason: 'The proposal is not bound to the exact detailed evaluation report and input fingerprint.',
        });
      }
      if (detailed.blockReasons.length > 0 || detailed.recommendation === 'blocked') {
        conflicts.push({
          type: 'detailed_evaluation_policy_block',
          reason: `Detailed evaluation policy blocks sandbox validation: ${detailed.blockReasons.join(', ') || detailed.recommendation}`,
        });
      }
      if (detailed.grantsAdoptionPermission !== false || detailed.allowCodeExecution !== false) {
        criticalRisks.push({
          type: 'evaluation_authority_boundary_violation',
          area: 'evaluation_policy',
          reason: 'Detailed evaluation must never grant adoption permission or external code execution.',
        });
      }
    }

    if (evaluation.recommendation === 'insufficient_information' || evaluation.confidence < 40) {
      conflicts.push({
        type: 'insufficient_information',
        reason: `Evaluation confidence (${evaluation.confidence}) is too low to confirm compatibility`,
      });
    }
    if (evaluation.recommendation === 'not_recommended') {
      conflicts.push({
        type: 'evaluation_not_recommended',
        reason: 'Evaluation marked technology as not_recommended',
      });
    }

    const compat = evaluation.compatibilityReport || {};
    if (compat.score < 40) {
      conflicts.push({
        type: 'low_architectural_compatibility',
        reason: `Compatibility score (${compat.score}) is below minimum threshold (40)`,
      });
    }

    const platforms = Array.isArray(compat.platforms) ? compat.platforms : [];
    if (platforms.includes('windows-only') || platforms.includes('macos-only') || platforms.includes('ios-only')) {
      conflicts.push({
        type: 'platform_incompatibility',
        reason: `Target platforms (${platforms.join(', ')}) are incompatible with Linux/Android/Termux`,
      });
    } else if (platforms.length === 0) {
      warnings.push('Target platforms unknown; Android/Termux compatibility unverified');
    }

    const limitations = Array.isArray(knowledgeRecord.knownLimitations) ? knowledgeRecord.knownLimitations : [];
    if (limitations.some(l => /non-deterministic/i.test(l))) {
      criticalRisks.push({
        type: 'determinism_risk',
        area: 'determinism',
        reason: 'Technology reports non-deterministic behavior',
      });
    }
    if (limitations.some(l => /gpu-required|cluster-only/i.test(l))) {
      conflicts.push({
        type: 'resource_limit_conflict',
        reason: 'Technology exceeds Android/Termux resource constraints',
      });
    }
  }

  // 3. Dependency conflict check
  const deps = Array.isArray(proposal.proposedDependencies) ? proposal.proposedDependencies : [];
  if (deps.length > 15) {
    warnings.push(`Large dependency count (${deps.length}) increases integration surface`);
  }

  const passed = criticalRisks.length === 0 && conflicts.length === 0;

  return {
    compatible: passed,
    criticalRisks,
    conflicts,
    warnings,
    protectedAreasChecked: [...PROTECTED_AREAS],
    checkedAt: new Date().toISOString(),
  };
}

module.exports = { validateArchitecturalCompatibility };
