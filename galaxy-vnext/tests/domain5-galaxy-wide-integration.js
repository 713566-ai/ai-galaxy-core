'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createProviderRouter } = require('../agents/engineering/providerRouter');
const { createInferenceResultStore } = require('../agents/engineering/inferenceResultStore');
const { createCheckpointManager } = require('../agents/engineering/checkpointManager');
const { createGalaxyInferenceGateway } = require('../agents/engineering/galaxyInferenceGateway');
const { createArchitectAgent } = require('../agents/engineering/architectAgent');
const { createOpenCodeArchitecturePlanner } = require('../agents/engineering/openCodeTeamAdapters');
const { createInternetSourceResearcher } = require('../agents/engineering/internetSourceResearcher');
const { createRepositoryAnalystAgent } = require('../agents/engineering/repositoryAnalystAgent');
const { createAgentRegistry } = require('../agents/engineering/agentRegistry');
const { createAgentFactory } = require('../agents/engineering/agentFactory');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');
const { createSelfDevelopmentEngine } = require('../agents/engineering/selfDevelopmentEngine');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');

const OUTPUT_PATH = process.env.DOMAIN5_INTEGRATION_OUTPUT || null;

async function expectRejectCode(fn, code) {
  try {
    await fn();
    return { passed: false, expectedCode: code, actualCode: null, message: 'expected rejection' };
  } catch (error) {
    return {
      passed: error && error.code === code,
      expectedCode: code,
      actualCode: error && error.code || null,
      message: String(error && error.message || error).slice(0, 300),
    };
  }
}

