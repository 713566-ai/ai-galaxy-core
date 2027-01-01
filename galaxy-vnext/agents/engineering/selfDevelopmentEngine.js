'use strict';

const crypto = require('node:crypto');
const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

function createSelfDevelopmentEngine(options = {}) {
  const analyst = options.analyst;
  const orchestrator = options.orchestrator;
  const safeScopes = options.safeScopes;
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (!analyst || typeof analyst.analyze !== 'function' ||
      !orchestrator || typeof orchestrator.submitObjective !== 'function' ||
      typeof orchestrator.executeTask !== 'function') {
    throw new TypeError('repository analyst and engineering orchestrator are required');
  }
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  if (!Array.isArray(safeScopes) || !safeScopes.length ||
      safeScopes.some((scope) => typeof scope !== 'string' || !scope || scope.startsWith('/'))) {
    throw new TypeError('explicit non-root safeScopes allowlist is required');
  }
  const outcomes = [];

  function analyzeCapabilities(input) {
    const analysis = analyst.analyze({
      objective: input && input.objective || 'repository capability and implementation gap analysis',
      filePaths: input && input.filePaths,
    });
    const unresolved = analysis.findings.filter((finding) =>
      finding.kind === 'unresolved_static_dependency');
    const opportunities = unresolved.map((finding) => ({
      id: crypto.createHash('sha256')
        .update(`${finding.file}:${finding.import}:${finding.line}`).digest('hex').slice(0, 16),
      title: `Review unresolved dependency in ${finding.file}`,
      rationale: `Static analyzer could not resolve ${finding.import} at line ${finding.line}.`,
      suggestedScope: [finding.file],
      rank: 20,
      confidence: 'static_scan',
      requiresHumanValidation: true,
    }));
    return Object.freeze({
      analysis,
      opportunities: opportunities.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id)),
      limitations: [
        'This engine proposes review tasks from static repository evidence; it does not infer semantic defects.',
        'Every proposal requires human approval and the orchestrator file-scope gate.',
      ],
    });
  }

  function generateObjectives(input) {
    const result = analyzeCapabilities(input);
    return result.opportunities.map((opportunity) => Object.freeze({
      taskId: `selfdev-${opportunity.id}`,
      objective: opportunity.title,
      rationale: opportunity.rationale,
      priority: opportunity.rank,
      allowedFileScope: opportunity.suggestedScope.filter((scope) =>
        safeScopes.some((allowed) => scope === allowed || scope.startsWith(`${allowed}/`))),
      acceptanceCriteria: [
        'Confirm the finding against current source and document evidence.',
        'Make no changes outside the approved file scope.',
      ],
      source: 'self-development-static-analysis',
      requiresHumanApproval: true,
    })).filter((item) => item.allowedFileScope.length > 0);
  }

  async function submitApproved(objective, approval) {
    if (!objective || !approval || approval.approved !== true ||
        typeof approval.operatorId !== 'string' || !approval.operatorId.trim()) {
      throw Object.assign(new Error('self-generated objective requires human approval'), {
        code: 'selfdev.approval_required',
      });
    }
    const submitted = await orchestrator.submitObjective({
      taskId: objective.taskId,
      objective: objective.objective,
      allowedFileScope: objective.allowedFileScope,
      acceptanceCriteria: objective.acceptanceCriteria,
      approved: true,
      approvedBy: approval.operatorId,
      parentTaskId: approval.parentTaskId,
    });
    outcomes.push({
      taskId: objective.taskId,
      operatorId: approval.operatorId,
      submittedAt: new Date().toISOString(),
      phase: submitted.phase,
    });
    return submitted;
  }

  function recordOutcome(taskId, outcome) {
    if (typeof taskId !== 'string' || !outcome || typeof outcome.phase !== 'string') {
      throw new TypeError('task outcome is invalid');
    }
    outcomes.push({ taskId, phase: outcome.phase, recordedAt: new Date().toISOString() });
    return outcomes[outcomes.length - 1];
  }

  async function reviewProposalWithInference(input = {}) {
    if (!inferenceGateway) {
      throw Object.assign(new TypeError('inferenceGateway is required for self-development review'), {
        code: 'selfdev.inference_unavailable',
      });
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'selfdev-review';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const capabilities = input.objective
      ? analyzeCapabilities({ objective: input.objective, filePaths: input.filePaths })
      : null;
    const prompt = [
      'Review this bounded self-development proposal. Keep human approval requirements explicit.',
      `Objective: ${String(input.objective || 'self-development capability review').slice(0, 2048)}`,
      `Opportunities: ${JSON.stringify((capabilities ? capabilities.opportunities : []).slice(0, 16).map((item) => ({
        id: item.id, title: item.title, requiresHumanValidation: item.requiresHumanValidation,
      })))}`,
      'Do not modify source or approve changes.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'galaxy-self-development',
        title: String(input.title || 'Self-development review').slice(0, 256),
        prompt,
        contextRef: String(input.objective || 'self-development capability review').slice(0, 8192),
        allowedFileScope: Array.isArray(input.allowedFileScope) ? input.allowedFileScope.slice() : [],
        acceptanceCriteria: ['Return a bounded self-development review without approvals.'],
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('selfdev.inference_failed', error);
    }
    assertGatewayResult(result, 'selfdev.inference_failed');
    return Object.freeze({
      inference: gatewayInferenceView(result, inferenceResultStore),
      opportunityCount: capabilities ? capabilities.opportunities.length : 0,
      requiresHumanApproval: true,
    });
  }

  return Object.freeze({
    analyzeCapabilities,
    generateObjectives,
    reviewProposalWithInference,
    submitApproved,
    recordOutcome,
    history() { return structuredClone(outcomes); },
  });
}

module.exports = { createSelfDevelopmentEngine };
