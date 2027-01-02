'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const { createTechnologyIntelligence, EVALUATION_RECOMMENDATIONS } = require('../technology-intelligence/engine');
const { validateEvaluationResult } = require('../technology-intelligence/evaluation/evaluationSchema');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function addFullTech(ti, id = 'full-1', overrides = {}) {
  return ti.addKnowledge({
    source: 'manual',
    externalId: id,
    name: 'Galaxy Deterministic Agent Runtime',
    description: 'Lightweight deterministic multi-agent simulation runtime with WAL storage and memory graph for edge devices.',
    url: `https://github.com/org/${id}`,
    language: 'JavaScript',
    platforms: ['linux', 'android', 'termux'],
    categories: ['autonomous_agents', 'simulation_and_world_engines'],
    tags: ['agent', 'multi-agent', 'deterministic', 'wal', 'lightweight'],
    purpose: 'Deterministic execution of autonomous agents on edge and Android',
    capabilities: ['deterministic-replay', 'wal-storage', 'agent-memory'],
    knownLimitations: [],
    dependencies: ['zod'],
    license: { key: 'mit', name: 'MIT License', spdxId: 'MIT' },
    timestamps: {
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      pushedAt: '2026-12-15T00:00:00.000Z',
    },
    ...overrides,
  }, { nowMs: FIXED_NOW }).record;
}

