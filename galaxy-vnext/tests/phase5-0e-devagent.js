'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const crypto = require('node:crypto');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const { validateEngineeringTask, validateChangeProposal } = require('../technology-intelligence/devagent/devAgentIntegrationSchema');
const { DevAgentStore } = require('../technology-intelligence/devagent/devAgentStore');
const { SimulationKernel } = require('../kernel/kernel');
const { AGENT_KIND, LIFECYCLE_STATE } = require('../agents/constants');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function makeTi(dir, extraDeps = {}) {
  return createTechnologyIntelligence({
    storePath: path.join(dir, 'd.json'),
    knowledgeStorePath: path.join(dir, 'k.json'),
    sandboxStorePath: path.join(dir, 'sandbox', 'proposals.json'),
    devAgentStorePath: path.join(dir, 'devagent', 'integration.json'),
    networkEnabled: false,
  }, extraDeps);
}

function seedPipeline(ti, id = 'mem-graph', targetSubsystem = 'agents/memory') {
  ti.addKnowledge({
    source: 'manual',
    externalId: id,
    name: 'Episodic Memory Index',
    description: 'Lightweight deterministic episodic memory graph for autonomous agents on Android/Termux.',
    url: `https://github.com/org/${id}`,
    language: 'JavaScript',
    platforms: ['linux', 'android', 'termux'],
    categories: ['autonomous_agents', 'knowledge_graphs_and_memory'],
    tags: ['agent', 'memory', 'episodic', 'deterministic', 'lightweight'],
    purpose: 'Episodic retrieval for agents',
    capabilities: ['episodic-retrieval', 'bounded-cache'],
    knownLimitations: [],
    dependencies: [],
    license: { spdxId: 'MIT' },
    timestamps: {
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      pushedAt: '2026-12-15T00:00:00.000Z',
    },
  }, { nowMs: FIXED_NOW });

  ti.evaluateTechnology(`manual:${id}`, { nowMs: FIXED_NOW });
  const { proposal } = ti.createIntegrationProposal(`manual:${id}`, {
    targetSubsystem,
    affectedComponents: [`${targetSubsystem}.js`],
    nowMs: FIXED_NOW,
  });
  ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 100 });
  ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 200 });
  return proposal;
}

