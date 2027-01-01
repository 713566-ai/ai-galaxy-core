'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

function textFromOutput(output) {
  if (typeof output !== 'string' || output.length > 1024 * 1024) {
    throw Object.assign(new Error('OpenCode team output is missing or too large'), {
      code: 'team.invalid_output',
    });
  }
  const lines = output.trim().split(/\r?\n/).filter(Boolean);
  const fragments = [];
  for (const line of lines) {
    try {
      const record = JSON.parse(line);
      if (record && record.type === 'text') {
        const text = record.part && typeof record.part.text === 'string'
          ? record.part.text : typeof record.text === 'string' ? record.text : '';
        if (text) fragments.push(text);
      }
    } catch (_) { /* strict JSON may also be returned without event framing */ }
  }
  return (fragments.length ? fragments.join('\n') : output).trim();
}

function parseJsonOutput(output, label) {
  try { return JSON.parse(textFromOutput(output)); }
  catch (_) {
    throw Object.assign(new Error(`${label} did not return strict JSON`), {
      code: 'team.invalid_json',
    });
  }
}

function createOpenCodeArchitecturePlanner(options = {}) {
  const adapter = options.adapter;
  const model = options.model;
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (!adapter || typeof adapter.run !== 'function' ||
      typeof model !== 'string' || !model.trim()) {
    throw new TypeError('OpenCode adapter and explicit architecture model are required');
  }
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  async function submitPlannerInference(input, task) {
    const prompt = [
      'You are the Galaxy architecture planner. Review scope and constraints before planning.',
      `Objective: ${String(input.objective || '').slice(0, 2048)}`,
      `Approved file scope: ${JSON.stringify((input.allowedFileScope || []).slice(0, 64))}`,
      `Acceptance criteria: ${JSON.stringify((input.acceptanceCriteria || []).slice(0, 32))}`,
      'Return concise planning constraints only.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId: task.taskId,
        sessionId: gatewaySessionId(task.taskId, task.attemptCount),
        attemptCount: task.attemptCount,
        agentId: 'galaxy-planner',
        title: `Planner inference: ${task.title}`.slice(0, 256),
        prompt,
        contextRef: String(input.objective || '').slice(0, 8192),
        allowedFileScope: (input.allowedFileScope || []).slice(),
        acceptanceCriteria: (input.acceptanceCriteria || []).slice(),
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('planner.inference_failed', error);
    }
    assertGatewayResult(result, 'planner.inference_failed');
    return gatewayInferenceView(result, inferenceResultStore);
  }
  return async function plan(input) {
    const task = {
      taskId: input.taskId,
      title: input.objective.slice(0, 256),
      description: input.objective,
      allowedFileScope: input.allowedFileScope,
      acceptanceCriteria: input.acceptanceCriteria,
      prohibitedOperations: [
        'Do not edit files.',
        'Do not expand approved scope.',
        'Do not claim tests or repository facts without evidence.',
      ],
      attemptCount: Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
        ? input.attemptCount : 1,
    };
    const plannerInference = inferenceGateway
      ? await submitPlannerInference(input, task) : null;
    const analysis = {
      analyzedFileCount: input.analysis.analyzedFileCount,
      files: input.analysis.files.slice(0, 160).map((file) => ({
        path: file.path,
        imports: file.facts.imports.slice(0, 64),
        exports: file.facts.exports.slice(0, 64),
        declarations: file.facts.declarations.slice(0, 96),
        unsupported: file.facts.unsupported.slice(0, 16),
      })),
      findings: input.analysis.findings.slice(0, 96),
      dependencies: input.analysis.dependencies.slice(0, 256),
    };
    const resumeContext = JSON.stringify({
      role: 'architect',
      objective: input.objective,
      approvedFileScope: input.allowedFileScope,
      objectiveAcceptanceCriteria: input.acceptanceCriteria,
      repositoryAnalysis: analysis,
      taskHistory: Array.isArray(input.taskHistory)
        ? input.taskHistory.slice(-24).map((entry) => ({
          at: entry.at || null,
          from: entry.from || null,
          to: entry.to || null,
          action: entry.action || null,
          code: entry.code || null,
          message: typeof entry.message === 'string' ? entry.message.slice(0, 1024) : null,
        })) : [],
      priorAttempts: Array.isArray(input.priorAttempts)
        ? input.priorAttempts.slice(-8).map((attempt) => ({
          attemptCount: attempt.attemptCount,
          sessionId: attempt.sessionId || null,
          agentId: attempt.agentId || null,
          providerId: attempt.providerId || null,
          modelId: attempt.modelId || null,
          phase: attempt.phase || null,
          terminalOutcome: attempt.terminalOutcome || null,
          failureCode: attempt.failureCode || null,
        })) : [],
      checkpoint: input.checkpoint ? {
        stage: input.checkpoint.stage || null,
        checksum: input.checkpoint.checksum || null,
        changedFiles: Array.isArray(input.checkpoint.changedFiles)
          ? input.checkpoint.changedFiles.slice(0, 64) : [],
        nextAction: input.checkpoint.nextAction || null,
        errors: Array.isArray(input.checkpoint.errors)
          ? input.checkpoint.errors.slice(0, 16).map((item) => String(item).slice(0, 1024)) : [],
      } : null,
      previousWorkspaceChanges: Array.isArray(input.workspaceChanges)
        ? input.workspaceChanges.slice(0, 64).map((change) => ({
          path: change.path,
          kind: change.kind,
          beforeDigest: change.beforeDigest || null,
          afterDigest: change.afterDigest || null,
        })) : [],
      priorPlan: input.priorPlan || null,
      previousWorkerResult: input.previousWorkerResult || null,
      previousReview: input.previousReview || null,
      correctionContext: input.resumeContext || null,
      ...(plannerInference ? { plannerInference } : {}),
      outputSchema: {
        tasks: [{
          taskId: 'stable-id',
          title: 'bounded title',
          description: 'implementation details',
          allowedFileScope: ['subset of approved scope'],
          acceptanceCriteria: ['observable criterion'],
          dependencies: [],
          requiredTests: [],
          risks: [],
        }],
        risks: [],
      },
    });
    const result = await adapter.run({
      task,
          taskId: task.taskId,
          attemptCount: task.attemptCount,
      model,
      agentId: 'galaxy-architect',
      resumeContext,
      ...(input.routing ? { routing: input.routing } : {}),
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
    });
    const plan = parseJsonOutput(result.stdout, 'architect');
    if (!plan || !Array.isArray(plan.tasks) || !plan.tasks.length || plan.tasks.length > 8 ||
        plan.tasks.some((item) => !item || !Array.isArray(item.allowedFileScope) ||
          item.allowedFileScope.some((scope) => !input.allowedFileScope.includes(scope)))) {
      throw Object.assign(new Error('architect returned an unsupported or out-of-scope plan'), {
        code: 'architecture.scope_escalation',
      });
    }
    return {
      ...plan,
      provenance: `opencode-session:${result.sessionId}`,
      architectSessionId: result.sessionId,
      architectProviderId: result.providerId || input.providerId || null,
      architectModelId: result.modelId || input.modelId || null,
      architectExecutionBinding: result.routing && result.routing.executionBinding ||
        input.routing && input.routing.executionBinding || null,
      ...(plannerInference ? { plannerInference } : {}),
    };
  };
}