async function run() {
  const results = [];

  results.push(await test('1. Evaluate technology with complete metadata', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'full-1');

      const ev = ti.evaluateTechnology('manual:full-1', { nowMs: FIXED_NOW });
      assert.equal(validateEvaluationResult(ev).valid, true);
      assert.ok(ev.overallScore >= 75);
      assert.equal(ev.confidence, 100);
      assert.equal(ev.recommendation, 'suitable_for_prototype');
      assert.equal(ev.approvalGranted, false);
      assert.equal(ev.compatibilityReport.integrationAssumed, false);
      assert.ok(Object.keys(ev.componentScores).length === 10);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('2. Handle missing metadata with unknowns and reduced confidence', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 'sparse-1',
        name: 'Opaque Tool',
        url: 'https://github.com/org/opaque-tool',
      }, { nowMs: FIXED_NOW });

      const ev = ti.evaluateTechnology('manual:sparse-1', { nowMs: FIXED_NOW });
      assert.ok(ev.confidence < 40);
      assert.ok(ev.unknowns.includes('description'));
      assert.ok(ev.unknowns.includes('purpose'));
      assert.ok(ev.unknowns.includes('verified_license'));
      assert.equal(ev.recommendation, 'insufficient_information');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('3. Deterministic re-evaluation produces identical results', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'det-1');

      const ev1 = ti.evaluateTechnology('manual:det-1', { nowMs: FIXED_NOW });
      const ev2 = ti.evaluateTechnology('manual:det-1', { nowMs: FIXED_NOW });
      assert.deepEqual(ev1, ev2);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('4. Confidence calculation reflects evidence completeness', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'conf-full');
      ti.addKnowledge({
        source: 'manual',
        externalId: 'conf-partial',
        name: 'Partial Tech',
        description: 'Has description and language only',
        url: 'https://github.com/org/partial-tech',
        language: 'JavaScript',
      }, { nowMs: FIXED_NOW });

      const evFull = ti.evaluateTechnology('manual:conf-full', { nowMs: FIXED_NOW });
      const evPart = ti.evaluateTechnology('manual:conf-partial', { nowMs: FIXED_NOW });
      assert.ok(evFull.confidence > evPart.confidence);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('5. Architectural compatibility analysis across Galaxy directions', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'compat-good');
      addFullTech(ti, 'compat-bad', {
        name: 'Windows GPU Cluster Tool',
        description: 'Requires Windows cluster',
        language: 'Python',
        platforms: ['windows-only'],
        categories: [],
        tags: [],
        purpose: 'Windows desktop automation',
        capabilities: ['gui-macro'],
        knownLimitations: ['non-deterministic', 'gpu-required'],
      });

      const evGood = ti.evaluateTechnology('manual:compat-good', { nowMs: FIXED_NOW });
      const evBad = ti.evaluateTechnology('manual:compat-bad', { nowMs: FIXED_NOW });
      assert.ok(evGood.compatibilityReport.matchedDirections.length >= 3);
      assert.ok(evGood.componentScores.architecturalCompatibility.score > evBad.componentScores.architecturalCompatibility.score);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('6. License risk classification & preliminary disclaimer', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'lic-mit', { license: { spdxId: 'MIT' } });
      addFullTech(ti, 'lic-gpl', { license: { spdxId: 'AGPL-3.0' } });
      addFullTech(ti, 'lic-none', { license: null });

      const evMit = ti.evaluateTechnology('manual:lic-mit', { nowMs: FIXED_NOW });
      const evGpl = ti.evaluateTechnology('manual:lic-gpl', { nowMs: FIXED_NOW });
      const evNone = ti.evaluateTechnology('manual:lic-none', { nowMs: FIXED_NOW });

      assert.ok(evMit.componentScores.licenseRisk.score > evGpl.componentScores.licenseRisk.score);
      assert.ok(evMit.componentScores.licenseRisk.score > evNone.componentScores.licenseRisk.score);
      assert.equal(evGpl.recommendation, 'not_recommended');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('7. Dependency risk analysis', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'dep-zero', { dependencies: [] });
      addFullTech(ti, 'dep-many', {
        dependencies: Array.from({ length: 20 }, (_, i) => `pkg-${i}`),
      });

      const evZero = ti.evaluateTechnology('manual:dep-zero', { nowMs: FIXED_NOW });
      const evMany = ti.evaluateTechnology('manual:dep-many', { nowMs: FIXED_NOW });
      assert.ok(evZero.componentScores.dependencyRisk.score > evMany.componentScores.dependencyRisk.score);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('8. Security risk signals without false safety claims', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'sec-clean');
      addFullTech(ti, 'sec-vuln', {
        knownLimitations: ['known CVE-2025-0001 unsafe deserialization'],
        timestamps: { createdAt: '2020-01-01T00:00:00.000Z', pushedAt: '2021-01-01T00:00:00.000Z' },
      });

      const evClean = ti.evaluateTechnology('manual:sec-clean', { nowMs: FIXED_NOW });
      const evVuln = ti.evaluateTechnology('manual:sec-vuln', { nowMs: FIXED_NOW });

      // Absence of negative signals must never produce 100 ("proven safe")
      assert.ok(evClean.componentScores.securityRisk.score < 100);
      assert.ok(evClean.componentScores.securityRisk.explanation.includes('not a security audit'));
      assert.ok(evVuln.componentScores.securityRisk.score < evClean.componentScores.securityRisk.score);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('9. Evaluation history preserved across updates without overwriting confirmedFacts', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'hist-1', { purpose: 'unknown', capabilities: [] });
      const factsBefore = JSON.stringify(ti.getKnowledge('manual:hist-1').confirmedFacts);

      const ev1 = ti.evaluateTechnology('manual:hist-1', { nowMs: FIXED_NOW });
      ti.updateKnowledge('manual:hist-1', {
        purpose: 'Deterministic agent orchestration',
        capabilities: ['replay', 'wal-integration'],
      }, { nowMs: FIXED_NOW + 1000 });
      const ev2 = ti.evaluateTechnology('manual:hist-1', { nowMs: FIXED_NOW + 2000 });

      const rec = ti.getKnowledge('manual:hist-1');
      assert.equal(rec.analysis.evaluationHistory.length, 2);
      assert.ok(ev2.confidence >= ev1.confidence);
      assert.equal(JSON.stringify(rec.confirmedFacts), factsBefore, 'confirmedFacts must not be overwritten by analytics');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10. Compare multiple technologies deterministically', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'cmp-best');
      addFullTech(ti, 'cmp-weak', {
        language: 'Python',
        platforms: ['windows-only'],
        license: { spdxId: 'GPL-3.0' },
        dependencies: Array.from({ length: 18 }, (_, i) => `d-${i}`),
      });

      const cmp = ti.compareTechnologies(['manual:cmp-weak', 'manual:cmp-best'], { nowMs: FIXED_NOW });
      assert.equal(cmp.comparedCount, 2);
      assert.equal(cmp.winnerId, 'manual:cmp-best');
      assert.equal(cmp.ranking[0].rank, 1);
      assert.equal(cmp.ranking[1].rank, 2);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('11. Recommendation validity across scenarios', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'rec-proto');
      addFullTech(ti, 'rec-not', { license: { spdxId: 'GPL-3.0' } });
      ti.addKnowledge({ source: 'manual', externalId: 'rec-insuff', name: 'X', url: 'https://github.com/org/x' });

      const ev1 = ti.evaluateTechnology('manual:rec-proto', { nowMs: FIXED_NOW });
      const ev2 = ti.evaluateTechnology('manual:rec-not', { nowMs: FIXED_NOW });
      const ev3 = ti.evaluateTechnology('manual:rec-insuff', { nowMs: FIXED_NOW });

      assert.ok(EVALUATION_RECOMMENDATIONS.includes(ev1.recommendation));
      assert.equal(ev1.recommendation, 'suitable_for_prototype');
      assert.equal(ev2.recommendation, 'not_recommended');
      assert.equal(ev3.recommendation, 'insufficient_information');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('12. No automatic approval or integration; only indexed -> evaluated transition', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'status-1');
      assert.equal(ti.getKnowledge('manual:status-1').status, 'indexed');

      const ev = ti.evaluateTechnology('manual:status-1', { nowMs: FIXED_NOW });
      assert.equal(ev.approvalGranted, false);
      const rec = ti.getKnowledge('manual:status-1');
      assert.equal(rec.status, 'evaluated');
      assert.notEqual(rec.status, 'approved');
      assert.notEqual(rec.status, 'integrated');
      assert.equal(ti.getEvaluationStatus().autoApprovalEnabled, false);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('13. Offline evaluation & persistence reload', async () => {
    const dir = mkTmp();
    try {
      const kPath = path.join(dir, 'k.json');
      const ti1 = createTechnologyIntelligence({ knowledgeStorePath: kPath, networkEnabled: false });
      addFullTech(ti1, 'off-1');
      ti1.evaluateAll({ nowMs: FIXED_NOW });

      const ti2 = createTechnologyIntelligence({ knowledgeStorePath: kPath, networkEnabled: false });
      const loadedEv = ti2.getEvaluation('manual:off-1');
      assert.ok(loadedEv);
      assert.equal(loadedEv.technologyId, 'manual:off-1');
      assert.equal(ti2.getEvaluationStatus().offlineCapable, true);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('14. Isolation from SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase5c-iso',
        worldId: 'w-5c',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'iso-eval');
      ti.evaluateTechnology('manual:iso-eval', { nowMs: FIXED_NOW });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore, 'Evaluation must not mutate SimulationKernel or WorldState');
      k.close();

      const evalFiles = [
        'evaluationSchema.js',
        'compatibilityAnalyzer.js',
        'riskAnalyzer.js',
        'evaluationScorer.js',
        'evaluationEngine.js',
      ];
      for (const rel of evalFiles) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'technology-intelligence', 'evaluation', rel), 'utf8');
        assert.ok(!src.includes('kernel/kernel'), `${rel} must not import kernel/kernel`);
        assert.ok(!src.includes('persistence/'), `${rel} must not import persistence`);
        assert.ok(!src.includes('domain/worldState'), `${rel} must not import domain/worldState`);
        assert.ok(!src.includes('agents/'), `${rel} must not import agents`);
      }
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('15. evaluateAll enforces configured batch cap and reports truncation', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
        maxBatchSize: 2,
      });
      const ids = [];
      for (let i = 1; i <= 4; i += 1) {
        const externalId = `all-${i}`;
        ids.push(`manual:${externalId}`);
        addFullTech(ti, externalId);
      }

      const batch = ti.evaluateAll({ onlyIndexed: true, nowMs: FIXED_NOW });
      assert.equal(batch.requestedCount, 4);
      assert.equal(batch.evaluatedCount, 2);
      assert.equal(batch.truncated, true);
      assert.equal(batch.results.length, 2);

      const limited = ti.evaluateAll({ onlyIndexed: true, limit: 1, nowMs: FIXED_NOW });
      assert.equal(limited.requestedCount, 2);
      assert.equal(limited.evaluatedCount, 1);
      assert.equal(limited.truncated, true);

      const comparison = ti.compareTechnologies(ids, {
        reEvaluate: true,
        nowMs: FIXED_NOW,
      });
      assert.equal(comparison.requestedCount, 4);
      assert.equal(comparison.comparedCount, 2);
      assert.equal(comparison.truncated, true);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('16. Evaluation cache fingerprints knowledge-base inputs and scoring weights', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      addFullTech(ti, 'cache-fingerprint');

      const first = ti.evaluateTechnology('manual:cache-fingerprint').detailedReport;
      const second = ti.evaluateTechnology('manual:cache-fingerprint').detailedReport;
      assert.equal(second.evaluationId, first.evaluationId,
        'evaluation-only updatedAt changes must not invalidate an otherwise identical cache entry');

      const customWeights = {
        qualityScore: 0.50,
        securityScore: 0.10,
        architectureScore: 0.10,
        compatibilityScore: 0.08,
        licenseScore: 0.05,
        dependencyScore: 0.04,
        performanceScore: 0.04,
        benefitScore: 0.04,
        maintenanceScore: 0.03,
        integrationCostScore: 0.02,
      };
      const weighted = ti.evaluateTechnology('manual:cache-fingerprint', {
        weights: customWeights,
      }).detailedReport;
      assert.notEqual(weighted.inputFingerprint, first.inputFingerprint,
        'scoring weight changes must invalidate the cached evaluation');
      assert.notEqual(weighted.evaluationId, first.evaluationId);

      const weightedAgain = ti.evaluateTechnology('manual:cache-fingerprint', {
        weights: customWeights,
      }).detailedReport;
      assert.equal(weightedAgain.evaluationId, weighted.evaluationId,
        'identical knowledge and scoring inputs must reuse the cache entry');

      const reloadedTi = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      const afterReload = reloadedTi.evaluateTechnology('manual:cache-fingerprint', {
        weights: customWeights,
      }).detailedReport;
      assert.equal(afterReload.evaluationId, weighted.evaluationId,
        'rehydrating volatile enrichment timestamps must not invalidate the durable cache');
    } finally {
      rmrf(dir);
    }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 5.0-C Evaluation Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
