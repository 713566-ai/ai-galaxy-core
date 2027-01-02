'use strict';

const { cleanText } = require('../discovery/normalizer');
const { err } = require('../../kernel/errors');

function makeTaskId(knowledgeId, opportunityArea) {
  const k = String(knowledgeId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const a = String(opportunityArea).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `eng_${k}_${a}`.slice(0, 128);
}

function createTaskFromOpportunity(opp, options = {}, maxHistory = 30) {
  if (!opp || !opp.technologyId || !opp.opportunityArea) {
    throw err('validation.invalid', 'opportunity must include technologyId and opportunityArea');
  }

  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const taskId = makeTaskId(opp.technologyId, opp.opportunityArea);
  const priority = opp.confidence >= 80 ? 'high' : opp.confidence >= 55 ? 'medium' : 'low';

  return {
    taskId,
    recommendationSource: 'technology_advisor',
    opportunityArea: opp.opportunityArea,
    knowledgeId: opp.technologyId,
    evaluationId: opp.sourceReferences && opp.sourceReferences.evaluationId ? opp.sourceReferences.evaluationId : null,
    detailedEvaluationId: opp.sourceReferences && opp.sourceReferences.detailedEvaluationId ? opp.sourceReferences.detailedEvaluationId : null,
    evaluationInputFingerprint: opp.sourceReferences && opp.sourceReferences.evaluationInputFingerprint ? opp.sourceReferences.evaluationInputFingerprint : null,
    integrationProposalId: opp.sourceReferences && opp.sourceReferences.integrationProposalId ? opp.sourceReferences.integrationProposalId : null,
    goal: cleanText(`Assess ${opp.technologyName} for ${opp.opportunityArea} in ${opp.targetSubsystem}`, 240),
    problemDescription: cleanText(opp.rationale || opp.engineeringReason || 'Technology opportunity analysis', 500),
    targetSubsystem: cleanText(opp.targetSubsystem || 'agents/dev', 96),
    requirements: [
      'Analyze existing target subsystem files (read-only)',
      'Produce bounded 9-point Improvement Plan',
      'Prepare textual Change Proposal without modifying working files',
    ],
    constraints: Array.isArray(opp.constraints) ? opp.constraints.slice(0, 12) : [],
    successCriteria: [
      'Zero protected kernel/WAL/snapshot/C1-C20 violations',
      'Clear regression and rollback plan defined',
    ],
    requiredChecks: ['node --check', 'isolated unit tests'],
    priority,
    risks: Array.isArray(opp.knownRisks) ? opp.knownRisks : [],
    provenance: {
      ...(opp.provenance || {}),
      sourceReferences: opp.sourceReferences || {},
      createdAt: nowIso,
    },
    status: 'open',
    assignedDevAgentId: null,
    agentAnalysisResult: null,
    plan: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    history: [
      {
        at: nowIso,
        action: 'created',
        status: 'open',
        note: `Created from ${opp.opportunityArea} recommendation`,
      },
    ].slice(-maxHistory),
  };
}

module.exports = {
  makeTaskId,
  createTaskFromOpportunity,
};
