'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const { canTransitionStatus, validateProposal } = require('../technology-intelligence/sandbox/sandboxSchema');
const { SandboxStore } = require('../technology-intelligence/sandbox/sandboxStore');
const { ProposalManager } = require('../technology-intelligence/sandbox/proposalManager');
const { runMockSimulation } = require('../technology-intelligence/sandbox/simulationRunner');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function seedEvaluatedTech(ti, id = 'tech-1', overrides = {}, evalNow = FIXED_NOW) {
  ti.addKnowledge({
    source: 'manual',
    externalId: id,
    name: 'Edge Memory Graph',
    description: 'Lightweight deterministic memory graph for autonomous agents on Android/Termux.',
    url: `https://github.com/org/${id}`,
    language: 'JavaScript',
    platforms: ['linux', 'android', 'termux'],
    categories: ['autonomous_agents', 'knowledge_graphs_and_memory'],
    tags: ['agent', 'memory', 'deterministic', 'lightweight'],
    purpose: 'Episodic memory indexing for agents',
    capabilities: ['episodic-query', 'bounded-cache'],
    knownLimitations: [],
    dependencies: [],
    license: { spdxId: 'MIT' },
    timestamps: {
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
      pushedAt: '2026-12-15T00:00:00.000Z',
    },
    ...overrides,
  }, { nowMs: evalNow });

  return ti.evaluateTechnology(`manual:${id}`, { nowMs: evalNow });
}

function makeTi(dir) {
  return createTechnologyIntelligence({
    storePath: path.join(dir, 'd.json'),
    knowledgeStorePath: path.join(dir, 'k.json'),
    sandboxStorePath: path.join(dir, 'sandbox', 'proposals.json'),
    networkEnabled: false,
  });
}

