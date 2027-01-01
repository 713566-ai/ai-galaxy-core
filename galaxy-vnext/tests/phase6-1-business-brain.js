'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { validateWeights } = require('../economy/real-economy/business-brain/config');
const { createRealEconomy } = require('../economy/real-economy');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function makeSignal(id = 'sig-1', overrides = {}) {
  return {
    id,
    title: 'Automated AST Code Review Service',
    description: 'Local static analysis and refactoring assistant for JS teams',
    targetAudience: 'Small Node.js engineering teams',
    identifiedProblem: 'Manual code review bottlenecks in small teams',
    proposedSolution: 'Deterministic local AST quality & security check CLI',
    businessModel: 'per_seat_license',
    requiredCapabilities: ['ast-analysis', 'cli-packaging'],
    estimatedCosts: 'low_local_compute',
    estimatedRevenue: 'hypothesis_only',
    estimatedTimeToMarket: '4_weeks',
    competition: 'moderate_open_source_linters',
    marketEvidence: ['survey_12_teams_requested_local_ast_cli'],
    confirmedFacts: ['AST check prototype runs in <100ms'],
    observations: ['Developers avoid cloud-only linters for private repos'],
    hypotheses: ['Teams will pay $15/mo for offline compliance packs'],
    forecasts: [],
    confidence: 75,
    ...overrides,
  };
}

