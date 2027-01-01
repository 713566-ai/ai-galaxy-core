'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { createFunctionLlmProvider } = require('../agents/llmProvider');
const { createCivilizationLearningCycle } = require('../civilization/learningCycle');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-memory-recall-'));
const kernelDir = path.join(root, 'kernel');
const memory = createPersistentCivilizationMemory({ statePath: path.join(root, 'memory.json') });
const opAuth = { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 'op-memory-recall', scopes: [] };
let kernel;
let captured = null;
function submit(commandId, type, payload) {
  const result = kernel.submitCommand({ commandId, type, payload }, opAuth);
  assert.equal(result.applied.status, 'applied', `${type}: ${result.applied.code}`);
  return result;
}

async function main() {
try {
  kernel = new SimulationKernel({ dataDir: kernelDir }).init({
    seed: 'civilization-memory-recall', worldId: 'civilization-memory-recall-world',
  });
  submit('memory-recall-civ', 'civilization.create', { civilizationId: 'memory-civ', name: 'Memory Civilization' });
  submit('memory-recall-emp', 'empire.create', { empireId: 'memory-emp', name: 'Memory Empire', civilizationId: 'memory-civ' });
  submit('memory-recall-agent', 'agent.create', { agentId: 'memory-agent', name: 'Memory Agent', empireId: 'memory-emp' });
  submit('memory-recall-peer', 'agent.create', { agentId: 'memory-peer', name: 'Memory Peer', empireId: 'memory-emp' });
  submit('memory-recall-outsider-civ', 'civilization.create', { civilizationId: 'outsider-civ', name: 'Other Civilization' });
  submit('memory-recall-outsider-emp', 'empire.create', { empireId: 'outsider-emp', name: 'Other Empire', civilizationId: 'outsider-civ' });
  submit('memory-recall-outsider', 'agent.create', { agentId: 'outsider-agent', name: 'Outsider Agent', empireId: 'outsider-emp' });

  memory.append({ id: 'recall-shared', kind: 'lesson', visibility: 'civilization', content: 'Solar array maintenance increased energy output', tags: ['energy'], tick: 1 }, { agentId: 'memory-peer', civilizationId: 'memory-civ' });
  memory.append({ id: 'recall-own-private', kind: 'private_note', visibility: 'private', content: 'My private observation', tick: 2 }, { agentId: 'memory-agent', civilizationId: 'memory-civ' });
  memory.append({ id: 'recall-peer-private', kind: 'private_note', visibility: 'private', content: 'Peer confidential note', tick: 3 }, { agentId: 'memory-peer', civilizationId: 'memory-civ' });
  memory.append({ id: 'recall-outsider', kind: 'lesson', visibility: 'civilization', content: 'Outsider civilization fact', tick: 4 }, { agentId: 'outsider-agent', civilizationId: 'outsider-civ' });

  const provider = createFunctionLlmProvider(async context => {
    captured = context;
    return null;
  }, 'memory-recall-test');
  const scheduler = new AgentScheduler(kernel, { civilizationMemory: memory, llmProvider: provider });
  assert.equal(scheduler.command('memory-agent', 'agent.command', { op: 'spawn', kind: 'world' }).applied.status, 'applied');
  const report = await scheduler.runTick({ maxAgents: 1, useLlm: true });
  assert.equal(report.cycles, 1);
  assert.ok(captured);
  const recalledIds = captured.memoryContext.map(entry => entry.id);
  assert.ok(recalledIds.includes('recall-shared'));
  assert.ok(recalledIds.includes('recall-own-private'));
  assert.ok(!recalledIds.includes('recall-peer-private'));
  assert.ok(!recalledIds.includes('recall-outsider'));
  assert.ok(captured.memoryContext.every(entry => typeof entry.content === 'string' && entry.content.length <= 2000));
  assert.ok(captured.memoryContext.length <= 8);

  const learning = createCivilizationLearningCycle({ scheduler, memory });
  const published = await learning.runTick({ maxAgents: 0 });
  assert.equal(published.learningPublished, 1);
  assert.equal(published.learningPublicationSkipped, 0);
  assert.equal(memory.query({ kind: 'measured_learning' }, {
    agentId: 'memory-peer', civilizationId: 'memory-civ',
  }).length, 1);
  const repeated = await learning.runTick({ maxAgents: 0 });
  assert.equal(repeated.learningPublished, 0);
  assert.equal(repeated.learningPublicationSkipped, 1);
  assert.equal(memory.query({ kind: 'measured_learning' }, {
    agentId: 'memory-peer', civilizationId: 'memory-civ',
  }).length, 1);

  process.stdout.write('PASS scheduler supplies bounded, identity-scoped civilization memory to the LLM decision context\n');
  process.stdout.write('PASS private peer memory and other-civilization memory are excluded\n');
  process.stdout.write('PASS automatic learning publication is exactly-once from the memory reader perspective\n');
  process.stdout.write('3/3 memory recall integration groups passed\n');
} finally {
  if (kernel) { try { kernel.close(); } catch (_) {} }
  fs.rmSync(root, { recursive: true, force: true });
}
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
