'use strict';

// Durable, bounded engineering task ledger. This component records work; it
// never executes a worker, test, shell command, or repository mutation.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_TASKS = 512;
const MAX_HISTORY = 128;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_PROJECT_STATE_BYTES = 4 * 1024 * 1024;
const STATUSES = Object.freeze([
  'PENDING', 'BLOCKED', 'READY', 'ASSIGNED', 'RUNNING', 'PAUSED',
  'RETRY_WAIT', 'VERIFYING', 'REVIEW_REQUIRED', 'APPROVED',
  'INTEGRATING', 'COMPLETED', 'FAILED', 'CANCELLED',
]);
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);
const TRANSITIONS = Object.freeze({
  PENDING: new Set(['BLOCKED', 'READY', 'CANCELLED']),
  BLOCKED: new Set(['READY', 'CANCELLED']),
  READY: new Set(['ASSIGNED', 'RETRY_WAIT', 'CANCELLED']),
  ASSIGNED: new Set(['RUNNING', 'PAUSED', 'RETRY_WAIT', 'FAILED', 'CANCELLED']),
  RUNNING: new Set(['PAUSED', 'RETRY_WAIT', 'VERIFYING', 'FAILED', 'CANCELLED']),
  PAUSED: new Set(['ASSIGNED', 'FAILED', 'CANCELLED']),
  RETRY_WAIT: new Set(['READY', 'ASSIGNED', 'FAILED', 'CANCELLED']),
  VERIFYING: new Set(['REVIEW_REQUIRED', 'RETRY_WAIT', 'FAILED', 'PAUSED']),
  REVIEW_REQUIRED: new Set(['APPROVED', 'FAILED', 'PAUSED']),
  APPROVED: new Set(['INTEGRATING', 'FAILED', 'PAUSED']),
  INTEGRATING: new Set(['COMPLETED', 'FAILED', 'PAUSED']),
  COMPLETED: new Set(),
  FAILED: new Set(['READY', 'CANCELLED']),
  CANCELLED: new Set(),
});
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function canonical(value) { return JSON.stringify(value); }
function checksum(records, revision, projectState, includeProjectState = false) {
  const body = { records, revision };
  if (includeProjectState) body.projectState = projectState;
  return crypto.createHash('sha256').update(canonical(body)).digest('hex');
}
function expectedSession(taskId, attemptCount) {
  return `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attemptCount}`;
}
function validBoundSession(taskId, attemptCount, sessionId) {
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 1 || typeof sessionId !== 'string') return false;
  const base = expectedSession(taskId, attemptCount);
  return sessionId === base || new RegExp(`^${base}-p[2-9][0-9]*$`).test(sessionId);
}
function validString(value, label, max = 4096, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max ||
      (!allowEmpty && (!value.length || value.trim() !== value))) {
    throw new TypeError(`${label} must be a ${allowEmpty ? 'string' : 'non-empty trimmed string'} of at most ${max} characters`);
  }
  return value;
}
function validId(value, label) {
  if (typeof value !== 'string' || !ID.test(value)) throw new TypeError(`${label} is invalid`);
  return value;
}
function listOfStrings(value, label, maxCount, maxLength = 4096) {
  if (!Array.isArray(value) || value.length > maxCount) throw new TypeError(`${label} must be a bounded array`);
  const result = value.map((entry) => validString(entry, `${label} entry`, maxLength));
  if (new Set(result).size !== result.length) throw new TypeError(`${label} entries must be unique`);
  return result;
}
function validateFeatureEvidence(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 32) {
    throw new TypeError('featureEvidence must be a bounded array');
  }
  const result = value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new TypeError('featureEvidence entries must be objects');
    }
    let text;
    try { text = JSON.stringify(item); } catch (_) {
      throw new TypeError('featureEvidence entries must be JSON serializable');
    }
    if (Buffer.byteLength(text, 'utf8') > 64 * 1024) throw new TypeError('featureEvidence entry exceeds bound');
    return JSON.parse(text);
  });
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 256 * 1024) {
    throw new TypeError('featureEvidence exceeds bound');
  }
  return result;
}

function nowIso(value) {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('timestamp is invalid');
  return date.toISOString();
}
function recordSnapshot(record) { return clone(record); }

function validateTaskInput(input, at) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('task must be an object');
  const allowedFields = new Set([
    'taskId', 'title', 'description', 'priority', 'dependencies',
    'allowedFileScope', 'prohibitedOperations', 'acceptanceCriteria',
    'requiredTests', 'status', 'admissionApproval', 'executionProvider',
    'executionModel', 'executionContour', 'canonicalFeatureIds',
    'canonicalSubsystemIds', 'canonicalMilestoneIds', 'canonicalSpecificationVersion',
    'featureEvidence',
  ]);
  if (Object.keys(input).some((key) => !allowedFields.has(key))) throw new TypeError('task contains unsupported fields');
  const taskId = validId(input.taskId, 'taskId');
  const title = validString(input.title, 'title', 256);
  const description = validString(input.description, 'description', 8192, true);
  const priority = input.priority === undefined ? 0 : input.priority;
  if (!Number.isSafeInteger(priority) || priority < 0 || priority > 1000) throw new TypeError('priority must be an integer from 0 to 1000');
  const dependencies = input.dependencies === undefined ? [] : input.dependencies.map((x) => validId(x, 'dependency'));
  if (dependencies.length > 64 || new Set(dependencies).size !== dependencies.length || dependencies.includes(taskId)) {
    throw new TypeError('dependencies must be unique, bounded, and exclude the task itself');
  }
  const allowedFileScope = listOfStrings(input.allowedFileScope || [], 'allowedFileScope', 128, 512);
  const prohibitedOperations = listOfStrings(input.prohibitedOperations || [], 'prohibitedOperations', 64, 256);
  const acceptanceCriteria = listOfStrings(input.acceptanceCriteria || [], 'acceptanceCriteria', 128, 1024);
  const requiredTests = listOfStrings(input.requiredTests || [], 'requiredTests', 128, 512);
  const canonicalFeatureIds = listOfStrings(
    input.canonicalFeatureIds || [], 'canonicalFeatureIds', 128, 128);
  const canonicalSubsystemIds = listOfStrings(
    input.canonicalSubsystemIds || [], 'canonicalSubsystemIds', 64, 128);
  const canonicalMilestoneIds = listOfStrings(
    input.canonicalMilestoneIds || [], 'canonicalMilestoneIds', 128, 128);
  const canonicalSpecificationVersion = input.canonicalSpecificationVersion === undefined ||
      input.canonicalSpecificationVersion === null
    ? null : validString(input.canonicalSpecificationVersion, 'canonicalSpecificationVersion', 64);
  const featureEvidence = validateFeatureEvidence(input.featureEvidence);
  if (canonicalFeatureIds.some((id) => !/^F-[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(id)) ||
      canonicalSubsystemIds.some((id) => !/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/.test(id)) ||
      canonicalMilestoneIds.some((id) => !/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(id)) ||
      (canonicalSpecificationVersion !== null &&
       !/^[a-f0-9]{64}$/i.test(canonicalSpecificationVersion))) {
    throw new TypeError('canonical feature, subsystem, or milestone references are invalid');
  }
  if (!acceptanceCriteria.length) throw new TypeError('at least one acceptance criterion is required');
  const status = input.status === undefined ? (dependencies.length ? 'BLOCKED' : 'READY') : input.status;
  if (!['PENDING', 'BLOCKED', 'READY'].includes(status)) throw new TypeError('new tasks may start only as PENDING, BLOCKED, or READY');
  if (status === 'BLOCKED' && !dependencies.length) throw new TypeError('BLOCKED task must have dependencies');
  const admissionApproval = input.admissionApproval === undefined ? null : input.admissionApproval;
  if (admissionApproval !== null &&
      (!admissionApproval || typeof admissionApproval !== 'object' || Array.isArray(admissionApproval) ||
        !['approvedAt,operatorId', 'approvedAt,governanceReceipt,operatorId']
          .includes(Object.keys(admissionApproval).sort().join(',')) ||
        typeof admissionApproval.operatorId !== 'string' || !admissionApproval.operatorId.trim() ||
        typeof admissionApproval.approvedAt !== 'string' ||
        !Number.isFinite(Date.parse(admissionApproval.approvedAt)) ||
        (admissionApproval.governanceReceipt !== undefined &&
          (!admissionApproval.governanceReceipt ||
            typeof admissionApproval.governanceReceipt.approvalId !== 'string' ||
            !admissionApproval.governanceReceipt.approvalId.trim() ||
            !/^[a-f0-9]{64}$/i.test(admissionApproval.governanceReceipt.scopeDigest))))) {
    throw new TypeError('admissionApproval must contain an operatorId and valid approvedAt timestamp');
  }
  const executionProvider = input.executionProvider === undefined || input.executionProvider === null
    ? null : validString(input.executionProvider, 'executionProvider', 128);
  const executionModel = input.executionModel === undefined || input.executionModel === null
    ? null : validString(input.executionModel, 'executionModel', 256);
  const executionContour = input.executionContour === undefined || input.executionContour === null
    ? null : input.executionContour;
  if (executionContour !== null && !['internal', 'external'].includes(executionContour)) {
    throw new TypeError('executionContour must be internal or external');
  }
  return {
    taskId, title, description, priority, dependencies,
    canonicalFeatureIds, canonicalSubsystemIds, canonicalMilestoneIds,
    canonicalSpecificationVersion, featureEvidence,
    assignedAgent: null, executionProvider, allowedFileScope,
    prohibitedOperations, acceptanceCriteria, requiredTests,
    status,
    attemptCount: 0, checkpointRef: null, workerFence: null, workerAttempt: null,
    workflowState: {
      version: 1,
      phase: status === 'BLOCKED' ? 'BLOCKED' : 'READY',
      objective: input.description,
      plan: null,
      artifactDigest: null,
      changedFiles: [],
      workerResult: null,
      admissionApproval,
      executionApproval: null,
      executionModel,
      modelRoute: null,
      executionBinding: null,
      executionContour,
      integrationApproval: null,
      testerId: null,
      reviewerId: null,
      reviewDecision: null,
    },
    timestamps: { createdAt: at, updatedAt: at, startedAt: null, completedAt: null, reviewedAt: null },
    failureInfo: null, verificationResult: null, reviewResult: null,
    history: [{ at, from: null, to: status, action: 'created' }],
  };
}

