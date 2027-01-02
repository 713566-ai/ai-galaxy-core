'use strict';

// Bounded one-task-at-a-time controller. It never loops forever: an external
// service must call step() again. All worker/provider/review/integration
// capabilities are explicitly injected.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { classifyProviderError } = require('./providerRouter');
const { changeDigest } = require('./integrationManager');
const { processStartIdentity } = require('./workerLifecycleStore');

const MAX_HISTORY = 128;
const MAX_ATTEMPTS = 8;
function json(value) { return JSON.stringify(value); }
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function safeWorkerReport(value) {
  if (typeof value !== 'string') return null;
  return value.slice(0, 8192)
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [REDACTED]')
    .replace(/\b(api[_-]?key|token|password|secret)\b(\s*[:=]\s*)([^\s,;]+)/gi,
      '$1$2[REDACTED]');
}
function validateBoundedPlan(plan, task, assignedAgentId) {
  if (!plan || !Array.isArray(plan.tasks) || plan.tasks.length < 1 || plan.tasks.length > 8) {
    throw Object.assign(new Error('engineering plan must contain one to eight bounded subtasks'), {
      code: 'engineering.plan_invalid',
    });
  }
  const ids = new Set();
  const parentScope = new Set(task.allowedFileScope);
  const allowedTests = new Set(task.requiredTests || []);
  const tasks = plan.tasks.map((item) => {
    if (!item || typeof item.taskId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(item.taskId) ||
        ids.has(item.taskId) || typeof item.title !== 'string' || !item.title.trim() ||
        typeof item.description !== 'string' || !Array.isArray(item.allowedFileScope) ||
        !item.allowedFileScope.length || item.allowedFileScope.some((scope) => !parentScope.has(scope)) ||
        !Array.isArray(item.acceptanceCriteria) || !item.acceptanceCriteria.length ||
        item.acceptanceCriteria.some((criterion) => typeof criterion !== 'string' || !criterion.trim()) ||
        !Array.isArray(item.dependencies || []) || !Array.isArray(item.requiredTests || []) ||
        (item.dependencies || []).some((dependency) =>
          typeof dependency !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(dependency)) ||
        (item.requiredTests || []).some((suite) => !allowedTests.has(suite))) {
      throw Object.assign(new Error('engineering plan exceeds or violates the authorized task contract'), {
        code: 'engineering.plan_scope_invalid',
      });
    }
    ids.add(item.taskId);
    return {
      taskId: item.taskId,
      title: item.title.slice(0, 256),
      description: item.description.slice(0, 4096),
      allowedFileScope: item.allowedFileScope.slice(),
      acceptanceCriteria: item.acceptanceCriteria.map((criterion) => String(criterion).slice(0, 1024)),
      dependencies: (item.dependencies || []).slice(),
      requiredTests: (item.requiredTests || []).slice(),
      assignedAgentId,
    };
  });
  const byId = new Map(tasks.map((item) => [item.taskId, item]));
  for (const item of tasks) {
    if (item.dependencies.some((dependency) => !byId.has(dependency))) {
      throw Object.assign(new Error('engineering plan dependency is outside the bounded plan'), {
        code: 'engineering.plan_dependency_invalid',
      });
    }
  }
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw Object.assign(new Error('engineering plan contains a dependency cycle'), {
      code: 'engineering.plan_cycle',
    });
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).dependencies) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const item of tasks) visit(item.taskId);
  return {
    version: 1,
    objective: task.description,
    tasks,
    risks: Array.isArray(plan.risks) ? plan.risks.slice(0, 32).map((risk) => String(risk).slice(0, 1024)) : [],
    createdAt: new Date().toISOString(),
    ...(typeof plan.architectSessionId === 'string' &&
      /^ses_[A-Za-z0-9._:-]{1,120}$/.test(plan.architectSessionId)
      ? { architectSessionId: plan.architectSessionId } : {}),
    ...(typeof plan.architectProviderId === 'string'
      ? { architectProviderId: plan.architectProviderId } : {}),
    ...(typeof plan.architectModelId === 'string'
      ? { architectModelId: plan.architectModelId } : {}),
    ...(plan.architectExecutionBinding && typeof plan.architectExecutionBinding === 'object'
      ? { architectExecutionBinding: copy(plan.architectExecutionBinding) } : {}),
  };
}
function isAttemptSession(taskId, attemptCount, sessionId) {
  const base = `ses_eng-${hash(taskId).slice(0, 24)}-${attemptCount}`;
  return typeof sessionId === 'string' &&
    (sessionId === base || new RegExp(`^${base}-p[2-9][0-9]*$`).test(sessionId));
}
function confirmedTermination(error) {
  const details = error && error.details;
  return Boolean(details && details.terminationConfirmed === true &&
    details.childCloseObserved === true && details.terminalObserved === true &&
    ['failed', 'interrupted'].includes(details.terminalOutcome) &&
    details.backendCancellationConfirmed === true &&
    typeof details.sessionId === 'string');
}

