'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');
const { createCivilizationLearningCycle } = require('../civilization/learningCycle');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-learning-recovery-'));
const kernelDir = path.join(root, 'kernel');
const memoryPath = path.join(root, 'memory.json');
const opAuth = { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 'op-test', scopes: [] };
let kernel;

function command(target, commandId, type, payload, auth = opAuth) {
  const result = target.submitCommand({ commandId, type, payload }, auth);
  assert.equal(result.applied.status, 'applied', `${type}: ${result.applied.code}`);
  return result;
}

try {
  let memory = createPersistentCivilizationMemory({ statePath: memoryPath });
  kernel = new SimulationKernel({ dataDir: kernelDir }).init({
    seed: 'civ-learning-recovery', worldId: 'civ-learning-recovery-world',
  });
  let scheduler = new AgentScheduler(kernel);
  command(kernel, 'recovery-civ', 'civilization.create', {
    civilizationId: 'recovery-civ', name: 'Recovery Civilization',
  });
  command(kernel, 'recovery-emp', 'empire.create', {
    empireId: 'recovery-emp', name: 'Recovery Empire', civilizationId: 'recovery-civ',
  });
  command(kernel, 'recovery-agent', 'agent.create', {
    agentId: 'recovery-agent', name: 'Recovery Agent', empireId: 'recovery-emp',
  });
  assert.equal(scheduler.command('recovery-agent', 'agent.command', {
    op: 'spawn', kind: 'world',
  }).applied.status, 'applied');
  assert.equal(scheduler.command('recovery-agent', 'agent.command', {
    op: 'cycle',
  }).applied.status, 'applied');
  const proposal = kernel.getState().agentCivilization.agents['recovery-agent'].status.pendingProposal;
  assert.ok(proposal && proposal.payload && proposal.payload.action);
  assert.equal(scheduler.command('recovery-agent', 'agent.command', {
    op: 'act', action: proposal.payload.action,
  }).applied.status, 'applied');
  const outcome = kernel.getState().agentCivilization.agents['recovery-agent'].status.lastActionResult;
  assert.ok(outcome && outcome.decisionId);

  let interruptOnce = true;
  const failingMemory = {
    append(...args) {
      if (interruptOnce) {
        interruptOnce = false;
        throw Object.assign(new Error('simulated crash boundary: Kernel committed, memory not published'), {
          code: 'test.interrupted_after_kernel_commit',
        });
      }
      return memory.append(...args);
    },
  };
  const firstProcessCycle = createCivilizationLearningCycle({ scheduler, memory: failingMemory });
  assert.throws(() => firstProcessCycle.recordOutcome({
    agentId: 'recovery-agent', decisionId: outcome.decisionId,
    success: outcome.success, measuredDelta: outcome.measuredDelta,
  }), error => error && error.code === 'test.interrupted_after_kernel_commit');

  const committed = kernel.getState().agentCivilization.agents['recovery-agent'];
  assert.equal(committed.status.lastLearnedDecisionId, outcome.decisionId);
  assert.equal(committed.actionHistory.filter(item => item.decisionId === outcome.decisionId).length, 1);
  assert.equal(memory.query({ kind: 'measured_learning' }, {
    agentId: 'peer', civilizationId: 'recovery-civ',
  }).length, 0);

  // A fresh Kernel and memory instance model a process restart, not an in-memory retry.
  kernel.close();
  kernel = new SimulationKernel({ dataDir: kernelDir }).init();
  scheduler = new AgentScheduler(kernel);
  memory = createPersistentCivilizationMemory({ statePath: memoryPath });
  const recoveredCycle = createCivilizationLearningCycle({ scheduler, memory });
  const recovered = recoveredCycle.recordOutcome({
    agentId: 'recovery-agent', decisionId: outcome.decisionId,
    success: outcome.success, measuredDelta: outcome.measuredDelta,
  });
  assert.equal(recovered.applied, false);
  assert.equal(recovered.duplicate, true);
  assert.equal(recovered.learning.decisionId, outcome.decisionId);
  assert.ok(recovered.learning.skillId);
  assert.ok(memory.get(recovered.sharedMemoryId, {
    agentId: 'recovery-agent', civilizationId: 'recovery-civ',
  }));
  assert.equal(memory.query({ kind: 'measured_learning' }, {
    agentId: 'peer', civilizationId: 'recovery-civ',
  }).length, 1);
  assert.equal(kernel.getState().agentCivilization.agents['recovery-agent'].actionHistory
    .filter(item => item.decisionId === outcome.decisionId).length, 1);

  process.stdout.write('PASS Kernel-committed learning survives interruption and is published after restart\n');
  process.stdout.write('PASS retry is idempotent; shared memory is visible to another civilization agent\n');
  process.stdout.write('2/2 learning recovery groups passed\n');
} finally {
  if (kernel) {
    try { kernel.close(); } catch (_) {}
  }
  fs.rmSync(root, { recursive: true, force: true });
}
