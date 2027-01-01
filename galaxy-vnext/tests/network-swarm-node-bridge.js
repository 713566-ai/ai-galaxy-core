'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork, NodeIdentity } = require('../network');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');
const { SwarmNodeBridge } = require('../agents/network/swarmNodeBridge');
const {
  NodeConsentStore, CONSENT_GRANT_CONTEXT, CONSENT_REVOKE_CONTEXT,
  consentKeyFingerprint, signConsentPayload,
} = require('../agents/network/nodeConsentStore');

function grant(owner, nodeId, destination, role, sequence = 1) {
  const payload = {
    schemaVersion: 'galnet-consent-grant-v1',
    grantId: 'cg-' + crypto.randomBytes(16).toString('hex'),
    sequence, nodeId, ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    roles: [{ role, mode: 'p2p/mesh', allowedDestinations: [destination],
      dataClasses: ['task-metadata'] }],
    validFrom: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'), policyVersion: 'swarm-test-v1',
  };
  return { ...payload, signature: { alg: 'Ed25519', context: CONSENT_GRANT_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_GRANT_CONTEXT, payload) } };
}

function revoke(owner, nodeId, grantId) {
  const payload = {
    schemaVersion: 'galnet-consent-revoke-v1',
    revocationId: 'cr-' + crypto.randomBytes(16).toString('hex'),
    grantId, nodeId, ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    sequence: 2, reason: 'worker permission withdrawn',
    effectiveAt: new Date().toISOString(), nonce: crypto.randomBytes(16).toString('hex'),
  };
  return { ...payload, signature: { alg: 'Ed25519', context: CONSENT_REVOKE_CONTEXT,
    value: signConsentPayload(owner.privateKey, CONSENT_REVOKE_CONTEXT, payload) } };
}

async function runSwarmNodeBridgeTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-swarm-node-'));
  const aIdentity = NodeIdentity.loadOrCreate(undefined, { profile: { capabilities: ['planning'] } });
  const bIdentity = NodeIdentity.loadOrCreate(undefined, { profile: { capabilities: ['remote-execution', 'testing'], roles: ['worker'] } });
  const a = new GalaxyNetwork({ identity: aIdentity, host: '127.0.0.1', port: 0, refreshIntervalMs: 30000 });
  const b = new GalaxyNetwork({ identity: bIdentity, host: '127.0.0.1', port: 0, refreshIntervalMs: 30000 });
  const ownerA = crypto.generateKeyPairSync('ed25519');
  const ownerB = crypto.generateKeyPairSync('ed25519');
  const consentA = new NodeConsentStore({ filePath: path.join(root, 'a-consent.json'),
    nodeId: aIdentity.nodeId, ownerPublicKeyPem: ownerA.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  const consentB = new NodeConsentStore({ filePath: path.join(root, 'b-consent.json'),
    nodeId: bIdentity.nodeId, ownerPublicKeyPem: ownerB.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  const dispatchGrant = grant(ownerA, aIdentity.nodeId, bIdentity.nodeId, 'task-dispatcher');
  const workerGrant = grant(ownerB, bIdentity.nodeId, bIdentity.nodeId, 'task-worker');
  assert.equal(consentA.applyGrant(dispatchGrant).accepted, true);
  assert.equal(consentB.applyGrant(workerGrant).accepted, true);
  const swarmA = createSwarmIntelligence();
  const swarmB = createSwarmIntelligence();
  let executed = 0;
  const bridgeA = new SwarmNodeBridge({ network: a, swarmIntelligence: swarmA,
    consentStore: consentA, taskTimeoutMs: 4000, executeTask: async () => null });
  const bridgeB = new SwarmNodeBridge({ network: b, swarmIntelligence: swarmB,
    consentStore: consentB, taskTimeoutMs: 4000, executeTask: async (task, context) => {
      executed += 1;
      assert.equal(context.fromNodeId, aIdentity.nodeId);
      return { accepted: true, taskId: task.taskId, output: 'worker-completed' };
    } });
  try {
    await Promise.all([a.start(), b.start()]);
    a.directory.accept(b.advertisement());
    b.directory.accept(a.advertisement());
    a.endpointCandidates.set(bIdentity.nodeId, { host: '127.0.0.1', port: b.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    b.endpointCandidates.set(aIdentity.nodeId, { host: '127.0.0.1', port: a.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    await a.connectSecure(bIdentity.nodeId);
    bridgeA.start();
    bridgeB.start();
    bridgeA.refreshRoster();
    bridgeB.refreshRoster();
    assert.ok(swarmA.listMembers().some((member) => member.id === 'node:' + bIdentity.nodeId &&
      member.trust === 'authenticated'), 'authenticated remote node is enrolled in canonical Swarm roster');
    const team = swarmA.composeTeam({ taskId: 'swarm-plan-1', objective: 'Run a remote verification task',
      requiredCapabilities: ['remote-execution'] });
    assert.ok(team.memberIds.includes('node:' + bIdentity.nodeId),
      'Swarm capability planning can select the authenticated remote node');

    const result = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-1', kind: 'dev_test', payload: { target: 'local-fixture' },
    });
    assert.equal(result.status, 'completed');
    assert.equal(result.result.output, 'worker-completed');
    assert.equal(executed, 1, 'remote task callback executed exactly once');

    assert.equal(consentB.revoke(revoke(ownerB, bIdentity.nodeId, workerGrant.grantId)).accepted, true);
    const denied = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-2', kind: 'dev_test', payload: { target: 'revoked-worker' },
    });
    assert.equal(denied.status, 'denied', 'remote owner revocation blocks subsequent task execution');
    assert.equal(executed, 1, 'revoked node did not execute the second task');
    process.stdout.write('PASS Domain 11 authenticated node-to-node Agent Factory/Swarm task bridge and owner consent\\n');
  } finally {
    bridgeA.stop();
    bridgeB.stop();
    await Promise.all([a.stop(), b.stop()]);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runSwarmNodeBridgeTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runSwarmNodeBridgeTests };
