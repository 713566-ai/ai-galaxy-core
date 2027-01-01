'use strict';

function createReviewerAgent(options = {}) {
  const id = options.id || 'independent-reviewer';
  const review = options.review;
  if (typeof review !== 'function') {
    throw new TypeError('an independent review implementation is required');
  }
  async function inspect(input) {
    if (!input || !input.task || !Array.isArray(input.changes) ||
        input.developerId === id || input.testerId === id) {
      throw Object.assign(new Error('reviewer must be distinct and receive task, changes, and reports'), {
        code: 'reviewer.identity_or_input_invalid',
      });
    }
    const result = await review({
      task: input.task,
      plan: input.plan,
      changes: input.changes,
      implementationResult: input.implementationResult,
      verificationResult: input.verificationResult,
      reviewerId: id,
      workerId: input.developerId,
      testerId: input.testerId,
      artifactDigest: input.artifactDigest,
    });
    const decisionMap = {
      PASS: 'pass', REJECT: 'reject', NEEDS_CHANGES: 'needs_changes',
      accept: 'pass', reject: 'reject', needs_changes: 'needs_changes',
    };
    if (!result || !decisionMap[result.decision]) {
      throw Object.assign(new Error('reviewer returned an invalid decision'), {
        code: 'reviewer.invalid_decision',
      });
    }
    return Object.freeze({
      reviewerId: id,
      decision: decisionMap[result.decision],
      findings: Array.isArray(result.findings) ? result.findings.slice() : [],
      summary: typeof result.summary === 'string' ? result.summary : '',
      artifactDigest: input.artifactDigest,
    });
  }
  return Object.freeze({ id, inspect });
}

module.exports = { createReviewerAgent };
