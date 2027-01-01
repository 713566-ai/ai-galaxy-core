'use strict';

const assert = require('node:assert/strict');
const { GalaxyNetwork, NodeIdentity } = require('../network');

async function waitFor(predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

async function runLanDiscoveryTests() {
  const multicastPort = 45991;
  const a = new GalaxyNetwork({
    identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', publicHost: '127.0.0.1',
    port: 0, lanDiscovery: true, lanMulticastPort: multicastPort, refreshIntervalMs: 5000,
  });
  const b = new GalaxyNetwork({
    identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', publicHost: '127.0.0.1',
    port: 0, lanDiscovery: true, lanMulticastPort: multicastPort, refreshIntervalMs: 5000,
  });
  try {
    await a.start();
    await b.start();
    await Promise.all([a._announceLan(), b._announceLan()]);
    const connected = await waitFor(() =>
      a.secureChannels.get(b.identity.nodeId)?.state === 'established' &&
      b.secureChannels.get(a.identity.nodeId)?.state === 'established');
    assert.equal(connected, true, 'independent UDP nodes discover and authenticate over LAN multicast');
    assert.ok(a.lanDiscoveryStats.peersAccepted > 0, 'A accepted a signed LAN multicast advertisement');
    assert.ok(b.lanDiscoveryStats.peersAccepted > 0, 'B accepted a signed LAN multicast advertisement');
    assert.ok(['lan-multicast', 'authenticated-handshake-source'].includes(
      a.endpointCandidates.get(b.identity.nodeId)?.source));
    assert.ok(['lan-multicast', 'authenticated-handshake-source'].includes(
      b.endpointCandidates.get(a.identity.nodeId)?.source));
    assert.ok(a.health().discovery.lan.packetsReceived > 0);
    assert.ok(b.health().discovery.lan.packetsReceived > 0);
    assert.ok(a.topology().some((peer) => peer.nodeId === b.identity.nodeId && peer.secure));
    assert.ok(b.topology().some((peer) => peer.nodeId === a.identity.nodeId && peer.secure));
    process.stdout.write('PASS Domain 11 real UDP LAN multicast discovery and authenticated dynamic topology\\n');
  } finally {
    await Promise.all([a.stop(), b.stop()]);
  }
}

if (require.main === module) {
  runLanDiscoveryTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runLanDiscoveryTests };
