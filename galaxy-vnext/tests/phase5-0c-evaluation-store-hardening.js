'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EvaluationStore } = require('../technology-intelligence/evaluation/evaluationStore');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function makeReport(evaluationId, technologyId = 'tech:store', evaluatedAt = '2026-12-20T00:00:00.000Z') {
  return {
    evaluationId,
    technologyId,
    technologyVersion: '1.0.0',
    evaluatedAt,
    scoringVersion: '5.0-c.2',
    inputFingerprint: '0123456789abcdef',
    overallScore: 72,
    scores: { evaluationScore: 72 },
    confidence: 80,
    unknowns: [],
    evidence: [],
    risks: { criticalCount: 0 },
    incompatibilities: [],
    licenseInfo: { normalizedSpdx: 'MIT' },
    dependencyAnalysis: { directCount: 0 },
    benefitAnalysis: {},
    integrationCost: {},
    alternatives: [],
    recommendation: 'conditionally_recommended',
    blockReasons: [],
    warnings: [],
    requiredChecks: [],
    grantsAdoptionPermission: false,
    allowCodeExecution: false,
  };
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-evaluation-store-'));
  try {
    const storePath = path.join(root, 'evaluations.json');

    const store = new EvaluationStore(storePath);
    store.appendReport(makeReport('eval_one'));
    const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    assert.equal(saved.version, 2);
    assert.equal(saved.integrityDigest, digest(JSON.stringify(saved.reports)));

    const reopened = new EvaluationStore(storePath);
    assert.equal(reopened.getReport('eval_one').overallScore, 72);
    const detachedReport = reopened.getReport('eval_one');
    detachedReport.overallScore = 999;
    assert.equal(reopened.getReport('eval_one').overallScore, 72,
      'report getters must not expose mutable in-memory store objects');
    const detachedHistory = reopened.getHistoryForTechnology('tech:store');
    detachedHistory[0].overallScore = 888;
    assert.equal(reopened.getLatestForTechnology('tech:store').overallScore, 72);
    assert.equal(reopened.stats().integrityStatus, 'verified');

    const legacyPath = path.join(root, 'legacy-v1.json');
    const legacyReports = [makeReport('eval_legacy')];
    fs.writeFileSync(legacyPath, JSON.stringify({
      version: 1,
      updatedAt: '2026-12-20T00:00:00.000Z',
      integrityDigest: digest(JSON.stringify(legacyReports.map((item) => item.evaluationId))),
      reports: legacyReports,
    }));
    const legacy = new EvaluationStore(legacyPath);
    assert.equal(legacy.getReport('eval_legacy').technologyId, 'tech:store');
    assert.equal(legacy.stats().integrityStatus, 'verified_legacy');

    const tamperedPath = path.join(root, 'tampered-v2.json');
    const tampered = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    tampered.reports[0].overallScore = 99;
    fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
    const rejected = new EvaluationStore(tamperedPath);
    assert.equal(rejected.getReport('eval_one'), null);
    assert.equal(rejected.stats().corruptedSkipped, 1);
    assert.equal(rejected.stats().integrityStatus, 'corrupt');

    const originalBytes = fs.readFileSync(storePath, 'utf8');
    const faultFs = {
      ...fs,
      renameSync() {
        const error = new Error('injected rename failure');
        error.code = 'EIO';
        throw error;
      },
    };
    const faulted = new EvaluationStore(storePath, 30, { fs: faultFs });
    assert.throws(() => faulted.appendReport(makeReport(
      'eval_two', 'tech:store', '2026-12-21T00:00:00.000Z',
    )), (error) => error.code === 'EIO');
    assert.equal(fs.readFileSync(storePath, 'utf8'), originalBytes,
      'failed atomic replacement must preserve the previous durable file');
    assert.equal(faulted.getReport('eval_two'), null,
      'failed persistence must roll back the in-memory append');
    assert.ok(faulted.getReport('eval_one'));

    const boundedPath = path.join(root, 'bounded.json');
    const bounded = new EvaluationStore(boundedPath, 5, { maxReports: 2 });
    bounded.appendReport(makeReport('eval_old', 'tech:bounded', '2026-12-18T00:00:00.000Z'));
    bounded.appendReport(makeReport('eval_mid', 'tech:bounded', '2026-12-19T00:00:00.000Z'));
    bounded.appendReport(makeReport('eval_new', 'tech:bounded', '2026-12-20T00:00:00.000Z'));
    assert.equal(bounded.stats().totalReports, 2);
    assert.equal(bounded.getReport('eval_old'), null);
    assert.deepEqual(
      bounded.getHistoryForTechnology('tech:bounded').map((item) => item.evaluationId),
      ['eval_mid', 'eval_new'],
    );

    console.log('PASS Stage 5.0-C evaluation store: v2 content digest, v1 migration, tamper rejection, atomic rollback and bounded retention');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();
