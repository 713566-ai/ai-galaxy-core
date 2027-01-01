'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
const { NodeIdentity } = require('../agents/network/nodeIdentity');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { GalaxyNetwork } = require('../network');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-composition-'));
const systemAuth = { role: 'system', sourceKind: 'system', sourceId: 'composition-test', tokenId: 'composition-test', scopes: [] };

function submit(kernel, commandId, type, payload, auth = systemAuth) {
  const result = kernel.submitCommand({ commandId, type, payload }, auth);
  assert.equal(result.applied.status, 'applied', `${type}: ${result.applied.code}`);
  return result;
}

async function main() {
  let root;
  let network;
  let registry;
  try {
    const identity = NodeIdentity.loadOrCreate(path.join(dataDir, 'galaxy-network-identity.json'), {
      profile: { capabilities: ['civilization-presence'], roles: ['civilization-node'] },
    });
    registry = new NodeRegistry({ filePath: path.join(dataDir, 'galaxy-network-registry.json') });
    network = new GalaxyNetwork({
      identity, registry, host: '127.0.0.1', port: 0,
      refreshIntervalMs: 60000, pathProbeIntervalMs: 60000,
    });
    await network.start();
    root = createCivilizationCompositionRoot({ dataDir, galaxyNetwork: network });
    const services = root.initialize();
    assert.ok(services.civilizationMemory);
    assert.ok(services.collectiveDecisions);
    assert.ok(services.learningCycle);
    assert.equal(root.dependencies.learningCycle.agentScheduler, services.agentScheduler);
    assert.equal(root.dependencies.learningCycle.civilizationMemory, services.civilizationMemory);
    root.start();
    assert.equal(root.health().galaxyNetworkIntegration.ok, true);
    assert.equal(services.networkBridge.health().ok, true);

    submit(services.kernel, 'compose-civ', 'civilization.create', {
      civilizationId: 'compose-civ', name: 'Composition Civilization',
    });
    submit(services.kernel, 'compose-emp', 'empire.create', {
      empireId: 'compose-emp', name: 'Composition Empire', civilizationId: 'compose-civ',
    });
    submit(services.kernel, 'compose-agent', 'agent.create', {
      agentId: 'compose-agent', name: 'Composition Agent', empireId: 'compose-emp',
    });
    const spawned = services.agentScheduler.command('compose-agent', 'agent.command', { op: 'spawn', kind: 'world' });
    assert.equal(spawned.applied.status, 'applied');
    const acted = services.agentScheduler.command('compose-agent', 'agent.command', {
      op: 'act', action: { type: 'research' },
    });
    assert.equal(acted.applied.status, 'applied');
    const outcome = services.kernel.getState().agentCivilization.agents['compose-agent'].status.lastActionResult;
    assert.ok(outcome && outcome.decisionId);

    const learned = services.learningCycle.recordOutcome({
      agentId: 'compose-agent', decisionId: outcome.decisionId,
      success: outcome.success, measuredDelta: outcome.measuredDelta,
    });
    assert.equal(learned.applied, true);
    assert.ok(services.civilizationMemory.get(learned.sharedMemoryId, {
      agentId: 'compose-agent', civilizationId: 'compose-civ',
    }));

    const decisions = services.collectiveDecisions;
    decisions.create({
      id: 'compose-decision', civilizationId: 'compose-civ',
      topic: 'Select research priority', options: ['biology', 'physics'], tick: 1,
    }, ['compose-agent', 'peer-agent']);
    decisions.vote('compose-decision', 'compose-agent', 'biology', 2);
    decisions.vote('compose-decision', 'peer-agent', 'biology', 2);
    assert.equal(decisions.get('compose-decision').status, 'accepted');

    const beforeHealth = root.health();
    assert.equal(beforeHealth.civilizationMemoryEnabled, true);
    assert.equal(beforeHealth.collectiveDecisionsEnabled, true);
    assert.equal(beforeHealth.civilizationLearningEnabled, true);
    await root.stop();
    assert.equal(root.state, 'stopped');

    root = createCivilizationCompositionRoot({ dataDir, galaxyNetwork: network });
    const recovered = root.initialize();
    root.start();
    assert.equal(root.health().galaxyNetworkIntegration.ok, true);
    assert.equal(recovered.civilizationMemory.query({ kind: 'measured_learning' }, {
      agentId: 'peer-agent', civilizationId: 'compose-civ',
    }).length, 1);
    assert.equal(recovered.collectiveDecisions.get('compose-decision').status, 'accepted');
    assert.ok(recovered.kernel.getState().agentCivilization.agents['compose-agent'].actionHistory
      .some(item => item.decisionId === outcome.decisionId));
    await root.stop();

    process.stdout.write('PASS Composition Runtime wires durable memory, collective decisions, Kernel-backed learning and a real GalaxyNetwork\n');
    process.stdout.write('PASS restart restores shared memory, decision ledger and Kernel learning history\n');
    process.stdout.write('2/2 integration groups passed\n');
  } finally {
    if (root && root.state !== 'stopped') {
      try { await root.stop(); } catch (_) {}
    }
    if (network && network.state === 'started') {
      try { await network.stop(); } catch (_) {}
    }
    if (registry) {
      try { registry.close(); } catch (_) {}
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
