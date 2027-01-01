'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
const { createAgentRegistry } = require('../agents/engineering/agentRegistry');
const { createAgentFactory } = require('../agents/engineering/agentFactory');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-factory-deploy-'));
const registry = createAgentRegistry(path.join(dataDir, 'factory-registry.json'));
const agentFactory = createAgentFactory({ registry });
const auth = { role: 'system', sourceKind: 'system', sourceId: 'factory-deploy-test', tokenId: 'factory-deploy-test', scopes: [] };
let root;
let recoveredRoot;

function submit(kernel, commandId, type, payload) {
  const result = kernel.submitCommand({ commandId, type, payload }, auth);
  assert.equal(result.applied.status, 'applied', `${type}: ${result.applied.code}`);
}

async function main() {
  try {
    root = createCivilizationCompositionRoot({ dataDir, agentFactory });
    const services = root.initialize();
    assert.equal(root.health().agentFactoryIntegration.enabled, true);
    submit(services.kernel, 'factory-civ', 'civilization.create', {
      civilizationId: 'factory-civ', name: 'Factory Civilization',
    });
    submit(services.kernel, 'factory-emp', 'empire.create', {
      empireId: 'factory-emp', name: 'Factory Empire', civilizationId: 'factory-civ',
    });

    const spec = {
      id: 'factory-civ-agent',
      role: 'worker',
      capabilities: ['completion', 'coding', 'tools'],
      modelRequirements: { requiredCapabilities: ['completion'] },
      tools: ['inference-gateway', 'workspace-read'],
      constraints: { maxAttempts: 2, readOnly: true, requiresHumanApproval: false, allowedFileScope: [], maxToolCalls: 4 },
      successCriteria: ['Agent is registered and deployed into its civilization.'],
    };
    const deployed = await services.agentDeployment.deploy({
      civilizationId: 'factory-civ',
      empireId: 'factory-emp',
      specification: spec,
      worldRole: 'scout',
      kind: 'world',
    });
    assert.equal(deployed.factoryRegistered, true);
    assert.equal(deployed.factoryRuntimeReady, true);
    assert.equal(deployed.worldCreated, true);
    assert.equal(deployed.lifecycle, 'active');
    assert.ok(registry.find(spec.id));
    assert.equal(services.kernel.getState().agentCivilization.agents[spec.id].lifecycle.state, 'active');
    assert.ok(services.agentDeployment.get(spec.id).factoryAgent);
    assert.equal(typeof services.agentDeployment.get(spec.id).runtimeAgent.invoke, 'function');
    const repeated = await services.agentDeployment.deploy({
      civilizationId: 'factory-civ',
      empireId: 'factory-emp',
      specification: spec,
      worldRole: 'scout',
      kind: 'world',
    });
    assert.equal(repeated.factoryCreated, false);
    assert.equal(repeated.worldCreated, false);
    assert.equal(registry.list().filter(item => item.id === spec.id).length, 1);

    const concurrentSpec = { ...spec, id: 'factory-concurrent-agent' };
    const concurrentInput = {
      civilizationId: 'factory-civ',
      empireId: 'factory-emp',
      specification: concurrentSpec,
      worldRole: 'scout',
      kind: 'world',
    };
    const concurrent = await Promise.all([
      services.agentDeployment.deploy(concurrentInput),
      services.agentDeployment.deploy(concurrentInput),
    ]);
    assert.equal(concurrent.filter(item => item.factoryCreated).length, 1);
    assert.equal(concurrent.filter(item => item.worldCreated).length, 1);
    assert.equal(registry.list().filter(item => item.id === concurrentSpec.id).length, 1);
    assert.equal(services.kernel.getState().agentCivilization.agents[concurrentSpec.id].lifecycle.state, 'active');

    // A Kernel identity conflict must roll back only the newly-created Factory entry.
    submit(services.kernel, 'factory-other-emp', 'empire.create', {
      empireId: 'factory-other-emp', name: 'Other Empire', civilizationId: 'factory-civ',
    });
    submit(services.kernel, 'factory-collision-create', 'agent.create', {
      agentId: 'factory-collision-agent', name: 'Existing Agent',
      empireId: 'factory-other-emp', role: 'scout',
    });
    const collisionSpawn = services.agentScheduler.command(
      'factory-collision-agent', 'agent.command', { op: 'spawn', kind: 'world' },
    );
    assert.equal(collisionSpawn.applied.status, 'applied');
    await assert.rejects(
      services.agentDeployment.deploy({
        civilizationId: 'factory-civ',
        empireId: 'factory-emp',
        specification: { ...spec, id: 'factory-collision-agent' },
        worldRole: 'scout',
        kind: 'world',
      }),
      error => error.code === 'civ_deployment.identity_conflict',
    );
    assert.equal(registry.find('factory-collision-agent'), null);
    assert.equal(services.agentDeployment.get('factory-collision-agent'), null);
    assert.equal(services.agentDeployment.status().executableFactoryAgents, 2);

    await root.stop();

    // Reconstruct both persistent Factory and Civilization runtime objects.
    const recoveredRegistry = createAgentRegistry(path.join(dataDir, 'factory-registry.json'));
    const recoveredFactory = createAgentFactory({ registry: recoveredRegistry });
    recoveredRoot = createCivilizationCompositionRoot({ dataDir, agentFactory: recoveredFactory });
    const recoveredServices = recoveredRoot.initialize();
    const recoveredDeployment = await recoveredServices.agentDeployment.deploy({
      civilizationId: 'factory-civ',
      empireId: 'factory-emp',
      specification: spec,
      worldRole: 'scout',
      kind: 'world',
    });
    assert.equal(recoveredDeployment.factoryCreated, false);
    assert.equal(recoveredDeployment.factoryRuntimeReady, true);
    assert.equal(recoveredDeployment.worldCreated, false);
    const recoveredAgent = recoveredServices.agentDeployment.get(spec.id);
    assert.equal(recoveredAgent.runtimeReady, true);
    assert.equal(typeof recoveredAgent.runtimeAgent.invoke, 'function');
    assert.equal(recoveredAgent.runtimeAgent.id, spec.id);
    await recoveredRoot.stop();

    process.stdout.write('PASS real Agent Factory registry deployment creates and spawns a Kernel civilization agent\n');
    process.stdout.write('PASS repeated deployment reuses the existing factory and Kernel identities\n');
    process.stdout.write('PASS new Composition Root restores an executable Factory agent after restart\n');
    process.stdout.write('3/3 Agent Factory integration groups passed\n');
  } finally {
    if (root && root.state !== 'stopped') {
      try { await root.stop(); } catch (_) {}
    }
    if (recoveredRoot && recoveredRoot.state !== 'stopped') {
      try { await recoveredRoot.stop(); } catch (_) {}
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