async function run() {
  const results = [];

  results.push(await test('1. Create Integration Proposal for evaluated technology', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'ok-1');

      const res = ti.createIntegrationProposal('manual:ok-1', {
        targetSubsystem: 'agents/memory',
        affectedComponents: ['agents/memory.js'],
        goal: 'Add bounded episodic retrieval adapter',
        nowMs: FIXED_NOW,
      });

      assert.equal(res.action, 'created');
      assert.equal(validateProposal(res.proposal).valid, true);
      assert.equal(res.proposal.status, 'proposed');
      assert.equal(res.proposal.approvalGranted, false);
      assert.equal(res.proposal.statusHistory.length, 1);

      // Duplicate targetSubsystem returns deduplicated existing proposal
      const dup = ti.createIntegrationProposal('manual:ok-1', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW + 1000,
      });
      assert.equal(dup.action, 'deduplicated');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('2. Reject invalid, missing, or unevaluated proposals', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      assert.throws(() => ti.createIntegrationProposal('', { targetSubsystem: 'agents/memory' }), e => e.code === 'validation.invalid');
      assert.throws(() => ti.createIntegrationProposal('manual:missing', { targetSubsystem: 'agents/memory' }), e => e.code === 'not_found');

      ti.addKnowledge({
        source: 'manual',
        externalId: 'uneval',
        name: 'Unevaluated',
        url: 'https://github.com/org/uneval',
      });
      assert.throws(
        () => ti.createIntegrationProposal('manual:uneval', { targetSubsystem: 'agents/memory' }),
        e => e.code === 'validation.invalid'
      );

      // Evaluated with insufficient_information is allowed only with explicit insufficientInformation flag
      ti.evaluateTechnology('manual:uneval', { nowMs: FIXED_NOW });
      const res = ti.createIntegrationProposal('manual:uneval', { targetSubsystem: 'agents/memory', nowMs: FIXED_NOW });
      assert.equal(res.proposal.insufficientInformation, true);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('3. Build 8-part Integration Plan (plan-only, no permission)', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'plan-1');
      const { proposal } = ti.createIntegrationProposal('manual:plan-1', {
        targetSubsystem: 'agents/memory',
        affectedComponents: ['agents/memory.js'],
        nowMs: FIXED_NOW,
      });

      const planned = ti.planIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      assert.equal(planned.status, 'planning');
      assert.equal(planned.plan.isPlanOnly, true);
      assert.equal(planned.plan.permissionGranted, false);
      assert.ok(planned.plan.goal);
      assert.ok(Array.isArray(planned.plan.affectedComponents));
      assert.ok(Array.isArray(planned.plan.requiredDependencies));
      assert.ok(Array.isArray(planned.plan.affectedContracts));
      assert.ok(Array.isArray(planned.plan.potentialConflicts));
      assert.ok(Array.isArray(planned.plan.requiredChecks));
      assert.ok(Array.isArray(planned.plan.successCriteria));
      assert.ok(Array.isArray(planned.plan.rejectionConditions));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('4. Detect architectural conflicts & insufficient info during validation', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'win-bad', {
        language: 'Python',
        platforms: ['windows-only'],
        knownLimitations: ['gpu-required'],
      });
      const { proposal } = ti.createIntegrationProposal('manual:win-bad', {
        targetSubsystem: 'agents/tools',
        affectedComponents: ['agents/tools.js'],
        nowMs: FIXED_NOW,
      });

      const validated = ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      assert.equal(validated.status, 'validation_failed');
      assert.equal(validated.validationReport.compatible, false);
      assert.ok(validated.validationReport.conflicts.length > 0);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('5. Detect critical kernel, WorldState, WAL, snapshots & C1-C20 modifications', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'kern-risk');
      const { proposal } = ti.createIntegrationProposal('manual:kern-risk', {
        targetSubsystem: 'kernel/kernel.js',
        affectedComponents: ['kernel/kernel.js', 'domain/worldState.js', 'persistence/wal'],
        nowMs: FIXED_NOW,
      });

      const validated = ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      assert.equal(validated.status, 'validation_failed');
      assert.equal(validated.validationReport.compatible, false);
      assert.ok(validated.validationReport.criticalRisks.some(r => r.type === 'critical_architectural_risk'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('6. Policy Guard blocks external code execution', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'pg-exec');
      const { proposal } = ti.createIntegrationProposal('manual:pg-exec', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });

      assert.throws(
        () => ti.planIntegration(proposal.id, { executeExternalCode: true }),
        e => e.code === 'auth.forbidden'
      );
      const updated = ti.getIntegrationProposal(proposal.id);
      assert.equal(updated.status, 'rejected');
      assert.ok(updated.policyReport.violations.some(v => v.rule === 'no_external_code_execution'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('7. Policy Guard blocks shell commands & automatic dependency installation', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'pg-shell');
      const { proposal } = ti.createIntegrationProposal('manual:pg-shell', {
        targetSubsystem: 'agents/memory',
        goal: 'Run npm install evil-pkg && bash -c "whoami"',
        nowMs: FIXED_NOW,
      });

      assert.throws(
        () => ti.validateIntegration(proposal.id, { installDependencies: true, runShellCommand: true }),
        e => e.code === 'auth.forbidden'
      );
      const updated = ti.getIntegrationProposal(proposal.id);
      assert.equal(updated.status, 'rejected');
      const rules = updated.policyReport.violations.map(v => v.rule);
      assert.ok(rules.includes('no_shell_commands'));
      assert.ok(rules.includes('no_auto_dependency_install'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('8. Mock scenario simulation without executing external code', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'sim-ok');
      const { proposal } = ti.createIntegrationProposal('manual:sim-ok', {
        targetSubsystem: 'agents/memory',
        affectedComponents: ['agents/memory.js'],
        nowMs: FIXED_NOW,
      });

      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      const simulated = ti.simulateIntegration(proposal.id, {
        nowMs: FIXED_NOW + 2000,
        scenarios: [
          { id: 's1', name: 'Mock read/write', expectedOutcome: 'ok', simulatedLoadMs: 5 },
          { id: 's2', name: 'Mock budget', expectedOutcome: 'within_budget', simulatedLoadMs: 7 },
        ],
      });

      assert.equal(simulated.status, 'simulated');
      assert.equal(simulated.simulationReport.scenariosRun, 2);
      assert.equal(simulated.simulationReport.scenariosPassed, 2);
      assert.equal(simulated.simulationReport.allCriteriaMet, true);
      assert.equal(simulated.simulationReport.externalCodeExecuted, false);

      const bounded = runMockSimulation(proposal, {
        scenarios: [
          { id: 'negative', simulatedLoadMs: -1 },
          { id: 'oversized', simulatedLoadMs: 60001 },
          { id: 'nonnumeric', simulatedLoadMs: 'not-a-number' },
          { id: 'numeric-string', simulatedLoadMs: '25' },
          ...Array.from({ length: 8 }, (_, index) => ({
            id: `max-${index}`,
            simulatedLoadMs: 60000,
          })),
        ],
      });
      assert.equal(bounded.scenariosRun, 10, 'at most 10 scenarios are simulated');
      assert.deepEqual(
        bounded.scenarioResults.slice(0, 4).map(scenario => scenario.estimatedLoadMs),
        [0, 60000, 10, 10],
        'negative loads clamp to zero; oversized loads cap; invalid and string loads use the safe default'
      );
      assert.ok(Number.isFinite(bounded.estimatedResourceProfile.simulatedLatencyMs));
      assert.ok(bounded.estimatedResourceProfile.simulatedLatencyMs <= 10 * 60000);
      assert.equal(bounded.estimatedResourceProfile.simulatedLatencyMs, 7 * 60000 + 20);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('9. Explicit executionMode === "simulated" in report', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'sim-mode');
      const { proposal } = ti.createIntegrationProposal('manual:sim-mode', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 2000 });

      const report = ti.getIntegrationReport(proposal.id);
      assert.equal(report.simulationReport.executionMode, 'simulated');
      assert.equal(report.simulationReport.realExecutionPerformed, false);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10. Centralized status transition validation', async () => {
    assert.equal(canTransitionStatus('proposed', 'planning'), true);
    assert.equal(canTransitionStatus('proposed', 'simulated'), false);
    assert.equal(canTransitionStatus('validation_passed', 'simulated'), true);
    assert.equal(canTransitionStatus('archived', 'proposed'), false);

    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'trans-1');
      const { proposal } = ti.createIntegrationProposal('manual:trans-1', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      assert.throws(
        () => ti.simulateIntegration(proposal.id),
        e => e.code === 'validation.invalid'
      );
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('11. Automatic approval is strictly prohibited', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'no-auto');
      const { proposal } = ti.createIntegrationProposal('manual:no-auto', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      const awaiting = ti.simulateIntegration(proposal.id, {
        requestApprovalReview: true,
        nowMs: FIXED_NOW + 2000,
      });

      assert.equal(awaiting.status, 'awaiting_approval');
      assert.equal(awaiting.approvalGranted, false);
      assert.equal(ti.getSandboxStatus().autoApprovalEnabled, false);

      const pm = new ProposalManager({
        config: ti.config,
        sandboxStore: ti.sandboxStore,
        knowledgeStore: ti.knowledgeStore,
      });
      assert.throws(
        () => pm.transitionStatus(awaiting, 'approved', 'auto', new Date(FIXED_NOW).toISOString()),
        e => e.code === 'auth.forbidden'
      );
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('12. Sandbox persistence & reload from disk', async () => {
    const dir = mkTmp();
    try {
      const ti1 = makeTi(dir);
      seedEvaluatedTech(ti1, 'pers-1');
      const { proposal } = ti1.createIntegrationProposal('manual:pers-1', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti1.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });

      const ti2 = makeTi(dir);
      const reloaded = ti2.getIntegrationProposal(proposal.id);
      assert.ok(reloaded);
      assert.equal(reloaded.status, 'validation_passed');
      assert.equal(ti2.listIntegrationProposals().length, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('13. Corrupted Sandbox store & invalid records recovery', async () => {
    const dir = mkTmp();
    try {
      const sPath = path.join(dir, 'sandbox', 'proposals.json');
      fs.mkdirSync(path.dirname(sPath), { recursive: true });
      fs.writeFileSync(sPath, '{corrupted-json', 'utf8');

      const s1 = new SandboxStore(sPath, 50);
      const r1 = s1.load();
      assert.equal(r1.loaded, 0);
      assert.equal(r1.corrupted, 1);

      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'rec-ok');
      const validProp = ti.createIntegrationProposal('manual:rec-ok', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      }).proposal;

      fs.writeFileSync(sPath, JSON.stringify({
        version: 1,
        proposals: [{ id: 'bad-prop' }, validProp],
      }), 'utf8');

      const s2 = new SandboxStore(sPath, 50);
      const r2 = s2.load();
      assert.equal(r2.loaded, 1);
      assert.equal(r2.corrupted, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('14. Knowledge Base is not mutated by Sandbox operations', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'kb-imm');
      const kbBefore = JSON.stringify(ti.getKnowledge('manual:kb-imm'));

      const { proposal } = ti.createIntegrationProposal('manual:kb-imm', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 2000 });

      const kbAfter = JSON.stringify(ti.getKnowledge('manual:kb-imm'));
      assert.equal(kbAfter, kbBefore, 'Sandbox must not mutate Knowledge Base records');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('15. Evaluation is not mutated by Sandbox operations', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'ev-imm');
      const evBefore = JSON.stringify(ti.getEvaluation('manual:ev-imm'));

      const { proposal } = ti.createIntegrationProposal('manual:ev-imm', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 2000 });

      const evAfter = JSON.stringify(ti.getEvaluation('manual:ev-imm'));
      assert.equal(evAfter, evBefore, 'Sandbox must not mutate Evaluation results');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('16. Isolation from SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase5d-iso',
        worldId: 'w-5d',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'iso-sb');
      const { proposal } = ti.createIntegrationProposal('manual:iso-sb', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 2000 });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore, 'Sandbox must not mutate SimulationKernel or WorldState');
      k.close();

      const sandboxFiles = [
        'sandboxSchema.js',
        'policyGuard.js',
        'integrationPlanner.js',
        'compatibilityValidator.js',
        'simulationRunner.js',
        'sandboxStore.js',
        'proposalManager.js',
        'sandboxEngine.js',
      ];
      for (const rel of sandboxFiles) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'technology-intelligence', 'sandbox', rel), 'utf8');
        assert.ok(!/require\([^)]*kernel\/kernel/.test(src), `${rel} must not import kernel/kernel`);
        assert.ok(!/require\([^)]*persistence\//.test(src), `${rel} must not import persistence`);
        assert.ok(!/require\([^)]*domain\/worldState/.test(src), `${rel} must not import domain/worldState`);
        assert.ok(!/require\([^)]*agents\//.test(src), `${rel} must not import agents`);
        assert.ok(!/require\([^)]*child_process/.test(src), `${rel} must not use child_process`);
      }
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('17. Detailed evaluation policy blocks override a favorable legacy score', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      const evaluation = seedEvaluatedTech(ti, 'detailed-block');
      assert.equal(evaluation.recommendation, 'suitable_for_prototype');

      const originalReport = evaluation.detailedReport;
      ti.evaluationEngine.evaluationStore.appendReport({
        ...originalReport,
        recommendation: 'blocked',
        blockReasons: ['critical_security_risk_detected'],
      });

      // The Knowledge Store's denormalized copy is deliberately made favorable.
      // Sandbox must resolve the authoritative, digest-verified report by ID.
      const record = ti.knowledgeStore.get('manual:detailed-block');
      record.analysis.latestEvaluation.detailedReport = {
        ...originalReport,
        recommendation: 'recommended',
        blockReasons: [],
      };
      ti.knowledgeStore.set(record);
      ti.knowledgeStore.save();

      const { proposal } = ti.createIntegrationProposal('manual:detailed-block', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      assert.deepEqual(proposal.evaluationPolicyBlockReasons, []);
      const validated = ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      assert.equal(validated.status, 'validation_failed');
      assert.ok(validated.validationReport.conflicts.some(
        (item) => item.type === 'detailed_evaluation_policy_block',
      ));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('18. Reject sandbox validation when the referenced evaluation becomes stale', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'stale-evaluation');
      const { proposal } = ti.createIntegrationProposal('manual:stale-evaluation', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });

      ti.updateKnowledge('manual:stale-evaluation', {
        description: 'Updated technology description after the proposal was created.',
      }, { nowMs: FIXED_NOW + 1000 });
      ti.evaluateTechnology('manual:stale-evaluation', { nowMs: FIXED_NOW + 2000 });

      const validated = ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 3000 });
      assert.equal(validated.status, 'validation_failed');
      assert.ok(validated.validationReport.conflicts.some(
        (item) => item.type === 'stale_evaluation_reference',
      ));
      assert.ok(validated.validationReport.conflicts.some(
        (item) => item.type === 'stale_detailed_evaluation_reference',
      ));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('19. Revalidate evidence immediately before mock simulation', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'stale-before-simulation');
      const { proposal } = ti.createIntegrationProposal('manual:stale-before-simulation', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });
      const validated = ti.validateIntegration(proposal.id, { nowMs: FIXED_NOW + 1000 });
      assert.equal(validated.status, 'validation_passed');

      ti.updateKnowledge('manual:stale-before-simulation', {
        description: 'Changed after validation but before simulation.',
      }, { nowMs: FIXED_NOW + 2000 });
      ti.evaluateTechnology('manual:stale-before-simulation', { nowMs: FIXED_NOW + 3000 });

      assert.throws(
        () => ti.simulateIntegration(proposal.id, { nowMs: FIXED_NOW + 4000 }),
        (error) => error.code === 'validation.invalid',
      );
      const finalProposal = ti.getIntegrationProposal(proposal.id);
      assert.equal(finalProposal.status, 'rejected');
      assert.equal(finalProposal.simulationReport, null);
      assert.ok(finalProposal.validationReport.conflicts.some(
        (item) => item.type === 'stale_evaluation_reference',
      ));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('20. Sandbox proposal store verifies integrity, migrates v1 and rolls back failed writes', async () => {
    const dir = mkTmp();
    try {
      const ti = makeTi(dir);
      seedEvaluatedTech(ti, 'store-integrity');
      const { proposal } = ti.createIntegrationProposal('manual:store-integrity', {
        targetSubsystem: 'agents/memory',
        nowMs: FIXED_NOW,
      });

      const storePath = path.join(dir, 'sandbox-hardening', 'proposals.json');
      const store = new SandboxStore(storePath);
      assert.equal(store.set(proposal), true);
      store.save();
      const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      assert.equal(saved.version, 2);
      assert.equal(
        saved.integrityDigest,
        require('node:crypto').createHash('sha256').update(JSON.stringify(saved.proposals)).digest('hex'),
      );

      const reopened = new SandboxStore(storePath);
      assert.equal(reopened.get(proposal.id).id, proposal.id);
      const detachedProposal = reopened.get(proposal.id);
      detachedProposal.goal = 'mutated outside the store';
      assert.equal(reopened.get(proposal.id).goal, proposal.goal);
      assert.equal(reopened.stats().integrityStatus, 'verified');

      const legacyPath = path.join(dir, 'sandbox-hardening', 'legacy-v1.json');
      fs.writeFileSync(legacyPath, JSON.stringify({ version: 1, proposals: [proposal] }));
      const legacy = new SandboxStore(legacyPath);
      assert.equal(legacy.get(proposal.id).id, proposal.id);
      assert.equal(legacy.stats().integrityStatus, 'verified_legacy');

      const tamperedPath = path.join(dir, 'sandbox-hardening', 'tampered-v2.json');
      const tampered = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      tampered.proposals[0].goal = 'tampered without digest update';
      fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
      const rejected = new SandboxStore(tamperedPath);
      assert.equal(rejected.get(proposal.id), null);
      assert.equal(rejected.stats().corruptedSkipped, 1);
      assert.equal(rejected.stats().integrityStatus, 'corrupt');

      const originalBytes = fs.readFileSync(storePath, 'utf8');
      const faultFs = {
        ...fs,
        renameSync() {
          const error = new Error('injected sandbox rename failure');
          error.code = 'EIO';
          throw error;
        },
      };
      const faulted = new SandboxStore(storePath, 200, { fs: faultFs });
      const updated = { ...proposal, goal: 'updated but not durable', updatedAt: new Date(FIXED_NOW + 1000).toISOString() };
      faulted.set(updated);
      assert.throws(() => faulted.save(), (error) => error.code === 'EIO');
      assert.equal(fs.readFileSync(storePath, 'utf8'), originalBytes);
      assert.equal(faulted.get(proposal.id).goal, proposal.goal,
        'failed persistence must restore the last durable proposal state');

      const boundedPath = path.join(dir, 'sandbox-hardening', 'bounded.json');
      const bounded = new SandboxStore(boundedPath, 1);
      bounded.set(proposal);
      const newer = {
        ...proposal,
        id: proposal.id + '_newer',
        updatedAt: new Date(FIXED_NOW + 2000).toISOString(),
      };
      bounded.set(newer);
      bounded.save();
      assert.equal(bounded.stats().totalProposals, 1);
      assert.equal(bounded.get(newer.id).id, newer.id);
      assert.equal(bounded.get(proposal.id), null);
    } finally {
      rmrf(dir);
    }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 5.0-D Integration Sandbox Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