function createPersistentTaskLedger(filePath, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new TypeError('ledger path must be absolute');
  const target = path.resolve(filePath);
  const directory = path.dirname(target);
  const lockPath = `${target}.lock`;
  const fsApi = options.fs || fs;
  const makeNow = () => nowIso(options.now ? options.now() : undefined);
  fsApi.mkdirSync(directory, { recursive: true, mode: 0o700 });
  let closed = false;

  function readDocument() {
    let raw;
    try { raw = fsApi.readFileSync(target, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return { revision: 0, records: [] };
      throw error;
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_FILE_BYTES) throw new RangeError('task ledger exceeds byte limit');
    let doc;
    try { doc = JSON.parse(raw); } catch (_) { throw new Error('task ledger JSON is corrupt'); }
    const hasProjectState = Boolean(doc && Object.prototype.hasOwnProperty.call(doc, 'projectState'));
    const keys = doc && Object.keys(doc).sort().join(',');
    if (!doc || (keys !== 'checksum,records,revision,version' &&
          keys !== 'checksum,projectState,records,revision,version') ||
        doc.version !== (hasProjectState ? 2 : 1) || !Number.isSafeInteger(doc.revision) || doc.revision < 0 ||
        !Array.isArray(doc.records) || doc.records.length > MAX_TASKS ||
        doc.checksum !== checksum(doc.records, doc.revision, doc.projectState, hasProjectState) ||
        (hasProjectState && doc.projectState !== null &&
          (!doc.projectState || typeof doc.projectState !== 'object' || Array.isArray(doc.projectState) ||
            Buffer.byteLength(canonical(doc.projectState), 'utf8') > MAX_PROJECT_STATE_BYTES))) {
      throw new Error('task ledger schema/checksum invalid');
    }
    const seen = new Set();
    for (const record of doc.records) {
      validateRecord(record);
      if (seen.has(record.taskId)) throw new Error('duplicate task in ledger');
      seen.add(record.taskId);
    }
    validateDependencies(doc.records);
    return {
      revision: doc.revision,
      records: doc.records,
      ...(hasProjectState ? { projectState: doc.projectState } : {}),
    };
  }

  function validateRecord(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        !ID.test(record.taskId) || !STATUSES.includes(record.status) ||
        !Number.isSafeInteger(record.attemptCount) || record.attemptCount < 0 ||
        !record.timestamps || !Array.isArray(record.history) || record.history.length > MAX_HISTORY) {
      throw new Error('task record schema invalid');
    }
    if (record.workflowState === undefined) {
      record.workflowState = {
        version: 1,
        phase: record.status,
        objective: record.description,
        plan: null,
        artifactDigest: record.reviewResult && record.reviewResult.artifactDigest || null,
        changedFiles: [],
        admissionApproval: null,
        executionApproval: null,
        executionModel: null,
        executionContour: null,
        integrationApproval: null,
        testerId: null,
        reviewerId: record.reviewResult && record.reviewResult.reviewerId || null,
        reviewDecision: record.reviewResult && record.reviewResult.decision || null,
      };
    }
    for (const key of ['canonicalFeatureIds', 'canonicalSubsystemIds', 'canonicalMilestoneIds']) {
      if (record[key] === undefined) record[key] = [];
      if (!Array.isArray(record[key]) || record[key].length > 128 ||
          record[key].some((value) => typeof value !== 'string' || !ID.test(value)) ||
          new Set(record[key]).size !== record[key].length) {
        throw new Error(`task record ${key} is invalid`);
      }
    }
    if (record.canonicalSpecificationVersion === undefined) record.canonicalSpecificationVersion = null;
    if (record.canonicalSpecificationVersion !== null &&
        (typeof record.canonicalSpecificationVersion !== 'string' ||
         !/^[a-f0-9]{64}$/i.test(record.canonicalSpecificationVersion))) {
      throw new Error('task canonicalSpecificationVersion is invalid');
    }
    if (record.featureEvidence === undefined) record.featureEvidence = [];
    if (!Array.isArray(record.featureEvidence) || record.featureEvidence.length > 32 ||
        record.featureEvidence.some((item) => !item || typeof item !== 'object' || Array.isArray(item) ||
          JSON.stringify(item).length > 64 * 1024) ||
        Buffer.byteLength(JSON.stringify(record.featureEvidence), 'utf8') > 256 * 1024) {
      throw new Error('task featureEvidence is invalid');
    }
    if (record.workerFence !== undefined && record.workerFence !== null) {
      const fence = record.workerFence;
      if (!fence || typeof fence !== 'object' || Array.isArray(fence)) {
        throw new Error('task worker fence invalid');
      }
      // Migrate legacy fences in memory without clearing or weakening them.
      fence.taskId = fence.taskId || record.taskId;
      fence.attemptId = fence.attemptId || `${record.taskId}:${fence.attemptCount}`;
      fence.agentId = fence.agentId === undefined
        ? record.workerAttempt && record.workerAttempt.agentId || record.assignedAgent || null
        : fence.agentId;
      fence.providerId = fence.providerId === undefined
        ? record.workerAttempt && record.workerAttempt.providerId || record.executionProvider || null
        : fence.providerId;
      fence.modelId = fence.modelId === undefined
        ? record.workerAttempt && record.workerAttempt.modelId || null
        : fence.modelId;
      fence.lifecycleStatus = fence.lifecycleStatus || 'UNCERTAIN';
    }
  const workflow = record.workflowState;
  // Backward-compatible migration for ledgers written before contour metadata.
  if (workflow && workflow.executionContour === undefined) workflow.executionContour = null;
  if (workflow && workflow.admissionApproval === undefined) workflow.admissionApproval = null;
  if (workflow && workflow.modelRoute === undefined) workflow.modelRoute = null;
  if (workflow && workflow.executionBinding === undefined) workflow.executionBinding = null;
  if (workflow && workflow.workerResult === undefined) workflow.workerResult = null;
    if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow) ||
        workflow.version !== 1 || typeof workflow.phase !== 'string' ||
        (workflow.objective !== null && typeof workflow.objective !== 'string') ||
        (workflow.plan !== null && (typeof workflow.plan !== 'object' || Array.isArray(workflow.plan))) ||
        (workflow.artifactDigest !== null &&
          (typeof workflow.artifactDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(workflow.artifactDigest))) ||
        !Array.isArray(workflow.changedFiles) ||
        workflow.changedFiles.some((item) => !item || typeof item.path !== 'string' ||
          !['added', 'modified', 'deleted'].includes(item.kind) ||
          (item.beforeDigest !== null && !/^[a-f0-9]{64}$/i.test(item.beforeDigest)) ||
          (item.afterDigest !== null && !/^[a-f0-9]{64}$/i.test(item.afterDigest))) ||
        (workflow.workerResult !== null &&
          (!workflow.workerResult || typeof workflow.workerResult !== 'object' ||
            Array.isArray(workflow.workerResult) ||
            !Number.isSafeInteger(workflow.workerResult.attemptCount) ||
            workflow.workerResult.attemptCount < 1 ||
            typeof workflow.workerResult.sessionId !== 'string' ||
            typeof workflow.workerResult.providerId !== 'string' ||
            typeof workflow.workerResult.modelId !== 'string' ||
            !Array.isArray(workflow.workerResult.changedFiles) ||
            workflow.workerResult.changedFiles.length > 128 ||
            workflow.workerResult.changedFiles.some((item) => !item ||
              typeof item.path !== 'string' ||
              !['added', 'modified', 'deleted'].includes(item.kind) ||
              (item.beforeDigest !== null && !/^[a-f0-9]{64}$/i.test(item.beforeDigest)) ||
              (item.afterDigest !== null && !/^[a-f0-9]{64}$/i.test(item.afterDigest))) ||
            (workflow.workerResult.report !== null &&
              (typeof workflow.workerResult.report !== 'string' ||
                Buffer.byteLength(workflow.workerResult.report, 'utf8') > 8192)))) ||
        (workflow.admissionApproval !== null &&
          (!workflow.admissionApproval || typeof workflow.admissionApproval !== 'object' ||
            Array.isArray(workflow.admissionApproval) ||
            typeof workflow.admissionApproval.operatorId !== 'string' ||
            !workflow.admissionApproval.operatorId.trim() ||
             typeof workflow.admissionApproval.approvedAt !== 'string' ||
             !Number.isFinite(Date.parse(workflow.admissionApproval.approvedAt)) ||
             (workflow.admissionApproval.governanceReceipt !== undefined &&
               (!workflow.admissionApproval.governanceReceipt ||
                 typeof workflow.admissionApproval.governanceReceipt.approvalId !== 'string' ||
                 !workflow.admissionApproval.governanceReceipt.approvalId.trim() ||
                 !/^[a-f0-9]{64}$/i.test(workflow.admissionApproval.governanceReceipt.scopeDigest))))) ||
        (workflow.executionApproval !== null &&
          (!workflow.executionApproval || typeof workflow.executionApproval.operatorId !== 'string' ||
            typeof workflow.executionApproval.approvedAt !== 'string')) ||
        (workflow.executionModel !== null && typeof workflow.executionModel !== 'string') ||
        (workflow.modelRoute !== null && !validModelRoute(workflow.modelRoute)) ||
        (workflow.executionBinding !== null && !validExecutionBinding(workflow.executionBinding)) ||
        (workflow.executionContour !== null &&
          !['internal', 'external'].includes(workflow.executionContour)) ||
        (workflow.integrationApproval !== null &&
          (!workflow.integrationApproval || typeof workflow.integrationApproval !== 'object' ||
            typeof workflow.integrationApproval.operatorId !== 'string' ||
            typeof workflow.integrationApproval.artifactDigest !== 'string' ||
            !/^[a-f0-9]{64}$/i.test(workflow.integrationApproval.artifactDigest) ||
            typeof workflow.integrationApproval.approvedAt !== 'string'))) {
      throw new Error('task workflow state invalid');
    }
    for (const field of ['testerId', 'reviewerId']) {
      if (workflow[field] !== null && workflow[field] !== undefined &&
          (typeof workflow[field] !== 'string' || !ID.test(workflow[field]))) {
        throw new Error('task workflow agent identity invalid');
      }
    }
    if (workflow.reviewDecision !== null && workflow.reviewDecision !== undefined &&
        !['pass', 'reject', 'needs_changes', 'accept'].includes(workflow.reviewDecision)) {
      throw new Error('task workflow review decision invalid');
    }
    for (const field of ['title', 'description']) if (typeof record[field] !== 'string') throw new Error('task text invalid');
    for (const field of ['dependencies', 'allowedFileScope', 'prohibitedOperations', 'acceptanceCriteria', 'requiredTests']) {
      if (!Array.isArray(record[field])) throw new Error(`task ${field} invalid`);
    }
    if (record.workerFence !== undefined && record.workerFence !== null &&
        (!record.workerFence || typeof record.workerFence !== 'object' ||
          record.workerFence.taskId !== record.taskId ||
          record.workerFence.attemptId !== `${record.taskId}:${record.workerFence.attemptCount}` ||
          typeof record.workerFence.reason !== 'string' ||
          !Number.isSafeInteger(record.workerFence.attemptCount) ||
          record.workerFence.attemptCount < 1 ||
          !['STARTING', 'RUNNING', 'UNCERTAIN', 'SUCCEEDED', 'FAILED', 'INTERRUPTED', 'UNKNOWN']
            .includes(record.workerFence.lifecycleStatus) ||
          (record.workerFence.agentId !== null && typeof record.workerFence.agentId !== 'string') ||
          (record.workerFence.providerId !== null && typeof record.workerFence.providerId !== 'string') ||
          (record.workerFence.modelId !== null && typeof record.workerFence.modelId !== 'string') ||
          (record.workerFence.backendCancellationConfirmed !== undefined &&
           typeof record.workerFence.backendCancellationConfirmed !== 'boolean'))) {
      throw new Error('task worker fence invalid');
    }
    if (record.workerAttempt !== undefined && record.workerAttempt !== null) {
      const attempt = record.workerAttempt;
      const sessions = attempt && Array.isArray(attempt.sessions) ? attempt.sessions : null;
      if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt) ||
          !Number.isSafeInteger(attempt.attemptCount) || attempt.attemptCount < 1 ||
          attempt.attemptCount > record.attemptCount ||
          attempt.attemptId !== `${record.taskId}:${attempt.attemptCount}` ||
           !validBoundSession(record.taskId, attempt.attemptCount, attempt.sessionId) ||
           typeof attempt.agentId !== 'string' || !attempt.agentId ||
           typeof attempt.providerId !== 'string' || !attempt.providerId ||
           (attempt.modelId !== undefined && attempt.modelId !== null &&
            (typeof attempt.modelId !== 'string' || attempt.modelId.length > 256)) ||
           typeof attempt.startedAt !== 'string' || !Number.isFinite(Date.parse(attempt.startedAt)) ||
           (sessions && (sessions.length < 1 || sessions.length > 16 ||
             sessions.some((entry) => !entry || !validBoundSession(record.taskId, attempt.attemptCount, entry.sessionId) ||
                (entry.providerId !== undefined && entry.providerId !== null &&
                 (typeof entry.providerId !== 'string' || !entry.providerId)) ||
                (entry.modelId !== undefined && entry.modelId !== null &&
                 (typeof entry.modelId !== 'string' || entry.modelId.length > 256)) ||
              typeof entry.startedAt !== 'string' || !Number.isFinite(Date.parse(entry.startedAt)) ||
              typeof entry.childCloseObserved !== 'boolean' || typeof entry.terminalObserved !== 'boolean' ||
              (entry.terminalOutcome !== null &&
               !['succeeded', 'failed', 'interrupted'].includes(entry.terminalOutcome)))))) {
        throw new Error('task worker attempt identity invalid');
      }
      if (sessions && (new Set(sessions.map((entry) => entry.sessionId)).size !== sessions.length ||
          !sessions.some((entry) => entry.sessionId === attempt.sessionId))) {
        throw new Error('task worker attempt session history invalid');
      }
    }
    if (record.workerFence && record.workerFence.sessionId !== null &&
        record.workerFence.sessionId !== undefined &&
        !validBoundSession(record.taskId, record.workerFence.attemptCount, record.workerFence.sessionId)) {
      throw new Error('task worker fence session identity invalid');
    }
  }

  function validateDependencies(records) {
    const byId = new Map(records.map((record) => [record.taskId, record]));
    for (const record of records) {
      for (const dependency of record.dependencies) if (!byId.has(dependency)) throw new Error(`missing dependency: ${dependency}`);
    }
    const visiting = new Set();
    const visited = new Set();
    function visit(id) {
      if (visiting.has(id)) throw new Error('task dependency cycle');
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of byId.get(id).dependencies) visit(dependency);
      visiting.delete(id); visited.add(id);
    }
    for (const id of byId.keys()) visit(id);
    for (const record of records) {
      const depsDone = record.dependencies.every((id) => byId.get(id).status === 'COMPLETED');
      if (record.status === 'READY' && !depsDone) throw new Error('ready task has incomplete dependencies');
      if (record.status === 'BLOCKED' && depsDone) throw new Error('blocked task has completed dependencies');
    }
  }

  function acquireLock() {
    const token = crypto.randomBytes(16).toString('hex');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fsApi.openSync(lockPath, 'wx', 0o600);
        fsApi.writeFileSync(fd, canonical({ pid: process.pid, token }));
        fsApi.fsyncSync(fd);
        return { fd, token };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let lock;
        try { lock = JSON.parse(fsApi.readFileSync(lockPath, 'utf8')); }
        catch (_) { throw new Error('task ledger lock is malformed; manual recovery required'); }
        if (!lock || !Number.isSafeInteger(lock.pid) || lock.pid <= 0 || typeof lock.token !== 'string') {
          throw new Error('task ledger lock is malformed; manual recovery required');
        }
        let alive = true;
        try { process.kill(lock.pid, 0); } catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
        if (alive) throw new Error(`task ledger is owned by live process ${lock.pid}`);
        const stat = fsApi.lstatSync(lockPath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('task ledger lock is not a regular file');
        fsApi.unlinkSync(lockPath);
      }
    }
    throw new Error('unable to acquire task ledger lock');
  }

  function atomicWrite(doc) {
    const hasProjectState = Object.prototype.hasOwnProperty.call(doc, 'projectState');
    const body = {
      version: hasProjectState ? 2 : 1,
      revision: doc.revision,
      records: doc.records,
      ...(hasProjectState ? { projectState: doc.projectState } : {}),
    };
    const serialized = canonical({
      ...body,
      checksum: checksum(doc.records, doc.revision, doc.projectState, hasProjectState),
    });
    if (Buffer.byteLength(serialized, 'utf8') > MAX_FILE_BYTES) throw new RangeError('task ledger exceeds byte limit');
    const temp = `${target}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, serialized);
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd); fd = undefined;
      fsApi.renameSync(temp, target);
      try {
        const dirFd = fsApi.openSync(directory, 'r');
        try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
      } catch (_) { /* directory fsync is best effort on supported platforms */ }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  function transact(mutator) {
    if (closed) throw new Error('task ledger is closed');
    const lock = acquireLock();
    try {
      const doc = readDocument();
      const result = mutator(doc);
      if (result && result.changed) {
        doc.revision += 1;
        doc.records.sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
        validateDependencies(doc.records);
        atomicWrite(doc);
      }
      return result && Object.prototype.hasOwnProperty.call(result, 'value') ? clone(result.value) : undefined;
    } finally {
      try { fsApi.closeSync(lock.fd); } catch (_) {}
      try {
        const current = JSON.parse(fsApi.readFileSync(lockPath, 'utf8'));
        if (current.token === lock.token) fsApi.unlinkSync(lockPath);
      } catch (_) { /* preserve an unknown/replaced lock */ }
    }
  }

  // Recovery preserves uncertainty: PAUSED is not authorization to replay.
  transact((doc) => {
    let changed = false;
    const at = makeNow();
    for (const record of doc.records) {
      if (record.status === 'RUNNING') {
        const from = record.status;
        record.status = 'PAUSED';
        const lastSession = record.workerAttempt && Array.isArray(record.workerAttempt.sessions)
          ? record.workerAttempt.sessions[record.workerAttempt.sessions.length - 1] : null;
        record.workerFence = record.workerFence || {
          taskId: record.taskId,
          attemptId: `${record.taskId}:${record.attemptCount}`,
          reason: 'recovered_running_task',
          attemptCount: record.attemptCount,
          agentId: record.workerAttempt && record.workerAttempt.agentId || record.assignedAgent || null,
          providerId: record.workerAttempt && record.workerAttempt.providerId || record.executionProvider || null,
          modelId: record.workerAttempt && record.workerAttempt.modelId || null,
          lifecycleStatus: 'UNCERTAIN',
          sessionId: record.workerAttempt && record.workerAttempt.attemptCount === record.attemptCount
            ? record.workerAttempt.sessionId : null,
          childCloseObserved: Boolean(lastSession && lastSession.childCloseObserved),
          terminalObserved: Boolean(lastSession && lastSession.terminalObserved),
        };
        record.timestamps.updatedAt = at;
        record.history.push({ at, from, to: 'PAUSED', action: 'recovered_worker_uncertain' });
        record.history = record.history.slice(-MAX_HISTORY);
        changed = true;
      } else if (record.status === 'PAUSED' && record.attemptCount > 0 &&
          !record.workerFence && (!record.failureInfo || record.failureInfo.code !== 'worker.cancelled')) {
        record.workerFence = {
          taskId: record.taskId,
          attemptId: `${record.taskId}:${record.attemptCount}`,
          reason: 'legacy_paused_worker_uncertain',
          attemptCount: record.attemptCount,
          agentId: record.workerAttempt && record.workerAttempt.agentId || record.assignedAgent || null,
          providerId: record.workerAttempt && record.workerAttempt.providerId || record.executionProvider || null,
          modelId: record.workerAttempt && record.workerAttempt.modelId || null,
          lifecycleStatus: 'UNCERTAIN',
          sessionId: record.workerAttempt && record.workerAttempt.sessionId || null,
          childCloseObserved: false,
          terminalObserved: false,
        };
        changed = true;
      }
      if (record.status === 'VERIFYING' || record.status === 'INTEGRATING') {
        const from = record.status;
        record.status = 'PAUSED';
        record.timestamps.updatedAt = at;
        record.history.push({ at, from, to: 'PAUSED', action: 'recovered_interrupted_execution' });
        record.history = record.history.slice(-MAX_HISTORY);
        changed = true;
      }
    }
    return { changed: changed || !fsApi.existsSync(target) };
  });

  return Object.freeze({
    add(input) {
      return transact((doc) => {
        if (doc.records.length >= MAX_TASKS) throw new RangeError(`task ledger limit is ${MAX_TASKS}`);
        const at = makeNow();
        const record = validateTaskInput(input, at);
        if (doc.records.some((item) => item.taskId === record.taskId)) throw new Error(`duplicate task: ${record.taskId}`);
        for (const dependency of record.dependencies) {
          if (!doc.records.some((item) => item.taskId === dependency)) throw new Error(`unknown dependency: ${dependency}`);
        }
        const dependenciesCompleted = record.dependencies.every((dependency) =>
          doc.records.find((item) => item.taskId === dependency).status === 'COMPLETED');
        if (record.status === 'READY' && !dependenciesCompleted) throw new Error('READY task has incomplete dependencies');
        if (record.status === 'BLOCKED' && dependenciesCompleted) throw new Error('BLOCKED task has completed dependencies');
        doc.records.push(record);
        return { changed: true, value: record };
      });
    },
    transition(taskId, nextStatus, details = {}) {
      validId(taskId, 'taskId');
      if (!STATUSES.includes(nextStatus)) throw new TypeError('unknown task status');
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        if (record.workerFence && ['READY', 'ASSIGNED', 'RUNNING', 'PAUSED', 'RETRY_WAIT'].includes(nextStatus)) {
          throw new Error('worker uncertainty fence blocks execution; manual recovery required');
        }
        if (record.status === nextStatus) return { changed: false, value: record };
        if (!TRANSITIONS[record.status].has(nextStatus)) throw new Error(`invalid task transition ${record.status} -> ${nextStatus}`);
        if (nextStatus === 'READY' && !record.dependencies.every((id) =>
          doc.records.find((item) => item.taskId === id).status === 'COMPLETED')) {
          throw new Error('task dependencies are incomplete');
        }
        const at = makeNow();
        const from = record.status;
        if (details.assignedAgent !== undefined) record.assignedAgent = validId(details.assignedAgent, 'assignedAgent');
        if (details.executionProvider !== undefined) record.executionProvider = validString(details.executionProvider, 'executionProvider', 128);
        if (details.checkpointRef !== undefined) record.checkpointRef = validString(details.checkpointRef, 'checkpointRef', 512);
        if (details.failureInfo !== undefined) record.failureInfo = clone(details.failureInfo);
        if (details.verificationResult !== undefined) record.verificationResult = clone(details.verificationResult);
        // A fence is monotonic. No ordinary transition can clear it.
        if (details.workerFence !== undefined && record.workerFence == null) {
          const fence = details.workerFence;
          if (!fence || typeof fence !== 'object') {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'fence', valueType: typeof fence },
            });
          }
          if (typeof fence.reason !== 'string' || !fence.reason.trim()) {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'reason', value: fence.reason },
            });
          }
          if (!Number.isSafeInteger(fence.attemptCount) || fence.attemptCount < 1) {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'attemptCount', value: fence.attemptCount },
            });
          }
          if (fence.sessionId !== null && fence.sessionId !== undefined &&
              !validBoundSession(record.taskId, fence.attemptCount, fence.sessionId)) {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid',
              details: {
                field: 'sessionId', taskId: record.taskId, attemptCount: fence.attemptCount,
                value: fence.sessionId,
              },
            });
          }
          if (fence.childCloseObserved !== undefined && typeof fence.childCloseObserved !== 'boolean') {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'childCloseObserved', value: fence.childCloseObserved },
            });
          }
          if (fence.terminalObserved !== undefined && typeof fence.terminalObserved !== 'boolean') {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'terminalObserved', value: fence.terminalObserved },
            });
          }
          if (fence.backendCancellationConfirmed !== undefined &&
              typeof fence.backendCancellationConfirmed !== 'boolean') {
            throw Object.assign(new TypeError('worker fence is invalid'), {
              code: 'worker.fence_invalid', details: { field: 'backendCancellationConfirmed', value: fence.backendCancellationConfirmed },
            });
          }
          record.workerFence = {
            ...clone(fence),
            taskId: record.taskId,
            attemptId: `${record.taskId}:${fence.attemptCount}`,
            agentId: fence.agentId === undefined
              ? record.workerAttempt && record.workerAttempt.agentId || record.assignedAgent || null
              : fence.agentId,
            providerId: fence.providerId === undefined
              ? record.workerAttempt && record.workerAttempt.providerId || record.executionProvider || null
              : fence.providerId,
            modelId: fence.modelId === undefined
              ? record.workerAttempt && record.workerAttempt.modelId || null
              : fence.modelId,
            lifecycleStatus: fence.lifecycleStatus || 'UNCERTAIN',
          };
        }
        if (nextStatus === 'RUNNING') {
          record.attemptCount += 1;
          record.timestamps.startedAt = at;
        }
        if (nextStatus === 'COMPLETED') record.timestamps.completedAt = at;
        if (nextStatus === 'FAILED') record.failureInfo = details.failureInfo || record.failureInfo || { message: 'task failed' };
        record.status = nextStatus;
        record.timestamps.updatedAt = at;
        record.history.push({ at, from, to: nextStatus, action: 'transition' });
        record.history = record.history.slice(-MAX_HISTORY);
        // Completing a dependency releases direct BLOCKED children.
        if (nextStatus === 'COMPLETED') {
          for (const child of doc.records) {
            if (child.status === 'BLOCKED' && child.dependencies.every((id) =>
              doc.records.find((item) => item.taskId === id).status === 'COMPLETED')) {
              child.status = 'READY';
              child.timestamps.updatedAt = at;
              child.history.push({ at, from: 'BLOCKED', to: 'READY', action: 'dependencies_completed' });
              child.history = child.history.slice(-MAX_HISTORY);
            }
          }
        }
        return { changed: true, value: record };
      });
    },
    writeWorkflowState(taskId, patch) {
      validId(taskId, 'taskId');
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new TypeError('workflow state patch is invalid');
      }
      const allowed = new Set([
        'phase', 'objective', 'plan', 'artifactDigest', 'changedFiles',
        'workerResult',
        'admissionApproval', 'executionApproval', 'executionModel', 'executionContour',
        'modelRoute', 'executionBinding', 'integrationApproval', 'testerId', 'reviewerId',
        'reviewDecision',
      ]);
      if (Object.keys(patch).some((key) => !allowed.has(key))) {
        throw new TypeError('workflow state patch contains unsupported fields');
      }
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        const next = { ...(record.workflowState || {}), ...clone(patch), version: 1 };
        if (typeof next.phase !== 'string' || next.phase.length > 64 ||
            (next.objective !== null && (typeof next.objective !== 'string' || next.objective.length > 8192)) ||
            (next.plan !== null && (typeof next.plan !== 'object' || Array.isArray(next.plan))) ||
            (next.artifactDigest !== null &&
              (typeof next.artifactDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(next.artifactDigest))) ||
             !Array.isArray(next.changedFiles) ||
             next.changedFiles.some((item) => !item || typeof item.path !== 'string' ||
               !['added', 'modified', 'deleted'].includes(item.kind) ||
               (item.beforeDigest !== null && !/^[a-f0-9]{64}$/i.test(item.beforeDigest)) ||
                (item.afterDigest !== null && !/^[a-f0-9]{64}$/i.test(item.afterDigest))) ||
             (next.workerResult !== null &&
               (!next.workerResult || typeof next.workerResult !== 'object' ||
                 Array.isArray(next.workerResult) ||
                 !Number.isSafeInteger(next.workerResult.attemptCount) ||
                 next.workerResult.attemptCount < 1 ||
                 typeof next.workerResult.sessionId !== 'string' ||
                 typeof next.workerResult.providerId !== 'string' ||
                 typeof next.workerResult.modelId !== 'string' ||
                 !Array.isArray(next.workerResult.changedFiles) ||
                 next.workerResult.changedFiles.length > 128 ||
                 next.workerResult.changedFiles.some((item) => !item ||
                   typeof item.path !== 'string' ||
                   !['added', 'modified', 'deleted'].includes(item.kind) ||
                   (item.beforeDigest !== null && !/^[a-f0-9]{64}$/i.test(item.beforeDigest)) ||
                   (item.afterDigest !== null && !/^[a-f0-9]{64}$/i.test(item.afterDigest))) ||
                 (next.workerResult.report !== null &&
                   (typeof next.workerResult.report !== 'string' ||
                     Buffer.byteLength(next.workerResult.report, 'utf8') > 8192)))) ||
              (next.admissionApproval !== null &&
                (!next.admissionApproval || typeof next.admissionApproval !== 'object' ||
                  Array.isArray(next.admissionApproval) ||
                  typeof next.admissionApproval.operatorId !== 'string' ||
                  !next.admissionApproval.operatorId.trim() ||
                  typeof next.admissionApproval.approvedAt !== 'string' ||
                  !Number.isFinite(Date.parse(next.admissionApproval.approvedAt)) ||
                  (next.admissionApproval.governanceReceipt !== undefined &&
                    (!next.admissionApproval.governanceReceipt ||
                      typeof next.admissionApproval.governanceReceipt.approvalId !== 'string' ||
                      !next.admissionApproval.governanceReceipt.approvalId.trim() ||
                      !/^[a-f0-9]{64}$/i.test(next.admissionApproval.governanceReceipt.scopeDigest))))) ||
             (next.executionApproval !== null &&
              (!next.executionApproval || typeof next.executionApproval.operatorId !== 'string' ||
                !next.executionApproval.operatorId.trim() ||
                typeof next.executionApproval.approvedAt !== 'string')) ||
             (next.executionModel !== null && typeof next.executionModel !== 'string') ||
              (next.modelRoute !== null && !validModelRoute(next.modelRoute)) ||
              (next.executionBinding !== null && !validExecutionBinding(next.executionBinding)) ||
             (next.executionContour !== null &&
               !['internal', 'external'].includes(next.executionContour)) ||
            (next.integrationApproval !== null &&
              (!next.integrationApproval || typeof next.integrationApproval.operatorId !== 'string' ||
                !next.integrationApproval.operatorId.trim() ||
                next.integrationApproval.artifactDigest !== next.artifactDigest ||
                typeof next.integrationApproval.approvedAt !== 'string'))) {
          throw new TypeError('workflow state patch values are invalid');
        }
        if ((next.testerId !== null && next.testerId !== undefined && !ID.test(next.testerId)) ||
            (next.reviewerId !== null && next.reviewerId !== undefined && !ID.test(next.reviewerId)) ||
            (next.reviewDecision !== null && next.reviewDecision !== undefined &&
              !['pass', 'reject', 'needs_changes', 'accept'].includes(next.reviewDecision))) {
          throw new TypeError('workflow state agent/review fields are invalid');
        }
        if (Buffer.byteLength(canonical(next), 'utf8') > 128 * 1024) {
          throw new RangeError('workflow state exceeds size limit');
        }
        if (canonical(next) === canonical(record.workflowState)) {
          return { changed: false, value: record.workflowState };
        }
        record.workflowState = next;
        record.timestamps.updatedAt = makeNow();
        record.history.push({
          at: record.timestamps.updatedAt,
          from: record.status,
          to: record.status,
          action: 'workflow_state_updated',
          phase: next.phase,
        });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: record.workflowState };
      });
    },
    recoverUnlaunchedWorkerFence(taskId, evidence = {}) {
      validId(taskId, 'taskId');
      if (!evidence || evidence.checkpointVerified !== true) {
        throw Object.assign(new Error('verified checkpoint evidence is required for worker recovery'), {
          code: 'worker.recovery_evidence_required',
        });
      }
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        const fence = record.workerFence;
        const workerAttempt = record.workerAttempt;
        const recoverableReasons = new Set([
          'recovered_running_task',
          'controller_restart_worker_uncertain',
          'legacy_paused_worker_uncertain',
        ]);
        if (record.status !== 'PAUSED' || !fence || !recoverableReasons.has(fence.reason) ||
            fence.sessionId || (workerAttempt && workerAttempt.sessionId) ||
            (workerAttempt && workerAttempt.attemptCount === fence.attemptCount) ||
            fence.childCloseObserved === true || fence.terminalObserved === true) {
          throw Object.assign(new Error('worker fence contains launch or session evidence and cannot be cleared by checkpoint recovery'), {
            code: 'worker.recovery_launch_evidence_present',
          });
        }
        const at = makeNow();
        record.workerFence = null;
        record.timestamps.updatedAt = at;
        record.history.push({
          at,
          from: 'PAUSED',
          to: 'PAUSED',
          action: 'recovered_unlaunched_worker_from_verified_checkpoint',
          checkpointRef: record.checkpointRef,
        });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: record };
      });
    },
    beginWorkerAttempt(taskId, evidence) {
      validId(taskId, 'taskId');
      if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
        throw new TypeError('worker attempt evidence is required');
      }
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        if (record.workerFence) {
          throw Object.assign(new Error('task worker uncertainty fence blocks a new attempt'), {
            code: 'worker.task_fenced',
          });
        }
        if (record.status !== 'RUNNING') throw new Error('worker attempt can be recorded only for a RUNNING task');
        const attemptCount = evidence.attemptCount;
        const attemptId = `${taskId}:${attemptCount}`;
        const agentId = validId(evidence.agentId, 'worker attempt agentId');
        const providerId = validString(evidence.providerId, 'worker attempt providerId', 128);
        const sessionId = validString(evidence.sessionId, 'worker attempt sessionId', 128);
        const modelId = evidence.modelId === undefined || evidence.modelId === null
          ? null : validString(evidence.modelId, 'worker attempt modelId', 256);
        if (attemptCount !== record.attemptCount || !validBoundSession(taskId, attemptCount, sessionId)) {
          throw new Error('worker session identity is not bound to task and attempt');
        }
        for (const other of doc.records) {
          if (other.taskId === taskId) continue;
          if ((other.workerAttempt && other.workerAttempt.sessionId === sessionId) ||
              (other.workerFence && other.workerFence.sessionId === sessionId)) {
            throw new Error('worker session identity is already owned by another task');
          }
        }
        const evidenceRecord = {
          attemptId, attemptCount, sessionId, agentId, providerId, modelId, startedAt: makeNow(),
          sessions: [{
            sessionId, providerId, modelId, startedAt: makeNow(), childCloseObserved: false,
            terminalObserved: false, terminalOutcome: null,
          }],
        };
        if (record.workerAttempt && record.workerAttempt.attemptCount === attemptCount) {
          const existing = record.workerAttempt;
          if (existing.attemptId === attemptId && existing.sessionId === sessionId &&
              existing.agentId === agentId && existing.providerId === providerId &&
              (existing.modelId || null) === modelId) {
            return { changed: false, value: existing };
          }
          throw new Error('worker attempt identity is already bound differently');
        }
        record.workerAttempt = evidenceRecord;
        record.timestamps.updatedAt = evidenceRecord.startedAt;
        record.history.push({
          at: evidenceRecord.startedAt, from: record.status, to: record.status,
          action: 'worker_attempt_bound', attemptId, sessionId,
        });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: evidenceRecord };
      });
    },
    recordWorkerSession(taskId, input) {
      validId(taskId, 'taskId');
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new TypeError('worker session evidence is required');
      }
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record || record.status !== 'RUNNING' || !record.workerAttempt) {
          throw new Error('worker session requires a persisted RUNNING attempt');
        }
        if (record.workerFence) {
          throw Object.assign(new Error('task worker uncertainty fence blocks session dispatch'), {
            code: 'worker.task_fenced',
          });
        }
        const attemptCount = input.attemptCount;
        const attemptId = `${taskId}:${attemptCount}`;
        const sessionId = validString(input.sessionId, 'worker sessionId', 128);
        const modelId = input.modelId === undefined || input.modelId === null
          ? null : validString(input.modelId, 'worker session modelId', 256);
        const providerId = input.providerId === undefined || input.providerId === null
          ? null : validString(input.providerId, 'worker session providerId', 128);
        if (attemptCount !== record.attemptCount || attemptId !== record.workerAttempt.attemptId ||
            !validBoundSession(taskId, attemptCount, sessionId)) {
          throw new Error('worker session is not bound to the current task attempt');
        }
        let sessions = record.workerAttempt.sessions;
        if (!Array.isArray(sessions)) {
          sessions = [{
            sessionId: record.workerAttempt.sessionId,
            providerId: record.workerAttempt.providerId,
            modelId: record.workerAttempt.modelId || null,
            startedAt: record.workerAttempt.startedAt,
            childCloseObserved: false, terminalObserved: false, terminalOutcome: null,
          }];
          record.workerAttempt.sessions = sessions;
        }
        let session = sessions.find((entry) => entry.sessionId === sessionId);
        if (input.phase === 'started') {
          if (!session) {
            const prior = sessions[sessions.length - 1];
            if (!prior.childCloseObserved || !prior.terminalObserved) {
              throw new Error('cannot dispatch another session before prior child and terminal state are confirmed');
            }
            for (const other of doc.records) {
              if (other.taskId === taskId) continue;
              const otherSessions = other.workerAttempt && other.workerAttempt.sessions || [];
              if (otherSessions.some((entry) => entry.sessionId === sessionId) ||
                  (other.workerFence && other.workerFence.sessionId === sessionId)) {
                throw new Error('worker session identity is already owned by another task');
              }
            }
            session = {
              sessionId, providerId, modelId, startedAt: makeNow(), childCloseObserved: false,
              terminalObserved: false, terminalOutcome: null,
            };
            sessions.push(session);
          }
          record.workerAttempt.sessionId = sessionId;
          if (providerId) {
            session.providerId = providerId;
            record.workerAttempt.providerId = providerId;
          }
          if (modelId) {
            session.modelId = modelId;
            record.workerAttempt.modelId = modelId;
          }
          if (input.agentId !== undefined) record.workerAttempt.agentId = validId(input.agentId, 'worker session agentId');
          if (input.providerId !== undefined) {
            record.workerAttempt.providerId = validString(input.providerId, 'worker session providerId', 128);
          }
        } else if (input.phase === 'terminal') {
          if (!session || input.childCloseObserved !== true || input.terminalObserved !== true ||
              !['succeeded', 'failed', 'interrupted'].includes(input.terminalOutcome)) {
            throw new Error('terminal worker evidence is incomplete or not bound to a started session');
          }
          if ((session.childCloseObserved || session.terminalObserved) &&
              (session.childCloseObserved !== input.childCloseObserved ||
               session.terminalObserved !== input.terminalObserved ||
               session.terminalOutcome !== input.terminalOutcome)) {
            throw new Error('worker session terminal evidence conflicts with persisted evidence');
          }
          session.childCloseObserved = true;
          session.terminalObserved = true;
          session.terminalOutcome = input.terminalOutcome;
        } else {
          throw new TypeError('worker session phase is invalid');
        }
        const at = makeNow();
        record.workerAttempt.sessionId = sessionId;
        record.timestamps.updatedAt = at;
        record.history.push({
          at, from: record.status, to: record.status,
          action: input.phase === 'started' ? 'worker_session_started' : 'worker_session_terminal',
          attemptId, sessionId,
          providerId: session.providerId || record.workerAttempt.providerId,
          modelId: session.modelId || record.workerAttempt.modelId || null,
          ...(input.phase === 'terminal' ? {
            childCloseObserved: true, terminalObserved: true,
            terminalOutcome: input.terminalOutcome,
          } : {}),
        });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: record.workerAttempt };
      });
    },
    attachCheckpoint(taskId, checkpointRef) {
      validId(taskId, 'taskId');
      const reference = validString(checkpointRef, 'checkpointRef', 512);
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        if (TERMINAL.has(record.status)) throw new Error('cannot attach checkpoint to a terminal task');
        if (record.checkpointRef === reference) return { changed: false, value: record };
        const at = makeNow();
        record.checkpointRef = reference;
        record.timestamps.updatedAt = at;
        record.history.push({ at, from: record.status, to: record.status, action: 'checkpoint_saved' });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: record };
      });
    },
    recordReview(taskId, review) {
      validId(taskId, 'taskId');
      if (!review || typeof review !== 'object' || Array.isArray(review)) throw new TypeError('review is invalid');
      const reviewerId = validId(review.reviewerId, 'reviewerId');
      if (!['accept', 'reject'].includes(review.decision)) throw new TypeError('review decision is invalid');
      if (typeof review.artifactDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(review.artifactDigest)) {
        throw new TypeError('review artifactDigest must be SHA-256');
      }
      const findings = review.findings === undefined ? [] :
        listOfStrings(review.findings, 'findings', 128, 2048);
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record) throw new Error(`unknown task: ${taskId}`);
        if (record.reviewResult) {
          const proposed = {
            reviewerId, decision: review.decision,
            artifactDigest: review.artifactDigest.toLowerCase(), findings,
          };
          const existing = {
            reviewerId: record.reviewResult.reviewerId, decision: record.reviewResult.decision,
            artifactDigest: record.reviewResult.artifactDigest, findings: record.reviewResult.findings,
          };
          if (canonical(proposed) === canonical(existing)) return { changed: false, value: record.reviewResult };
          throw new Error('task already has a different review result');
        }
        if (record.status !== 'REVIEW_REQUIRED') throw new Error('task is not awaiting review');
        if (reviewerId === record.assignedAgent) throw new Error('worker cannot review its own task');
        const at = makeNow();
        const result = {
          reviewerId, decision: review.decision,
          artifactDigest: review.artifactDigest.toLowerCase(), findings, reviewedAt: at,
        };
        record.reviewResult = result;
        const from = record.status;
        record.status = review.decision === 'accept' ? 'APPROVED' : 'FAILED';
        record.timestamps.updatedAt = at;
        record.timestamps.reviewedAt = at;
        if (review.decision === 'reject') {
          record.failureInfo = {
            code: 'review.rejected',
            message: findings.join('; ').slice(0, 2048) || 'independent review rejected task',
            reviewerId,
            artifactDigest: review.artifactDigest.toLowerCase(),
            findings: findings.slice(),
          };
        }
        record.history.push({ at, from, to: record.status, action: 'review_recorded' });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: result };
      });
    },
    clearRejectedReviewForRetry(taskId, expectedArtifactDigest) {
      validId(taskId, 'taskId');
      if (typeof expectedArtifactDigest !== 'string' ||
          !/^[a-f0-9]{64}$/i.test(expectedArtifactDigest)) {
        throw new TypeError('expected review artifactDigest must be SHA-256');
      }
      return transact((doc) => {
        const record = doc.records.find((item) => item.taskId === taskId);
        if (!record || record.status !== 'FAILED' ||
            !record.reviewResult || record.reviewResult.decision !== 'reject' ||
            record.failureInfo && record.failureInfo.code !== 'review.rejected' ||
            record.reviewResult.artifactDigest !== expectedArtifactDigest.toLowerCase()) {
          throw new Error('only the matching rejected review can be cleared for bounded retry');
        }
        const at = makeNow();
        const priorReviewerId = record.reviewResult.reviewerId;
        record.reviewResult = null;
        record.timestamps.reviewedAt = null;
        record.timestamps.updatedAt = at;
        record.history.push({
          at, from: record.status, to: record.status,
          action: 'rejected_review_cleared_for_retry',
          priorReviewerId,
          artifactDigest: expectedArtifactDigest.toLowerCase(),
        });
        record.history = record.history.slice(-MAX_HISTORY);
        return { changed: true, value: record };
      });
    },
    getProjectState() {
      const doc = readDocument();
      return doc.projectState === undefined ? null : clone(doc.projectState);
    },
    writeProjectState(projectState, guard, expectedRevision) {
      if (!projectState || typeof projectState !== 'object' || Array.isArray(projectState)) {
        throw new TypeError('projectState must be a JSON object');
      }
      if (guard !== undefined && typeof guard !== 'function') {
        throw new TypeError('projectState commit guard must be a function');
      }
      if (expectedRevision !== undefined &&
          (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)) {
        throw new TypeError('expected project state revision must be a non-negative safe integer');
      }
      let serialized;
      try { serialized = canonical(projectState); }
      catch (_) { throw new TypeError('projectState must be JSON serializable'); }
      if (Buffer.byteLength(serialized, 'utf8') > MAX_PROJECT_STATE_BYTES) {
        throw new RangeError('projectState exceeds the bounded project state limit');
      }
      const detached = JSON.parse(serialized);
      return transact((doc) => {
        if (expectedRevision !== undefined && doc.revision !== expectedRevision) {
          throw Object.assign(new Error('project state revision changed before commit'), {
            code: 'ledger.revision_conflict',
            expectedRevision,
            actualRevision: doc.revision,
          });
        }
        if (guard) guard();
        if (canonical(doc.projectState === undefined ? null : doc.projectState) === serialized) {
          return { changed: false, value: detached };
        }
        doc.projectState = detached;
        return { changed: true, value: detached };
      });
    },
    get(taskId) {
      validId(taskId, 'taskId');
      const doc = readDocument();
      const record = doc.records.find((item) => item.taskId === taskId);
      return record ? recordSnapshot(record) : null;
    },
    list() { return readDocument().records.map(recordSnapshot); },
    snapshot() {
      const doc = readDocument();
      return {
        version: 1,
        revision: doc.revision,
        projectState: doc.projectState === undefined ? null : clone(doc.projectState),
        tasks: doc.records.map(recordSnapshot),
      };
    },
    close() { closed = true; },
  });
}

function validModelRoute(route) {
  const policy = route && route.policy;
  if (!route || typeof route !== 'object' || Array.isArray(route) || route.version !== 1 ||
      (route.requestedProviderId !== null && (typeof route.requestedProviderId !== 'string' || !route.requestedProviderId)) ||
      (route.requestedModel !== null && (typeof route.requestedModel !== 'string' || route.requestedModel.length > 256)) ||
      typeof route.selectedProviderId !== 'string' || !route.selectedProviderId ||
      typeof route.selectedModelId !== 'string' || !route.selectedModelId ||
      !Array.isArray(route.fallbackOrder) || route.fallbackOrder.length < 1 || route.fallbackOrder.length > 64 ||
      !Number.isSafeInteger(route.selectedOrderIndex) || route.selectedOrderIndex < 0 ||
      route.selectedOrderIndex >= route.fallbackOrder.length ||
      !Array.isArray(route.requiredCapabilities) || route.requiredCapabilities.length > 32 ||
      route.requiredCapabilities.some((value) => typeof value !== 'string' || !value || value.length > 64) ||
      new Set(route.requiredCapabilities).size !== route.requiredCapabilities.length ||
      typeof route.selectionReason !== 'string' || route.selectionReason.length > 256 ||
      (route.fallbackReason !== null && (typeof route.fallbackReason !== 'string' || route.fallbackReason.length > 256)) ||
      typeof route.selectedAt !== 'string' || !Number.isFinite(Date.parse(route.selectedAt)) ||
      (policy !== undefined &&
       (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
         typeof policy.primaryModel !== 'string' ||
         !/^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/.test(policy.primaryModel) ||
         !Array.isArray(policy.gptFallbackModels) || policy.gptFallbackModels.length > 64 ||
         policy.gptFallbackModels.some((model) =>
           typeof model !== 'string' ||
           !/^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/.test(model)) ||
        typeof policy.allowSecondaryProviders !== 'boolean'))) return false;
  const seen = new Set();
  for (const candidate of route.fallbackOrder) {
    if (!candidate || typeof candidate.providerId !== 'string' || !candidate.providerId ||
        typeof candidate.modelId !== 'string' || !candidate.modelId ||
        !Number.isFinite(candidate.priority) || candidate.priority < 0 || candidate.priority > 10000 ||
        ((candidate.accountRef !== undefined || candidate.serviceProfileId !== undefined) &&
          !validExecutionBinding({
            providerId: candidate.providerId, modelId: candidate.modelId,
            accountRef: candidate.accountRef, serviceProfileId: candidate.serviceProfileId,
          }))) return false;
    const key = `${candidate.providerId}\0${candidate.modelId}\0${candidate.accountRef || ''}\0${candidate.serviceProfileId || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  const selected = route.fallbackOrder[route.selectedOrderIndex];
  return selected.providerId === route.selectedProviderId && selected.modelId === route.selectedModelId;
}

function validExecutionBinding(binding) {
  return Boolean(binding && typeof binding === 'object' && !Array.isArray(binding) &&
    typeof binding.providerId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(binding.providerId) &&
    typeof binding.modelId === 'string' &&
    /^[A-Za-z0-9._:-]{1,128}(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/.test(binding.modelId) &&
    typeof binding.accountRef === 'string' && /^acctref_[a-f0-9]{32}$/.test(binding.accountRef) &&
    typeof binding.serviceProfileId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(binding.serviceProfileId) &&
    Object.keys(binding).every((key) => ['providerId', 'modelId', 'accountRef', 'serviceProfileId'].includes(key)));
}

module.exports = { createPersistentTaskLedger, STATUSES, MAX_TASKS, MAX_HISTORY, MAX_FILE_BYTES };
