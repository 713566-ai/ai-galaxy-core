'use strict';

const MAX_TASK_ID_LENGTH = 256;
const MAX_ID_LENGTH = 256;
const DEFAULT_MAX_RESULTS = 10000;
const DEFAULT_MAX_NOTE_LENGTH = 1000;
const HARD_MAX_RESULTS = 10000;
const HARD_MAX_NOTE_LENGTH = 4096;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/i;
const DECISIONS = Object.freeze(['accept', 'reject']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validId(value, maxLength) {
  return typeof value === 'string' && value.length > 0 &&
    value.length <= maxLength && value.trim() === value;
}

function copyResult(result) {
  return {
    taskId: result.taskId,
    authorId: result.authorId,
    artifactDigest: result.artifactDigest,
    status: result.status,
    submittedAt: result.submittedAt,
    review: result.review ? { ...result.review } : null,
  };
}

/**
 * Bounded in-memory review bookkeeping only. Reviewer IDs are caller
 * assertions, not authentication or proof that a human/agent reviewed content.
 * This gate does not inspect artifacts or apply changes.
 */
function createReviewGate(options = {}) {
  if (!isRecord(options) ||
      Object.keys(options).some((key) => !['maxResults', 'maxNoteLength'].includes(key))) {
    throw new TypeError('options must contain only maxResults and maxNoteLength');
  }
  const maxResults = options.maxResults === undefined ? DEFAULT_MAX_RESULTS : options.maxResults;
  const maxNoteLength = options.maxNoteLength === undefined ? DEFAULT_MAX_NOTE_LENGTH : options.maxNoteLength;
  if (!Number.isSafeInteger(maxResults) || maxResults < 1 || maxResults > HARD_MAX_RESULTS) {
    throw new TypeError(`maxResults must be an integer between 1 and ${HARD_MAX_RESULTS}`);
  }
  if (!Number.isSafeInteger(maxNoteLength) || maxNoteLength < 0 || maxNoteLength > HARD_MAX_NOTE_LENGTH) {
    throw new TypeError(`maxNoteLength must be an integer between 0 and ${HARD_MAX_NOTE_LENGTH}`);
  }

  const results = new Map();

  return {
    exportCheckpoint() {
      const json = JSON.stringify({
        version: 1,
        results: Array.from(results.values()).map(copyResult),
      });
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      return json;
    },

    restoreCheckpoint(json) {
      if (typeof json !== 'string') throw new TypeError('checkpoint must be a JSON string');
      if (Buffer.byteLength(json, 'utf8') > 256 * 1024) throw new RangeError('Checkpoint exceeds maximum size');
      let value;
      try { value = JSON.parse(json); } catch (_) { throw new TypeError('checkpoint must contain valid JSON'); }
      if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'results,version' ||
          value.version !== 1 || !Array.isArray(value.results) || value.results.length > maxResults) {
        throw new TypeError('unsupported or invalid checkpoint');
      }
      const next = new Map();
      const submitted = new Set();
      value.results.forEach((item, index) => {
        if (!isRecord(item) || Object.keys(item).sort().join(',') !==
            'artifactDigest,authorId,review,status,submittedAt,taskId' ||
            !validId(item.taskId, MAX_TASK_ID_LENGTH) || !validId(item.authorId, MAX_ID_LENGTH) ||
            !DIGEST_PATTERN.test(item.artifactDigest) ||
            !Number.isSafeInteger(item.submittedAt) || item.submittedAt < 1 ||
            item.submittedAt > value.results.length || submitted.has(item.submittedAt) ||
            next.has(item.taskId)) {
          throw new TypeError('invalid review result');
        }
        submitted.add(item.submittedAt);
        let review = null;
        if (item.status === 'awaiting_review') {
          if (item.review !== null) throw new TypeError('invalid awaiting review result');
        } else if (item.status === 'accepted' || item.status === 'rejected') {
          const r = item.review;
          if (!isRecord(r) || Object.keys(r).sort().join(',') !== 'decision,note,reviewerId' ||
              !validId(r.reviewerId, MAX_ID_LENGTH) || r.reviewerId === item.authorId ||
              r.decision !== (item.status === 'accepted' ? 'accept' : 'reject') ||
              typeof r.note !== 'string' || r.note.length > maxNoteLength) {
            throw new TypeError('invalid reviewed result');
          }
          review = { reviewerId: r.reviewerId, decision: r.decision, note: r.note };
        } else throw new TypeError('invalid review status');
        next.set(item.taskId, {
          taskId: item.taskId, authorId: item.authorId,
          artifactDigest: item.artifactDigest.toLowerCase(), status: item.status,
          submittedAt: item.submittedAt, review,
        });
      });
      results.clear();
      for (const [id, result] of next) results.set(id, result);
      return this.exportCheckpoint();
    },

    submit(input) {
      if (!isRecord(input) ||
          Object.keys(input).sort().join(',') !== 'artifactDigest,authorId,taskId') {
        throw new TypeError('submission must contain taskId, authorId, and artifactDigest only');
      }
      const { taskId, authorId, artifactDigest } = input;
      if (!validId(taskId, MAX_TASK_ID_LENGTH)) throw new TypeError('invalid taskId');
      if (!validId(authorId, MAX_ID_LENGTH)) throw new TypeError('invalid authorId');
      if (typeof artifactDigest !== 'string' || !DIGEST_PATTERN.test(artifactDigest)) {
        throw new TypeError('artifactDigest must be a SHA-256 hex digest');
      }
      if (results.has(taskId)) throw new Error(`result already submitted for task: ${taskId}`);
      if (results.size >= maxResults) throw new Error('review result limit exceeded');
      const result = {
        taskId,
        authorId,
        artifactDigest: artifactDigest.toLowerCase(),
        status: 'awaiting_review',
        submittedAt: results.size + 1,
        review: null,
      };
      results.set(taskId, result);
      return copyResult(result);
    },

    review(taskId, reviewerId, decision, note = '') {
      if (!validId(taskId, MAX_TASK_ID_LENGTH)) throw new TypeError('invalid taskId');
      if (!validId(reviewerId, MAX_ID_LENGTH)) throw new TypeError('invalid reviewerId');
      if (!DECISIONS.includes(decision)) throw new TypeError('decision must be accept or reject');
      if (typeof note !== 'string' || note.length > maxNoteLength) {
        throw new TypeError(`note must be a string of at most ${maxNoteLength} characters`);
      }
      const result = results.get(taskId);
      if (!result) throw new Error(`unknown review task: ${taskId}`);
      if (result.status !== 'awaiting_review') throw new Error('result has already been reviewed');
      if (reviewerId === result.authorId) throw new Error('authors cannot review their own result');
      result.status = decision === 'accept' ? 'accepted' : 'rejected';
      result.review = { reviewerId, decision, note };
      return copyResult(result);
    },

    getResult(taskId) {
      const result = results.get(taskId);
      return result ? copyResult(result) : undefined;
    },

    snapshot() {
      return {
        results: Array.from(results.values()).map(copyResult),
        limits: { maxResults, maxNoteLength },
        reviewerIdentityIsCallerAssertion: true,
        inspectsArtifacts: false,
        appliesChanges: false,
      };
    },
  };
}

module.exports = {
  createReviewGate,
  MAX_TASK_ID_LENGTH,
  MAX_ID_LENGTH,
  HARD_MAX_RESULTS,
  HARD_MAX_NOTE_LENGTH,
};
