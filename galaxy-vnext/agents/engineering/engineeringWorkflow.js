'use strict';

const { createTaskAdmission } = require('./taskAdmission');
const { MAX_TASKS } = require('./taskQueue');
const { validateTaskEvidence } = require('./taskEvidence');
const { createReviewGate } = require('./reviewGate');

const MAX_REQUIREMENTS = 128;
const MAX_REQUIREMENT_ID_LENGTH = 128;
const REQUIREMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

function createEngineeringWorkflow(limits, options = {}) {
  const admission = createTaskAdmission(limits);
  const configuredLimits = { ...admission.snapshot().ledger.limits };
  // Queue capacity bounds the maximum number of review records, so result
  // bookkeeping cannot fail after an admission has already been completed.
  const reviewGate = createReviewGate({ maxResults: MAX_TASKS });
  const requirementsByTask = new Map();
  const artifactVerifier = options && options.artifactEvidenceVerifier;

  function copyTask(task) {
    return { ...task, dependencies: task.dependencies.slice(), budgetRequest: { ...task.budgetRequest } };
  }

  function validateRequirements(requirements) {
    if (!Array.isArray(requirements) || requirements.length === 0 ||
        requirements.length > MAX_REQUIREMENTS) {
      throw new TypeError(`acceptanceRequirements must contain 1 to ${MAX_REQUIREMENTS} IDs`);
    }
    const seen = new Set();
    for (const id of requirements) {
      if (typeof id !== 'string' || id.length === 0 || id.length > MAX_REQUIREMENT_ID_LENGTH ||
          !REQUIREMENT_ID_PATTERN.test(id)) {
        throw new TypeError('acceptance requirement IDs must be valid bounded IDs');
      }
      if (seen.has(id)) throw new TypeError('acceptance requirement IDs must be unique');
      seen.add(id);
    }
    return requirements.slice();
  }

  return {
    submit(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new TypeError('submission must be an object');
      }
      const allowed = ['taskId', 'text', 'dependencies', 'acceptanceRequirements', 'budgetRequest'];
      if (Object.keys(input).some((key) => !allowed.includes(key)) ||
          !Object.prototype.hasOwnProperty.call(input, 'acceptanceRequirements') ||
          !Object.prototype.hasOwnProperty.call(input, 'budgetRequest')) {
        throw new TypeError('submission requires taskId, acceptanceRequirements, and budgetRequest');
      }
      const requirements = validateRequirements(input.acceptanceRequirements);
      const task = admission.submit({
        taskId: input.taskId,
        ...(input.text === undefined ? {} : { text: input.text }),
        ...(input.dependencies === undefined ? {} : { dependencies: input.dependencies }),
        reservation: input.budgetRequest,
      });
      requirementsByTask.set(input.taskId, requirements);
      return copyTask(task);
    },
    listReady() {
      return admission.listReady().map(copyTask);
    },
    claim(taskId, workerId) {
      return copyTask(admission.claim(taskId, workerId));
    },
    submitCompletion(taskId, evidenceJson, actualUsage, artifactPath) {
      const task = admission.getTask(taskId);
      if (task.status !== 'claimed') throw new Error(`Task is not claimed: ${taskId}`);
      const validation = validateTaskEvidence(evidenceJson);
      if (!validation.ok) throw new TypeError(`Invalid task evidence: ${validation.error}`);
      if (validation.record.taskId !== taskId) throw new TypeError('Evidence taskId does not match submission');
      const required = requirementsByTask.get(taskId);
      const supplied = validation.record.acceptanceRequirements;
      if (required.length !== supplied.length ||
          required.some((id) => !supplied.includes(id))) {
        throw new TypeError('Evidence acceptance requirements do not match submission');
      }
      if (!artifactVerifier || typeof artifactVerifier.verify !== 'function') {
        throw new Error('Artifact evidence verifier is not configured');
      }
      artifactVerifier.verify(artifactPath, validation.record.artifactDigest);
      const completed = admission.complete(taskId, actualUsage);
      const review = reviewGate.submit({
        taskId,
        authorId: task.workerId,
        artifactDigest: validation.record.artifactDigest,
      });
      return { task: copyTask(completed), evidence: validation.record, review: { ...review } };
    },
    review(taskId, reviewerId, decision, note) {
      return { ...reviewGate.review(taskId, reviewerId, decision, note) };
    },
    block(taskId) {
      return copyTask(admission.block(taskId));
    },
    requeue(taskId) {
      return copyTask(admission.requeue(taskId));
    },
    getTask(taskId) {
      return copyTask(admission.getTask(taskId));
    },
    getReview(taskId) {
      const result = reviewGate.getResult(taskId);
      return result && { ...result, review: result.review && { ...result.review } };
    },
    snapshot() {
      const gate = reviewGate.snapshot();
      return {
        admission: admission.snapshot(),
        reviews: gate.results.map((result) => ({
          ...result,
          review: result.review && { ...result.review },
        })),
        reviewerIdentityIsCallerAssertion: true,
        evidenceVerified: false,
        artifactsInspected: false,
        changesApplied: false,
      };
    },
    exportCheckpoint() {
      const checkpoint = {
        version: 1,
        admission: JSON.parse(admission.exportCheckpoint()),
        reviewGate: JSON.parse(reviewGate.exportCheckpoint()),
        requirements: Array.from(requirementsByTask.entries())
          .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
          .map(([taskId, ids]) => ({ taskId, ids: ids.slice().sort() })),
      };
      const json = JSON.stringify(checkpoint);
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      return json;
    },
    restoreCheckpoint(json) {
      if (typeof json !== 'string') throw new TypeError('checkpoint must be a JSON string');
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      let value;
      try { value = JSON.parse(json); } catch (_) { throw new TypeError('checkpoint must contain valid JSON'); }
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.keys(value).sort().join(',') !== 'admission,requirements,reviewGate,version' ||
          value.version !== 1 || !Array.isArray(value.requirements)) {
        throw new TypeError('unsupported or invalid checkpoint');
      }
      const nextAdmission = createTaskAdmission(configuredLimits);
      nextAdmission.restoreCheckpoint(JSON.stringify(value.admission));
      const nextGate = createReviewGate({ maxResults: MAX_TASKS });
      nextGate.restoreCheckpoint(JSON.stringify(value.reviewGate));
      const taskList = nextAdmission.snapshot().tasks;
      const taskMap = new Map(taskList.map((task) => [task.taskId, task]));
      const requirements = new Map();
      let previous = '';
      for (const entry of value.requirements) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
            Object.keys(entry).sort().join(',') !== 'ids,taskId' ||
            typeof entry.taskId !== 'string' || (previous && entry.taskId <= previous) ||
            !taskMap.has(entry.taskId) || requirements.has(entry.taskId)) {
          throw new TypeError('invalid workflow requirements entry');
        }
        const ids = validateRequirements(entry.ids);
        if (ids.some((id, i) => i && ids[i - 1] >= id)) {
          throw new TypeError('acceptance requirements must be sorted');
        }
        previous = entry.taskId;
        requirements.set(entry.taskId, ids);
      }
      if (requirements.size !== taskMap.size) throw new TypeError('task and requirement entries do not match');
      const reviewResults = nextGate.snapshot().results;
      const reviews = new Map(reviewResults.map((result) => [result.taskId, result]));
      if (reviews.size !== reviewResults.length) throw new TypeError('duplicate review result');
      for (const task of taskList) {
        const result = reviews.get(task.taskId);
        if (task.status === 'completed') {
          if (!result || result.authorId !== task.workerId) {
            throw new TypeError('completed task and review result do not match');
          }
        } else if (result) throw new TypeError('noncompleted task has a review result');
      }
      if (reviews.size !== taskList.filter((task) => task.status === 'completed').length) {
        throw new TypeError('unmatched review result');
      }
      admission.restoreCheckpoint(JSON.stringify(value.admission));
      reviewGate.restoreCheckpoint(JSON.stringify(value.reviewGate));
      requirementsByTask.clear();
      for (const [id, ids] of requirements) requirementsByTask.set(id, ids);
      return this.exportCheckpoint();
    },
  };
}

module.exports = { createEngineeringWorkflow };