function createLedgerBoundOpenCodeWorker(options = {}) {
  const adapter = options.adapter;
  const ledger = options.ledger;
  if (!adapter || typeof adapter.run !== 'function' ||
      !ledger || typeof ledger.beginWorkerAttempt !== 'function' ||
      typeof ledger.recordWorkerSession !== 'function') {
    throw new TypeError('OpenCode adapter and persistent task ledger are required');
  }
  return Object.freeze({
    executionContour: 'external',
    async run(input) {
      if (!input || !input.task || typeof input.model !== 'string' || !input.model.trim()) {
        throw new TypeError('task and explicit supervised worker model are required');
      }
      const task = input.task;
      const providerId = input.model.split('/')[0];
      const result = await adapter.run({
        taskId: task.taskId,
        task,
        model: input.model,
        agentId: 'galaxy-engineering',
        signal: input.signal,
        onAttemptStart: ({ attemptCount, sessionId, agentId }) => {
          ledger.beginWorkerAttempt(task.taskId, {
            attemptCount,
            sessionId,
            agentId: task.assignedAgent || agentId,
            providerId,
          });
        },
        onAttemptTerminal: ({ attemptCount, sessionId, terminalOutcome }) => {
          ledger.recordWorkerSession(task.taskId, {
            attemptCount,
            sessionId,
            phase: 'terminal',
            terminalOutcome,
          });
        },
      });
      return Object.freeze({
        ...result,
        lifecycleEvidence: 'opencode-cli-session-result-only',
        backendLifecycleAuthoritative: false,
      });
    },
  });
}

function createOpenCodeIndependentReviewer(options = {}) {
  const adapter = options.adapter;
  const model = options.model;
  if (!adapter || typeof adapter.run !== 'function' ||
      typeof model !== 'string' || !model.trim()) {
    throw new TypeError('OpenCode adapter and explicit reviewer model are required');
  }
  return async function review(input) {
    const context = {
      originalObjective: input.task.description,
      architecturePlan: input.plan || null,
      acceptanceCriteria: input.task.acceptanceCriteria,
      artifactDigest: input.artifactDigest,
      changedFiles: input.changes.map((change) => ({
        path: change.path,
        kind: change.kind,
        beforeDigest: change.beforeDigest,
        afterDigest: change.afterDigest,
      })),
      developerReport: input.implementationResult && {
        unresolvedIssues: input.implementationResult.unresolvedIssues || [],
      },
      testerReport: input.verificationResult && {
        verified: input.verificationResult.verified === true,
        status: input.verificationResult.status,
      },
      instruction: 'Read and independently inspect every changed artifact in the task-scoped workspace. Do not infer correctness from reports. Return JSON with decision PASS, REJECT, or NEEDS_CHANGES; findings must cite file paths and concrete evidence. If any artifact cannot be inspected, do not PASS.',
    };
    const task = {
      ...input.task,
      attemptCount: Math.max(1, input.task.attemptCount || 1),
    };
    const result = await adapter.run({
      taskId: task.taskId,
      task,
      model,
      agentId: 'galaxy-reviewer',
      resumeContext: JSON.stringify(context),
    });
    const review = parseJsonOutput(result.stdout, 'reviewer');
    const decision = String(review && review.decision || '').toUpperCase();
    if (!['PASS', 'REJECT', 'NEEDS_CHANGES'].includes(decision) ||
        !Array.isArray(review.findings) ||
        review.findings.some((finding) => typeof finding !== 'string')) {
      throw Object.assign(new Error('reviewer response lacks a valid evidence-based decision'), {
        code: 'review.invalid_output',
      });
    }
    return {
      decision,
      findings: review.findings,
      summary: typeof review.summary === 'string' ? review.summary.slice(0, 4096) : '',
      reviewerSessionId: result.sessionId,
    };
  };
}

module.exports = {
  createOpenCodeArchitecturePlanner,
  createLedgerBoundOpenCodeWorker,
  createOpenCodeIndependentReviewer,
};