function persistenceCheck(storePath, inference) {
  const reopened = createInferenceResultStore(storePath);
  const entry = inference && inference.responseRef ? reopened.get(inference.responseRef) : null;
  return {
    passed: Boolean(entry && entry.responseHash === inference.responseHash &&
      typeof entry.responseText === 'string' && entry.responseText.length > 0),
    storePath,
    responseRef: inference && inference.responseRef || null,
    responseHash: inference && inference.responseHash || null,
    persistedHash: entry && entry.responseHash || null,
    reopenedFromDisk: true,
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-domain5-integration-'));
  const components = [];
  try {
    const stateDir = path.join(root, 'state');
    fs.mkdirSync(stateDir, { recursive: true });
    const storePath = path.join(stateDir, 'inference-results.json');
    const resultStore = createInferenceResultStore(storePath);
    const router = createProviderRouter({
      statePath: path.join(stateDir, 'router.json'),
      inferenceResultStore: resultStore,
      timeoutMs: 2000,
    });
    let providerCalls = 0;
    router.register({
      id: 'integration-provider',
      async discover() {
        return [{
          id: 'integration-model',
          capabilities: ['completion', 'coding', 'planning', 'tools', 'thinking'],
          maxContextTokens: 8192,
        }];
      },
      async execute() {
        providerCalls += 1;
        return { content: `bounded integration response ${providerCalls}` };
      },
    });
    await router.discover();
    const checkpointManager = createCheckpointManager(path.join(stateDir, 'checkpoints'));
    const gateway = createGalaxyInferenceGateway({
      providerRouter: router,
      checkpointManager,
      inferenceResultStore: resultStore,
    });

    const errorDir = path.join(root, 'error-state');
    fs.mkdirSync(errorDir, { recursive: true });
    const errorStorePath = path.join(errorDir, 'inference-results.json');
    const errorStore = createInferenceResultStore(errorStorePath);
    const errorRouter = createProviderRouter({
      statePath: path.join(errorDir, 'router.json'),
      inferenceResultStore: errorStore,
      timeoutMs: 2000,
    });
    errorRouter.register({
      id: 'failing-provider',
      async discover() { return [{ id: 'failing-model', capabilities: ['completion'] }]; },
      async execute() {
        throw Object.assign(new Error('bounded provider failure'), { code: 'provider.provider_error' });
      },
    });
    await errorRouter.discover();
    const errorGateway = createGalaxyInferenceGateway({
      providerRouter: errorRouter,
      inferenceResultStore: errorStore,
    });

    async function record(name, pathLabel, callCode, run) {
      const beforeCalls = providerCalls;
      try {
        const value = await run();
        const entry = {
          name,
          path: pathLabel,
          callCode,
          passed: true,
          providerCallsAdded: providerCalls - beforeCalls,
          integrationTest: {
            passed: true,
            assertions: value.assertions,
            detail: value.detail || null,
          },
          persistenceCheck: value.persistence,
          errorHandlingCheck: value.errorHandling,
        };
        assert.equal(entry.persistenceCheck.passed, true, `${name} persistence check failed`);
        assert.equal(entry.errorHandlingCheck.passed, true, `${name} error handling check failed`);
        assert.equal(entry.providerCallsAdded > 0, true, `${name} did not call Router`);
        components.push(entry);
      } catch (error) {
        components.push({
          name,
          path: pathLabel,
          callCode,
          passed: false,
          integrationTest: { passed: false, error: String(error && error.stack || error).slice(0, 1000) },
          persistenceCheck: { passed: false },
          errorHandlingCheck: { passed: false },
        });
      }
    }

    await record(
      'Architect',
      'agents/engineering/architectAgent.js',
      'createArchitectAgent({ planner, inferenceGateway, inferenceResultStore }).plan() -> inferenceGateway.submitInference(...) before planner invocation',
      async () => {
        let plannerReceivedInference = false;
        const planner = async (input) => {
          plannerReceivedInference = Boolean(input.inference && input.inference.status === 'SUCCEEDED');
          return {
            tasks: [{
              taskId: 'arch-child-1',
              title: 'Bounded architecture task',
              description: 'Implement bounded change.',
              allowedFileScope: ['agents/engineering/a.js'],
              acceptanceCriteria: ['Focused test passes.'],
              dependencies: [],
            }],
          };
        };
        const architect = createArchitectAgent({
          planner,
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const plan = await architect.plan({
          taskId: 'arch-integration-1',
          objective: 'Integrate Gateway into Architect role.',
          analysis: { analyzedFileCount: 1, files: [], findings: [], dependencies: [] },
          allowedFileScope: ['agents/engineering/a.js'],
          acceptanceCriteria: ['Focused test passes.'],
        });
        assert.equal(plannerReceivedInference, true);
        assert.equal(plan.inference.status, 'SUCCEEDED');
        assert.match(plan.inference.responseRef, /^.+$/);
        const persistence = persistenceCheck(storePath, plan.inference);
        const failingArchitect = createArchitectAgent({
          planner,
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        const errorHandling = await expectRejectCode(() => failingArchitect.plan({
          taskId: 'arch-integration-error',
          objective: 'Error handling probe.',
          analysis: { analyzedFileCount: 0, files: [], findings: [], dependencies: [] },
          allowedFileScope: ['agents/engineering/a.js'],
          acceptanceCriteria: ['Expected failure.'],
        }), 'architecture.inference_failed');
        return {
          assertions: 4,
          detail: { planTaskCount: plan.tasks.length, inference: plan.inference },
          persistence,
          errorHandling,
        };
      },
    );

    await record(
      'Planner',
      'agents/engineering/openCodeTeamAdapters.js',
      'createOpenCodeArchitecturePlanner({ adapter, model, inferenceGateway, inferenceResultStore }) -> plan() calls inferenceGateway.submitInference(...) and embeds plannerInference in resumeContext',
      async () => {
        let adapterSawInference = false;
        const adapter = {
          async run(input) {
            adapterSawInference = /plannerInference/.test(input.resumeContext);
            return {
              sessionId: 'ses_test_planner',
              stdout: JSON.stringify({
                tasks: [{
                  taskId: 'plan-child-1',
                  title: 'Planned child',
                  description: 'Bounded planned task.',
                  allowedFileScope: ['agents/engineering/a.js'],
                  acceptanceCriteria: ['Focused test passes.'],
                  dependencies: [],
                }],
                risks: [],
              }),
            };
          },
        };
        const planner = createOpenCodeArchitecturePlanner({
          adapter,
          model: 'integration-provider/integration-model',
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const plan = await planner({
          taskId: 'planner-integration-1',
          objective: 'Integrate Gateway into Planner.',
          analysis: {
            analyzedFileCount: 1,
            files: [{
              path: 'agents/engineering/a.js',
              facts: { imports: [], exports: [], declarations: [], unsupported: [] },
            }],
            findings: [],
            dependencies: [],
          },
          allowedFileScope: ['agents/engineering/a.js'],
          acceptanceCriteria: ['Focused test passes.'],
          attemptCount: 1,
        });
        assert.equal(adapterSawInference, true);
        assert.equal(plan.plannerInference.status, 'SUCCEEDED');
        const persistence = persistenceCheck(storePath, plan.plannerInference);
        const failingPlanner = createOpenCodeArchitecturePlanner({
          adapter,
          model: 'failing-provider/failing-model',
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        const errorHandling = await expectRejectCode(() => failingPlanner({
          taskId: 'planner-integration-error',
          objective: 'Error handling probe.',
          analysis: { analyzedFileCount: 0, files: [], findings: [], dependencies: [] },
          allowedFileScope: ['agents/engineering/a.js'],
          acceptanceCriteria: ['Expected failure.'],
          attemptCount: 1,
        }), 'planner.inference_failed');
        return {
          assertions: 4,
          detail: { provenance: plan.provenance, plannnerInference: plan.plannerInference },
          persistence,
          errorHandling,
        };
      },
    );

    await record(
      'Research Agents',
      'agents/engineering/internetSourceResearcher.js; agents/engineering/repositoryAnalystAgent.js',
      'createInternetSourceResearcher({ inferenceGateway, inferenceResultStore }).synthesize() and createRepositoryAnalystAgent({ inferenceGateway, inferenceResultStore }).analyzeWithInference() call inferenceGateway.submitInference(...)',
      async () => {
        const researcher = createInternetSourceResearcher({
          statePath: path.join(stateDir, 'research.json'),
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const synthesis = await researcher.synthesize({
          taskId: 'research-integration-1',
          question: 'Summarize local sources.',
          sources: [{ host: 'local.invalid', title: 'Local source', status: 'researched', researchSummary: 'bounded' }],
        });
        assert.equal(synthesis.inference.status, 'SUCCEEDED');
        assert.equal(synthesis.sourceCount, 1);
        const persistence = persistenceCheck(storePath, synthesis.inference);

        const analyst = createRepositoryAnalystAgent({
          analyzer: {
            root: root,
            listSourceFiles: () => ['agents/engineering/a.js'],
            readFile: () => '',
            analyzeFile: () => ({ imports: [], exports: [], declarations: [], unsupported: [] }),
          },
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const analysis = await analyst.analyzeWithInference({
          taskId: 'research-integration-2',
          objective: 'Review repository analysis scope.',
        });
        assert.equal(analysis.inference.status, 'SUCCEEDED');
        const persistence2 = persistenceCheck(storePath, analysis.inference);
        assert.equal(persistence2.passed, true);

        const failingResearcher = createInternetSourceResearcher({
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        const errorHandling = await expectRejectCode(() => failingResearcher.synthesize({
          taskId: 'research-integration-error',
          question: 'Error probe.',
        }), 'research.inference_failed');
        return {
          assertions: 6,
          detail: { synthesis: synthesis.inference, analysis: analysis.inference },
          persistence: {
            passed: persistence.passed && persistence2.passed,
            primary: persistence,
            secondary: persistence2,
          },
          errorHandling,
        };
      },
    );

    await record(
      'Agent Development & Evolution Factory',
      'agents/engineering/agentFactory.js',
      'createAgentFactory({ registry, inferenceGateway, inferenceResultStore }).createAgent(spec).invoke() -> inferenceGateway.submitInference(...)',
      async () => {
        const registryPath = path.join(stateDir, 'agents.json');
        const factory = createAgentFactory({
          registry: createAgentRegistry(registryPath),
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const created = factory.createAgent({
          id: 'agent-integration-worker',
          role: 'worker',
          capabilities: ['completion', 'coding', 'tools'],
          modelRequirements: {
            requiredCapabilities: ['completion'],
            providers: ['integration-provider'],
          },
          tools: ['inference-gateway', 'workspace-read'],
          constraints: { maxAttempts: 2, readOnly: true, allowedFileScope: ['agents/engineering/a.js'] },
          successCriteria: ['Bounded inference succeeds and is persisted.'],
        });
        assert.equal(created.registered, true);
        assert.ok(factory.getAgent('agent-integration-worker'));
        const invoked = await created.agent.invoke({
          taskId: 'factory-integration-1',
          tool: 'inference-gateway',
          prompt: 'Return a bounded agent confirmation.',
        });
        assert.equal(invoked.inference.status, 'SUCCEEDED');
        const persistence = persistenceCheck(storePath, invoked.inference);

        const failingFactory = createAgentFactory({
          registry: createAgentRegistry(path.join(errorDir, 'agents.json')),
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        const failingCreated = failingFactory.createAgent({
          id: 'agent-integration-failing',
          role: 'worker',
          capabilities: ['completion', 'coding'],
          modelRequirements: { requiredCapabilities: ['completion'], providers: ['failing-provider'] },
          tools: ['inference-gateway'],
          constraints: { maxAttempts: 1, readOnly: true },
          successCriteria: ['Expected failure.'],
        });
        const errorHandling = await expectRejectCode(() => failingCreated.agent.invoke({
          taskId: 'factory-integration-error',
          prompt: 'Error probe.',
        }), 'agent.inference_failed');
        return {
          assertions: 4,
          detail: { registered: created.registered, role: created.agent.role, inference: invoked.inference },
          persistence,
          errorHandling,
        };
      },
    );

    await record(
      'Technology Intelligence',
      'technology-intelligence/engine.js',
      'createTechnologyIntelligence(config, { inferenceGateway, inferenceResultStore }).analyzeTechnologyWithInference() -> inferenceGateway.submitInference(...)',
      async () => {
        const ti = createTechnologyIntelligence({
          storePath: path.join(stateDir, 'ti-discovery.json'),
          knowledgeStorePath: path.join(stateDir, 'ti-knowledge.json'),
          sandboxStorePath: path.join(stateDir, 'ti-sandbox.json'),
          devAgentStorePath: path.join(stateDir, 'ti-devagent.json'),
          adoptionStorePath: path.join(stateDir, 'ti-adoption.json'),
          networkEnabled: false,
        }, { inferenceGateway: gateway, inferenceResultStore: resultStore });
        const result = await ti.analyzeTechnologyWithInference({
          taskId: 'tech-integration-1',
          query: 'Review bounded technology opportunity.',
          knowledgeIds: ['manual:example'],
        });
        assert.equal(result.inference.status, 'SUCCEEDED');
        const persistence = persistenceCheck(storePath, result.inference);

        const failingTi = createTechnologyIntelligence({
          storePath: path.join(errorDir, 'ti-discovery.json'),
          knowledgeStorePath: path.join(errorDir, 'ti-knowledge.json'),
          sandboxStorePath: path.join(errorDir, 'ti-sandbox.json'),
          devAgentStorePath: path.join(errorDir, 'ti-devagent.json'),
          adoptionStorePath: path.join(errorDir, 'ti-adoption.json'),
          networkEnabled: false,
        }, { inferenceGateway: errorGateway, inferenceResultStore: errorStore });
        const errorHandling = await expectRejectCode(() => failingTi.analyzeTechnologyWithInference({
          taskId: 'tech-integration-error',
          query: 'Error probe.',
        }), 'technologyIntelligence.inference_failed');
        return {
          assertions: 3,
          detail: { knowledgeIds: result.knowledgeIds, inference: result.inference },
          persistence,
          errorHandling,
        };
      },
    );

    await record(
      'Swarm Intelligence',
      'agents/engineering/swarmIntelligence.js',
      'createSwarmIntelligence({ inferenceGateway, inferenceResultStore }).coordinate() -> inferenceGateway.submitInference(...)',
      async () => {
        const swarm = createSwarmIntelligence({
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        swarm.registerMember({ id: 'member-1', role: 'worker', capabilities: ['completion'], trust: 'verified' });
        const result = await swarm.coordinate({
          taskId: 'swarm-integration-1',
          objective: 'Coordinate bounded local task.',
        });
        assert.equal(result.inference.status, 'SUCCEEDED');
        assert.deepEqual(result.memberIds, ['member-1']);
        const persistence = persistenceCheck(storePath, result.inference);

        const failingSwarm = createSwarmIntelligence({
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        failingSwarm.registerMember({ id: 'member-2', role: 'worker', capabilities: ['completion'] });
        const errorHandling = await expectRejectCode(() => failingSwarm.coordinate({
          taskId: 'swarm-integration-error',
          objective: 'Error probe.',
        }), 'swarm.inference_failed');
        return {
          assertions: 4,
          detail: { memberIds: result.memberIds, distributedConsensus: result.distributedConsensus, inference: result.inference },
          persistence,
          errorHandling,
        };
      },
    );

    await record(
      'Autonomous Self-Development',
      'agents/engineering/selfDevelopmentEngine.js',
      'createSelfDevelopmentEngine({ analyst, orchestrator, safeScopes, inferenceGateway, inferenceResultStore }).reviewProposalWithInference() -> inferenceGateway.submitInference(...)',
      async () => {
        const analyst = { analyze: () => ({ findings: [] }) };
        const orchestrator = {
          async submitObjective() { return { phase: 'ADMITTED' }; },
          async executeTask() { return { phase: 'COMPLETED' }; },
        };
        const engine = createSelfDevelopmentEngine({
          analyst,
          orchestrator,
          safeScopes: ['agents/engineering'],
          inferenceGateway: gateway,
          inferenceResultStore: resultStore,
        });
        const result = await engine.reviewProposalWithInference({
          taskId: 'selfdev-integration-1',
          objective: 'Review a bounded self-development proposal.',
          filePaths: ['agents/engineering/a.js'],
        });
        assert.equal(result.inference.status, 'SUCCEEDED');
        assert.equal(result.requiresHumanApproval, true);
        const persistence = persistenceCheck(storePath, result.inference);

        const failingEngine = createSelfDevelopmentEngine({
          analyst,
          orchestrator,
          safeScopes: ['agents/engineering'],
          inferenceGateway: errorGateway,
          inferenceResultStore: errorStore,
        });
        const errorHandling = await expectRejectCode(() => failingEngine.reviewProposalWithInference({
          taskId: 'selfdev-integration-error',
          objective: 'Error probe.',
        }), 'selfdev.inference_failed');
        return {
          assertions: 4,
          detail: { opportunityCount: result.opportunityCount, inference: result.inference },
          persistence,
          errorHandling,
        };
      },
    );

    const report = {
      runAt: new Date().toISOString(),
      testProvider: {
        providerId: 'integration-provider',
        modelId: 'integration-model',
        note: 'Deterministic test provider used to verify real call, Router, persistence and error paths; not presented as live inference.',
      },
      liveInferenceClaimed: false,
      providerCalls,
      components,
      connected: components.filter((item) => item.passed).map((item) => item.name),
      notConnected: components.filter((item) => !item.passed).map((item) => ({
        name: item.name,
        reason: item.integrationTest && item.integrationTest.error || 'check failed',
      })),
      passed: components.every((item) => item.passed),
    };
    const json = JSON.stringify(report, null, 2);
    if (OUTPUT_PATH) {
      fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
      fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
    }
    console.log(json);
    if (!report.passed) process.exitCode = 1;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