function createEngineeringController(options = {}) {
  const {
    statePath, ledger, checkpoints, workspaceManager, workerAdapter,
    verificationPipeline, integrationManager, selectExecution,
    verifyRepositoryState, reviewer, planTask,
    validateTaskAdmission,
  } = options;
  const providerRouter = options.providerRouter || null;
  const workerLifecycle = options.workerLifecycle || null;
  const workerHeartbeatMs = options.workerHeartbeatMs === undefined ? 5000 : options.workerHeartbeatMs;
  const workerStaleAfterMs = options.workerStaleAfterMs === undefined
    ? Math.max(5000, workerHeartbeatMs * 3) : options.workerStaleAfterMs;
  if (typeof statePath !== 'string' || !path.isAbsolute(statePath)) throw new TypeError('statePath must be absolute');
  if (!ledger || typeof ledger.list !== 'function' || typeof ledger.transition !== 'function' ||
      typeof ledger.beginWorkerAttempt !== 'function' ||
      typeof ledger.recordReview !== 'function' || typeof ledger.attachCheckpoint !== 'function') {
    throw new TypeError('persistent task ledger is required');
  }
  if (!checkpoints || typeof checkpoints.write !== 'function' || typeof checkpoints.get !== 'function' ||
      typeof checkpoints.resume !== 'function') throw new TypeError('checkpoint manager is required');
  if (!workspaceManager || typeof workspaceManager.create !== 'function' ||
      typeof workspaceManager.changes !== 'function' || typeof workspaceManager.fileState !== 'function' ||
      typeof workspaceManager.get !== 'function' || typeof workspaceManager.resume !== 'function') {
    throw new TypeError('workspace manager is required');
  }
  if (!workerAdapter || typeof workerAdapter.run !== 'function') throw new TypeError('worker adapter is required');
  if (!verificationPipeline || typeof verificationPipeline.verify !== 'function') throw new TypeError('verification pipeline is required');
  if (!integrationManager || typeof integrationManager.integrate !== 'function') throw new TypeError('integration manager is required');
  if (typeof selectExecution !== 'function' || typeof verifyRepositoryState !== 'function' ||
      typeof reviewer !== 'function') throw new TypeError('execution selection, repository verifier, and reviewer are required');
  if (validateTaskAdmission !== undefined && typeof validateTaskAdmission !== 'function') {
    throw new TypeError('validateTaskAdmission must be a function when supplied');
  }
  if (workerLifecycle && (typeof workerLifecycle.begin !== 'function' ||
      typeof workerLifecycle.attachProcess !== 'function' ||
      typeof workerLifecycle.heartbeat !== 'function' ||
       typeof workerLifecycle.finish !== 'function' ||
       typeof workerLifecycle.markUncertain !== 'function' ||
       typeof workerLifecycle.latest !== 'function' ||
       typeof workerLifecycle.list !== 'function' ||
       typeof workerLifecycle.recover !== 'function')) {
    throw new TypeError('workerLifecycle interface is invalid');
  }
  if (!Number.isInteger(workerHeartbeatMs) || workerHeartbeatMs < 100 || workerHeartbeatMs > 60000) {
    throw new TypeError('workerHeartbeatMs is invalid');
  }
  if (!Number.isInteger(workerStaleAfterMs) || workerStaleAfterMs < workerHeartbeatMs * 2 ||
      workerStaleAfterMs > 10 * 60 * 1000) throw new TypeError('workerStaleAfterMs is invalid');
  const maxAttempts = options.maxAttempts === undefined ? 3 : options.maxAttempts;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_ATTEMPTS) throw new TypeError('maxAttempts is invalid');
  const maxCorrectionIterations = options.maxCorrectionIterations === undefined
    ? Math.min(2, maxAttempts - 1) : options.maxCorrectionIterations;
  if (!Number.isInteger(maxCorrectionIterations) || maxCorrectionIterations < 0 ||
      maxCorrectionIterations >= maxAttempts) {
    throw new TypeError('maxCorrectionIterations must be between 0 and maxAttempts - 1');
  }
  const assignableAgentIds = options.assignableAgentIds === undefined
    ? (typeof workerAdapter.id === 'string' ? [workerAdapter.id] : [])
    : options.assignableAgentIds;
  const assignableProviderIds = options.assignableProviderIds === undefined
    ? (providerRouter && typeof providerRouter.status === 'function'
      ? providerRouter.status().map((entry) => entry.providerId) : [])
    : options.assignableProviderIds;
  if (!Array.isArray(assignableAgentIds) || assignableAgentIds.some((id) => typeof id !== 'string' || !id) ||
      new Set(assignableAgentIds).size !== assignableAgentIds.length) throw new TypeError('assignableAgentIds is invalid');
  if (!Array.isArray(assignableProviderIds) || assignableProviderIds.some((id) => typeof id !== 'string' || !id) ||
      new Set(assignableProviderIds).size !== assignableProviderIds.length) throw new TypeError('assignableProviderIds is invalid');
  const stateFile = path.resolve(statePath);
  const directory = path.dirname(stateFile);
  const lockPath = `${stateFile}.lock`;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let lockFd;
  let inFlight = false;
  let activeTaskId = null;
  let activeAbortController = null;
  let state = {
    version: 1, status: 'STOPPED', stepCount: 0,
    lastTaskId: null, lastAction: 'created',
    history: [],
  };
  lockFd = acquireLock();
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const { checksum, ...body } = saved;
    if (saved.version !== 1 || checksum !== hash(json(body)) ||
        !['RUNNING', 'PAUSED', 'STOPPED'].includes(saved.status) ||
        !Array.isArray(saved.history) || saved.history.length > MAX_HISTORY) {
      throw new Error('engineering controller state schema/checksum invalid');
    }
    state = saved;
    if (state.status === 'RUNNING') {
      state.status = 'PAUSED';
      state.lastAction = 'recovered_interrupted_controller';
      state.history.push({ at: new Date().toISOString(), action: state.lastAction });
      state.history = state.history.slice(-MAX_HISTORY);
      persist();
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      releaseLock();
      throw error;
    }
  }
  function persist() {
    const { checksum, ...body } = state;
    const record = { ...body, checksum: hash(json(body)) };
    const temp = `${stateFile}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fs.openSync(temp, 'wx', 0o600);
      fs.writeFileSync(fd, json(record));
      fs.fsyncSync(fd);
      fs.closeSync(fd); fd = undefined;
      fs.renameSync(temp, stateFile);
      try {
        const dirFd = fs.openSync(directory, 'r');
        try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
      } catch (_) {}
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }
  function event(action, taskId = null) {
    state.lastAction = action;
    if (taskId) state.lastTaskId = taskId;
    state.history.push({ at: new Date().toISOString(), action, taskId });
    state.history = state.history.slice(-MAX_HISTORY);
    persist();
  }
  function acquireLock() {
    const token = crypto.randomBytes(16).toString('hex');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(lockPath, 'wx', 0o600);
        fs.writeFileSync(fd, json({ pid: process.pid, token }));
        fs.fsyncSync(fd);
        return { fd, token };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let existing;
        try { existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')); }
        catch (_) { throw new Error('controller lock is malformed; manual recovery required'); }
        if (!existing || !Number.isSafeInteger(existing.pid) || existing.pid <= 0 ||
            typeof existing.token !== 'string') throw new Error('controller lock is malformed; manual recovery required');
        let alive = true;
        try { process.kill(existing.pid, 0); }
        catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
        if (alive) throw new Error(`engineering controller owned by live process ${existing.pid}`);
        const stat = fs.lstatSync(lockPath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('controller lock is not a regular file');
        fs.unlinkSync(lockPath);
      }
    }
    throw new Error('unable to acquire engineering controller lock');
  }
  function releaseLock() {
    if (!lockFd) return;
    try { fs.closeSync(lockFd.fd); } catch (_) {}
    try {
      const current = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      if (current.token === lockFd.token) fs.unlinkSync(lockPath);
    } catch (_) {}
    lockFd = null;
  }
  function checkpoint(task, stage, execution, changes, errorText = '') {
    const repoState = workspaceManager.fileState(task.taskId);
    const current = ledger.get(task.taskId);
    const persistedAttempt = current.workerAttempt;
    const sessionId = persistedAttempt && typeof persistedAttempt.sessionId === 'string'
      ? persistedAttempt.sessionId
      : execution && execution.sessionId
        ? execution.sessionId
        : null;
    const attemptCount = persistedAttempt && Number.isSafeInteger(persistedAttempt.attemptCount)
      ? persistedAttempt.attemptCount
      : execution && execution.attemptCount
        ? execution.attemptCount
        : (sessionId && task.attemptCount > 0 ? task.attemptCount : null);
    const saved = checkpoints.write({
      taskId: task.taskId,
      stage,
      completedOperations: [],
      changedFiles: changes.map((item) => ({ path: item.path, digest: item.afterDigest })),
      repositoryState: repoState,
      testResults: [],
      pendingOperations: ['verification', 'independent review', 'integration'],
      agentId: execution && execution.agentId ? execution.agentId : task.assignedAgent,
      provider: execution && execution.providerId ? execution.providerId : task.executionProvider,
      model: execution && (execution.model || execution.modelId)
        ? execution.model || `${execution.providerId}/${execution.modelId}`
        : task.workflowState && task.workflowState.modelRoute
          ? `${task.workflowState.modelRoute.selectedProviderId}/${task.workflowState.modelRoute.selectedModelId}` : null,
      executionBinding: task.workflowState && task.workflowState.executionBinding || null,
      attemptCount,
      attemptId: execution && execution.attemptId ? execution.attemptId :
        (attemptCount ? `${task.taskId}:${attemptCount}` : null),
      sessionId,
      termination: execution && execution.termination ? execution.termination : null,
      errors: errorText ? [errorText.slice(0, 2048)] : [],
      nextAction: stage === 'worker_failed' ? 'resume after provider/worker availability and repository verification' : 'continue with the next gated stage',
      resumeInstructions: 'Verify every persisted repository-state digest before resuming. Do not automatically replay pending operations.',
    });
    ledger.attachCheckpoint(task.taskId, `${task.taskId}:${saved.checksum}`);
    return saved;
  }
  if (workerLifecycle) workerLifecycle.recover({ runtimeRestart: true });
  function taskOrder(a, b) {
    const priority = b.priority - a.priority;
    return priority || (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
  }
  function listReadyTasks() {
    const order = ['INTEGRATING', 'APPROVED', 'REVIEW_REQUIRED', 'PAUSED', 'RETRY_WAIT', 'ASSIGNED', 'READY'];
    const tasks = ledger.list();
    const unresolvedTaskIds = new Set(workerLifecycle
      ? workerLifecycle.list()
        .filter((attempt) => ['STARTING', 'RUNNING', 'UNCERTAIN'].includes(attempt.state))
        .map((attempt) => attempt.taskId)
      : []);
    return order.flatMap((status) => tasks
      .filter((task) => task.status === status &&
        !task.workerFence && !unresolvedTaskIds.has(task.taskId))
      .sort(taskOrder));
  }
  function chooseTask() {
    return listReadyTasks()[0] || null;
  }
  function updateStatus(status, action) {
    state.status = status;
    event(action);
    return statusSnapshot();
  }
  function statusSnapshot() {
    const tasks = ledger.list();
    return {
      status: state.status,
      stepCount: state.stepCount,
      lastTaskId: state.lastTaskId,
      lastAction: state.lastAction,
      inFlight, activeTaskId,
      fencedTasks: tasks.filter((task) => task.workerFence).map((task) => ({
        taskId: task.taskId,
        attemptId: task.workerFence.attemptId || `${task.taskId}:${task.workerFence.attemptCount}`,
        reason: task.workerFence.reason,
        lifecycleStatus: task.workerFence.lifecycleStatus || 'UNCERTAIN',
      })),
      tasks: Object.fromEntries(['READY', 'ASSIGNED', 'RUNNING', 'PAUSED', 'RETRY_WAIT', 'VERIFYING', 'REVIEW_REQUIRED', 'APPROVED', 'INTEGRATING', 'COMPLETED', 'FAILED', 'CANCELLED']
        .map((name) => [name, tasks.filter((task) => task.status === name).length])),
      recentHistory: state.history.slice(-16).map((item) => ({ ...item })),
    };
  }
  async function integrateApproved(task) {
    if (task.status === 'INTEGRATING') {
      const prior = integrationManager.get(task.taskId);
      if (prior && prior.state === 'ROLLED_BACK') {
        return ledger.transition(task.taskId, 'FAILED', {
          failureInfo: { code: 'integration.recovered_rollback', message: 'Interrupted integration was rolled back during recovery.' },
        });
      }
    }
    const cp = checkpoints.get(task.taskId);
    if (!cp || !task.reviewResult) throw new Error('approved task lacks checkpoint/review evidence');
    const changes = workspaceManager.changes(task.taskId);
    const verification = task.verificationResult;
    if (!verification || verification.verified !== true) throw new Error('verified evidence is missing');
    if (task.status === 'APPROVED') ledger.transition(task.taskId, 'INTEGRATING');
    const manifest = integrationManager.integrate({
      taskId: task.taskId, workerId: task.assignedAgent,
      allowedFileScope: task.allowedFileScope,
      verification,
      review: {
        reviewerId: task.reviewResult.reviewerId,
        decision: task.reviewResult.decision,
        artifactDigest: task.reviewResult.artifactDigest,
      },
    });
    const completed = ledger.transition(task.taskId, 'COMPLETED', {
      verificationResult: { ...verification, integrationState: manifest.state },
    });
    workspaceManager.release(task.taskId);
    return completed;
  }
  async function reviewTask(task) {
    const reviewWorkspace = workspaceManager.get(task.taskId);
    if (reviewWorkspace && reviewWorkspace.state === 'PAUSED') {
      workspaceManager.resume(task.taskId, true);
    } else if (reviewWorkspace && reviewWorkspace.state !== 'ACTIVE') {
      throw new Error(`review workspace cannot run from state ${reviewWorkspace.state}`);
    }
    const changes = workspaceManager.changes(task.taskId);
    const digest = changeDigest(changes);
    let result;
    try {
      result = await reviewer({
        task: copy(task),
        changes: copy(changes),
        artifactDigest: digest,
        workerId: task.assignedAgent,
      });
    } catch (error) {
      const activeWorkspace = workspaceManager.get(task.taskId);
      if (activeWorkspace && activeWorkspace.state === 'ACTIVE') {
        workspaceManager.pause(task.taskId);
      }
      throw error;
    }
    const afterReview = workspaceManager.changes(task.taskId);
    if (changeDigest(afterReview) !== digest) {
      result = {
        reviewerId: result && result.reviewerId ? result.reviewerId : 'reviewer.invalid',
        decision: 'reject',
        artifactDigest: digest,
        findings: ['reviewer changed the task workspace; review rejected'],
      };
    } else if (result && result.artifactDigest && result.artifactDigest !== digest) {
      result = {
        reviewerId: result.reviewerId || 'reviewer.invalid',
        decision: 'reject',
        artifactDigest: digest,
        findings: ['reviewer response digest did not match the submitted artifact'],
      };
    }
    const recorded = ledger.recordReview(task.taskId, {
      reviewerId: result.reviewerId,
      decision: result.decision,
      artifactDigest: result.artifactDigest || digest,
      findings: result.findings || [],
    });
    const reviewed = ledger.get(task.taskId);
    if (reviewed.status === 'APPROVED') {
      const verification = reviewed.verificationResult;
      if (!verification || !verification.gates || verification.verified !== true) {
        throw new Error('review acceptance cannot replace failed verification');
      }
      return integrateApproved({
        ...reviewed,
        verificationResult: {
          ...verification,
          acceptanceReady: true,
          gates: { ...verification.gates, independentReview: 'passed' },
        },
      });
    }
    const workspace = workspaceManager.get(task.taskId);
    if (workspace && workspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
      workspaceManager.pause(task.taskId);
    }
    if (reviewed.status === 'FAILED' && reviewed.failureInfo &&
        reviewed.failureInfo.code === 'review.rejected' &&
        reviewed.attemptCount < maxAttempts &&
        reviewed.attemptCount <= maxCorrectionIterations) {
      const retry = retryFailedTask(task.taskId, true);
      event('review_correction_retry_queued', task.taskId);
      return { task: retry, review: recorded, loopStatus: 'CORRECTION_READY' };
    }
    return { task: reviewed, review: recorded };
  }
  async function runWorker(task, selection, resumeContext) {
    const taskId = task.taskId;
    if (task.workerFence) {
      throw Object.assign(new Error('task worker uncertainty fence blocks this task'), {
        code: 'worker.task_fenced',
      });
    }
    let current = ledger.get(taskId);
    if (current.workerFence) {
      throw Object.assign(new Error('task worker uncertainty fence blocks this task'), {
        code: 'worker.task_fenced',
      });
    }
    if (current.status === 'RETRY_WAIT') {
      current = ledger.transition(taskId, current.assignedAgent ? 'ASSIGNED' : 'READY');
    }
    if (current.status === 'READY') {
      current = ledger.transition(taskId, 'ASSIGNED', {
        assignedAgent: selection.agentId || workerAdapter.id || 'external-worker',
        ...(current.executionProvider ? { executionProvider: current.executionProvider } : {}),
      });
    } else if (current.status === 'PAUSED' && !current.workerFence) {
      current = ledger.transition(taskId, 'ASSIGNED');
    } else if (current.status === 'RETRY_WAIT') {
      current = ledger.transition(taskId, 'ASSIGNED');
    }
    if (current.status === 'ASSIGNED') {
      const selectedAgent = selection.agentId || current.assignedAgent;
      const selectedProvider = selection.providerId || String(selection.model || '').split('/')[0];
      if (current.assignedAgent && selectedAgent !== current.assignedAgent) {
        throw new Error('selected worker does not match task assignment');
      }
      if (current.executionProvider && selectedProvider && selectedProvider !== current.executionProvider) {
        throw new Error('selected provider does not match task assignment');
      }
      if (validateTaskAdmission) {
        const admission = validateTaskAdmission(copy(current));
        if (admission === false || (admission && admission.valid === false)) {
          throw Object.assign(new Error('task admission validation rejected execution'), {
            code: 'engineering.task_admission_rejected',
            admissionCode: admission && admission.code || null,
            reason: admission && admission.reason || 'task_admission_rejected',
          });
        }
      }
      current = ledger.transition(taskId, 'RUNNING');
    }
    if (current.status !== 'RUNNING') throw new Error(`task cannot execute from ${current.status}`);
    let workspace = workspaceManager.get(taskId);
    if (!workspace) {
      workspaceManager.create(
        taskId, current.allowedFileScope,
        current.assignedAgent || selection.agentId || workerAdapter.id || 'external-worker',
      );
    } else if (workspace.state === 'PAUSED') {
      workspaceManager.resume(taskId, true);
    } else if (workspace.state !== 'ACTIVE') {
      throw new Error(`task workspace cannot run from state ${workspace.state}`);
    }
    const teamEvidence = (current.featureEvidence || []).find((item) =>
      item && item.type === 'domain4.team-assignment' && item.version === 1);
    const teamPlan = teamEvidence && teamEvidence.teamPlan ? copy(teamEvidence.teamPlan) : null;
    let plan = current.workflowState && current.workflowState.plan;
    const correctionPlanning = resumeContext &&
      ['bounded_review_correction', 'bounded_corrective_iteration'].includes(resumeContext.mode);
    if (!plan || correctionPlanning) {
      const proposed = typeof planTask === 'function'
        ? await planTask({
          task: copy(current),
          ...(teamPlan ? { teamPlan: copy(teamPlan), teamAssignments: copy(teamPlan.assignments) } : {}),
          model: selection.model,
          providerId: selection.providerId,
           agentId: selection.agentId || current.assignedAgent,
           workspacePath: workspaceManager.workspacePath(taskId),
           workspaceFiles: workspaceManager.fileState(taskId),
          workspaceChanges: workspaceManager.changes(taskId),
          checkpoint: checkpoints.get(taskId),
          resumeContext: copy(resumeContext),
          priorPlan: plan ? copy(plan) : null,
          previousWorkerResult: current.workflowState && current.workflowState.workerResult
            ? copy(current.workflowState.workerResult) : null,
          previousReview: current.reviewResult ? copy(current.reviewResult)
            : current.failureInfo && current.failureInfo.code === 'review.rejected'
              ? copy(current.failureInfo) : null,
        })
        : {
          tasks: [{
            taskId: `${taskId}:implementation`,
            title: current.title,
            description: current.description,
            allowedFileScope: current.allowedFileScope,
            acceptanceCriteria: current.acceptanceCriteria,
            dependencies: [],
            requiredTests: current.requiredTests || [],
          }],
          risks: [],
        };
      plan = validateBoundedPlan(proposed, current, selection.agentId || current.assignedAgent);
      ledger.writeWorkflowState(taskId, { plan });
    }
    const sessionId = `ses_eng-${hash(taskId).slice(0, 24)}-${current.attemptCount}-p${crypto.randomInt(200000000, 999999999)}`;
    ledger.beginWorkerAttempt(taskId, {
      attemptCount: current.attemptCount,
      agentId: selection.agentId || current.assignedAgent || workerAdapter.id || 'external-worker',
      providerId: selection.providerId || current.executionProvider || String(selection.model || '').split('/')[0],
      modelId: selection.modelId || selection.model,
      sessionId,
    });
    const lifecycleAttempt = workerLifecycle && workerLifecycle.begin({
      taskId,
      attemptCount: current.attemptCount,
      sessionId,
      agentId: selection.agentId || current.assignedAgent || workerAdapter.id || 'external-worker',
      providerId: selection.providerId || current.executionProvider || String(selection.model || '').split('/')[0],
      modelId: selection.modelId || selection.model,
    });
    checkpoint(current, 'worker_started', {
      ...selection, attemptCount: current.attemptCount,
      attemptId: `${taskId}:${current.attemptCount}`, sessionId,
    }, workspaceManager.changes(taskId));
    if (workerLifecycle && lifecycleAttempt) {
      workerLifecycle.recordCheckpoint(lifecycleAttempt.attemptId, checkpoints.get(taskId));
    }
    const workerContext = {
      ...(resumeContext || {}),
      plan,
      ...(teamPlan ? {
        teamPlan: copy(teamPlan),
        teamAssignments: copy(teamPlan.assignments),
        teamExecutionMode: 'assigned_worker_lead',
      } : {}),
      instruction: resumeContext && resumeContext.instruction ||
        'Analyze the authorized task and scoped workspace, follow the bounded plan in dependency order, and implement all plan items within the existing task scope. Do not add tasks, paths, tests, permissions, or external effects.',
    };
    let lifecycleFailure = null;
    let heartbeatTimer = null;
    if (workerLifecycle && lifecycleAttempt) {
      heartbeatTimer = setInterval(() => {
        try {
          const latest = workerLifecycle.latest(taskId);
          if (latest && Date.now() - Date.parse(latest.heartbeatAt) > workerStaleAfterMs) {
            workerLifecycle.markUncertain(lifecycleAttempt.attemptId, 'heartbeat_stale');
            lifecycleFailure = Object.assign(new Error('worker heartbeat became stale'), {
              code: 'worker.lifecycle_stale',
            });
            if (activeAbortController) activeAbortController.abort();
            return;
          }
          workerLifecycle.heartbeat(lifecycleAttempt.attemptId);
        }
        catch (error) {
          lifecycleFailure = error;
          if (activeAbortController) activeAbortController.abort();
        }
      }, workerHeartbeatMs);
      if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
    }
    let result;
    try {
      result = await workerAdapter.run({
      taskId, task: current, model: selection.model,
      modelId: selection.modelId,
      providerId: selection.providerId,
      ...(selection.routing ? { routing: selection.routing } : {}),
      sessionId,
      attemptId: `${taskId}:${current.attemptCount}`,
      attemptCount: current.attemptCount,
      onAttemptStart(evidence) {
        const launchedSessionId = evidence && evidence.sessionId || sessionId;
        ledger.recordWorkerSession(taskId, {
          phase: 'started', attemptCount: current.attemptCount,
          sessionId: launchedSessionId,
          agentId: evidence && evidence.agentId || selection.agentId || current.assignedAgent || workerAdapter.id || 'external-worker',
           providerId: evidence && evidence.providerId || selection.providerId || current.executionProvider || String(selection.model || '').split('/')[0],
           modelId: evidence && evidence.modelId || selection.modelId || selection.model,
           accountRef: evidence && evidence.accountRef,
           serviceProfileId: evidence && evidence.serviceProfileId,
         });
         if (workerLifecycle && lifecycleAttempt) workerLifecycle.attachProcess(lifecycleAttempt.attemptId, {
           sessionId: launchedSessionId,
           providerId: evidence && evidence.providerId || selection.providerId,
           modelId: evidence && evidence.modelId || selection.modelId || selection.model,
           accountRef: evidence && evidence.accountRef,
           serviceProfileId: evidence && evidence.serviceProfileId,
         });
      },
      onProcessStart(evidence) {
        if (workerLifecycle && lifecycleAttempt) workerLifecycle.attachProcess(lifecycleAttempt.attemptId, {
          sessionId: evidence && evidence.sessionId || sessionId,
          processId: evidence && evidence.processId,
          processStartIdentity: evidence && Number.isSafeInteger(evidence.processId)
            ? processStartIdentity(evidence.processId) : null,
          providerId: evidence && evidence.providerId || selection.providerId,
          modelId: evidence && evidence.modelId || selection.modelId || selection.model,
        });
      },
      onAttemptTerminal(evidence) {
        ledger.recordWorkerSession(taskId, {
          phase: 'terminal', attemptCount: current.attemptCount,
          sessionId: evidence && evidence.sessionId,
          providerId: evidence && evidence.providerId || selection.providerId,
          modelId: evidence && evidence.modelId || selection.modelId || selection.model,
          childCloseObserved: evidence && evidence.childCloseObserved,
          terminalObserved: evidence && evidence.terminalObserved,
          terminalOutcome: evidence && evidence.terminalOutcome,
        });
      },
      resumeContext: JSON.stringify(workerContext),
      signal: activeAbortController ? activeAbortController.signal : undefined,
      });
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }
    if (lifecycleFailure) throw Object.assign(new Error('worker lifecycle heartbeat failed'), {
      code: lifecycleFailure.code || 'worker.lifecycle_persistence_failed',
    });
    if (!result || result.status !== 'SUCCEEDED') throw Object.assign(new Error('worker did not report success'), { code: 'worker.invalid_result' });
    if (!isAttemptSession(taskId, current.attemptCount, result.sessionId) ||
        result.terminationConfirmed !== true || result.childCloseObserved !== true ||
        result.terminalObserved !== true || result.terminalOutcome !== 'succeeded') {
      throw Object.assign(new Error('worker result lacks child-close and exact-session terminal evidence'), {
        code: 'worker.cancellation_unconfirmed',
        details: {
          sessionId: typeof result.sessionId === 'string' ? result.sessionId : sessionId,
          childCloseObserved: Boolean(result.childCloseObserved),
          terminalObserved: Boolean(result.terminalObserved),
          terminationConfirmed: Boolean(result.terminationConfirmed),
        },
      });
    }
    if (result.routing) {
      ledger.writeWorkflowState(taskId, {
        modelRoute: result.routing,
        executionBinding: result.routing.executionBinding || null,
      });
    }
    const changes = workspaceManager.changes(taskId);
    ledger.writeWorkflowState(taskId, {
      workerResult: {
        attemptCount: current.attemptCount,
        sessionId: result.sessionId,
        providerId: result.providerId || selection.providerId ||
          String(selection.model || '').split('/')[0],
        modelId: result.modelId || selection.modelId || selection.model,
        changedFiles: changes.map((change) => ({
          path: change.path,
          kind: change.kind,
          beforeDigest: change.beforeDigest || null,
          afterDigest: change.afterDigest || null,
        })).slice(0, 128),
        report: safeWorkerReport(result.stdout),
      },
    });
    if (workerLifecycle && lifecycleAttempt) workerLifecycle.finish(lifecycleAttempt.attemptId, 'succeeded', {
      terminationConfirmed: true, childCloseObserved: true,
      terminalObserved: true, terminalOutcome: 'succeeded',
      changedFiles: changes.map((change) => change.path),
      artifactDigest: changeDigest(changes),
    });
    checkpoint(ledger.get(taskId), 'worker_completed', { ...selection,
      providerId: result.providerId || selection.providerId,
      modelId: result.modelId || selection.modelId,
      model: result.model || selection.model,
      routing: result.routing || selection.routing,
      attemptCount: current.attemptCount, attemptId: `${taskId}:${current.attemptCount}`,
      sessionId: result.sessionId,
      termination: { childCloseObserved: true, terminalObserved: true, backendCancellationConfirmed: false } }, changes);
    const verification = verificationPipeline.verify(taskId, current);
    ledger.transition(taskId, 'VERIFYING', {
      verificationResult: verification,
      failureInfo: verification.verified === true ? null : undefined,
    });
    if (verification.verified !== true) {
        const canCorrect = current.attemptCount < maxAttempts &&
          current.attemptCount <= maxCorrectionIterations;
        const failureInfo = {
          code: verification.failureCode || 'verification.incomplete',
          message: String(verification.limitation || verification.failureCode ||
            'Verification gates did not pass.').slice(0, 2048),
        };
        const failed = ledger.transition(taskId, canCorrect ? 'RETRY_WAIT' : 'FAILED', {
          failureInfo,
          verificationResult: verification,
        });
        if (!canCorrect) {
          const activeWorkspace = workspaceManager.get(taskId);
          if (activeWorkspace && activeWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
            workspaceManager.pause(taskId);
          }
          return failed;
        }
        return { ...failed, loopStatus: 'CORRECTION_READY' };
    }
    ledger.transition(taskId, 'REVIEW_REQUIRED', { verificationResult: verification });
    return reviewTask(ledger.get(taskId));
  }

  // A controller process can die while OpenCode continues its server-side
  // session. There is no safe in-process handle after restart, so do not retry
  // a persisted RUNNING task automatically. An operator must inspect and
  // explicitly recover it after confirming the exact session is terminal.
  for (const interrupted of ledger.list().filter((task) => task.status === 'RUNNING')) {
    const prior = checkpoints.get(interrupted.taskId);
    const changes = workspaceManager.changes(interrupted.taskId);
    checkpoint(interrupted, 'worker_cancel_unconfirmed', {
      agentId: interrupted.assignedAgent,
      providerId: interrupted.executionProvider,
      sessionId: prior && prior.sessionId,
    }, changes, JSON.stringify({
      code: 'worker.cancellation_unconfirmed',
      message: 'Controller restarted while worker execution was active; session termination was not verified.',
      priorCheckpointStage: prior && prior.stage,
    }));
      ledger.transition(interrupted.taskId, 'PAUSED', {
        failureInfo: {
          code: 'worker.cancellation_unconfirmed',
          message: 'Worker session may still be active after controller restart; automatic retry is blocked.',
        },
        workerFence: interrupted.workerFence || {
          reason: 'controller_restart_worker_uncertain',
          attemptCount: interrupted.attemptCount,
          sessionId: interrupted.workerAttempt && interrupted.workerAttempt.sessionId ||
            prior && prior.sessionId || null,
          childCloseObserved: false,
          terminalObserved: false,
        },
      });
    const workspace = workspaceManager.get(interrupted.taskId);
    if (workspace && workspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
      workspaceManager.pause(interrupted.taskId);
    }
    event('worker_recovery_blocked', interrupted.taskId);
  }

  function retryFailedTask(taskId, internal = false) {
    if (inFlight && !internal) throw new Error('cannot retry a failed task during an in-flight controller step');
    const task = ledger.get(taskId);
    if (!task || task.status !== 'FAILED') {
      throw new Error('only a failed task can be considered for bounded verification retry');
    }
    if (task.workerFence) {
      throw Object.assign(new Error('worker uncertainty fence blocks retry'), {
        code: 'worker.task_fenced',
      });
    }
    const reviewRetry = task.failureInfo && task.failureInfo.code === 'review.rejected' &&
      task.reviewResult && task.reviewResult.decision === 'reject';
    const verificationRetry = task.failureInfo &&
      ['verification.no_artifacts', 'verification.incomplete',
        'verification.approved_suite_failed'].includes(task.failureInfo.code);
    if (!reviewRetry && !verificationRetry) {
      throw new Error('task failure is not an eligible bounded review or verification retry');
    }
    if (task.attemptCount >= maxAttempts) {
      throw Object.assign(new Error('task reached its configured worker-attempt limit'), {
        code: 'execution.attempt_limit',
      });
    }
    const lastSession = task.workerAttempt && Array.isArray(task.workerAttempt.sessions)
      ? task.workerAttempt.sessions.at(-1) : null;
    if (!lastSession || lastSession.childCloseObserved !== true ||
        lastSession.terminalObserved !== true || lastSession.terminalOutcome !== 'succeeded') {
      throw Object.assign(new Error('exact worker terminal success is required before verification retry'), {
        code: 'worker.cancellation_unconfirmed',
      });
    }
    const lifecycle = workerLifecycle && workerLifecycle.latest(taskId);
    if (lifecycle && ['STARTING', 'RUNNING', 'UNCERTAIN'].includes(lifecycle.state)) {
      throw Object.assign(new Error('worker lifecycle is unresolved; retry is fenced'), {
        code: 'worker.task_fenced',
      });
    }
    const workspace = workspaceManager.get(taskId);
    if (workspace && workspace.state === 'ACTIVE') workspaceManager.pause(taskId);
    if (reviewRetry) {
      ledger.clearRejectedReviewForRetry(taskId, task.reviewResult.artifactDigest);
    }
    const retried = ledger.transition(taskId, 'READY', {
      ...(verificationRetry ? { failureInfo: null } : {}),
      ...(verificationRetry ? { verificationResult: null } : {}),
    });
    event(reviewRetry ? 'review_correction_retry_queued' : 'verification_retry_queued', taskId);
    return retried;
  }

  return Object.freeze({
    start() {
      if (state.status === 'RUNNING') throw new Error('engineering controller already running');
      if (!lockFd) lockFd = acquireLock();
      return updateStatus('RUNNING', 'started');
    },
    pause(reason = 'operator pause') {
      if (state.status !== 'RUNNING') return statusSnapshot();
      if (inFlight) throw new Error('cannot pause during an in-flight task step; interrupt the worker to checkpoint recovery');
      state.lastAction = String(reason).slice(0, 256);
      return updateStatus('PAUSED', 'paused');
    },
    resume() {
      if (state.status !== 'PAUSED') throw new Error('engineering controller is not paused');
      if (!lockFd) lockFd = acquireLock();
      return updateStatus('RUNNING', 'resumed');
    },
    stop() {
      if (inFlight) throw new Error('cannot stop controller while a task step is in flight; pause first');
      const result = updateStatus('STOPPED', 'stopped');
      releaseLock();
      return result;
    },
    addTask(task) { return ledger.add(task); },
    retryFailedTask,
    listTasks() { return ledger.list(); },
    getTask(taskId) { return ledger.get(taskId); },
    getTaskResult(taskId) {
      const task = ledger.get(taskId);
      if (!task) return null;
      const workspace = workspaceManager.get(taskId);
      let changedFiles = task.workflowState && task.workflowState.changedFiles || [];
      const manifest = integrationManager.get(taskId);
      if (manifest && Array.isArray(manifest.files)) {
        changedFiles = manifest.files.map((file) => ({
          path: file.path,
          kind: file.kind,
          beforeDigest: file.beforeDigest,
          afterDigest: file.afterDigest,
        }));
      }
      if (workspace && ['ACTIVE', 'PAUSED'].includes(workspace.state)) {
        try {
          changedFiles = workspaceManager.changes(taskId).map((change) => ({
            path: change.path,
            kind: change.kind,
            beforeDigest: change.beforeDigest,
            afterDigest: change.afterDigest,
          }));
        } catch (_) {}
      }
      return {
        taskId,
        status: task.status,
        changedFiles: changedFiles.map((change) => ({ ...change })),
        verification: task.verificationResult || null,
        unresolvedIssues: task.failureInfo ? [task.failureInfo] : [],
        attemptCount: task.attemptCount,
        executionHistory: task.history.map((entry) => ({ ...entry })),
        checkpoint: checkpoints.get(taskId),
      };
    },
    assignTask(taskId, assignment) {
      if (!assignment || typeof assignment !== 'object' || Array.isArray(assignment) ||
          typeof assignment.agentId !== 'string' || typeof assignment.providerId !== 'string') {
        throw new TypeError('assignment requires agentId and providerId');
      }
      if (!assignableAgentIds.includes(assignment.agentId)) throw new Error('agent is not configured for this controller');
      if (!assignableProviderIds.includes(assignment.providerId)) throw new Error('provider is not configured for this controller');
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      if (task.status !== 'READY') throw new Error(`task cannot be assigned from ${task.status}`);
      return ledger.transition(taskId, 'ASSIGNED', {
        assignedAgent: assignment.agentId,
        executionProvider: assignment.providerId,
      });
    },
    cancelTask(taskId) {
      if (inFlight && activeTaskId === taskId) {
        if (activeAbortController) activeAbortController.abort();
        return { status: 'CANCELLING', task: ledger.get(taskId) };
      }
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      const cancelled = ledger.transition(taskId, 'CANCELLED');
      const workspace = workspaceManager.get(taskId);
      if (workspace && workspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
        workspaceManager.pause(taskId);
      }
      return cancelled;
    },
    getCheckpoint(taskId) { return checkpoints.get(taskId); },
    workerLifecycleStatus(taskId) {
      if (!workerLifecycle) return [];
      return workerLifecycle.list()
        .filter((attempt) => taskId === undefined || attempt.taskId === taskId);
    },
    async reconcileWorkerAttempt(taskId, attemptId) {
      if (!workerLifecycle || typeof workerAdapter.inspectSession !== 'function') {
        return { status: 'UNRESOLVED', reason: 'lifecycle_reconciliation_unavailable' };
      }
      const task = ledger.get(taskId);
      if (!task) throw new Error(`unknown task: ${taskId}`);
      if (!task.workerFence) {
        throw Object.assign(new Error('worker lifecycle reconciliation requires a task fence'), {
          code: 'worker.task_not_fenced',
        });
      }
      const attempt = workerLifecycle.list().find((item) =>
        item.attemptId === attemptId && item.taskId === taskId);
      if (!attempt) {
        const sessionId = task.workerFence.sessionId ||
          task.workerAttempt && task.workerAttempt.sessionId;
        if (typeof sessionId !== 'string' || !sessionId ||
            typeof workerAdapter.inspectSession !== 'function') {
          return { status: 'UNRESOLVED', reason: 'legacy_attempt_session_inspection_unavailable', attemptId };
        }
        const binding = task.workflowState && task.workflowState.executionBinding || null;
        const session = await workerAdapter.inspectSession(sessionId, {
          task,
          executionBinding: binding,
        });
        if (!session || session.sessionId !== sessionId) {
          return { status: 'UNRESOLVED', reason: 'legacy_attempt_session_identity_mismatch', attemptId };
        }
        if (session.state === 'active') {
          return { status: 'ACTIVE', reason: 'legacy_worker_session_still_active', attemptId, sessionId };
        }
        if (session.state === 'terminal') {
          return {
            status: 'UNRESOLVED',
            reason: 'legacy_terminal_evidence_lacks_process_identity',
            attemptId,
            sessionId,
            outcome: session.outcome || null,
          };
        }
        return {
          status: 'UNRESOLVED',
          reason: session.reason || 'legacy_worker_session_state_unknown',
          attemptId,
          sessionId,
        };
      }
      if (attempt.state !== 'UNCERTAIN') {
        return { status: attempt.state, attemptId: attempt.attemptId };
      }
      if (!Number.isSafeInteger(attempt.processId) || !attempt.processStartIdentity) {
        return { status: 'UNRESOLVED', reason: 'launch_process_identity_missing', attemptId };
      }
      const currentIdentity = processStartIdentity(attempt.processId);
      if (currentIdentity === attempt.processStartIdentity) {
        return { status: 'UNRESOLVED', reason: 'worker_process_still_present', attemptId };
      }
      if (currentIdentity !== null) {
        const recordedBoot = attempt.processStartIdentity.split(':')[0];
        const currentBoot = currentIdentity.split(':')[0];
        if (!recordedBoot || recordedBoot !== currentBoot) {
          return { status: 'UNRESOLVED', reason: 'process_boot_identity_changed', attemptId };
        }
      } else {
        try {
          fs.statSync(`/proc/${attempt.processId}`);
          return { status: 'UNRESOLVED', reason: 'process_identity_unreadable', attemptId };
        } catch (error) {
          if (error.code !== 'ENOENT') {
            return { status: 'UNRESOLVED', reason: 'process_state_unavailable', attemptId };
          }
        }
      }
      const session = await workerAdapter.inspectSession(attempt.sessionId, {
        task,
        executionBinding: attempt.accountRef && attempt.serviceProfileId ? {
          providerId: attempt.providerId,
          modelId: attempt.modelId,
          accountRef: attempt.accountRef,
          serviceProfileId: attempt.serviceProfileId,
        } : null,
      });
      if (!session || session.state !== 'terminal' || session.sessionId !== attempt.sessionId ||
          !['succeeded', 'failed', 'interrupted'].includes(session.outcome)) {
        return {
          status: 'UNRESOLVED',
          reason: session && session.reason || 'exact_session_terminal_evidence_unavailable',
          attemptId,
        };
      }
      const reconciled = workerLifecycle.reconcileTerminal(attemptId, {
        processId: attempt.processId,
        processStartIdentity: attempt.processStartIdentity,
        processState: 'exited',
        sessionId: session.sessionId,
        sessionState: 'terminal',
        terminalOutcome: session.outcome,
        observedAt: session.observedAt,
      });
      event('worker_lifecycle_reconciled', taskId);
      return { status: reconciled.state, attemptId, outcome: reconciled.outcome };
    },
    providerStatus() {
      return providerRouter && typeof providerRouter.status === 'function' ? providerRouter.status() : [];
    },
    workerStatus() {
      const unresolvedAttempts = workerLifecycle
        ? workerLifecycle.list().filter((attempt) =>
          ['STARTING', 'RUNNING', 'UNCERTAIN'].includes(attempt.state)).map((attempt) => ({
          taskId: attempt.taskId,
          attemptId: attempt.attemptId,
          state: attempt.state,
          sessionId: attempt.sessionId,
        })) : [];
      const staleAttempts = workerLifecycle
        ? workerLifecycle.stale(workerStaleAfterMs).map((attempt) => ({
          taskId: attempt.taskId, attemptId: attempt.attemptId,
          sessionId: attempt.sessionId, heartbeatAt: attempt.heartbeatAt,
        })) : [];
      return {
        configuredAgents: assignableAgentIds.slice(),
        inFlight, activeTaskId, controllerStatus: state.status,
        unresolvedAttempts,
        staleAttempts,
      };
    },
    executionHistory(taskId) {
      if (taskId !== undefined) {
        const task = ledger.get(taskId);
        return task ? task.history : null;
      }
      return state.history.map((entry) => ({ ...entry }));
    },
    async step(expectedTaskId = null) {
      if (state.status !== 'RUNNING') throw new Error('engineering controller is not running');
      if (inFlight) throw new Error('controller step already in flight');
      inFlight = true;
      activeAbortController = new AbortController();
      try {
        const task = chooseTask();
        if (expectedTaskId !== null && (typeof expectedTaskId !== 'string' || !expectedTaskId.trim())) {
          throw new TypeError('expectedTaskId must be a non-empty string');
        }
        if (expectedTaskId !== null && (!task || task.taskId !== expectedTaskId)) {
          return {
            status: 'TASK_SELECTION_MISMATCH',
            expectedTaskId,
            actualTaskId: task ? task.taskId : null,
            controller: statusSnapshot(),
          };
        }
        if (!task) {
          const unresolvedAttempt = workerLifecycle && workerLifecycle.list()
            .find((attempt) => ['STARTING', 'RUNNING', 'UNCERTAIN'].includes(attempt.state));
          const durableFence = ledger.list().find((entry) => entry.workerFence);
          if (durableFence || unresolvedAttempt) {
            const taskId = durableFence ? durableFence.taskId : unresolvedAttempt.taskId;
            event('worker_task_fences_active', taskId);
            return {
              status: 'WORKER_FENCED',
              taskId,
              attemptId: durableFence
                ? durableFence.workerFence.attemptId ||
                  `${durableFence.taskId}:${durableFence.workerFence.attemptCount}`
                : unresolvedAttempt.attemptId,
              reason: durableFence
                ? durableFence.workerFence.reason
                : unresolvedAttempt.uncertaintyReason ||
                  `worker_lifecycle_${unresolvedAttempt.state.toLowerCase()}`,
              controller: statusSnapshot(),
            };
          }
          state.stepCount += 1;
          event('idle');
          return { status: 'IDLE', controller: statusSnapshot() };
        }
        state.stepCount += 1;
        state.lastTaskId = task.taskId;
        activeTaskId = task.taskId;
        event('task_selected', task.taskId);
        if (['PAUSED', 'RETRY_WAIT'].includes(task.status) && task.attemptCount >= maxAttempts) {
          const exhausted = ledger.transition(task.taskId, 'FAILED', {
            failureInfo: {
              code: 'execution.attempt_limit',
              message: `Task reached the configured limit of ${maxAttempts} worker attempts.`,
            },
          });
          event('attempt_limit_reached', task.taskId);
          return { status: 'FAILED', task: exhausted, controller: statusSnapshot() };
        }
        if (task.status === 'INTEGRATING' || task.status === 'APPROVED') {
          const integrated = await integrateApproved(task);
          event('task_integration_finished', task.taskId);
          return { status: integrated.status, task: integrated, controller: statusSnapshot() };
        }
        if (task.status === 'REVIEW_REQUIRED') {
          const reviewed = await reviewTask(task);
          event('task_review_finished', task.taskId);
          return {
            status: reviewed.loopStatus || reviewed.status || reviewed.task.status,
            task: reviewed, controller: statusSnapshot(),
          };
        }
        let resumeContext = null;
        if (task.status === 'READY' && task.failureInfo &&
            task.failureInfo.code === 'review.rejected') {
          resumeContext = {
            mode: 'bounded_review_correction',
            previousFailure: task.failureInfo,
            previousReview: task.reviewResult || null,
            iteration: task.attemptCount + 1,
            maximumAttempts: maxAttempts,
            instruction: 'Correct every independent-review finding using only the existing authorized scope, then re-run the approved verification suite. Do not broaden scope or weaken any check.',
          };
        } else if (task.status === 'PAUSED') {
          resumeContext = checkpoints.resume(task.taskId,
            (checkpointRecord) => verifyRepositoryState(task.taskId, checkpointRecord));
        } else if (task.status === 'RETRY_WAIT' && task.failureInfo) {
          const checkpointRecord = checkpoints.get(task.taskId);
          if (!checkpointRecord || !verifyRepositoryState(task.taskId, checkpointRecord)) {
            const fenced = ledger.transition(task.taskId, 'FAILED', {
              failureInfo: {
                code: 'correction.repository_state_mismatch',
                message: 'Workspace state changed since the last verified checkpoint; corrective execution is blocked.',
              },
            });
            event('correction_state_mismatch', task.taskId);
            return { status: 'FAILED', task: fenced, controller: statusSnapshot() };
          }
          resumeContext = {
            mode: 'bounded_corrective_iteration',
            previousFailure: task.failureInfo,
            previousVerification: task.verificationResult
              ? {
                status: task.verificationResult.status || null,
                failureCode: task.verificationResult.failureCode || null,
                limitation: task.verificationResult.limitation || null,
                gates: task.verificationResult.gates || {},
                changedFiles: (task.verificationResult.changedFiles || []).slice(0, 32).map((change) => ({
                  path: change.path,
                  kind: change.kind,
                  failureCode: change.failureCode || null,
                })),
              } : null,
            iteration: task.attemptCount + 1,
            maximumAttempts: maxAttempts,
            maximumCorrections: maxCorrectionIterations,
            instruction: 'Inspect the current scoped workspace and verification failures. Make only corrective changes within the existing allowedFileScope. Do not alter task scope, prohibited operations, or required verification.',
          };
        }
        let selection;
        try { selection = await selectExecution(copy(task)); }
        catch (_) { selection = null; }
        if (!selection || typeof selection.model !== 'string') {
          if (task.status === 'READY' || task.status === 'ASSIGNED') ledger.transition(task.taskId, 'RETRY_WAIT', {
            failureInfo: { code: 'provider.unavailable', message: 'No capable provider is currently available.' },
          });
          event('provider_retry_wait', task.taskId);
          return { status: 'RETRY_WAIT', task: ledger.get(task.taskId), controller: statusSnapshot() };
        }
        try {
          const result = await runWorker(task, selection, resumeContext);
          event('task_step_finished', task.taskId);
          return {
            status: result.loopStatus || result.status || result.task && result.task.status,
            task: result,
            controller: statusSnapshot(),
          };
        } catch (error) {
          const current = ledger.get(task.taskId);
          let lifecyclePersistenceFailed = false;
          if (workerLifecycle) {
            let attempt;
            try { attempt = workerLifecycle.latest(task.taskId); }
            catch (_) { lifecyclePersistenceFailed = true; }
            if (attempt && ['STARTING', 'RUNNING'].includes(attempt.state)) {
              try {
                const details = error && error.details || {};
                if (error && error.code === 'worker.start_failed') {
                  workerLifecycle.finish(attempt.attemptId, 'failed', { launchFailed: true });
                } else if (confirmedTermination(error) &&
                    details.childCloseObserved === true && details.terminalObserved === true &&
                    details.sessionId === attempt.sessionId &&
                    ['succeeded', 'failed', 'interrupted'].includes(details.terminalOutcome)) {
                  workerLifecycle.finish(attempt.attemptId, details.terminalOutcome, {
                    terminationConfirmed: true, childCloseObserved: true,
                    terminalObserved: true, terminalOutcome: details.terminalOutcome,
                    changedFiles: Array.isArray(details.changedFiles)
                      ? details.changedFiles.map((change) => typeof change === 'string' ? change : change.path)
                      : [],
                  });
                } else {
                  workerLifecycle.markUncertain(attempt.attemptId, error && error.code || 'worker_outcome_unknown', {
                    childCloseObserved: details.childCloseObserved,
                    terminalObserved: details.terminalObserved,
                    terminalOutcome: details.terminalOutcome,
                  });
                }
              } catch (_) { lifecyclePersistenceFailed = true; }
            }
          }
          if (error && error.code === 'engineering.task_admission_rejected' && current.status === 'ASSIGNED') {
            const rejected = ledger.transition(task.taskId, 'FAILED', {
              failureInfo: {
                code: error.code,
                ...(typeof error.admissionCode === 'string' ? { admissionCode: error.admissionCode } : {}),
                reason: error.reason || 'task_admission_rejected',
                message: String(error.message || 'task admission validation rejected execution').slice(0, 2048),
              },
            });
            event('task_admission_rejected', task.taskId);
            return { status: 'FAILED', task: rejected, controller: statusSnapshot() };
          }
          if (!lifecyclePersistenceFailed && error && error.code === 'worker.cancelled' && current.status === 'RUNNING' &&
              confirmedTermination(error)) {
            const changes = workspaceManager.changes(task.taskId);
            checkpoint(current, 'worker_cancelled', {
              ...selection,
              sessionId: error.details && error.details.sessionId,
              termination: {
                childCloseObserved: Boolean(error.details && error.details.cancellation &&
                  error.details.cancellation.childCloseObserved),
                terminalObserved: Boolean(error.details && error.details.cancellation &&
                  error.details.cancellation.terminalObserved),
                backendCancellationConfirmed: Boolean(error.details &&
                  error.details.backendCancellationConfirmed === true),
              },
            }, changes, 'worker cancellation was confirmed; checkpoint saved for guarded resume');
            ledger.transition(task.taskId, 'PAUSED', {
              failureInfo: { code: 'worker.cancelled', message: 'Worker was cancelled after terminal state confirmation.' },
            });
            const cancelledWorkspace = workspaceManager.get(task.taskId);
            if (cancelledWorkspace && cancelledWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
            event('worker_cancelled', task.taskId);
            return { status: 'PAUSED_RECOVERY_REQUIRED', task: ledger.get(task.taskId), controller: statusSnapshot() };
          }
          if (error && error.code === 'worker.start_failed' && current.status === 'RUNNING') {
            const changes = workspaceManager.changes(task.taskId);
            checkpoint(current, 'worker_start_failed', selection, changes,
              'Worker process was not launched; task remains retryable without a worker uncertainty fence.');
            ledger.transition(task.taskId, 'RETRY_WAIT', {
              failureInfo: {
                code: 'provider.unavailable',
                message: String(error.message || 'worker service is unavailable').slice(0, 1024),
              },
            });
            const failedStartWorkspace = workspaceManager.get(task.taskId);
            if (failedStartWorkspace && failedStartWorkspace.state === 'ACTIVE' &&
                typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
            event('worker_start_retry_wait', task.taskId);
            return { status: 'RETRY_WAIT', task: ledger.get(task.taskId), controller: statusSnapshot() };
          }
          if (error && error.code === 'worker.process_interrupted') {
            const changes = workspaceManager.changes(task.taskId);
            checkpoint(current, 'worker_cancel_unconfirmed', {
              ...selection,
              sessionId: error.details && error.details.sessionId,
              termination: { childCloseObserved: false, terminalObserved: false, backendCancellationConfirmed: false },
            }, changes, 'worker process interruption did not prove child and exact-session termination');
            if (current.status === 'RUNNING') ledger.transition(task.taskId, 'FAILED', {
              workerFence: {
                reason: 'worker_process_interrupted',
                attemptCount: current.attemptCount,
                sessionId: error.details && error.details.sessionId || null,
                childCloseObserved: false,
                terminalObserved: false,
              },
              failureInfo: { code: 'worker.process_interrupted', message: 'Worker interruption is uncertain; automatic retry is fenced.' },
            });
            const activeWorkspace = workspaceManager.get(task.taskId);
            if (activeWorkspace && activeWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
            event('worker_interrupted', task.taskId);
            return { status: 'FAILED_FENCED', task: ledger.get(task.taskId), controller: statusSnapshot() };
          }
          if (current.status === 'RUNNING' && !current.workerAttempt) {
            ledger.transition(task.taskId, 'FAILED', {
              failureInfo: {
                code: error.code || 'engineering.plan_failed',
                message: String(error.message || 'bounded engineering plan could not be generated').slice(0, 2048),
              },
            });
            const planningWorkspace = workspaceManager.get(task.taskId);
            if (planningWorkspace && planningWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
            event('planning_failed_before_worker', task.taskId);
          } else if (current.status === 'RUNNING') {
            const changes = workspaceManager.changes(task.taskId);
            const terminationConfirmed = !lifecyclePersistenceFailed && confirmedTermination(error) &&
              isAttemptSession(task.taskId, current.attemptCount, error.details.sessionId);
            const cancellationUnconfirmed = !terminationConfirmed;
            const routeSwitch = !cancellationUnconfirmed && error.details &&
              error.details.routeSwitch;
            if (routeSwitch && selection.routing &&
                Number.isSafeInteger(routeSwitch.selectedOrderIndex) &&
                routeSwitch.selectedOrderIndex >= 0 &&
                routeSwitch.selectedOrderIndex < selection.routing.fallbackOrder.length) {
              const nextRoute = selection.routing.fallbackOrder[routeSwitch.selectedOrderIndex];
              if (nextRoute && nextRoute.providerId === routeSwitch.providerId &&
                  nextRoute.modelId === routeSwitch.modelId &&
                  (nextRoute.accountRef || null) === (routeSwitch.accountRef || null) &&
                  (nextRoute.serviceProfileId || null) === (routeSwitch.serviceProfileId || null)) {
                const nextBinding = nextRoute.accountRef ? {
                  providerId: nextRoute.providerId,
                  modelId: nextRoute.modelId,
                  accountRef: nextRoute.accountRef,
                  serviceProfileId: nextRoute.serviceProfileId,
                } : null;
                ledger.writeWorkflowState(task.taskId, {
                  modelRoute: {
                    ...selection.routing,
                    selectedProviderId: nextRoute.providerId,
                    selectedModelId: nextRoute.modelId,
                    selectedOrderIndex: routeSwitch.selectedOrderIndex,
                    executionBinding: nextBinding,
                    fallbackReason: `fallback_after_${routeSwitch.errorClass}`,
                    selectedAt: new Date().toISOString(),
                  },
                  executionBinding: nextBinding,
                  executionModel: `${nextRoute.providerId}/${nextRoute.modelId}`,
                });
                event('provider_binding_switch_queued', task.taskId);
              }
            }
            checkpoint(current, cancellationUnconfirmed ? 'worker_cancel_unconfirmed' : 'worker_failed',
              { ...selection, sessionId: error.details && error.details.sessionId,
                termination: {
                  childCloseObserved: Boolean(error.details && error.details.childCloseObserved),
                  terminalObserved: Boolean(error.details && error.details.terminalObserved),
                  backendCancellationConfirmed: Boolean(error.details &&
                    error.details.backendCancellationConfirmed === true),
                } }, changes,
              JSON.stringify({
                code: error.code || 'worker.failed',
                message: error.message,
                details: error.details || null,
              }));
            const classified = classifyProviderError(error);
            const next = !cancellationUnconfirmed &&
              ['quota_exhausted', 'rate_limited', 'timeout', 'unavailable', 'auth_expired'].includes(classified)
              ? 'RETRY_WAIT' : 'FAILED';
            const persistedWorkerAttempt = ledger.get(task.taskId).workerAttempt;
            ledger.transition(task.taskId, next, {
              ...(cancellationUnconfirmed ? { workerFence: {
                reason: error.code || 'worker_termination_uncertain',
                attemptCount: persistedWorkerAttempt && persistedWorkerAttempt.attemptCount
                  ? persistedWorkerAttempt.attemptCount : current.attemptCount,
                sessionId: persistedWorkerAttempt && typeof persistedWorkerAttempt.sessionId === 'string'
                  ? persistedWorkerAttempt.sessionId
                  : null,
                childCloseObserved: Boolean(error.details && error.details.childCloseObserved),
                terminalObserved: Boolean(error.details && error.details.terminalObserved),
                backendCancellationConfirmed: Boolean(error.details &&
                  error.details.backendCancellationConfirmed === true),
              } } : {}),
              failureInfo: { code: error.code || 'worker.failed', message: error.message.slice(0, 2048) },
            });
            const failedWorkspace = workspaceManager.get(task.taskId);
            if (failedWorkspace && failedWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
          } else if (current.status === 'ASSIGNED') {
            ledger.transition(task.taskId, 'FAILED', {
              failureInfo: {
                code: error.code || 'assignment.execution_mismatch',
                message: String(error.message || 'assigned worker/provider could not be used').slice(0, 2048),
              },
            });
            const assignedWorkspace = workspaceManager.get(task.taskId);
            if (assignedWorkspace && assignedWorkspace.state === 'ACTIVE' && typeof workspaceManager.pause === 'function') {
              workspaceManager.pause(task.taskId);
            }
          } else if (current.status === 'VERIFYING' || current.status === 'INTEGRATING') {
            ledger.transition(task.taskId, 'FAILED', {
              failureInfo: { code: error.code || 'engineering.step_failed', message: error.message.slice(0, 2048) },
            });
          }
          event('task_step_failed', task.taskId);
          return { status: ledger.get(task.taskId).status, errorCode: error.code || 'engineering.step_failed', controller: statusSnapshot() };
        }
      } finally {
        inFlight = false;
        activeTaskId = null;
        activeAbortController = null;
      }
    },
    listReadyTasks,
    status: statusSnapshot,
  });
}

module.exports = { createEngineeringController, MAX_HISTORY, MAX_ATTEMPTS };
