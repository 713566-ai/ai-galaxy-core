'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPersistentCivilizationMemory } = require('../civilization/persistentMemory');
const { createCollectiveDecisionEngine } = require('../civilization/collectiveDecision');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-civ-local-'));
let passed = 0;
function test(name, fn) { fn(); passed++; process.stdout.write(`PASS ${name}\n`); }
try {
  const memoryPath = path.join(root, 'memory.json');
  const alice = { agentId: 'agent-alice', civilizationId: 'civ-alpha' };
  const bob = { agentId: 'agent-bob', civilizationId: 'civ-alpha' };
  const outsider = { agentId: 'agent-eve', civilizationId: 'civ-beta' };
  let memory = createPersistentCivilizationMemory({ statePath: memoryPath });
  test('shared civilization memory is persisted and visible to members', () => {
    const saved = memory.append({ id: 'm-shared', content: 'The northern habitat has clean water', kind: 'observation', visibility: 'civilization', tags: ['habitat','water'], tick: 12 }, alice);
    assert.equal(saved.ownerAgentId, alice.agentId);
    assert.equal(memory.query({ terms: 'clean water' }, bob).length, 1);
    assert.equal(memory.query({}, outsider).length, 0);
  });
  test('private and explicit-reader access boundaries are enforced', () => {
    memory.append({ id: 'm-private', content: 'private research note', visibility: 'private' }, alice);
    memory.append({ id: 'm-readers', content: 'shared research note', visibility: 'agents', readers: [bob.agentId] }, alice);
    assert.equal(memory.get('m-private', bob), null);
    assert.equal(memory.get('m-private', alice).id, 'm-private');
    assert.equal(memory.get('m-readers', bob).id, 'm-readers');
    assert.equal(memory.get('m-readers', outsider), null);
  });
  test('duplicate writes are idempotent and conflicting ids are rejected', () => {
    const input = { id: 'm-idempotent', content: 'same fact', visibility: 'civilization' };
    assert.equal(memory.append(input, alice).id, memory.append(input, alice).id);
    assert.throws(() => memory.append({ ...input, content: 'different fact' }, alice), e => e.code === 'civ_memory.conflict');
  });
  test('memory survives process-style reconstruction with checksum intact', () => {
    memory = createPersistentCivilizationMemory({ statePath: memoryPath });
    assert.equal(memory.get('m-shared', bob).content, 'The northern habitat has clean water');
    assert.equal(memory.status().entries, 4);
  });

  const decisionsPath = path.join(root, 'decisions.json');
  let decisions = createCollectiveDecisionEngine({ statePath: decisionsPath });
  test('collective decision requires quorum and resolves by supermajority', () => {
    decisions.create({ id: 'd-1', civilizationId: 'civ-alpha', topic: 'settlement location', options: ['north', 'south'], threshold: 0.6 }, ['agent-alice','agent-bob','agent-cara','agent-dan']);
    assert.equal(decisions.vote('d-1', 'agent-alice', 'north', 1).status, 'open');
    assert.equal(decisions.vote('d-1', 'agent-bob', 'north', 1).status, 'open');
    const resolved = decisions.vote('d-1', 'agent-cara', 'north', 2);
    assert.equal(resolved.status, 'accepted');
    assert.equal(resolved.result.option, 'north');
    assert.equal(resolved.result.ratio, 1);
  });
  test('electorate membership and immutable voting are enforced', () => {
    decisions.create({ id: 'd-2', civilizationId: 'civ-alpha', topic: 'research priority', options: ['energy','agriculture'] }, ['agent-alice','agent-bob','agent-cara']);
    assert.throws(() => decisions.vote('d-2', 'agent-eve', 'energy'), e => e.code === 'civ_decision.forbidden');
    decisions.vote('d-2', 'agent-alice', 'energy');
    assert.throws(() => decisions.vote('d-2', 'agent-alice', 'agriculture'), e => e.code === 'civ_decision.vote_conflict');
  });
  test('tie is recorded and can be reopened for bounded re-deliberation', () => {
    decisions.create({ id: 'd-3', civilizationId: 'civ-alpha', topic: 'tie case', options: ['a','b'], quorum: 2, threshold: 0.6 }, ['agent-alice','agent-bob']);
    decisions.vote('d-3', 'agent-alice', 'a', 3);
    const tied = decisions.vote('d-3', 'agent-bob', 'b', 3);
    assert.equal(tied.status, 'conflicted');
    assert.equal(tied.conflict.reason, 'tie');
    const reopened = decisions.reopenConflict('d-3', 'agent-alice', 4, 're-deliberate after tied vote');
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.round, 2);
    decisions.vote('d-3', 'agent-alice', 'a', 5);
    const resolved = decisions.vote('d-3', 'agent-bob', 'a', 5);
    assert.equal(resolved.status, 'accepted');
    assert.equal(resolved.result.option, 'a');
    assert.equal(resolved.conflictHistory.length, 1);
  });
  test('decisions survive reconstruction with votes, conflict history and outcome', () => {
    decisions = createCollectiveDecisionEngine({ statePath: decisionsPath });
    assert.equal(decisions.get('d-1').result.option, 'north');
    assert.equal(decisions.get('d-3').status, 'accepted');
    assert.equal(decisions.get('d-3').conflictHistory.length, 1);
    assert.equal(decisions.status().decisions, 3);
  });
  test('stale memory writers cannot overwrite a newer committed revision', () => {
    const stalePath = path.join(root, 'stale-memory.json');
    const first = createPersistentCivilizationMemory({ statePath: stalePath });
    const second = createPersistentCivilizationMemory({ statePath: stalePath });
    first.append({ id: 'first-write', content: 'first revision', visibility: 'civilization' }, alice);
    assert.throws(() => second.append({ id: 'stale-write', content: 'stale revision', visibility: 'civilization' }, alice), e => e.code === 'civ_memory.stale_writer');
    const reopened = createPersistentCivilizationMemory({ statePath: stalePath });
    assert.equal(reopened.get('first-write', alice).content, 'first revision');
    assert.equal(reopened.get('stale-write', alice), null);
  });
  test('stale decision writers cannot overwrite a newer committed revision', () => {
    const stalePath = path.join(root, 'stale-decisions.json');
    const first = createCollectiveDecisionEngine({ statePath: stalePath });
    const second = createCollectiveDecisionEngine({ statePath: stalePath });
    first.create({ id: 'first-decision', civilizationId: 'civ-alpha', topic: 'first', options: ['a','b'] }, ['agent-alice','agent-bob']);
    assert.throws(() => second.create({ id: 'stale-decision', civilizationId: 'civ-alpha', topic: 'stale', options: ['a','b'] }, ['agent-alice','agent-bob']), e => e.code === 'civ_decision.stale_writer');
    const reopened = createCollectiveDecisionEngine({ statePath: stalePath });
    assert.ok(reopened.get('first-decision'));
    assert.equal(reopened.get('stale-decision'), null);
  });
  test('corrupt persistent memory fails closed', () => {
    const corruptPath = path.join(root, 'corrupt.json');
    fs.writeFileSync(corruptPath, '{"version":1,"revision":4,"entries":{},"checksum":"bad"}');
    assert.throws(() => createPersistentCivilizationMemory({ statePath: corruptPath }), e => e.code === 'civ_memory.corrupt');
  });
  process.stdout.write(`\n${passed}/${passed} assertion groups passed\n`);
} finally { fs.rmSync(root, { recursive: true, force: true }); }