async function run() {
  const results = [];

  results.push(await test('1. Business Goal Manager creates, updates, and prioritizes goals', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const g = bb.createBusinessGoal({
        id: 'g1',
        title: 'Validate developer tooling demand',
        category: 'market_research',
        priority: 9,
        targetMetric: 'validated_opportunities',
        targetValue: 3,
      }, { nowMs: FIXED_NOW });
      assert.equal(g.status, 'proposed');
      const updated = bb.updateBusinessGoal('g1', { status: 'active', currentValue: 1 }, { nowMs: FIXED_NOW + 100 });
      assert.equal(updated.status, 'active');
      assert.equal(bb.getBusinessGoals({ status: 'active' }).length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('2. Goal validation rejects missing or invalid fields', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.throws(() => bb.createBusinessGoal({ title: '' }), e => e.code === 'validation.invalid');
      assert.throws(
        () => bb.createBusinessGoal({ title: 'X', category: 'invalid_cat', targetMetric: 'm', targetValue: 1 }),
        e => e.code === 'validation.invalid'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('3. Business Idea Generator produces concrete 10-point ideas without claiming market validation', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      bb.analyzeOpportunities({ localSignals: [makeSignal('s1')], nowMs: FIXED_NOW });
      const ideas = bb.generateBusinessIdeas({ direction: 'developer_tools', nowMs: FIXED_NOW });
      assert.equal(ideas.length, 1);
      assert.equal(ideas[0].marketValidated, false);
      assert.ok(ideas[0].customerProblem);
      assert.ok(ideas[0].demandValidationMethod);
    } finally { rmrf(dir); }
  }));

  results.push(await test('4. Opportunity Analyzer separates confirmedFacts, observations, hypotheses, and forecasts', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const opps = bb.analyzeOpportunities({ localSignals: [makeSignal('ep-1')], nowMs: FIXED_NOW });
      assert.equal(opps[0].epistemicLayers.confirmedFacts.length, 1);
      assert.equal(opps[0].epistemicLayers.observations.length, 1);
      assert.equal(opps[0].epistemicLayers.hypotheses.length, 1);
      assert.deepEqual(opps[0].epistemicLayers.forecasts, []);
    } finally { rmrf(dir); }
  }));

  results.push(await test('5. Insufficient evidence handled explicitly without fabricating market data', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const opps = bb.analyzeOpportunities({
        localSignals: [{ id: 'sparse', title: 'Vague Idea', marketEvidence: [], confidence: 20 }],
        nowMs: FIXED_NOW,
      });
      assert.deepEqual(opps[0].marketEvidence, ['insufficient_evidence']);
      assert.equal(opps[0].uncertainty, 'high_insufficient_market_evidence');
      const ev = bb.evaluateOpportunity('sparse', { nowMs: FIXED_NOW });
      assert.equal(ev.status, 'insufficient_evidence');
    } finally { rmrf(dir); }
  }));

  results.push(await test('6. Opportunity evaluation is deterministic', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      bb.analyzeOpportunities({ localSignals: [makeSignal('det-1')], nowMs: FIXED_NOW });
      const e1 = bb.evaluateOpportunity('det-1', { nowMs: FIXED_NOW });
      const e2 = bb.evaluateOpportunity('det-1', { nowMs: FIXED_NOW });
      assert.deepEqual(e1, e2);
      assert.equal(e1.autoApproved, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('7. Scorer weights must sum to 1.0', async () => {
    assert.throws(
      () => validateWeights({
        marketDemand: 0.5, customerProblemSeverity: 0.5, technicalFeasibility: 0.5,
        galaxyCapabilityFit: 0.1, estimatedProfitability: 0.1, timeToMarket: 0.1,
        competitionRisk: 0.1, operationalRisk: 0.1, evidenceConfidence: 0.1, resourceEfficiency: 0.1,
      }),
      e => e.code === 'validation.invalid'
    );
  }));

  results.push(await test('8. Low evidence confidence caps final opportunityScore', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      bb.analyzeOpportunities({
        localSignals: [makeSignal('low-conf', { confidence: 20, marketEvidence: [] })],
        nowMs: FIXED_NOW,
      });
      const ev = bb.evaluateOpportunity('low-conf', { nowMs: FIXED_NOW });
      assert.ok(ev.opportunityScore <= 45, `low confidence must cap score <= 45, got ${ev.opportunityScore}`);
    } finally { rmrf(dir); }
  }));

  results.push(await test('9. Opportunity ranking orders deterministically by score and confidence', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      bb.analyzeOpportunities({
        localSignals: [
          makeSignal('weak', { confidence: 20, marketEvidence: [] }),
          makeSignal('strong', { confidence: 85 }),
        ],
        nowMs: FIXED_NOW,
      });
      const ranked = bb.rankOpportunities({ nowMs: FIXED_NOW });
      assert.equal(ranked[0].opportunityId, 'strong');
      assert.equal(ranked[1].opportunityId, 'weak');
    } finally { rmrf(dir); }
  }));

  results.push(await test('10. Business Planner creates structured plan in proposed status', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      bb.analyzeOpportunities({ localSignals: [makeSignal('bp-1')], nowMs: FIXED_NOW });
      const plan = bb.createBusinessPlan({ opportunityId: 'bp-1' }, { nowMs: FIXED_NOW });
      assert.equal(plan.status, 'proposed');
      assert.ok(bb.getBusinessPlan(plan.id));
      assert.equal(bb.listBusinessPlans().length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('11. Integration with Real Economy Business Manager (status=proposed, no fake ledger)', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: path.join(dir, 'econ') });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: econ });
      bb.analyzeOpportunities({ localSignals: [makeSignal('re-1')], nowMs: FIXED_NOW });
      const plan = bb.createBusinessPlan({ opportunityId: 're-1', currency: 'USD' }, { nowMs: FIXED_NOW });

      const proj = econ.getBusinessProject(plan.businessProjectId);
      assert.ok(proj);
      assert.equal(proj.status, 'proposed');
      assert.equal(econ.getLedgerEntries({ projectId: proj.id }).length, 0);
    } finally { rmrf(dir); }
  }));

  results.push(await test('12. Resource Planner evaluates Android/Termux & compute limits without auto-spending', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const res = bb.evaluateResources({ androidTermux: true, estimatedCostMinor: 5000, nowMs: FIXED_NOW });
      assert.equal(res.computeProfile, 'android_termux_constrained');
      assert.equal(res.autoSpendPermitted, false);
      assert.equal(res.assessmentOnly, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('13. Resource Planner respects internal budget availability', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: path.join(dir, 'econ') });
      econ.createBusinessProject({ id: 'p-res', name: 'R', businessType: 'saas', currency: 'USD' });
      econ.createBudget({ id: 'b-res', projectId: 'p-res', allocatedMinor: 2000 });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: econ });

      const res = bb.evaluateResources({ budgetId: 'b-res', estimatedCostMinor: 5000, currency: 'USD' });
      assert.equal(res.internalBudgetAvailableMinor, 2000);
      assert.equal(res.budgetSufficient, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('13a. Resource Planner rejects negative estimated cost', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.throws(
        () => bb.evaluateResources({ estimatedCostMinor: -1 }),
        e => e.code === 'validation.invalid'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('13b. Invalid plan cost rejects before project or plan mutation', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: path.join(dir, 'econ') });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: econ });
      bb.analyzeOpportunities({ localSignals: [makeSignal('cost-invalid')], nowMs: FIXED_NOW });
      assert.throws(
        () => bb.createBusinessPlan({
          opportunityId: 'cost-invalid',
          estimatedCostMinor: -1,
        }, { nowMs: FIXED_NOW }),
        e => e.code === 'validation.invalid'
      );
      assert.equal(econ.getBusinessProject('biz_cost-invalid'), null);
      assert.equal(bb.listBusinessPlans().length, 0);
    } finally { rmrf(dir); }
  }));

  results.push(await test('14. Decision Engine follows evidence -> analysis -> decision -> validation -> plan', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const res = bb.makeBusinessDecision({
        decisionType: 'create_business_plan',
        targetId: 'opp-1',
        reasoning: 'Strong local evidence',
        evidence: ['survey_12_teams'],
        confidence: 75,
      }, { nowMs: FIXED_NOW });
      assert.equal(res.action, 'created');
      assert.equal(res.decision.status, 'planned');
      assert.equal(res.decision.plannedOnly, true);
      assert.equal(res.decision.policyResult.valid, true);
    } finally { rmrf(dir); }
  }));

  results.push(await test('15. Decision Validator rejects invalid status or low confidence plan', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const check = bb.validateBusinessDecision({
        id: 'd-bad',
        decisionType: 'create_business_plan',
        reasoning: 'Weak',
        evidence: [],
        confidence: 10,
        plannedOnly: true,
        status: 'executed',
      });
      assert.equal(check.valid, false);
      assert.ok(check.violations.includes('cannot_mark_planned_only_decision_as_executed'));
      assert.ok(check.violations.includes('confidence_too_low_for_business_plan'));
    } finally { rmrf(dir); }
  }));

  results.push(await test('16. Autonomy Policy enforces max level EXECUTE_LOCAL', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.equal(bb.getBusinessBrainStatus().maxAutonomyLevel, 'EXECUTE_LOCAL');
      assert.throws(
        () => bb.makeBusinessDecision({ decisionType: 'research_opportunity', reasoning: 'x' }, { autonomyLevel: 'FULL_EXTERNAL' }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('17. Forbid external commercial operations & outreach', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.throws(
        () => bb.makeBusinessDecision({ decisionType: 'launch_ad_campaign', reasoning: 'ads' }),
        e => e.code === 'auth.forbidden'
      );
      assert.throws(
        () => bb.makeBusinessDecision({ decisionType: 'research_opportunity', reasoning: 'x' }, { externalOutreach: true }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('18. Forbid automatic payments & autoExecute bypasses', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.throws(
        () => bb.makeBusinessDecision({ decisionType: 'research_opportunity', reasoning: 'x' }, { realPayment: true }),
        e => e.code === 'auth.forbidden'
      );
      assert.throws(
        () => bb.makeBusinessDecision({ decisionType: 'research_opportunity', reasoning: 'x' }, { autoExecute: true }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('19. Business Cycle runs bounded autonomous loop deterministically', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: path.join(dir, 'econ') });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: econ });
      const cycle = bb.runBusinessCycle({
        localSignals: [makeSignal('cyc-1')],
        nowMs: FIXED_NOW,
      });
      assert.equal(cycle.iterationsRun, 1);
      assert.equal(cycle.cycleLog[0].topOpportunityId, 'cyc-1');
      assert.ok(cycle.cycleLog[0].planId);
      assert.equal(bb.getBusinessCycleStatus().backgroundLoopRunning, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('20. Business Cycle enforces maxCycleIterations', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir, maxCycleIterations: 2 });
      const cycle = bb.runBusinessCycle({
        localSignals: [makeSignal('it-1')],
        maxIterations: 99,
        nowMs: FIXED_NOW,
      });
      assert.equal(cycle.iterationsRun, 2);
    } finally { rmrf(dir); }
  }));

  results.push(await test('21. Deduplicate decisions across repeated cycles', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const c1 = bb.runBusinessCycle({ localSignals: [makeSignal('dup-1')], nowMs: FIXED_NOW });
      const c2 = bb.runBusinessCycle({ localSignals: [makeSignal('dup-1')], nowMs: FIXED_NOW + 5000 });
      assert.equal(c1.cycleLog[0].decisionAction, 'created');
      assert.equal(c2.cycleLog[0].decisionAction, 'deduplicated');
    } finally { rmrf(dir); }
  }));

  results.push(await test('22. Business Learning records experience & evaluates strategy without overreacting to 1 simulation', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const exp = bb.recordBusinessExperience({
        id: 'exp-1',
        hypothesis: 'Offline CLI sells to small teams',
        strategy: 'dev_cli_v1',
        expectedOutcome: { signups: 10 },
        actualOutcome: { signups: 2 },
        outcomeType: 'simulated_outcome',
        failureReasons: ['low_simulated_conversion'],
      }, { nowMs: FIXED_NOW });

      const analysis = bb.analyzeBusinessOutcome(exp.id);
      assert.equal(analysis.isForecastOnly, true);
      assert.equal(analysis.discrepancies.length, 1);

      const stratEval = bb.evaluateStrategy('dev_cli_v1');
      assert.equal(stratEval.simulatedOnly, true);
      assert.equal(stratEval.modelInvalidated, false, 'single failed simulation must not invalidate model');
    } finally { rmrf(dir); }
  }));

  results.push(await test('23. Separate simulated/observed outcomes & forbid unverified externally_verified_outcome', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      assert.throws(
        () => bb.recordBusinessExperience({
          hypothesis: 'H',
          strategy: 'S',
          outcomeType: 'externally_verified_outcome',
        }),
        e => e.code === 'auth.forbidden'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('24. Persistence & reload of all 7 Business Brain files', async () => {
    const dir = mkTmp();
    try {
      const bb1 = createBusinessBrain({ dataDir: dir });
      bb1.createBusinessGoal({
        id: 'g-pers', title: 'G', category: 'profitability', targetMetric: 'm', targetValue: 1,
      }, { nowMs: FIXED_NOW });
      bb1.runBusinessCycle({ localSignals: [makeSignal('p-1')], nowMs: FIXED_NOW });
      bb1.recordBusinessExperience({ id: 'e-p', hypothesis: 'H', strategy: 'S' }, { nowMs: FIXED_NOW });

      for (const fname of ['goals.json', 'opportunities.json', 'business-ideas.json', 'business-plans.json', 'decisions.json', 'experiences.json', 'strategy-history.json']) {
        assert.ok(fs.existsSync(path.join(dir, fname)), `missing ${fname}`);
      }

      const bb2 = createBusinessBrain({ dataDir: dir });
      assert.equal(bb2.getBusinessGoals().length, 1);
      assert.equal(bb2.listBusinessPlans().length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('25. Corrupted store files recovered gracefully', async () => {
    const dir = mkTmp();
    try {
      fs.writeFileSync(path.join(dir, 'goals.json'), '{broken', 'utf8');
      const bb = createBusinessBrain({ dataDir: dir });
      assert.equal(bb.getBusinessBrainStatus().counts.corruptedSkipped, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('26. ENOSPC/EIO write errors handled cleanly', async () => {
    const dir = mkTmp();
    try {
      const eioFs = {
        ...fs,
        writeFileSync: () => { const e = new Error('io err'); e.code = 'EIO'; throw e; },
      };
      const bb = createBusinessBrain({ dataDir: dir }, { fsAdapter: eioFs });
      assert.throws(
        () => bb.createBusinessGoal({ title: 'G', category: 'profitability', targetMetric: 'm', targetValue: 1 }),
        e => e.code === 'io.storage_error'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('27. Enforce collection size limits', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir, maxGoals: 1 });
      bb.createBusinessGoal({ id: 'g1', title: 'G1', category: 'profitability', targetMetric: 'm', targetValue: 1 });
      assert.throws(
        () => bb.createBusinessGoal({ id: 'g2', title: 'G2', category: 'profitability', targetMetric: 'm', targetValue: 1 }),
        e => e.code === 'limit.exceeded'
      );
    } finally { rmrf(dir); }
  }));

  results.push(await test('28. No secrets or internal paths leaked in status', async () => {
    const dir = mkTmp();
    try {
      const bb = createBusinessBrain({ dataDir: dir });
      const s = JSON.stringify(bb.getBusinessBrainStatus());
      assert.ok(!s.includes(dir), 'status must not expose internal filesystem paths');
      assert.equal(bb.getBusinessBrainStatus().realPaymentsEnabled, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('29. Isolation from SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase6-1-iso',
        worldId: 'w-6-1',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') });
      bb.runBusinessCycle({ localSignals: [makeSignal('iso-1')], nowMs: FIXED_NOW });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore);
      k.close();
    } finally { rmrf(dir); }
  }));

  results.push(await test('30. Regression compatibility with Stage 6.0 & Technology Intelligence', async () => {
    const dir = mkTmp();
    try {
      const econ = createRealEconomy({ dataDir: path.join(dir, 'econ') });
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'ti', 'd.json'),
        knowledgeStorePath: path.join(dir, 'ti', 'k.json'),
        sandboxStorePath: path.join(dir, 'ti', 'sandbox.json'),
        devAgentStorePath: path.join(dir, 'ti', 'devagent-tasks.json'),
        adoptionStorePath: path.join(dir, 'ti', 'adoptions.json'),
        adoptionBackupDir: path.join(dir, 'ti', 'backups'),
        networkEnabled: false,
      });
      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') }, { realEconomy: econ, techIntelligence: ti });
      const plan = { id: 'plan_1', opportunityId: 'opp_1', productDescription: 'Tool' };
      const taskRes = bb.proposeDevAgentTask(plan, { nowMs: FIXED_NOW });
      assert.equal(taskRes.created, 1);
      assert.equal(ti.getAdoptionStatus().autoApprovalEnabled, false);
    } finally { rmrf(dir); }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 6.1 Autonomous Business Brain Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
