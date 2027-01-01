'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');
const { createCivilizationLearningCycle } = require('../civilization/learningCycle');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-learning-'));
const kernelDir = path.join(root, 'kernel');
const memory = createPersistentCivilizationMemory({ statePath: path.join(root, 'memory.json') });
const kernel = new SimulationKernel({ dataDir: kernelDir }).init({ seed: 'civ-learning-test', worldId: 'civ-learning-world' });
const scheduler = new AgentScheduler(kernel);
const opAuth = { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 'op-test', scopes: [] };

function command(commandId, type, payload, auth = opAuth) {
  const result = kernel.submitCommand({ commandId, type, payload }, auth);
  assert.equal(result.applied.status, 'applied', `${type}: ${result.applied.code}`);
  return result;
}

try {
  command('civ-learning-civ', 'civilization.create', { civilizationId: 'civ-learning', name: 'Learning Civilization' });
  command('civ-learning-emp', 'empire.create', { empireId: 'emp-learning', name: 'Learning Empire', civilizationId: 'civ-learning' });
  command('civ-learning-agent', 'agent.create', { agentId: 'agent-learning', name: 'Learning Agent', empireId: 'emp-learning' });
  const spawned = scheduler.command('agent-learning', 'agent.command', { op: 'spawn', kind: 'world' });
  assert.equal(spawned.applied.status, 'applied');

  const cycle = scheduler.command('agent-learning', 'agent.command', { op: 'cycle' });
  assert.equal(cycle.applied.status, 'applied');
  const proposal = kernel.getState().agentCivilization.agents['agent-learning'].status.pendingProposal;
  assert.ok(proposal && proposal.payload && proposal.payload.action);
  const action = scheduler.command('agent-learning', 'agent.command', {
    op: 'act', action: proposal.payload.action,
  });
  assert.equal(action.applied.status, 'applied');
  const actionResult = kernel.getState().agentCivilization.agents['agent-learning'].status.lastActionResult;
  assert.ok(actionResult && actionResult.decisionId);

  const learning = createCivilizationLearningCycle({ scheduler, memory });
  const result = learning.recordOutcome({
    agentId: 'agent-learning',
    decisionId: actionResult.decisionId,
    success: actionResult.success,
    measuredDelta: actionResult.measuredDelta,
  });
  assert.equal(result.applied, true);
  const persistedAgent = kernel.getState().agentCivilization.agents['agent-learning'];
  assert.ok(persistedAgent.actionHistory.some(x => x.decisionId === actionResult.decisionId));
  assert.ok(result.learning.skillId);
  assert.ok(memory.get(result.sharedMemoryId, { agentId: 'agent-learning', civilizationId: 'civ-learning' }));
  const visibleToPeer = memory.query({ kind: 'measured_learning' }, { agentId: 'agent-peer', civilizationId: 'civ-learning' });
  assert.equal(visibleToPeer.length, 1);

  const duplicate = learning.recordOutcome({
    agentId: 'agent-learning',
    decisionId: actionResult.decisionId,
    success: actionResult.success,
    measuredDelta: actionResult.measuredDelta,
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(memory.query({ kind: 'measured_learning' }, { agentId: 'agent-peer', civilizationId: 'civ-learning' }).length, 1);
  assert.equal(kernel.getState().agentCivilization.agents['agent-learning'].actionHistory.filter(x => x.decisionId === actionResult.decisionId).length, 1);

  process.stdout.write('PASS measured Kernel outcome updates agent skill/history and publishes durable civilization learning\n');
  process.stdout.write('1/1 integration assertions passed\n');
} finally {
  kernel.close();
  fs.rmSync(root, { recursive: true, force: true });
}
