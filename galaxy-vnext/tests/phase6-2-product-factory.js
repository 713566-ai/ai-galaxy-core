'use strict';

const fs = require('fs');
const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createRealEconomy } = require('../economy/real-economy');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const {
  createProductFactory,
  createLocalFileBuildAdapter,
  PRODUCT_TYPES,
  PRODUCT_STATUSES,
} = require('../economy/real-economy/product-factory');

async function phase62ProductFactoryTests() {
  const results = [];

  results.push(await test('1-5. Product Selector, Specification, Architecture, Task Decomposer & DAG validation', async () => {
    const dir = mkTmp();
    try {
      const pf = createProductFactory({ dataDir: dir });

      // Insufficient evidence -> needs_validation
      const weak = pf.selectProduct({
        candidates: [{ name: 'Unclear Idea', description: '', evidenceConfidence: 0.1 }],
      });
      assert.strictEqual(weak.product.status, 'needs_validation');

      // Confirmed candidate -> proposed
      const sel = pf.selectProduct({
        candidates: [{
          name: 'LogDigest CLI',
          description: 'Deterministic local log summarization developer tool',
          customerProblem: 'Developers spend too long scanning local crash logs',
          productType: 'developer_tool',
          evidenceConfidence: 0.85,
          commercialPotential: 0.8,
        }],
      });
      assert.strictEqual(sel.product.status, 'proposed');
      assert.ok(PRODUCT_TYPES.includes(sel.product.productType));
      assert.ok(PRODUCT_STATUSES.includes('ready_for_release'));

      const spec = pf.createProductSpecification(sel.product.productId, {});
      assert.strictEqual(spec.status, 'specified');
      assert.ok(spec.functionalRequirements.length >= 3);
      assert.ok(spec.acceptanceCriteria.length >= 4);
      assert.strictEqual(pf.getProductSpecification(sel.product.productId).productId, sel.product.productId);

      const arch = pf.planProductArchitecture(sel.product.productId);
      assert.strictEqual(arch.style, 'cli_tool');
      assert.strictEqual(arch.dependencies.length, 0);

      const tasks = pf.decomposeProductTasks(sel.product.productId);
      assert.strictEqual(tasks.length, 4);
      assert.strictEqual(pf.getEngineeringTasks(sel.product.productId).length, 4);

      // DAG cycle rejection
      assert.throws(() => pf.decomposeProductTasks(sel.product.productId, {
        tasks: [
          { taskId: 't1', title: 'T1', description: 'D1', dependencies: ['t2'] },
          { taskId: 't2', title: 'T2', description: 'D2', dependencies: ['t1'] },
        ],
      }), /cyclic task dependency/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('6-9. Agent Coordinator, adapter_unavailable, Build lifecycle & idempotency', async () => {
    const dir = mkTmp();
    try {
      const pfNoAdapter = createProductFactory({ dataDir: dir });
      const sel = pfNoAdapter.selectProduct({
        candidates: [{ name: 'NoAdapter Tool', description: 'Test', customerProblem: 'Need tool', evidenceConfidence: 0.8 }],
      });
      pfNoAdapter.createProductSpecification(sel.product.productId, {});
      pfNoAdapter.planProductArchitecture(sel.product.productId);
      const tasks = pfNoAdapter.decomposeProductTasks(sel.product.productId);

      // Without adapter -> honest adapter_unavailable & blocked build
      const assignMissing = await pfNoAdapter.assignEngineeringTask(tasks[0].taskId);
      assert.strictEqual(assignMissing.ok, false);
      assert.strictEqual(assignMissing.reason, 'adapter_unavailable');

      const blockedBuild = await pfNoAdapter.startBuild(sel.product.productId, { idempotencyKey: 'b_no_adapter' });
      assert.strictEqual(blockedBuild.build.status, 'blocked');
      assert.strictEqual(pfNoAdapter.getProductArtifacts(sel.product.productId).length, 0);

      // With local file build adapter -> full lifecycle & idempotency
      const pf = createProductFactory({ dataDir: dir }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const b1 = await pf.startBuild(sel.product.productId, { idempotencyKey: 'build_v1' });
      assert.strictEqual(b1.deduplicated, false);
      assert.strictEqual(b1.build.status, 'testing');
      assert.ok(b1.build.artifactIds.length >= 6);

      const bDup = await pf.startBuild(sel.product.productId, { idempotencyKey: 'build_v1' });
      assert.strictEqual(bDup.deduplicated, true);
      assert.strictEqual(bDup.build.buildId, b1.build.buildId);
      assert.strictEqual(pf.getBuildStatus(sel.product.productId).buildId, b1.build.buildId);
    } finally { rmrf(dir); }
  }));

  results.push(await test('10-15. Workspace isolation, traversal, symlink protection, size limit, policy & no auto dep install', async () => {
    const dir = mkTmp();
    try {
      const pf = createProductFactory({ dataDir: dir, maxFileBytes: 1024 });
      const pid = 'prod_sec_test';

      // Path traversal blocked
      assert.throws(() => pf.workspaceGuard.writeSafeFile(pid, '../escape.js', 'x'), /path traversal|absolute/);
      assert.throws(() => pf.workspaceGuard.writeSafeFile(pid, '/etc/passwd', 'x'), /absolute paths/);
      assert.throws(() => pf.workspaceGuard.writeSafeFile(pid, '.git/config', 'x'), /forbidden target/);

      // File size limit enforced
      assert.throws(() => pf.workspaceGuard.writeSafeFile(pid, 'big.js', 'a'.repeat(2048)), /exceeds maxFileBytes/);

      // Symlink escape blocked
      const wsDir = pf.workspaceGuard.ensureProductWorkspace(pid);
      const outside = path.join(dir, 'outside_secret.txt');
      fs.writeFileSync(outside, 'secret', 'utf8');
      const linkPath = path.join(wsDir, 'escape_link.js');
      fs.symlinkSync(outside, linkPath);
      assert.throws(() => pf.workspaceGuard.resolveSafePath(pid, 'escape_link.js'), /symlink/);

      // Execution policy & no auto dependency install
      assert.throws(() => pf.executionGuard.assertCommandAllowed('npm_install', 'package.json'), /forbidden/);
      assert.throws(() => pf.selectProduct({ candidates: [] }, { publishExternal: true }), /forbidden/);
      assert.throws(() => pf.selectProduct({ candidates: [] }, { installDependencies: true }), /forbidden/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('16-21. Quality Assurance, Defect Analyzer, bounded repair, Economics, Artifacts & Hash Integrity', async () => {
    const dir = mkTmp();
    try {
      const pf = createProductFactory({ dataDir: dir, maxRepairAttempts: 2 }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const sel = pf.selectProduct({
        candidates: [{
          name: 'JsonCheck Utility',
          description: 'Validates JSON configs locally',
          customerProblem: 'Config typos break local scripts',
          productType: 'digital_utility',
          evidenceConfidence: 0.9,
        }],
      });
      const pid = sel.product.productId;
      pf.createProductSpecification(pid, {});
      pf.planProductArchitecture(pid);
      pf.decomposeProductTasks(pid);
      await pf.startBuild(pid, { idempotencyKey: 'qa_build_1' });

      // Quality checks run real node --check + node tests/index.test.js
      const qRep = pf.runQualityChecks(pid);
      assert.strictEqual(qRep.passed, true);
      assert.strictEqual(qRep.testRun.syntaxPassed, true);
      assert.strictEqual(qRep.testRun.testsPassed, true);
      assert.strictEqual(qRep.testRun.integrityOk, true);
      assert.ok(qRep.scores.overallScore >= 85 && qRep.scores.overallScore < 100);

      // Release validation transitions to ready_for_release and generates quality/production reports
      const rel = pf.validateProductRelease(pid);
      assert.strictEqual(rel.ready, true);
      assert.strictEqual(rel.status, 'ready_for_release');
      assert.strictEqual(rel.autoPublished, false);

      const artifacts = pf.getProductArtifacts(pid);
      assert.ok(artifacts.length >= 9);
      assert.strictEqual(pf.verifyProductArtifacts(pid).ok, true);

      // Defect analyzer bounded repair -> blocks after maxRepairAttempts (2)
      const d1 = pf.analyzeDefects(pid, null, { errors: ['test_failure:assertion failed'] });
      assert.strictEqual(d1.repairAttempted, true);
      assert.strictEqual(d1.repairAttemptsUsed, 1);
      const d2 = pf.analyzeDefects(pid, null, { errors: ['test_failure:assertion failed'] });
      assert.strictEqual(d2.repairAttempted, true);
      assert.strictEqual(d2.repairAttemptsUsed, 2);
      const d3 = pf.analyzeDefects(pid, null, { errors: ['test_failure:assertion failed'] });
      assert.strictEqual(d3.repairAttempted, false);
      assert.strictEqual(d3.blocked, true);
      assert.strictEqual(pf.getProduct(pid).status, 'blocked');

      // Economics separates actual vs estimated vs unknown, never spends real money
      const econ = pf.estimateProductionCost(pid);
      assert.strictEqual(econ.realMoneySpent, false);
      assert.strictEqual(econ.ledgerEntriesCreated, 0);
      assert.ok(econ.actualCost.amountMinor >= 0);
      assert.ok(econ.estimatedCost.amountMinor > econ.actualCost.amountMinor);
      assert.strictEqual(econ.unknownCost.hasUnknowns, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('22-23. Persistence, recovery & storage error handling', async () => {
    const dir = mkTmp();
    try {
      const pf1 = createProductFactory({ dataDir: dir }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const sel = pf1.selectProduct({
        candidates: [{ name: 'Persist Tool', description: 'Persists safely', customerProblem: 'Need persistence', evidenceConfidence: 0.8 }],
      });
      const pid = sel.product.productId;
      pf1.createProductSpecification(pid, {});
      pf1.planProductArchitecture(pid);
      pf1.decomposeProductTasks(pid);
      await pf1.startBuild(pid, { idempotencyKey: 'persist_1' });

      // Reload from disk in fresh instance
      const pf2 = createProductFactory({ dataDir: dir });
      assert.strictEqual(pf2.getProduct(pid).name, 'Persist Tool');
      assert.strictEqual(pf2.getProductSpecification(pid).productId, pid);
      assert.ok(pf2.getProductArtifacts(pid).length >= 6);

      // Corrupted JSON file handled gracefully
      fs.writeFileSync(path.join(dir, 'quality-reports.json'), '{broken json', 'utf8');
      const pf3 = createProductFactory({ dataDir: dir });
      assert.ok(pf3.getProductFactoryStatus().counts.corruptedSkipped >= 1);

      // ENOSPC write failure surfaced cleanly as CoreError
      const failingFs = {
        existsSync: () => false,
        mkdirSync: () => {},
        writeFileSync: () => { const e = new Error('No space left'); e.code = 'ENOSPC'; throw e; },
        renameSync: () => {},
        unlinkSync: () => {},
      };
      const pfErr = createProductFactory({ dataDir: dir }, { fsAdapter: failingFs });
      assert.throws(() => pfErr.selectProduct({
        candidates: [{ name: 'FailWrite', description: 'x', customerProblem: 'y', evidenceConfidence: 0.8 }],
      }), /failed to persist/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('24-27. Business Brain, Stage 6.0/6.1 compatibility & SimulationKernel isolation', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 'pf-iso', worldId: 'w-pf' });
      const hashBefore = computeDomainStateHash(k.getState());

      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const ti = createTechnologyIntelligence({ storePath: path.join(dir, 'ti', 'disc.json'), networkEnabled: false });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: eco, techIntelligence: ti });

      bb.createBusinessGoal({ title: 'Build Local Tools', category: 'product_creation', targetMetric: 'products', targetValue: 1, priority: 8 });
      const ideas = bb.generateBusinessIdeas({
        opportunities: [{
          id: 'opp_bb_1',
          title: 'Local Config Auditor',
          identifiedProblem: 'Misconfigured local JSON services',
          proposedSolution: 'Deterministic local schema auditor CLI',
          targetAudience: 'node_developers',
          businessModel: 'one_time_license',
          requiredCapabilities: ['nodejs'],
          estimatedCosts: 'low',
          risks: ['low_adoption'],
        }],
      });
      assert.ok(ideas.length >= 1);

      const pf = createProductFactory(
        { dataDir: path.join(dir, 'pf') },
        { businessBrain: bb, realEconomy: eco, techIntelligence: ti, devAgentAdapter: createLocalFileBuildAdapter() }
      );
      const sel = pf.selectProduct({
        idea: {
          name: ideas[0].title,
          description: ideas[0].proposedSolution,
          customerProblem: ideas[0].customerProblem,
          sourceOpportunityId: ideas[0].opportunityId,
          evidenceConfidence: 0.85,
        },
      });
      const pid = sel.product.productId;
      pf.createProductSpecification(pid, {});
      pf.planProductArchitecture(pid);
      pf.decomposeProductTasks(pid);
      await pf.startBuild(pid, { idempotencyKey: 'bb_pf_1' });
      const qr = pf.runQualityChecks(pid);
      assert.strictEqual(qr.passed, true);
      const rel = pf.validateProductRelease(pid);
      assert.strictEqual(rel.status, 'ready_for_release');

      // SimulationKernel & Real Economy Ledger remain untouched
      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
      assert.strictEqual(eco.getLedgerEntries().length, 0);
      assert.strictEqual(pf.getProductFactoryStatus().allowExternalPublish, false);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.2 Product & Service Factory Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase62ProductFactoryTests().catch(err => {
  console.error(err);
  process.exit(1);
});
