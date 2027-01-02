'use strict';

const { err } = require('../../kernel/errors');
const { PROTECTED_AREAS } = require('../sandbox/sandboxSchema');
const { buildImprovementPlan } = require('./improvementPlanner');

function buildChangeProposal(task, options = {}, maxHistory = 30) {
  if (!task || !task.taskId) {
    throw err('validation.invalid', 'valid engineering task is required');
  }

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const plan = task.plan || buildImprovementPlan(task, options);

  const affectedFiles = Array.isArray(options.affectedFiles) && options.affectedFiles.length > 0
    ? [...options.affectedFiles]
    : [...plan.modulesPotentiallyAffected];

  const criticalRisks = [];
  for (const area of PROTECTED_AREAS) {
    const areaLower = area.toLowerCase();
    if (
      String(task.targetSubsystem || '').toLowerCase().includes(areaLower) ||
      affectedFiles.some(f => String(f).toLowerCase().includes(areaLower))
    ) {
      criticalRisks.push({
        type: 'critical_architectural_risk',
        area,
        reason: `Change proposal references protected area (${area}); manual governance review required`,
      });
    }
  }

  const proposedChanges = Array.isArray(options.proposedChanges) && options.proposedChanges.length > 0
    ? [...options.proposedChanges]
    : [
        {
          type: 'textual_proposal_only',
          targetFile: affectedFiles[0] || task.targetSubsystem,
          summary: `Introduce isolated adapter/enhancement for ${task.opportunityArea} (${task.knowledgeId})`,
          applied: false,
        },
      ];

  const proposalId = `cp_${task.taskId}`.slice(0, 128);

  return {
    proposalId,
    engineeringTaskId: task.taskId,
    affectedFiles,
    proposedChanges,
    rationale: plan.whyUseful,
    expectedBenefits: task.successCriteria || [],
    risks: [...(plan.risks || []), ...criticalRisks],
    criticalArchitecturalRisk: criticalRisks.length > 0 || Boolean(plan.criticalArchitecturalRisk),
    testPlan: plan.requiredTests,
    rollbackPlan: plan.rollbackPlan,
    compatibilityReport: {
      contractsToPreserve: plan.contractsToPreserve,
      regressionCheckPlan: plan.regressionCheckPlan,
      protectedAreasFlagged: criticalRisks.map(r => r.area),
    },
    sourceReferences: {
      knowledgeId: task.knowledgeId,
      evaluationId: task.evaluationId,
      detailedEvaluationId: task.detailedEvaluationId,
      evaluationInputFingerprint: task.evaluationInputFingerprint,
      integrationProposalId: task.integrationProposalId,
      provenance: task.provenance,
    },
    autoApplyAllowed: false,
    approvalGranted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    status: 'draft',
    history: [
      {
        at: nowIso,
        action: 'created',
        status: 'draft',
        note: 'Textual change proposal created (no files modified)',
      },
    ].slice(-maxHistory),
  };
}

module.exports = { buildChangeProposal };
