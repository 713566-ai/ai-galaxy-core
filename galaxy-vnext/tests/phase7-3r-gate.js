'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { REQUIRED_CRITERIA, evaluatePhase73Gate } = require('../agents/engineering/phase73Gate');

const root = path.join(__dirname, '.phase7-3r-gate-tmp');

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function completeEvidence() {
  const evidence = {};
  const { EXPECTED_EVIDENCE } = require('../agents/engineering/phase73Gate');
  for (const criterionId of REQUIRED_CRITERIA) {
    const references = [];
    for (const relative of EXPECTED_EVIDENCE[criterionId]) {
      const file = path.join(root, relative);
      const bytes = Buffer.from(`reviewed evidence for ${criterionId}: ${relative}\n`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
      references.push({
        path: relative,
        kind: criterionId === 'independent_gate_review' ? 'signed_review' : 'verification',
        sha256: digest(bytes),
        signature: `fixture:${criterionId}`,
      });
    }
    evidence[criterionId] = { status: 'satisfied', references };
  }
  evidence.independent_gate_review.implementerId = 'implementation-owner';
  evidence.independent_gate_review.reviewerId = 'independent-reviewer';
  evidence.independent_gate_review.decision = 'accept';
  return evidence;
}

try {
  const { EXPECTED_EVIDENCE } = require('../agents/engineering/phase73Gate');
  assert.equal(Object.isFrozen(EXPECTED_EVIDENCE), true);
  assert.equal(Object.isFrozen(EXPECTED_EVIDENCE.kernel_journal_and_event_integrity), true);
  assert.throws(() => EXPECTED_EVIDENCE.kernel_journal_and_event_integrity.push('evidence/forged.txt'),
    TypeError, 'callers cannot mutate the gate-required evidence path set');
  fs.rmSync(root, { recursive: true, force: true });

  const absentEvidence = evaluatePhase73Gate({
    repositoryRoot: root,
    evaluatedAt: '2026-12-29T00:00:00.000Z',
  });
  assert.equal(absentEvidence.decision, 'NO_GO');
  assert.equal(absentEvidence.autonomousExecutionAuthorized, false);
  assert.equal(absentEvidence.blockers.length, REQUIRED_CRITERIA.length + 1);

  const evidence = completeEvidence();
  const unsigned = evaluatePhase73Gate({
    repositoryRoot: root,
    evidence,
    evaluatedAt: '2026-12-29T00:00:01.000Z',
  });
  assert.equal(unsigned.decision, 'NO_GO', 'evidence without a trusted verifier must not pass');

  const verifier = ({ reference }) => reference.signature === `fixture:${reference.path.split('/').at(-1).slice(0, -4)}`;
  const boundedOnly = evaluatePhase73Gate({
    repositoryRoot: root,
    evidence,
    verifyEvidence: verifier,
    implementationStatus: 'partial',
    verificationStatus: 'bounded_component_evidence',
  });
  assert.equal(boundedOnly.decision, 'NO_GO',
    'complete-looking component evidence is not a gate-level implementation/review');
  const pass = evaluatePhase73Gate({
    repositoryRoot: root,
    evidence,
    verifyEvidence: verifier,
    implementationStatus: 'complete',
    verificationStatus: 'independently_verified',
    evaluatedAt: '2026-12-29T00:00:02.000Z',
  });
  assert.equal(pass.decision, 'PASS');
  assert.equal(pass.acceptanceStatus, 'accepted');
  assert.equal(pass.autonomousExecutionAuthorized, false, 'gate acceptance is not execution authorization');
  assert.match(pass.decisionId, /^[a-f0-9]{64}$/);

  const substituted = { ...evidence,
    kernel_journal_and_event_integrity: {
      ...evidence.kernel_journal_and_event_integrity,
      references: [{
        path: 'evidence/substituted-kernel-proof.txt',
        kind: 'verification',
        sha256: digest(Buffer.from('substituted evidence\\n')),
        signature: 'fixture:kernel_journal_and_event_integrity',
      }],
    },
  };
  fs.writeFileSync(path.join(root, 'evidence/substituted-kernel-proof.txt'),
    'substituted evidence\\n');
  const substitutedResult = evaluatePhase73Gate({
    repositoryRoot: root,
    evidence: substituted,
    verifyEvidence: verifier,
    implementationStatus: 'complete',
    verificationStatus: 'independently_verified',
  });
  assert.equal(substitutedResult.decision, 'NO_GO',
    'arbitrary verifier-approved files cannot replace criterion-specific evidence');
  assert.ok(substitutedResult.blockers.some((item) =>
    item.criterionId === 'kernel_journal_and_event_integrity' &&
    item.reasons.some((reason) => reason.includes('required criterion evidence is missing'))));

  const incomplete = { ...evidence };
  delete incomplete.coordinated_backup_and_restore_consistency;
  const noGo = evaluatePhase73Gate({
    repositoryRoot: root,
    evidence: incomplete,
    verifyEvidence: verifier,
  });
  assert.equal(noGo.decision, 'NO_GO');
  assert.ok(noGo.blockers.some((item) =>
    item.criterionId === 'coordinated_backup_and_restore_consistency'));

  const changed = { ...evidence };
  changed.kernel_journal_and_event_integrity = {
    ...evidence.kernel_journal_and_event_integrity,
    references: [{
      ...evidence.kernel_journal_and_event_integrity.references[0],
      sha256: '0'.repeat(64),
    }],
  };
  assert.equal(evaluatePhase73Gate({
    repositoryRoot: root,
    evidence: changed,
    verifyEvidence: verifier,
  }).decision, 'NO_GO');

  const forgedReview = { ...evidence, independent_gate_review: {
    ...evidence.independent_gate_review,
    reviewerId: 'implementation-owner',
  } };
  assert.equal(evaluatePhase73Gate({
    repositoryRoot: root,
    evidence: forgedReview,
    verifyEvidence: verifier,
  }).decision, 'NO_GO');

  console.log('Phase 7.3-R authoritative gate: PASS and NO-GO scenarios verified');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
