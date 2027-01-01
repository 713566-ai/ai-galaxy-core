'use strict';

const crypto = require('node:crypto');
const { changeDigest } = require('./integrationManager');

const PHASES = Object.freeze([
  'ADMITTED', 'ANALYZING', 'ARCHITECTING', 'READY', 'IMPLEMENTING',
  'VERIFYING', 'REVIEWING', 'AWAITING_INTEGRATION_APPROVAL',
  'INTEGRATING', 'COMPLETED', 'FAILED', 'BLOCKED', 'RECOVERY_REQUIRED',
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function createEngineeringOrchestrator(options = {}) {
  const { messageBus, analyst, architect, developers, testers, reviewer,
    workspaceManager, verificationPipeline, integrationManager, ledger } = options;
  const checkpoints = options.checkpoints || null;
  if (checkpoints && (typeof checkpoints.write !== 'function' ||
      typeof checkpoints.get !== 'function')) {
    throw new TypeError('checkpoints must provide write(input) and get(taskId)');
  }
  if (!messageBus || typeof messageBus.send !== 'function' ||
      !analyst || typeof analyst.analyze !== 'function' ||
      !architect || typeof architect.plan !== 'function' ||
      !Array.isArray(developers) || !developers.length ||
      !Array.isArray(testers) || !testers.length ||
      !reviewer || typeof reviewer.inspect !== 'function') {
    throw new TypeError('message bus and all six role implementations are required');
  }
  if (!workspaceManager || typeof workspaceManager.create !== 'function' ||
      typeof workspaceManager.get !== 'function' ||
      typeof verificationPipeline?.verify !== 'function' ||
      typeof integrationManager?.integrate !== 'function' ||
      !ledger || !['add', 'get', 'list', 'transition', 'writeWorkflowState',
        'beginWorkerAttempt', 'recordWorkerSession', 'recordReview']
        .every((name) => typeof ledger[name] === 'function')) {
    throw new TypeError('persistent ledger, workspace, verification, and integration components are required');
  }
  if (checkpoints && typeof ledger.attachCheckpoint !== 'function') {
    throw new TypeError('checkpoint persistence requires ledger.attachCheckpoint(taskId, reference)');
  }
  const developerById = new Map(developers.map((agent) => [agent.id, agent]));
  const testerById = new Map(testers.map((agent) => [agent.id, agent]));
  if (developerById.size !== developers.length || testerById.size !== testers.length) {
    throw new TypeError('developer and tester IDs must be unique');
  }
  const records = new Map();
  const sequence = [];
  const unregister = [];

  unregister.push(messageBus.register(analyst.id, (message) =>
    analyst.analyze(message.payload)));
  unregister.push(messageBus.register(architect.id, (message) =>
    architect.plan(message.payload)));
  for (const agent of developers) {
    unregister.push(messageBus.register(agent.id, (message) =>
      agent.implement(message.payload)));
  }
  for (const agent of testers) {
    unregister.push(messageBus.register(agent.id, (message) =>
      agent.verify(message.payload)));
  }
  unregister.push(messageBus.register(reviewer.id, (message) =>
    reviewer.inspect(message.payload)));
  unregister.push(messageBus.register('engineering-orchestrator', (message) => message.payload));

  function event(record, phase, details = {}) {
    if (!PHASES.includes(phase)) throw new Error(`invalid engineering phase: ${phase}`);
    record.phase = phase;
    record.updatedAt = new Date().toISOString();
    const entry = Object.freeze({
      taskId: record.taskId,
      phase,
      timestamp: record.updatedAt,
      ...details,
    });
    record.history.push(entry);
    sequence.push(entry);
    ledger.writeWorkflowState(record.taskId, {
      phase,
      objective: record.objective,
      ...(record.plan ? { plan: record.plan } : {}),
      ...(record.artifactDigest ? { artifactDigest: record.artifactDigest } : {}),
      ...(record.changedFiles ? { changedFiles: record.changedFiles } : {}),
      ...(record.admissionApproval ? { admissionApproval: record.admissionApproval } : {}),
      ...(record.executionApproval ? { executionApproval: record.executionApproval } : {}),
      ...(record.executionModel ? { executionModel: record.executionModel } : {}),
      ...(record.executionContour ? { executionContour: record.executionContour } : {}),
      ...(record.integrationApproval ? { integrationApproval: record.integrationApproval } : {}),
      ...(record.testerId ? { testerId: record.testerId } : {}),
      ...(record.reviewerId ? { reviewerId: record.reviewerId } : {}),
      ...(record.reviewDecision ? { reviewDecision: record.reviewDecision } : {}),
    });
    if (checkpoints) {
      const persisted = ledger.get(record.taskId);
      const attempt = persisted && persisted.workerAttempt;
      const workspace = workspaceManager.get(record.taskId);
      let repositoryState = null;
      if (workspace && typeof workspaceManager.fileState === 'function') {
        try {
          const state = workspaceManager.fileState(record.taskId);
          if (state.length <= 256) repositoryState = state;
        } catch (_) { repositoryState = null; }
      }
      const checkpoint = checkpoints.write({
        taskId: record.taskId,
        stage: phase.toLowerCase(),
        completedOperations: [...new Set(record.history.map((entry) => entry.phase))].slice(-256),
        changedFiles: (record.changedFiles || []).slice(0, 256).map((file) => ({
          path: file.path,
          digest: file.afterDigest,
        })),
        repositoryState,
        testResults: record.verification && record.verification.result
          ? [{
            name: 'engineering-verification',
            status: record.verification.verified ? 'passed' : 'failed',
            summary: record.verification.result.failureCode || record.verification.status || '',
          }]
          : [],
        pendingOperations: phase === 'COMPLETED' ? [] : [
          ...(phase === 'ADMITTED' || phase === 'BLOCKED' ? ['explicit-task-preparation'] : []),
          ...(['ANALYZING', 'ARCHITECTING', 'READY', 'IMPLEMENTING'].includes(phase)
            ? ['development'] : []),
          ...(['VERIFYING', 'REVIEWING'].includes(phase) ? ['verification-review'] : []),
          ...(phase === 'AWAITING_INTEGRATION_APPROVAL' ? ['operator-approved-integration'] : []),
          ...(phase === 'INTEGRATING' ? ['integration-reconciliation'] : []),
        ],
        agentId: record.developerId || null,
        provider: record.task && record.task.executionProvider || null,
        attemptCount: attempt && attempt.attemptCount || null,
        attemptId: attempt && attempt.attemptId || null,
        sessionId: attempt && attempt.sessionId || null,
        termination: null,
        errors: record.failure ? [record.failure.message.slice(0, 2048)] : [],
        nextAction: phase === 'RECOVERY_REQUIRED'
          ? 'Operator reconciliation required; do not redispatch.'
          : phase === 'ADMITTED'
            ? 'Task is durably admitted; preparation requires a separate explicit call.'
          : phase === 'AWAITING_INTEGRATION_APPROVAL'
            ? 'Operator must approve this exact artifact digest.'
            : phase === 'COMPLETED' ? 'No action.' : 'Continue only through the next gated phase.',
        resumeInstructions: 'Checkpoint is progress evidence only. Verify repository state and ledger fences before any manual recovery; never replay an uncertain worker operation.',
      });
      if (typeof ledger.attachCheckpoint === 'function') {
        const attached = ledger.attachCheckpoint(record.taskId, `${record.taskId}:${checkpoint.checksum}`);
        record.checkpointRef = attached.checkpointRef;
      }
    }
    return entry;
  }
  function recordFor(taskId) {
    const record = records.get(taskId);
    if (!record) throw new Error(`unknown engineering task: ${taskId}`);
    return record;
  }
  function taskSnapshot(record) {
    return structuredClone({
      taskId: record.taskId,
      parentTaskId: record.parentTaskId,
      objective: record.objective,
      phase: record.phase,
      plan: record.plan,
      task: record.task,
      analysis: record.analysis,
      implementation: record.implementation,
      verification: record.verification,
      review: record.review,
      reviewerId: record.reviewerId,
      testerId: record.testerId,
      integrationApproval: record.integrationApproval,
      admissionApproval: record.admissionApproval,
      approvedBy: record.approvedBy || null,
      executionApproval: record.executionApproval,
      executionContour: record.executionContour,
      checkpointRef: record.checkpointRef || null,
      artifactDigest: record.artifactDigest,
      integration: record.integration,
      failure: record.failure,
      history: record.history,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }
  async function message(record, sourceAgent, targetAgent, messageType, payload) {
    return messageBus.send({
      taskId: record.taskId,
      ...(record.parentTaskId ? { parentTaskId: record.parentTaskId } : {}),
      sourceAgent,
      targetAgent,
      messageType,
      correlationId: record.correlationId,
      payload,
    });
  }

  function recordFromLedger(item) {
    const saved = item.workflowState || {};
    const restoredPlan = restorePersistedPlan(saved.plan, item);
    let phase = saved.phase;
    if (item.workerFence || ['RUNNING', 'PAUSED', 'ASSIGNED', 'VERIFYING', 'REVIEW_REQUIRED', 'INTEGRATING'].includes(item.status) ||
        (item.status === 'READY' && (item.attemptCount > 0 || item.workerAttempt))) {
      phase = 'RECOVERY_REQUIRED';
    } else if (item.status === 'COMPLETED') phase = 'COMPLETED';
    else if (item.status === 'FAILED') phase = 'FAILED';
    else if (item.status === 'CANCELLED') phase = 'FAILED';
    else if (item.status === 'BLOCKED' || item.status === 'PENDING') phase = 'BLOCKED';
    else if (item.status === 'APPROVED') {
      phase = 'AWAITING_INTEGRATION_APPROVAL';
    } else if (item.status === 'READY') {
      const admissionPhase = ['READY', 'ADMITTED', 'BLOCKED', null, undefined].includes(saved.phase);
      phase = restoredPlan && saved.phase !== 'RECOVERY_REQUIRED' ? 'READY'
        : !restoredPlan && admissionPhase && !saved.plan ? 'ADMITTED'
          : 'RECOVERY_REQUIRED';
    }
    if (!PHASES.includes(phase)) phase = item.status === 'READY' ? 'READY' : 'RECOVERY_REQUIRED';
    const task = restoredPlan ? {
      taskId: item.taskId,
      title: restoredPlan.tasks[0].title,
      description: item.description,
      allowedFileScope: item.allowedFileScope.slice(),
      acceptanceCriteria: item.acceptanceCriteria.slice(),
      dependencies: item.dependencies.slice(),
      requiredTests: item.requiredTests.length
        ? item.requiredTests.slice()
        : saved.plan && saved.plan.tasks && saved.plan.tasks[0]
          ? (saved.plan.tasks[0].requiredTests || []).slice() : [],
      priority: item.priority,
      attemptCount: item.attemptCount,
      assignedAgent: item.assignedAgent,
      executionProvider: item.executionProvider,
      executionModel: saved.executionModel || null,
      executionContour: saved.executionContour || null,
      prohibitedOperations: item.prohibitedOperations.slice(),
    } : null;
    const record = {
      taskId: item.taskId,
      parentTaskId: null,
      correlationId: crypto.randomUUID(),
      objective: saved.objective || item.description,
      executionModel: saved.executionModel || null,
      executionContour: saved.executionContour || null,
      admissionApproval: saved.admissionApproval || null,
      approvedBy: saved.admissionApproval && saved.admissionApproval.operatorId || null,
      allowedFileScope: item.allowedFileScope.slice(),
      acceptanceCriteria: item.acceptanceCriteria.slice(),
      phase,
      history: (item.history || []).map((entry) => ({
        taskId: item.taskId,
        phase: entry.action === 'workflow_state_updated' ? entry.phase : item.workflowState?.phase || phase,
        timestamp: entry.at,
        ledgerAction: entry.action,
        from: entry.from,
        to: entry.to,
      })),
      createdAt: item.timestamps.createdAt,
      updatedAt: item.timestamps.updatedAt,
      checkpointRef: item.checkpointRef || null,
      integrationApproval: saved.integrationApproval || null,
      executionApproval: saved.executionApproval || null,
      changedFiles: saved.changedFiles || [],
      reviewDecision: saved.reviewDecision || null,
      plan: restoredPlan ? saved.plan : null,
      task,
      analysis: null,
      verification: item.verificationResult ? {
        testerId: null,
        taskId: item.taskId,
        status: item.verificationResult.status || null,
        verified: item.verificationResult.verified === true,
        result: item.verificationResult,
      } : null,
      review: item.reviewResult ? {
        reviewerId: item.reviewResult.reviewerId,
        decision: item.reviewResult.decision === 'accept' ? 'pass' : 'reject',
        findings: item.reviewResult.findings || [],
        artifactDigest: item.reviewResult.artifactDigest,
      } : null,
      artifactDigest: saved.artifactDigest ||
        item.reviewResult && item.reviewResult.artifactDigest || null,
      developerId: item.assignedAgent,
      testerId: saved.testerId || null,
      reviewerId: saved.reviewerId || null,
      failure: item.failureInfo || (item.workerFence ? {
        code: 'engineering.uncertain_worker_recovery',
        message: item.workerFence.reason,
      } : null),
      integration: null,
    };
    if (item.status === 'APPROVED') {
      const reviewIsBound = record.task && record.verification && record.verification.verified &&
        record.review && record.review.decision === 'pass' &&
        record.artifactDigest && record.review.artifactDigest === record.artifactDigest;
      if (!reviewIsBound) {
        record.phase = 'RECOVERY_REQUIRED';
      } else {
        try {
          record.changes = workspaceManager.changes(item.taskId);
          if (changeDigest(record.changes) !== record.artifactDigest) {
            record.phase = 'RECOVERY_REQUIRED';
          }
        } catch (_) {
          record.phase = 'RECOVERY_REQUIRED';
        }
      }
    }
    return record;
  }

  function restorePersistedPlan(plan, item) {
    if (!plan || typeof plan !== 'object' || !Array.isArray(plan.tasks) ||
        plan.tasks.length !== 1) return null;
    const planned = plan.tasks[0];
    const scope = item.allowedFileScope.slice().sort();
    if (!planned || typeof planned.title !== 'string' || !planned.title.trim() ||
        !Array.isArray(planned.allowedFileScope) || !Array.isArray(planned.acceptanceCriteria) ||
        !Array.isArray(planned.dependencies) || !Array.isArray(planned.requiredTests) ||
        planned.dependencies.length !== 0 ||
        planned.allowedFileScope.slice().sort().some((value, index) => value !== scope[index]) ||
        planned.allowedFileScope.length !== scope.length ||
        item.acceptanceCriteria.some((criterion) => !planned.acceptanceCriteria.includes(criterion))) {
      return null;
    }
    return plan;
  }

  function ensureAdmissionCheckpoint(item, record) {
    if (!checkpoints || !item || item.attemptCount > 0 || item.workerAttempt || item.workerFence ||
        !['PENDING', 'BLOCKED', 'READY'].includes(item.status)) return;
    let checkpoint = checkpoints.get(item.taskId);
    if (!checkpoint) {
      const phase = item.workflowState && item.workflowState.phase || item.status;
      checkpoint = checkpoints.write({
        taskId: item.taskId,
        stage: `admission-${String(phase).toLowerCase()}`,
        completedOperations: ['durable-task-admission'],
        changedFiles: [],
        repositoryState: null,
        testResults: [],
        pendingOperations: ['explicit-task-preparation'],
        agentId: null,
        provider: item.executionProvider || null,
        attemptCount: null,
        attemptId: null,
        sessionId: null,
        termination: null,
        errors: [],
        nextAction: 'Task is admitted only; preparation and worker execution require separate authorization.',
        resumeInstructions: 'Admission checkpoint is progress evidence only. Do not infer worker execution or replay an operation.',
      });
    }
    const expectedReference = `${item.taskId}:${checkpoint.checksum}`;
    if (item.checkpointRef !== expectedReference) {
      const attached = ledger.attachCheckpoint(item.taskId, expectedReference);
      record.checkpointRef = attached.checkpointRef;
    } else {
      record.checkpointRef = item.checkpointRef;
    }
  }

  for (const item of ledger.list()) {
    const record = recordFromLedger(item);
    records.set(item.taskId, record);
    ensureAdmissionCheckpoint(item, record);
  }

  function validateObjectiveAdmission(input) {
    if (!input || input.approved !== true || typeof input.approvedBy !== 'string' ||
        !input.approvedBy.trim()) {
      throw Object.assign(new Error('objective requires explicit approval and approver identity'), {
        code: 'orchestrator.approval_required',
      });
    }
    if (typeof input.taskId !== 'string' || !ID.test(input.taskId) || records.has(input.taskId) ||
        ledger.get(input.taskId) ||
        typeof input.objective !== 'string' || !input.objective.trim() ||
        input.objective.trim() !== input.objective || input.objective.length > 8192 ||
        !Array.isArray(input.allowedFileScope) || !input.allowedFileScope.length ||
        !Array.isArray(input.acceptanceCriteria) || !input.acceptanceCriteria.length ||
        (input.dependencies !== undefined &&
          (!Array.isArray(input.dependencies) || input.dependencies.length > 64 ||
            input.dependencies.some((id) => typeof id !== 'string' || !ID.test(id)))) ||
        (input.executionContour !== undefined &&
          !['internal', 'external'].includes(input.executionContour)) ||
        (input.canonicalSpecificationVersion !== undefined &&
          input.canonicalSpecificationVersion !== null &&
          (typeof input.canonicalSpecificationVersion !== 'string' ||
           !/^[a-f0-9]{64}$/i.test(input.canonicalSpecificationVersion)))) {
      throw new TypeError('objective identity, explicit file scope, and acceptance criteria are required');
    }
    const ledgerRecords = new Map(ledger.list().map((item) => [item.taskId, item]));
    for (const dependency of input.dependencies || []) {
      if (!records.has(dependency) || !ledgerRecords.has(dependency)) {
        throw Object.assign(new Error(`dependency must be a previously admitted task: ${dependency}`), {
          code: 'orchestrator.dependency_missing',
        });
      }
    }
    return ledgerRecords;
  }

  function admitObjective(input, optionsForAdmission = {}) {
    if (optionsForAdmission.requireCheckpoint !== false &&
        (!checkpoints || typeof ledger.attachCheckpoint !== 'function')) {
      throw Object.assign(new Error('durable checkpoint support is required for safe admission'), {
        code: 'orchestrator.checkpoint_unavailable',
      });
    }
    const ledgerRecords = validateObjectiveAdmission(input);
    const dependencies = input.dependencies || [];
    const dependenciesComplete = dependencies.every((id) => ledgerRecords.get(id).status === 'COMPLETED');
    const admissionApproval = {
      operatorId: input.approvedBy.trim(),
      approvedAt: new Date().toISOString(),
    };
    const record = {
      taskId: input.taskId,
      parentTaskId: input.parentTaskId || null,
      correlationId: crypto.randomUUID(),
      objective: input.objective,
      approvedBy: admissionApproval.operatorId,
      admissionApproval,
      allowedFileScope: input.allowedFileScope.slice().sort(),
      acceptanceCriteria: input.acceptanceCriteria.slice(),
      phase: dependenciesComplete ? 'ADMITTED' : 'BLOCKED',
      history: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      integrationApproval: null,
      executionModel: input.executionModel || null,
      executionContour: input.executionContour || null,
      executionApproval: null,
      changedFiles: [],
    };
    ledger.add({
      taskId: record.taskId,
      title: input.objective.slice(0, 256),
      description: input.objective,
      priority: input.priority || 0,
      dependencies: dependencies.slice(),
      canonicalFeatureIds: input.canonicalFeatureIds || [],
      canonicalSubsystemIds: input.canonicalSubsystemIds || [],
      canonicalMilestoneIds: input.canonicalMilestoneIds || [],
      ...(input.canonicalSpecificationVersion !== undefined &&
          input.canonicalSpecificationVersion !== null
        ? { canonicalSpecificationVersion: input.canonicalSpecificationVersion } : {}),
      ...(input.featureEvidence !== undefined
        ? { featureEvidence: input.featureEvidence } : {}),
      allowedFileScope: record.allowedFileScope,
      prohibitedOperations: input.prohibitedOperations || [],
      acceptanceCriteria: record.acceptanceCriteria,
      requiredTests: input.requiredTests || [],
      admissionApproval,
      executionProvider: input.executionProvider || null,
      executionModel: input.executionModel || null,
      executionContour: input.executionContour || null,
      status: dependenciesComplete ? 'READY' : 'BLOCKED',
    });
    records.set(record.taskId, record);
    event(record, record.phase, {
      approvedBy: record.approvedBy,
      dependencies,
      admissionOnly: true,
    });
    return taskSnapshot(record);
  }

  async function submitObjective(input) {
    const admitted = admitObjective(input, { requireCheckpoint: false });
    if (admitted.phase === 'BLOCKED') return admitted;
    try {
      return await prepareTask(admitted.taskId, input);
    } catch (error) {
      const record = recordFor(admitted.taskId);
      record.failure = { code: error.code || 'orchestrator.prepare_failed', message: String(error.message || error) };
      event(record, 'RECOVERY_REQUIRED', { preparationFailure: record.failure.code });
      throw error;
    }
  }

  async function prepareTask(taskId, submission = null) {
    const record = recordFor(taskId);
    if (record.phase === 'READY' && record.plan && record.task) return taskSnapshot(record);
    if (record.phase === 'RECOVERY_REQUIRED') {
      throw Object.assign(new Error('task preparation is fenced pending manual recovery'), {
        code: 'orchestrator.preparation_recovery_required',
      });
    }
    if (!['ADMITTED', 'BLOCKED'].includes(record.phase)) {
      throw Object.assign(new Error(`task cannot be prepared from ${record.phase}`), {
        code: 'orchestrator.task_not_admitted',
      });
    }
    const item = ledger.get(taskId);
    if (!item) throw new Error('task is missing from the persistent ledger');
    const dependenciesComplete = item.dependencies.every((id) =>
      ledger.get(id) && ledger.get(id).status === 'COMPLETED');
    if (!dependenciesComplete) {
      if (record.phase !== 'BLOCKED') event(record, 'BLOCKED');
      return taskSnapshot(record);
    }
    if (item.status === 'BLOCKED') ledger.transition(taskId, 'READY');
    if (item.workerAttempt || item.attemptCount > 0 || item.workerFence) {
      if (record.phase !== 'READY') event(record, 'RECOVERY_REQUIRED');
      return taskSnapshot(record);
    }
    const input = submission || record.input || {};
    event(record, 'ANALYZING');
    record.analysis = (await message(
      record, 'engineering-orchestrator', analyst.id, 'task_assignment', {
        objective: record.objective,
        filePaths: input.analysisFilePaths,
      },
    )).response;
    if (!workspaceManager.get(taskId)) {
      workspaceManager.create(taskId, record.allowedFileScope, 'engineering-orchestrator');
    } else if (workspaceManager.get(taskId).state === 'PAUSED') {
      workspaceManager.resume(taskId, true);
    }
    event(record, 'ARCHITECTING');
    record.plan = (await message(
      record, 'engineering-orchestrator', architect.id, 'task_assignment', {
        taskId,
        objective: record.objective,
        analysis: record.analysis,
        allowedFileScope: record.allowedFileScope,
        acceptanceCriteria: record.acceptanceCriteria,
        parentTaskId: record.parentTaskId,
      },
    )).response;
    await message(record, architect.id, 'engineering-orchestrator', 'architecture_plan', record.plan);
    if (record.plan.tasks.length !== 1) {
      throw Object.assign(new Error(
        'one persistent ledger task must correspond to one bounded architecture task',
      ), { code: 'orchestrator.plan_requires_task_decomposition' });
    }
    const planned = record.plan.tasks[0];
    if (planned.dependencies.length ||
        planned.allowedFileScope.length !== record.allowedFileScope.length ||
        planned.allowedFileScope.some((scope, index) => scope !== record.allowedFileScope[index]) ||
        record.acceptanceCriteria.some((criterion) => !planned.acceptanceCriteria.includes(criterion))) {
      throw Object.assign(new Error('architect plan must retain approved scope, dependencies, and acceptance criteria'), {
        code: 'orchestrator.plan_scope_or_dependency_mismatch',
      });
    }
    record.task = {
      taskId,
      title: planned.title,
      description: record.objective,
      allowedFileScope: record.allowedFileScope.slice(),
      acceptanceCriteria: record.acceptanceCriteria.slice(),
      dependencies: item.dependencies.slice(),
      requiredTests: planned.requiredTests.length ? planned.requiredTests : item.requiredTests.slice(),
      priority: item.priority,
      attemptCount: 0,
      assignedAgent: null,
      executionProvider: submission && submission.executionProvider || item.executionProvider || null,
      executionModel: submission && submission.executionModel || record.executionModel || null,
      executionContour: submission && submission.executionContour ||
        item.workflowState && item.workflowState.executionContour || null,
      prohibitedOperations: item.prohibitedOperations.slice(),
    };
    record.executionModel = record.task.executionModel;
    record.executionContour = record.task.executionContour;
    ledger.writeWorkflowState(taskId, { plan: record.plan });
    event(record, 'READY');
    return taskSnapshot(record);
  }

  async function prepareDependencyReadyTasks() {
    const ready = Array.from(records.values()).filter((record) => {
      const item = ledger.get(record.taskId);
      return Boolean(item && item.dependencies.length &&
        ['BLOCKED', 'ADMITTED'].includes(record.phase) &&
        item.dependencies.every((id) => ledger.get(id) && ledger.get(id).status === 'COMPLETED'));
    });
    const result = [];
    for (const record of ready) result.push(await prepareTask(record.taskId));
    return result;
  }

  async function executeTask(taskId, optionsForRun = {}) {
    const record = recordFor(taskId);
    if (record.phase !== 'READY' || !record.plan || !record.task) {
      throw Object.assign(new Error(`task is not prepared for execution (${record.phase})`), {
        code: 'orchestrator.task_not_prepared',
      });
    }
    if (optionsForRun.supervisorApproved !== true ||
        typeof optionsForRun.operatorId !== 'string' || !optionsForRun.operatorId.trim()) {
      throw Object.assign(new Error('developer execution requires per-run supervisor approval'), {
        code: 'orchestrator.execution_approval_required',
      });
    }
    const unmet = record.task.dependencies.filter((dependency) =>
      !records.has(dependency) || records.get(dependency).phase !== 'COMPLETED');
    if (unmet.length) {
      return Object.freeze({
        ...taskSnapshot(record),
        blockedDependencies: unmet,
      });
    }
    const persisted = ledger.get(taskId);
    if (!persisted || persisted.status !== 'READY' || persisted.workerFence ||
        persisted.attemptCount > 0 || persisted.workerAttempt ||
        record.phase === 'RECOVERY_REQUIRED') {
      throw Object.assign(new Error('persistent task state does not authorize a new worker dispatch'), {
        code: 'orchestrator.dispatch_fenced',
      });
    }
    const developer = optionsForRun.developerId
      ? developerById.get(optionsForRun.developerId)
      : record.task.executionContour
        ? developers.find((candidate) => candidate.executionContour === record.task.executionContour)
        : developers[0];
    const tester = optionsForRun.testerId
      ? testerById.get(optionsForRun.testerId) : testers.find((candidate) => candidate.id !== developer.id);
    if (!developer || !tester || tester.id === developer.id) {
      throw Object.assign(new Error('distinct configured developer and tester agents are required'), {
        code: 'orchestrator.agent_assignment_invalid',
      });
    }
    const selectedModel = optionsForRun.model || record.task.executionModel;
    if (typeof selectedModel !== 'string' || !selectedModel.trim()) {
      throw Object.assign(new Error('a supervised OpenCode provider/model must be selected explicitly'), {
        code: 'orchestrator.model_required',
      });
    }
    const selectedProvider = selectedModel.split('/')[0];
    if (record.task.executionProvider && record.task.executionProvider !== selectedProvider) {
      throw Object.assign(new Error('selected model does not match the approved task provider'), {
        code: 'orchestrator.provider_mismatch',
      });
    }
    record.task.executionProvider = record.task.executionProvider || selectedProvider;
    record.task.executionModel = selectedModel;
    if (optionsForRun.executionContour &&
        optionsForRun.executionContour !== record.task.executionContour) {
      throw Object.assign(new Error('execution contour does not match the admitted task contour'), {
        code: 'orchestrator.contour_mismatch',
      });
    }
    if (record.task.executionContour && developer.executionContour !== record.task.executionContour) {
      throw Object.assign(new Error('selected developer does not implement the admitted execution contour'), {
        code: 'orchestrator.contour_unavailable',
      });
    }
    let workspace = workspaceManager.get(taskId);
    if (!workspace) {
      throw Object.assign(new Error('prepared task workspace is missing; manual recovery is required'), {
        code: 'orchestrator.workspace_missing',
      });
    }
    if (workspace.state === 'PAUSED') {
      workspaceManager.resume(taskId, true);
      workspace = workspaceManager.get(taskId);
    }
    if (!workspace || workspace.state !== 'ACTIVE') {
      throw Object.assign(new Error('prepared task workspace is not safely active'), {
        code: 'orchestrator.workspace_unavailable',
      });
    }
    record.task.executionContour = developer.executionContour || null;
    record.executionContour = record.task.executionContour;
    record.task.assignedAgent = developer.id;
    record.developerId = developer.id;
    record.testerId = tester.id;
    record.executionApproval = {
      operatorId: optionsForRun.operatorId,
      approvedAt: new Date().toISOString(),
    };
    ledger.writeWorkflowState(taskId, {
      executionApproval: record.executionApproval,
      executionModel: selectedModel,
      executionContour: record.task.executionContour,
      testerId: tester.id,
    });
    try {
      ledger.transition(taskId, 'ASSIGNED', {
        assignedAgent: developer.id,
        ...(record.task.executionProvider ? { executionProvider: record.task.executionProvider } : {}),
      });
      ledger.transition(taskId, 'RUNNING');
      record.task.attemptCount = ledger.get(taskId).attemptCount;
      event(record, 'IMPLEMENTING', { developerId: developer.id });
      record.implementation = (await message(
        record, 'engineering-orchestrator', developer.id, 'implementation_request', {
          task: record.task,
          model: selectedModel,
        },
      )).response;
      await message(record, developer.id, 'engineering-orchestrator', 'implementation_result',
        record.implementation);
      record.changes = workspaceManager.changes(taskId);
      record.changedFiles = record.changes.map((change) => ({
        path: change.path,
        kind: change.kind,
        beforeDigest: change.beforeDigest,
        afterDigest: change.afterDigest,
      }));
      record.artifactDigest = changeDigest(record.changes);
      ledger.writeWorkflowState(taskId, {
        changedFiles: record.changedFiles,
        artifactDigest: record.artifactDigest,
      });
      if (!record.changes.length) {
        throw Object.assign(new Error('developer produced no workspace changes'), {
          code: 'orchestrator.no_changes',
        });
      }
      ledger.transition(taskId, 'VERIFYING');
      event(record, 'VERIFYING', { testerId: tester.id });
      record.verification = (await message(
        record, 'engineering-orchestrator', tester.id, 'task_assignment', {
          taskId,
          task: record.task,
          developerId: developer.id,
        },
      )).response;
      await message(record, tester.id, 'engineering-orchestrator', 'verification_result',
        record.verification);
      if (!record.verification.verified) {
        ledger.transition(taskId, 'FAILED', {
          failureInfo: {
            code: 'verification.failed',
            message: record.verification.result && record.verification.result.failureCode ||
              'tester verification failed',
          },
          verificationResult: record.verification.result,
        });
        throw Object.assign(new Error('tester verification did not pass'), {
          code: 'orchestrator.verification_failed',
        });
      }
      ledger.transition(taskId, 'REVIEW_REQUIRED', {
        verificationResult: record.verification.result,
      });
      event(record, 'REVIEWING', { reviewerId: reviewer.id });
      record.reviewerId = reviewer.id;
      ledger.writeWorkflowState(taskId, { reviewerId: reviewer.id });
      record.review = (await message(
        record, 'engineering-orchestrator', reviewer.id, 'task_assignment', {
          task: record.task,
          changes: record.changes,
          plan: record.plan,
          implementationResult: record.implementation,
          verificationResult: record.verification,
          developerId: developer.id,
          testerId: tester.id,
          artifactDigest: record.artifactDigest,
        },
      )).response;
      await message(record, reviewer.id, 'engineering-orchestrator', 'review_decision', record.review);
      if (record.review.decision !== 'pass') {
        record.reviewDecision = record.review.decision;
        ledger.writeWorkflowState(taskId, { reviewDecision: record.reviewDecision });
        ledger.recordReview(taskId, {
          reviewerId: reviewer.id,
          decision: 'reject',
          findings: record.review.findings,
          artifactDigest: record.artifactDigest,
        });
        throw Object.assign(new Error(`independent review decision: ${record.review.decision}`), {
          code: 'orchestrator.review_not_accepted',
        });
      }
      if (record.review.artifactDigest !== record.artifactDigest) {
        throw Object.assign(new Error('review is not bound to the current workspace artifact'), {
          code: 'orchestrator.review_digest_mismatch',
        });
      }
      const postReviewChanges = workspaceManager.changes(taskId);
      if (changeDigest(postReviewChanges) !== record.artifactDigest) {
        throw Object.assign(new Error('reviewed workspace changed before the decision was recorded'), {
          code: 'orchestrator.artifact_changed_during_review',
        });
      }
      ledger.recordReview(taskId, {
        reviewerId: reviewer.id,
        decision: 'accept',
        findings: record.review.findings,
        artifactDigest: record.artifactDigest,
      });
      record.reviewDecision = 'pass';
      ledger.writeWorkflowState(taskId, {
        artifactDigest: record.artifactDigest,
        reviewerId: reviewer.id,
        reviewDecision: record.reviewDecision,
      });
      event(record, 'AWAITING_INTEGRATION_APPROVAL');
      return taskSnapshot(record);
    } catch (error) {
      record.failure = { code: error.code || 'orchestrator.execution_failed', message: String(error.message || error) };
      const current = ledger.get(taskId);
      if (current && current.status === 'RUNNING') {
        const attemptCount = current.attemptCount;
        const sessionId = current.workerAttempt && current.workerAttempt.sessionId || null;
        ledger.transition(taskId, 'PAUSED', {
          failureInfo: {
            code: 'worker.outcome_unconfirmed',
            message: record.failure.message.slice(0, 2048),
          },
          workerFence: {
            reason: 'opencode_backend_lifecycle_not_authoritative',
            attemptCount,
            sessionId,
            childCloseObserved: false,
            terminalObserved: false,
          },
        });
        event(record, 'RECOVERY_REQUIRED', { failureCode: record.failure.code });
      } else if (current && ['VERIFYING', 'REVIEW_REQUIRED', 'INTEGRATING'].includes(current.status)) {
        event(record, 'RECOVERY_REQUIRED', { failureCode: record.failure.code });
      } else if (current && ['FAILED', 'APPROVED'].includes(current.status)) {
        event(record, current.status === 'FAILED' ? 'FAILED' : 'RECOVERY_REQUIRED', {
          failureCode: record.failure.code,
        });
      } else {
        event(record, 'RECOVERY_REQUIRED', { failureCode: record.failure.code });
      }
      await message(record, 'engineering-orchestrator', 'engineering-orchestrator', 'failure_report',
        record.failure).catch(() => {});
      return taskSnapshot(record);
    }
  }

  function approveIntegration(taskId, approval) {
    const record = recordFor(taskId);
    if (record.phase !== 'AWAITING_INTEGRATION_APPROVAL' ||
        !approval || approval.approved !== true || typeof approval.operatorId !== 'string' ||
        !approval.operatorId.trim() || approval.artifactDigest !== record.artifactDigest) {
      throw Object.assign(new Error('manual approval must bind operator and exact artifact digest'), {
        code: 'orchestrator.integration_approval_invalid',
      });
    }
    record.integrationApproval = {
      operatorId: approval.operatorId,
      artifactDigest: approval.artifactDigest,
      approvedAt: new Date().toISOString(),
    };
    ledger.writeWorkflowState(taskId, {
      artifactDigest: record.artifactDigest,
      integrationApproval: record.integrationApproval,
    });
    event(record, 'AWAITING_INTEGRATION_APPROVAL', { integrationApprovedBy: approval.operatorId });
    return taskSnapshot(record);
  }

  function integrate(taskId) {
    const record = recordFor(taskId);
    if (record.phase !== 'AWAITING_INTEGRATION_APPROVAL' || !record.integrationApproval) {
      throw Object.assign(new Error('manual integration approval is required'), {
        code: 'orchestrator.integration_approval_required',
      });
    }
    if (record.integrationApproval.artifactDigest !== changeDigest(workspaceManager.changes(taskId))) {
      throw Object.assign(new Error('workspace changed after approval'), {
        code: 'orchestrator.artifact_changed_after_approval',
      });
    }
    const persisted = ledger.get(taskId);
    if (!persisted || persisted.status !== 'APPROVED' ||
        persisted.reviewResult?.artifactDigest !== record.integrationApproval.artifactDigest ||
        persisted.workerFence) {
      throw Object.assign(new Error('persistent approval/review state does not authorize integration'), {
        code: 'orchestrator.integration_state_mismatch',
      });
    }
    const existingManifest = integrationManager.get(taskId);
    if (existingManifest) {
      throw Object.assign(new Error(
        `integration manifest already exists (${existingManifest.state}); duplicate integration is blocked`,
      ), { code: 'orchestrator.integration_already_recorded' });
    }
    ledger.transition(taskId, 'INTEGRATING');
    event(record, 'INTEGRATING', { operatorId: record.integrationApproval.operatorId });
    const verification = structuredClone(record.verification.result);
    verification.gates.independentReview = 'passed';
    let integration;
    try {
      integration = integrationManager.integrate({
        taskId,
        workerId: record.developerId,
        allowedFileScope: record.task.allowedFileScope,
        verification,
        review: {
          reviewerId: record.review.reviewerId,
          decision: 'accept',
          artifactDigest: record.review.artifactDigest,
        },
      });
    } catch (error) {
      record.failure = {
        code: error.code || 'integration.outcome_requires_recovery',
        message: String(error.message || error).slice(0, 2048),
      };
      event(record, 'RECOVERY_REQUIRED', { failureCode: record.failure.code });
      throw error;
    }
    record.integration = integration;
    if (typeof workspaceManager.release === 'function') workspaceManager.release(taskId);
    ledger.transition(taskId, 'COMPLETED');
    event(record, 'COMPLETED', { integrationState: integration.state });
    return taskSnapshot(record);
  }

  function listReadyTasks() {
    return Array.from(records.values())
      .filter((record) => record.phase === 'READY' && record.plan && record.task &&
        record.task.dependencies.every((dependency) =>
          records.has(dependency) && records.get(dependency).phase === 'COMPLETED'))
      .sort((a, b) => (b.task.priority || 0) - (a.task.priority || 0) ||
        a.taskId.localeCompare(b.taskId))
      .map(taskSnapshot);
  }

  function recoveryStatus() {
    return Array.from(records.values())
      .filter((record) => record.phase === 'RECOVERY_REQUIRED')
      .map((record) => {
        const persisted = ledger.get(record.taskId);
        return {
          taskId: record.taskId,
          phase: record.phase,
          ledgerStatus: persisted && persisted.status,
          workerFence: persisted && persisted.workerFence || null,
          checkpoint: checkpoints && checkpoints.get(record.taskId) || null,
          integration: integrationManager.get(record.taskId),
          automaticRedispatchAllowed: false,
        };
      });
  }

  async function executeReady(optionsForRun = {}) {
    const maxConcurrency = optionsForRun.maxConcurrency === undefined ? 1 : optionsForRun.maxConcurrency;
    if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > developers.length) {
      throw new TypeError('maxConcurrency must be between 1 and the configured developer count');
    }
    const ready = listReadyTasks().slice(0, maxConcurrency);
    return Promise.all(ready.map((task, index) => executeTask(task.taskId, {
      ...optionsForRun,
      ...(optionsForRun.developerId ? {} : { developerId: developers[index].id }),
    })));
  }

  return Object.freeze({
    admitObjective,
    submitObjective,
    prepareTask,
    prepareDependencyReadyTasks,
    executeTask,
    approveIntegration,
    integrate,
    listReadyTasks,
    executeReady,
    recoveryStatus,
    getTask(taskId) { return taskSnapshot(recordFor(taskId)); },
    listTasks() { return Array.from(records.values(), taskSnapshot); },
    history() { return structuredClone(sequence); },
    close() {
      for (const remove of unregister.splice(0)) remove();
    },
    status() {
      return Object.fromEntries(PHASES.map((phase) => [
        phase, Array.from(records.values()).filter((record) => record.phase === phase).length,
      ]));
    },
  });
}

module.exports = { createEngineeringOrchestrator, PHASES };
