'use strict';

const assert = require('node:assert/strict');
const { NodeIdentity, GalaxyNetwork } = require('../network');

function waitFor(predicate, timeoutMs = 5000, intervalMs = 20) {
  const started = Date.now();
  return new Promise((resolve) => {
    const check = () => {
      if (predicate()) return resolve(true);
      if (Date.now() - started >= timeoutMs) return resolve(false);
      setTimeout(check, intervalMs);
    };
    check();
  });
}

function addPeer(network, identity, endpoint) {
  network.directory.accept(identity);
  network._addEndpointCandidate(identity.nodeId, endpoint.host, endpoint.port,
    'test-endpoint', Date.now() + 30000);
}

async function runNetworkPathLivenessTests() {
  const identityA = NodeIdentity.loadOrCreate();
  const identityB = NodeIdentity.loadOrCreate();
  const common = { host: '127.0.0.1', port: 0, refreshIntervalMs: 30000,
    pathProbeIntervalMs: 120, pathProbeTimeoutMs: 1500, pathProbeMaxMisses: 2,
    handshakeTimeoutMs: 2500 };
  const a = new GalaxyNetwork({ identity: identityA, ...common });
  let b = new GalaxyNetwork({ identity: identityB, ...common });
  let bRestarted = null;
  try {
    await Promise.all([a.start(), b.start()]);
    addPeer(a, b.advertisement(), { host: '127.0.0.1', port: b.port });
    addPeer(b, a.advertisement(), { host: '127.0.0.1', port: a.port });
    await a.connectSecure(identityB.nodeId);
    assert.equal(await waitFor(() => a.peerPathHealth.get(identityB.nodeId)?.lastPongAt > 0 &&
      b.peerPathHealth.get(identityA.nodeId)?.lastPongAt > 0), true,
    'authenticated encrypted ping/pong establishes healthy peer path state');

    let appMessages = 0;
    b.on('secure-message', () => { appMessages += 1; });
    await a.sendSecure(identityB.nodeId, { protocol: 'test/path-liveness', value: 'application-message' });
    assert.equal(await waitFor(() => appMessages === 1), true);
    assert.equal(appMessages, 1, 'internal path probes are not exposed to application message listeners');

    await b.stop();
    assert.equal(await waitFor(() => a.peerPathHealth.get(identityB.nodeId)?.status === 'suspect', 4000), true,
      'missed authenticated path probes mark the remote endpoint suspect and clear the dead channel');

    bRestarted = new GalaxyNetwork({ identity: identityB, ...common });
    await bRestarted.start();
    addPeer(bRestarted, a.advertisement(), { host: '127.0.0.1', port: a.port });
    await a._onMessage(Buffer.from(JSON.stringify({
      type: 'ANNOUNCE', advertisement: bRestarted.advertisement(),
    })), { address: '127.0.0.1', port: bRestarted.port });
    const recovered = await waitFor(() =>
      a.secureChannels.get(identityB.nodeId)?.state === 'established' &&
      bRestarted.secureChannels.get(identityA.nodeId)?.state === 'established', 5000);
    assert.equal(recovered, true, JSON.stringify({
      aChannel: a.secureChannels.get(identityB.nodeId)?.health() || null,
      bChannel: bRestarted.secureChannels.get(identityA.nodeId)?.health() || null,
      aPath: a.peerPathHealth.get(identityB.nodeId) || null,
      bPath: bRestarted.peerPathHealth.get(identityA.nodeId) || null,
      aPending: a.pendingHandshakes.has(identityB.nodeId),
      bPending: bRestarted.pendingHandshakes.has(identityA.nodeId),
      aEndpoints: a._peerEndpoints(a.directory.get(identityB.nodeId)),
      bEndpoints: bRestarted._peerEndpoints(bRestarted.directory.get(identityA.nodeId)),
      aError: a.lastError, bError: bRestarted.lastError,
      aPeer: a.directory.get(identityB.nodeId),
    }));
    assert.equal(await waitFor(() => a.peerPathHealth.get(identityB.nodeId)?.status === 'healthy'), true,
      'recovered channel restores healthy path state');
    process.stdout.write('PASS Domain 11 authenticated peer path liveness, failure detection and restart recovery\n');
  } finally {
    await Promise.all([a.stop(), b.stop(), ...(bRestarted ? [bRestarted.stop()] : [])]);
  }
}

if (require.main === module) runNetworkPathLivenessTests().catch((error) => {
  process.stderr.write((error.stack || String(error)) + '\n');
  process.exitCode = 1;
});
module.exports = { runNetworkPathLivenessTests };
