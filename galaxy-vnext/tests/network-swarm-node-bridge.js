'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork, NodeIdentity } = require('../network');
const { createSwarmIntelligence } = require('../agents/engineering/swarmIntelligence');
const { createAgentRegistry } = require('../agents/factory/agentRegistry');
const { createAgentFactory } = require('../agents/factory/agentFactory');
const { SwarmNodeBridge, createAgentFactoryTaskExecutor } = require('../agents/network/swarmNodeBridge');
const { ConsentRevocationLedger } = require('../agents/network/consentRevocationLedger');
const { SwarmTaskReceiptStore } = require('../agents/network/swarmTaskReceiptStore');
const { TransportManager } = require('../agents/network/transportManager');
const { UdpTransportAdapter } = require('../agents/network/udpTransportAdapter');
const {
  NodeConsentStore, CONSENT_GRANT_CONTEXT, CONSENT_REVOKE_CONTEXT,
  consentKeyFingerprint, signConsentPayload,
} = require('../agents/network/nodeConsentStore');

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
}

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

function revoke(owner, nodeId, grantId, sequence = 2) {
  const payload = {
    schemaVersion: 'galnet-consent-revoke-v1',
    revocationId: 'cr-' + crypto.randomBytes(16).toString('hex'),
    grantId, nodeId, ownerKeyFingerprint: consentKeyFingerprint(owner.publicKey),
    sequence, reason: 'worker permission withdrawn',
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
  const ownerBPublicKeyPem = ownerB.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const ledgerA = new ConsentRevocationLedger({
    filePath: path.join(root, 'peer-revocations.json'),
    ownerKeyResolver: (nodeId) => nodeId === bIdentity.nodeId ? ownerBPublicKeyPem : null,
  });
  const ledgerB = new ConsentRevocationLedger({
    filePath: path.join(root, 'b-peer-revocations.json'),
    ownerKeyResolver: (nodeId) => nodeId === bIdentity.nodeId ? ownerBPublicKeyPem : null,
  });
  const cIdentity = NodeIdentity.loadOrCreate(undefined, { profile: { capabilities: ['verification'] } });
  const c = new GalaxyNetwork({ identity: cIdentity, host: '127.0.0.1', port: 0, refreshIntervalMs: 30000 });
  const ownerC = crypto.generateKeyPairSync('ed25519');
  const consentC = new NodeConsentStore({ filePath: path.join(root, 'c-consent.json'),
    nodeId: cIdentity.nodeId, ownerPublicKeyPem: ownerC.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
  const ledgerC = new ConsentRevocationLedger({
    filePath: path.join(root, 'c-peer-revocations.json'),
    ownerKeyResolver: (nodeId) => nodeId === bIdentity.nodeId ? ownerBPublicKeyPem : null,
  });
  const swarmC = createSwarmIntelligence();
  const swarmA = createSwarmIntelligence();
  const swarmB = createSwarmIntelligence();
  const factoryA = createAgentFactory({
    registry: createAgentRegistry(path.join(root, 'factory-a-registry.json')),
    swarmIntelligence: swarmA,
  });
  let inferenceCalls = 0;
  const localGateway = {
    async submitInference(request) {
      inferenceCalls += 1;
      return {
        status: 'SUCCEEDED', taskId: request.taskId, sessionId: request.sessionId,
        attemptId: 'local-attempt-' + inferenceCalls,
        providerId: 'deterministic-local-provider', modelId: 'deterministic-local-model',
      };
    },
  };
  const factoryB = createAgentFactory({
    registry: createAgentRegistry(path.join(root, 'factory-b-registry.json')),
    swarmIntelligence: swarmB,
    inferenceGateway: localGateway,
  });
  const workerAgent = factoryB.createFromTemplate('worker', {
    id: 'node-worker-agent',
    modelRequirements: { providers: ['deterministic-local-provider'] },
  });
  assert.equal(workerAgent.initialized, true);
  assert.equal(factoryA.swarmIntelligence, swarmA, 'Agent Factory exposes the canonical Swarm instance used by the network bridge');
  assert.equal(factoryB.swarmIntelligence, swarmB, 'remote Agent Factory exposes its canonical Swarm instance');
  const receiptFileB = path.join(root, 'b-task-receipts.json');
  let receiptStoreB = new SwarmTaskReceiptStore({ filePath: receiptFileB });
  const transportManagerA = new TransportManager();
  const transportManagerB = new TransportManager();
  const transportManagerC = new TransportManager();
  const udpAdapterA = new UdpTransportAdapter(a, { bufferIncoming: false });
  const udpAdapterB = new UdpTransportAdapter(b, { bufferIncoming: false });
  const udpAdapterC = new UdpTransportAdapter(c, { bufferIncoming: false });
  transportManagerA.register(udpAdapterA);
  transportManagerB.register(udpAdapterB);
  transportManagerC.register(udpAdapterC);
  const bridgeA = new SwarmNodeBridge({ network: a, transportManager: transportManagerA,
    swarmIntelligence: factoryA.swarmIntelligence,
    consentStore: consentA, revocationLedger: ledgerA, taskTimeoutMs: 4000,
    taskRetryIntervalMs: 100, taskMaxAttempts: 3, executeTask: async () => null });
  let bridgeB = new SwarmNodeBridge({ network: b, transportManager: transportManagerB,
    swarmIntelligence: factoryB.swarmIntelligence,
    consentStore: consentB, revocationLedger: ledgerB, taskReceiptStore: receiptStoreB, taskTimeoutMs: 4000,
    taskRetryIntervalMs: 100, taskMaxAttempts: 3,
    executeTask: createAgentFactoryTaskExecutor(factoryB, { defaultAgentId: 'node-worker-agent' }) });
  const bridgeC = new SwarmNodeBridge({ network: c, transportManager: transportManagerC,
    swarmIntelligence: swarmC,
    consentStore: consentC, revocationLedger: ledgerC, executeTask: async () => null });
  try {
    await Promise.all([a.start(), b.start(), c.start()]);
    a.directory.accept(b.advertisement());
    b.directory.accept(a.advertisement());
    a.directory.accept(c.advertisement());
    c.directory.accept(a.advertisement());
    c.directory.accept(b.advertisement());
    a.endpointCandidates.set(cIdentity.nodeId, { host: '127.0.0.1', port: c.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    c.endpointCandidates.set(aIdentity.nodeId, { host: '127.0.0.1', port: a.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    a.endpointCandidates.set(bIdentity.nodeId, { host: '127.0.0.1', port: b.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    b.endpointCandidates.set(aIdentity.nodeId, { host: '127.0.0.1', port: a.port,
      source: 'test-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    await a.connectSecure(bIdentity.nodeId);
    bridgeA.start();
    bridgeB.start();
    bridgeC.start();
    assert.equal(bridgeA.health().transportManager.available, 1);
    assert.equal(bridgeB.health().transportManager.available, 1);
    bridgeA.refreshRoster();
    bridgeB.refreshRoster();
    assert.ok(swarmA.listMembers().some((member) => member.id === 'node:' + bIdentity.nodeId &&
      member.trust === 'authenticated'), 'authenticated remote node is enrolled in canonical Swarm roster');
    const team = swarmA.composeTeam({ taskId: 'swarm-plan-1', objective: 'Run a remote verification task',
      requiredCapabilities: ['remote-execution'] });
    assert.ok(team.memberIds.includes('node:' + bIdentity.nodeId),
      'Swarm capability planning can select the authenticated remote node');

    const originalBsendSecure = b.sendSecure.bind(b);
    let droppedFirstResult = 0;
    b.sendSecure = async (peerNodeId, value) => {
      if (value && value.protocol === 'galaxy-swarm-task/1' && value.type === 'result' &&
          value.taskId === 'remote-task-1' && droppedFirstResult === 0) {
        droppedFirstResult += 1;
        return { sent: true, simulatedLoss: true };
      }
      return originalBsendSecure(peerNodeId, value);
    };
    let taskAttempts = 0;
    bridgeA.on('task-attempt', (event) => {
      if (event.taskId === 'remote-task-1') taskAttempts += 1;
    });
    bridgeA.on('task-retry', (event) => {
      if (event.taskId === 'remote-task-1') taskAttempts += 1;
    });
    const result = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-1', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Run the local remote-worker verification step.', payload: { target: 'local-fixture' },
    });
    b.sendSecure = originalBsendSecure;
    assert.equal(result.status, 'completed');
    assert.equal(result.result.agentId, 'node-worker-agent');
    assert.equal(result.result.inference.status, 'SUCCEEDED');
    assert.equal(inferenceCalls, 1, 'remote task ran through the actual Agent Factory invokeAgent path');
    assert.equal(droppedFirstResult, 1, 'the first real UDP task result was intentionally dropped');
    assert.ok(taskAttempts >= 2, 'sender retries after a lost result');
    assert.equal(inferenceCalls, 1, 'retry after result loss reuses the receiver idempotency cache');
    const duplicate = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-1', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Run the local remote-worker verification step.', payload: { target: 'local-fixture' },
    });
    assert.equal(duplicate.status, 'completed', 'duplicate delivery returns the cached result');
    assert.equal(inferenceCalls, 1, 'duplicate task ID does not invoke the remote Agent Factory twice');
    const conflict = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-1', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Different payload for the same task ID.', payload: { target: 'conflict' },
    });
    assert.equal(conflict.status, 'failed');
    assert.equal(conflict.result.code, 'remote_task_id_conflict',
      'reusing a task ID with a different payload is rejected');
    assert.equal(inferenceCalls, 1, 'conflicting task ID does not execute a second inference');
    const originalAsendSecure = a.sendSecure.bind(a);
    let droppedFirstOffer = 0;
    a.sendSecure = async (peerNodeId, value) => {
      if (value && value.protocol === 'galaxy-swarm-task/1' && value.type === 'offer' &&
          value.taskId === 'remote-task-offer-retry' && droppedFirstOffer === 0) {
        droppedFirstOffer += 1;
        return { sent: true, simulatedLoss: true };
      }
      return originalAsendSecure(peerNodeId, value);
    };
    const retryOfferResult = await bridgeA.dispatchTask({
      taskId: 'remote-task-offer-retry', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Verify recovery after one lost UDP task offer.',
      requiredCapabilities: ['remote-execution'], payload: { target: 'retry-fixture' },
    }, { requiredCapabilities: ['remote-execution'], requiredRoles: ['worker'] });
    a.sendSecure = originalAsendSecure;
    assert.equal(retryOfferResult.status, 'completed',
      'a lost first task offer is delivered by a later bounded retry');
    assert.equal(retryOfferResult.selectedNodeId, bIdentity.nodeId,
      'canonical Swarm team selection chooses the authenticated remote worker');
    assert.equal(droppedFirstOffer, 1);
    assert.equal(inferenceCalls, 2, 'a retried offer is executed exactly once by the Agent Factory');

    const duplicateTask = {
      taskId: 'remote-task-1', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Run the local remote-worker verification step.', payload: { target: 'local-fixture' },
    };
    const duplicateDataClass = 'task-metadata';
    const duplicateOffer = {
      protocol: 'galaxy-swarm-task/1', type: 'offer', taskId: 'remote-task-1',
      fingerprint: crypto.createHash('sha256')
        .update(JSON.stringify({ task: duplicateTask, dataClass: duplicateDataClass })).digest('hex'),
      dataClass: duplicateDataClass,
      task: duplicateTask,
    };
    const deduplicated = new Promise((resolve) => bridgeB.once('task-deduplicated', resolve));
    await a.sendSecure(bIdentity.nodeId, duplicateOffer);
    const duplicateEvent = await deduplicated;
    assert.equal(duplicateEvent.taskId, 'remote-task-1');
    assert.equal(inferenceCalls, 2, 'replayed task ID reuses cached result and never invokes Agent Factory twice');

    const conflictTask = {
      ...duplicateOffer.task,
      prompt: 'Different payload reusing an existing task ID',
    };
    const conflictFingerprint = crypto.createHash('sha256')
      .update(JSON.stringify({ task: conflictTask, dataClass: duplicateDataClass })).digest('hex');
    const conflictEventPromise = new Promise((resolve) => bridgeB.once('task-id-conflict', resolve));
    await a.sendSecure(bIdentity.nodeId, { ...duplicateOffer,
      fingerprint: conflictFingerprint, task: conflictTask });
    const conflictEvent = await conflictEventPromise;
    assert.equal(conflictEvent.taskId, 'remote-task-1');
    assert.equal(inferenceCalls, 2, 'conflicting task ID payload is rejected without execution');

    const durableReceipt = receiptStoreB.get(aIdentity.nodeId, 'remote-task-1');
    assert.equal(durableReceipt.status, 'completed',
      'remote Agent Factory result is durably committed before the sender receives it');
    bridgeB.stop();
    receiptStoreB.close();
    receiptStoreB = new SwarmTaskReceiptStore({ filePath: receiptFileB });
    bridgeB = new SwarmNodeBridge({ network: b, transportManager: transportManagerB,
      swarmIntelligence: factoryB.swarmIntelligence,
      consentStore: consentB, revocationLedger: ledgerB, taskReceiptStore: receiptStoreB,
      taskTimeoutMs: 4000, taskRetryIntervalMs: 100, taskMaxAttempts: 3,
      executeTask: createAgentFactoryTaskExecutor(factoryB, { defaultAgentId: 'node-worker-agent' }) });
    bridgeB.start();
    const replayAfterBridgeRestart = await bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-1', kind: 'dev_test', agentId: 'node-worker-agent',
      prompt: 'Run the local remote-worker verification step.', payload: { target: 'local-fixture' },
    });
    assert.equal(replayAfterBridgeRestart.status, 'completed');
    assert.equal(replayAfterBridgeRestart.result.agentId, 'node-worker-agent');
    assert.equal(inferenceCalls, 2,
      'receiver restart reloads the durable receipt and does not re-run the Agent Factory task');

    const revocation = revoke(ownerB, bIdentity.nodeId, workerGrant.grantId);
    assert.equal(consentB.revoke(revocation).accepted, true);
    const propagated = await bridgeB.broadcastConsentRevocation(revocation);
    assert.equal(propagated.sent, 1, 'owner revocation is propagated over the established secure node link');
    assert.equal(await waitFor(() => ledgerA.isRevoked(bIdentity.nodeId)), true,
      'receiver verifies and persists remote owner revocation');
    assert.equal(await waitFor(() => swarmA.listMembers().find((member) =>
      member.id === 'node:' + bIdentity.nodeId)?.trust === 'revoked'), true,
      'revocation updates the canonical Swarm roster trust state');
    assert.equal(a.secureChannels.has(bIdentity.nodeId), false,
      'verified revocation tears down the existing secure peer channel');
    await assert.rejects(() => a.connectSecure(bIdentity.nodeId),
      (error) => error.code === 'galaxy_net.peer_revoked');
    await assert.rejects(() => bridgeA.offerTask(bIdentity.nodeId, {
      taskId: 'remote-task-2', kind: 'dev_test', payload: { target: 'revoked-worker' },
    }), (error) => error.code === 'galaxy_net.remote_node_revoked');
    await assert.rejects(() => bridgeA.dispatchTask({
      taskId: 'remote-task-3', kind: 'dev_test', prompt: 'Do not route to a revoked worker.',
      requiredCapabilities: ['remote-execution'],
    }, { requiredCapabilities: ['remote-execution'], requiredRoles: ['worker'] }),
    (error) => error.code === 'galaxy_net.no_remote_worker',
    'Swarm dispatch excludes a revoked remote worker instead of selecting it');

    await a.connectSecure(cIdentity.nodeId);
    await bridgeA.syncRevocations(cIdentity.nodeId);
    assert.equal(await waitFor(() => ledgerC.isRevoked(bIdentity.nodeId)), true,
      'a node reconnecting after being offline catches up the signed revocation ledger');
    assert.equal(c.blockedPeers.has(bIdentity.nodeId), true,
      'offline node applies the caught-up revocation to its transport admission control');
    assert.equal(await waitFor(() => swarmC.listMembers().find((member) =>
      member.id === 'node:' + bIdentity.nodeId)?.trust === 'revoked'), true,
      'offline node applies the caught-up revocation to its canonical Swarm roster');


    const conflicting = revoke(ownerB, bIdentity.nodeId, workerGrant.grantId, 2);
    const conflictResult = ledgerA.accept(conflicting);
    assert.equal(conflictResult.reason, 'owner_sequence_conflict',
      'two distinct valid owner revocations at one sequence are treated as equivocation');
    assert.equal(ledgerA.status(bIdentity.nodeId).status, 'conflicted',
      'owner sequence conflict fails closed');
    const restoredLedger = new ConsentRevocationLedger({
      filePath: path.join(root, 'peer-revocations.json'),
      ownerKeyResolver: (nodeId) => nodeId === bIdentity.nodeId ? ownerBPublicKeyPem : null,
    });
    assert.equal(restoredLedger.status(bIdentity.nodeId).status, 'conflicted',
      'revocation and conflict state survive ledger restart');
    const syncPage = restoredLedger.exportSyncPage(0, 12);
    assert.equal(syncPage.done, true);
    assert.ok(syncPage.records.some((record) => record.type === 'conflict' &&
      record.revocation.revocationId === conflicting.revocationId),
      'paged synchronization preserves the signed conflicting owner statement');
    const importedConflictLedger = new ConsentRevocationLedger({
      filePath: path.join(root, 'imported-conflict-ledger.json'),
      ownerKeyResolver: (nodeId) => nodeId === bIdentity.nodeId ? ownerBPublicKeyPem : null,
    });
    for (const record of syncPage.records) importedConflictLedger.accept(record.revocation);
    assert.equal(importedConflictLedger.status(bIdentity.nodeId).status, 'conflicted',
      'a remote ledger reconstructs owner equivocation from signed paged records');
    const restoredSwarm = createSwarmIntelligence();
    const restoredBridge = new SwarmNodeBridge({
      network: a, swarmIntelligence: restoredSwarm, consentStore: consentA,
      revocationLedger: restoredLedger, executeTask: async () => null,
    });
    restoredBridge.start();
    assert.equal(restoredSwarm.listMembers().find((member) =>
      member.id === 'node:' + bIdentity.nodeId)?.trust, 'revoked',
      'persisted revocation is re-applied to a fresh Swarm bridge without a live secure channel');
    restoredBridge.stop();
    process.stdout.write('PASS Domain 11 authenticated node-to-node Agent Factory/Swarm task bridge and owner consent\\n');
  } finally {
    bridgeA.stop();
    bridgeB.stop();
    bridgeC.stop();
    udpAdapterA.close();
    udpAdapterB.close();
    udpAdapterC.close();
    await Promise.all([a.stop(), b.stop(), c.stop()]);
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