async function run() {
  const results = [];

  results.push(await test('1. Read Knowledge Base data for opportunity analysis', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'kb-1');
      assert.ok(ti.getKnowledge('manual:kb-1'));
      const opp = ti.analyzeTechnologyOpportunities();
      assert.ok(opp.count >= 1);
      assert.equal(opp.opportunities[0].sourceReferences.knowledgeId, 'manual:kb-1');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('2. Read Evaluation results and filter out not_recommended', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'ev-good');
      ti.addKnowledge({
        source: 'manual',
        externalId: 'ev-bad',
        name: 'Bad GPL Tool',
        url: 'https://github.com/org/ev-bad',
        license: { spdxId: 'GPL-3.0' },
      }, { nowMs: FIXED_NOW });
      ti.evaluateTechnology('manual:ev-bad', { nowMs: FIXED_NOW });

      const opp = ti.analyzeTechnologyOpportunities();
      assert.ok(opp.opportunities.every(o => o.technologyId !== 'manual:ev-bad'));
      assert.ok(opp.opportunities[0].sourceReferences.evaluationId.startsWith('manual:ev-good@'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('3. Link Sandbox Proposal to opportunities', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      const prop = seedPipeline(ti, 'sb-link');
      const opp = ti.analyzeTechnologyOpportunities();
      const linked = opp.opportunities.find(o => o.sourceReferences.integrationProposalId === prop.id);
      assert.ok(linked);
      assert.equal(linked.provenance.sandboxStatus, 'simulated');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('4. Analyze improvement opportunities across Galaxy areas', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'opp-1');
      const res = ti.analyzeTechnologyOpportunities();
      assert.ok(res.count >= 1);
      const first = res.opportunities[0];
      assert.ok(first.opportunityArea);
      assert.ok(first.rationale);
      assert.ok(first.engineeringReason);
      assert.ok(Array.isArray(first.expectedBenefits));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('5. Create engineering task with full required fields', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'task-1');
      const created = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      assert.ok(created.created >= 1);
      const task = created.tasks[0];
      assert.equal(validateEngineeringTask(task).valid, true);
      assert.equal(task.status, 'open');
      assert.ok(ti.getEngineeringTask(task.taskId));
      assert.ok(ti.getEngineeringTasks().length >= 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('6. Deduplicate engineering tasks on repeated analysis', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'dedup-1');
      const first = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      const second = ti.createEngineeringTasks({ nowMs: FIXED_NOW + 1000 });
      assert.equal(second.created, 0);
      assert.equal(second.deduplicated, first.created);
      assert.equal(ti.getEngineeringTasks().length, first.total);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('7. Create 9-part improvement plan (autoExecute=false)', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'plan-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      const planned = ti.planEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 1000 });
      assert.equal(planned.status, 'planned');
      assert.equal(planned.plan.autoExecute, false);
      assert.ok(planned.plan.whatToImprove);
      assert.ok(planned.plan.whyUseful);
      assert.ok(Array.isArray(planned.plan.modulesPotentiallyAffected));
      assert.ok(Array.isArray(planned.plan.contractsToPreserve));
      assert.ok(Array.isArray(planned.plan.requiredTests));
      assert.ok(Array.isArray(planned.plan.regressionCheckPlan));
      assert.ok(Array.isArray(planned.plan.rollbackPlan));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('8. Create textual Change Proposal without modifying files', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'cp-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      ti.planEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 1000 });

      const res = ti.createChangeProposal(tasks[0].taskId, { nowMs: FIXED_NOW + 2000 });
      assert.equal(res.action, 'created');
      assert.equal(validateChangeProposal(res.proposal).valid, true);
      assert.equal(res.proposal.autoApplyAllowed, false);
      assert.equal(res.proposal.approvalGranted, false);
      assert.equal(res.proposal.status, 'draft');
      assert.ok(ti.getChangeProposal(res.proposal.proposalId));
      assert.equal(ti.listChangeProposals().length, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('9. Assign engineering task to existing active DevAgent', async () => {
    const dir = mkTmp();
    try {
      let receivedCtx = null;
      const ti = makeTi(dir, {
        devAgentAdapter: {
          listAgents: () => [
            { id: 'world-1', kind: AGENT_KIND.WORLD, lifecycleState: LIFECYCLE_STATE.ACTIVE },
            { id: 'dev-alpha', kind: AGENT_KIND.DEV, lifecycleState: LIFECYCLE_STATE.ACTIVE },
          ],
          analyzeTask: async (agentId, ctx) => {
            receivedCtx = { agentId, ctx };
            return { summary: 'bounded adapter recommended', feasible: true };
          },
        },
      });

      seedPipeline(ti, 'assign-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      const assigned = await ti.assignEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 500 });

      assert.equal(assigned.assignedDevAgentId, 'dev-alpha');
      assert.equal(assigned.status, 'in_analysis');
      assert.equal(receivedCtx.agentId, 'dev-alpha');
      assert.equal(assigned.agentAnalysisResult.feasible, true);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10. Handle missing or inactive DevAgent cleanly', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir, {
        devAgentAdapter: {
          listAgents: () => [
            { id: 'dev-retired', kind: AGENT_KIND.DEV, lifecycleState: LIFECYCLE_STATE.RETIRED },
          ],
        },
      });
      seedPipeline(ti, 'no-agent');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });

      await assert.rejects(
        () => ti.assignEngineeringTask(tasks[0].taskId),
        e => e.code === 'not_found'
      );
      await assert.rejects(
        () => ti.assignEngineeringTask(tasks[0].taskId, { agentId: 'dev-missing' }),
        e => e.code === 'not_found'
      );
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('11. Handle DevAgent adapter failure without corrupting task store', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir, {
        devAgentAdapter: {
          listAgents: () => [{ id: 'dev-1', kind: AGENT_KIND.DEV, lifecycleState: LIFECYCLE_STATE.ACTIVE }],
          analyzeTask: async () => { throw new Error('agent timeout'); },
        },
      });
      seedPipeline(ti, 'fail-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });

      await assert.rejects(
        () => ti.assignEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 500 }),
        e => e.code === 'integration.failed'
      );
      const blocked = ti.getEngineeringTask(tasks[0].taskId);
      assert.equal(blocked.status, 'blocked');
      assert.ok(blocked.history.some(h => h.action === 'agent_analysis_failed'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('12. Preserve task & proposal history across reload and corrupted store recovery', async () => {
    const dir = mkTmp();
    try {
      const ti1 = makeTi(dir);
      seedPipeline(ti1, 'hist-1');
      const { tasks } = ti1.createEngineeringTasks({ nowMs: FIXED_NOW });
      ti1.planEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 100 });
      const { proposal } = ti1.createChangeProposal(tasks[0].taskId, { nowMs: FIXED_NOW + 200 });

      const ti2 = makeTi(dir);
      const reloadedTask = ti2.getEngineeringTask(tasks[0].taskId);
      const reloadedProp = ti2.getChangeProposal(proposal.proposalId);
      assert.equal(reloadedTask.history.length, 3);
      assert.equal(reloadedProp.history.length, 1);

      const corruptPath = path.join(dir, 'corrupt-devagent.json');
      fs.writeFileSync(corruptPath, '{bad-json', 'utf8');
      const s = new DevAgentStore(corruptPath);
      const loadRes = s.load();
      assert.equal(loadRes.loadedTasks, 0);
      assert.equal(loadRes.corrupted, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('13. Detect critical architectural risk on protected kernel/C1-C20 paths', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'kern-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      ti.planEngineeringTask(tasks[0].taskId, {
        modules: ['kernel/kernel.js', 'domain/worldState.js'],
        nowMs: FIXED_NOW + 100,
      });
      const { proposal } = ti.createChangeProposal(tasks[0].taskId, {
        affectedFiles: ['kernel/kernel.js', 'persistence/wal'],
        nowMs: FIXED_NOW + 200,
      });

      assert.equal(proposal.criticalArchitecturalRisk, true);
      assert.ok(proposal.risks.some(r => r.type === 'critical_architectural_risk'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('14. Prohibit automatic code application', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'no-apply');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      assert.throws(
        () => ti.createChangeProposal(tasks[0].taskId, { autoApply: true }),
        e => e.code === 'auth.forbidden'
      );
      assert.equal(ti.getDevAgentIntegrationStatus().autoApplyAllowed, false);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('15. Zero mutation of SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase5e-iso',
        worldId: 'w-5e',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const ti = makeTi(dir);
      seedPipeline(ti, 'ws-iso');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      ti.planEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 100 });
      ti.createChangeProposal(tasks[0].taskId, { nowMs: FIXED_NOW + 200 });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore);
      k.close();
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('16. Zero mutation of Knowledge Base, Evaluation, and Sandbox', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      const prop = seedPipeline(ti, 'imm-1');
      const kbBefore = JSON.stringify(ti.getKnowledge('manual:imm-1'));
      const evBefore = JSON.stringify(ti.getEvaluation('manual:imm-1'));
      const sbBefore = JSON.stringify(ti.getIntegrationProposal(prop.id));

      ti.analyzeTechnologyOpportunities();
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      ti.planEngineeringTask(tasks[0].taskId, { nowMs: FIXED_NOW + 100 });
      ti.createChangeProposal(tasks[0].taskId, { nowMs: FIXED_NOW + 200 });

      assert.equal(JSON.stringify(ti.getKnowledge('manual:imm-1')), kbBefore);
      assert.equal(JSON.stringify(ti.getEvaluation('manual:imm-1')), evBefore);
      assert.equal(JSON.stringify(ti.getIntegrationProposal(prop.id)), sbBefore);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('17. Provenance preserved through full pipeline', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      const prop = seedPipeline(ti, 'prov-1');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      const { proposal } = ti.createChangeProposal(tasks[0].taskId, { nowMs: FIXED_NOW + 100 });

      assert.equal(tasks[0].provenance.knowledgeSource, 'manual');
      assert.ok(tasks[0].detailedEvaluationId);
      assert.match(tasks[0].evaluationInputFingerprint, /^[a-f0-9]{16}$/);
      assert.equal(proposal.sourceReferences.knowledgeId, 'manual:prov-1');
      assert.equal(proposal.sourceReferences.integrationProposalId, prop.id);
      assert.equal(proposal.sourceReferences.detailedEvaluationId, tasks[0].detailedEvaluationId);
      assert.equal(proposal.sourceReferences.evaluationInputFingerprint, tasks[0].evaluationInputFingerprint);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('18. Subsystem isolation from kernel, persistence, worldState & child_process', async () => {
    const devAgentFiles = [
      'devAgentIntegrationSchema.js',
      'technologyAdvisor.js',
      'engineeringTaskFactory.js',
      'improvementPlanner.js',
      'changeProposalManager.js',
      'devAgentStore.js',
      'devAgentBridge.js',
    ];
    for (const rel of devAgentFiles) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'technology-intelligence', 'devagent', rel), 'utf8');
      assert.ok(!/require\([^)]*kernel\/kernel/.test(src), `${rel} must not import kernel/kernel`);
      assert.ok(!/require\([^)]*persistence\//.test(src), `${rel} must not import persistence`);
      assert.ok(!/require\([^)]*domain\/worldState/.test(src), `${rel} must not import domain/worldState`);
      assert.ok(!/require\([^)]*child_process/.test(src), `${rel} must not use child_process`);
    }
  }));

  results.push(await test('19. DevAgent store verifies task/proposal integrity and rolls back failed writes', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'dev-store-integrity');
      const { tasks } = ti.createEngineeringTasks({ nowMs: FIXED_NOW });
      const task = tasks[0];
      assert.ok(task);
      const { proposal } = ti.createChangeProposal(task.taskId, { nowMs: FIXED_NOW + 100 });
      const storePath = ti.devAgentStore.storePath;
      const originalBytes = fs.readFileSync(storePath, 'utf8');
      const saved = JSON.parse(originalBytes);
      assert.equal(saved.version, 2);
      assert.equal(
        saved.integrityDigest,
        crypto.createHash('sha256')
          .update(JSON.stringify({ tasks: saved.tasks, proposals: saved.proposals }))
          .digest('hex'),
      );

      const reopened = new DevAgentStore(storePath, 200, 200);
      assert.equal(reopened.getTask(task.taskId).taskId, task.taskId);
      assert.equal(reopened.getProposal(proposal.proposalId).proposalId, proposal.proposalId);
      const detachedTask = reopened.getTask(task.taskId);
      detachedTask.goal = 'mutated outside the store';
      assert.equal(reopened.getTask(task.taskId).goal, task.goal);
      assert.equal(reopened.stats().integrityStatus, 'verified');

      const legacyPath = path.join(dir, 'devagent', 'legacy-v1.json');
      fs.writeFileSync(legacyPath, JSON.stringify({
        version: 1,
        tasks: saved.tasks,
        proposals: saved.proposals,
      }));
      const legacy = new DevAgentStore(legacyPath, 200, 200);
      assert.equal(legacy.getTask(task.taskId).taskId, task.taskId);
      assert.equal(legacy.stats().integrityStatus, 'verified_legacy');

      const tamperedPath = path.join(dir, 'devagent', 'tampered-v2.json');
      const tampered = JSON.parse(originalBytes);
      tampered.tasks[0].goal = 'tampered without digest update';
      fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
      const rejected = new DevAgentStore(tamperedPath, 200, 200);
      assert.equal(rejected.getTask(task.taskId), null);
      assert.equal(rejected.stats().corruptedSkipped, 1);
      assert.equal(rejected.stats().integrityStatus, 'corrupt');

      const faultFs = {
        ...fs,
        renameSync() {
          const error = new Error('injected DevAgent rename failure');
          error.code = 'EIO';
          throw error;
        },
      };
      const faulted = new DevAgentStore(storePath, 200, 200, { fs: faultFs });
      faulted.setTask({
        ...task,
        goal: 'updated but not durably saved',
        updatedAt: new Date(FIXED_NOW + 500).toISOString(),
      });
      assert.throws(() => faulted.save(), (error) => error.code === 'EIO');
      assert.equal(fs.readFileSync(storePath, 'utf8'), originalBytes);
      assert.equal(faulted.getTask(task.taskId).goal, task.goal,
        'failed persistence must restore the last durable task state');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('20. DevAgent opportunity analysis rejects detailed policy-blocked evaluations', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'advisor-blocked');
      const record = ti.knowledgeStore.get('manual:advisor-blocked');
      const mirror = record.analysis.latestEvaluation.detailedReport;
      assert.equal(record.analysis.latestEvaluation.recommendation, 'suitable_for_prototype');
      ti.evaluationEngine.evaluationStore.appendReport({
        ...mirror,
        recommendation: 'blocked',
        blockReasons: ['critical_security_risk_detected'],
      });

      const opportunities = ti.analyzeTechnologyOpportunities();
      assert.ok(opportunities.opportunities.every(
        (item) => item.technologyId !== 'manual:advisor-blocked',
      ));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('21. DevAgent task planning and proposals reject stale evaluation references', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedPipeline(ti, 'stale-devagent');
      const created = ti.createEngineeringTasks({ nowMs: FIXED_NOW + 500 });
      const task = created.tasks[0];
      assert.ok(task);
      assert.ok(task.detailedEvaluationId);
      assert.ok(task.evaluationInputFingerprint);

      ti.updateKnowledge('manual:stale-devagent', {
        description: 'Knowledge changed after engineering task creation.',
      }, { nowMs: FIXED_NOW + 1000 });
      ti.evaluateTechnology('manual:stale-devagent', { nowMs: FIXED_NOW + 2000 });

      assert.throws(
        () => ti.planEngineeringTask(task.taskId, { nowMs: FIXED_NOW + 3000 }),
        (error) => error.code === 'validation.invalid',
      );
      assert.throws(
        () => ti.createChangeProposal(task.taskId, { nowMs: FIXED_NOW + 4000 }),
        (error) => error.code === 'validation.invalid',
      );
      await assert.rejects(
        () => ti.assignEngineeringTask(task.taskId, { nowMs: FIXED_NOW + 5000 }),
        (error) => error.code === 'validation.invalid',
      );
    } finally {
      rmrf(dir);
    }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 5.0-E DevAgent Integration Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
