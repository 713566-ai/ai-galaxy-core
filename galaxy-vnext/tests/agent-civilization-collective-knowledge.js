'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SimulationKernel } = require('../kernel');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');
const { createCollectiveKnowledge } = require('../civilization/collectiveKnowledge');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-collective-knowledge-'));
let kernel;
try {
  kernel = new SimulationKernel({ dataDir: path.join(root, 'kernel') }).init({
    seed: 'collective-knowledge-test', worldId: 'collective-knowledge-world',
  });
  const auth = { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 'collective-test', scopes: [] };
  function submit(commandId, type, payload) {
    const result = kernel.submitCommand({ commandId, type, payload }, auth);
    assert.equal(result.applied.status, 'applied', result.applied.code);
  }
  submit('cmd-ck-civilization', 'civilization.create', { civilizationId: 'ck-civ', name: 'Collective Knowledge' });
  submit('cmd-ck-empire', 'empire.create', { empireId: 'ck-emp', name: 'Collective Empire', civilizationId: 'ck-civ' });
  for (const agentId of ['ck-agent-a', 'ck-agent-b']) {
    submit('command-create-' + agentId, 'agent.create', { agentId, name: agentId, empireId: 'ck-emp' });
    const spawned = kernel.submitCommand({
      commandId: 'command-spawn-' + agentId, type: 'agent.command',
      payload: { agentId, op: 'spawn', kind: 'world' },
    }, { role: 'agent', sourceKind: 'agent', sourceId: agentId, tokenId: 'agent:' + agentId, scopes: [] });
    assert.equal(spawned.applied.status, 'applied', spawned.applied.code);
  }
  const memory = createPersistentCivilizationMemory({ statePath: path.join(root, 'memory.json') });
  for (const [agentId, success, delta] of [
    ['ck-agent-a', true, 0.8], ['ck-agent-b', false, -0.2],
  ]) {
    memory.append({
      id: 'learning-' + agentId, civilizationId: 'ck-civ', kind: 'measured_learning',
      visibility: 'civilization',
      content: `agent=${agentId} decision=d-${agentId} action=trade success=${success} measuredDelta=${delta} skill=trade`,
      source: 'kernel_committed_learning', confidence: 0.8, tick: 4,
    }, { agentId, civilizationId: 'ck-civ' });
  }
  // Memory entries without Kernel-committed provenance must never become
  // collective knowledge, even when two distinct agents repeat the same claim.
  for (const agentId of ['ck-agent-a', 'ck-agent-b']) {
    memory.append({
      id: 'untrusted-' + agentId, civilizationId: 'ck-civ', kind: 'measured_learning',
      visibility: 'civilization',
      content: `agent=${agentId} decision=fake action=fraud success=true measuredDelta=999 skill=none`,
      source: 'remote_unverified_claim', confidence: 1, tick: 4,
    }, { agentId, civilizationId: 'ck-civ' });
  }
  memory.append({
    id: 'malformed-learning', civilizationId: 'ck-civ', kind: 'measured_learning',
    visibility: 'civilization',
    content: 'agent=ck-agent-a decision=bad action=trade success=true measuredDelta=NaN skill=trade',
    source: 'kernel_committed_learning', confidence: 1, tick: 4,
  }, { agentId: 'ck-agent-a', civilizationId: 'ck-civ' });
  const service = createCollectiveKnowledge({ kernel, memory });
  const first = service.consolidate();
  assert.equal(first.consolidated, 1);
  assert.equal(first.rejectedUntrustedEvidence, 2, 'unverified remote claims must be rejected');
  assert.equal(first.rejectedMalformedEvidence, 1, 'malformed numeric evidence must be rejected');
  const collective = memory.query({ civilizationId: 'ck-civ', kind: 'collective_knowledge' }, {
    agentId: 'ck-agent-a', civilizationId: 'ck-civ',
  });
  assert.equal(collective.length, 1);
  assert.doesNotMatch(collective[0].content, /fraud|999/);
  assert.match(collective[0].content, /action=trade/);
  assert.match(collective[0].content, /samples=2/);
  assert.match(collective[0].content, /success_rate=0.5000/);
  const second = service.consolidate();
  assert.equal(second.consolidated, 0);
  assert.equal(second.skippedExisting, 1);
  process.stdout.write('PASS measured outcomes from two distinct agents consolidate into deterministic civilization knowledge\n');
  process.stdout.write('PASS repeated consolidation is idempotent\n');
  process.stdout.write('2/2 collective knowledge integration groups passed\n');
} finally {
  if (kernel) { try { kernel.close(); } catch (_) {} }
  fs.rmSync(root, { recursive: true, force: true });
}
