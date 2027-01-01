'use strict';

const assert = require('node:assert/strict');
const { NodeIdentity } = require('../network');
const { GalaxyNetwork } = require('../network');

async function waitFor(predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return predicate();
}

async function runInterNetworkDiscoveryTests() {
  const hubIdentity = NodeIdentity.loadOrCreate();
  const leftIdentity = NodeIdentity.loadOrCreate();
  const rightIdentity = NodeIdentity.loadOrCreate();
  const configuredPublicEndpoint = new GalaxyNetwork({
    identity: NodeIdentity.loadOrCreate(), host: '0.0.0.0', publicHost: '203.0.113.10', port: 0,
  });
  assert.equal(configuredPublicEndpoint.advertisement().host, '203.0.113.10',
    'wildcard UDP bind does not leak an unusable 0.0.0.0 advertised endpoint');
  const hub = new GalaxyNetwork({ identity: hubIdentity, host: '127.0.0.1', publicHost: '127.0.0.1', port: 0,
    refreshIntervalMs: 5000, discoveryFanout: 8 });
  await hub.start();
  const seed = { host: '127.0.0.1', port: hub.port };
  const left = new GalaxyNetwork({ identity: leftIdentity, host: '127.0.0.1', port: 0,
    seedNodes: [seed], refreshIntervalMs: 5000, discoveryFanout: 8 });
  const right = new GalaxyNetwork({ identity: rightIdentity, host: '0.0.0.0', publicHost: '127.0.0.1', port: 0,
    seedNodes: [seed], refreshIntervalMs: 5000, discoveryFanout: 8 });
  try {
    await Promise.all([left.start(), right.start()]);
    const converged = await waitFor(() =>
      left.secureChannels.get(rightIdentity.nodeId)?.state === 'established' &&
      right.secureChannels.get(leftIdentity.nodeId)?.state === 'established' &&
      hub.secureChannels.get(leftIdentity.nodeId)?.state === 'established' &&
      hub.secureChannels.get(rightIdentity.nodeId)?.state === 'established'
    );
    assert.equal(converged, true,
      'two edge nodes discover each other through a separate inter-network rendezvous node');
    assert.ok(left.directory.get(rightIdentity.nodeId), 'left topology includes right peer');
    assert.ok(right.directory.get(leftIdentity.nodeId), 'right topology includes left peer');
    assert.ok(left.endpointCandidates.get(rightIdentity.nodeId),
      'left stores the endpoint introduced by the signed rendezvous referral');
    assert.ok(left.discoveryStats.referralsAccepted >= 1,
      'left accepts the hub-signed referral for the right node before direct authentication');
    right.stunClient = {
      lastResult: { mappedAddress: '127.0.0.2', mappedPort: right.port },
      health() { return { mappedEndpoint: this.lastResult }; },
      handleDatagram() { return false; },
      close() {},
    };
    const mappedAdvertisement = right.advertisement();
    assert.equal(NodeIdentity.verifyAdvertisement(mappedAdvertisement), true,
      'STUN reflexive endpoint is covered by the node identity signature');
    const tamperedMappedAdvertisement = { ...mappedAdvertisement,
      mappedEndpoint: { host: '127.0.0.3', port: right.port } };
    assert.equal(NodeIdentity.verifyAdvertisement(tamperedMappedAdvertisement), false,
      'tampering with a signed reflexive endpoint invalidates the node advertisement');
    const hostnameMappedAdvertisement = right.identity.createAdvertisement({
      host: '127.0.0.1', port: right.port,
      mappedEndpoint: { host: 'stun-attacker.example', port: right.port },
    });
    assert.equal(hostnameMappedAdvertisement.mappedEndpoint, null,
      'local advertisement creation strips non-IPv4 server-reflexive candidates');
    const invalidMappedPayload = { ...hostnameMappedAdvertisement,
      mappedEndpoint: { host: 'stun-attacker.example', port: right.port } };
    delete invalidMappedPayload.signature;
    const forgedHostnameMappedAdvertisement = { ...invalidMappedPayload,
      signature: right.identity.sign(invalidMappedPayload) };
    assert.equal(NodeIdentity.verifyAdvertisement(forgedHostnameMappedAdvertisement), false,
      'even a correctly signed server-reflexive candidate must be a literal IPv4 address');
    assert.deepEqual(mappedAdvertisement.mappedEndpoint,
      { host: '127.0.0.2', port: right.port }, 'advertisement contains the mapped endpoint');
    await hub._onMessage(Buffer.from(JSON.stringify({
      type: 'ANNOUNCE', advertisement: mappedAdvertisement,
    })), { address: '127.0.0.1', port: right.port });
    const hubCandidatesAfterMapped = hub.endpointCandidateSets.get(rightIdentity.nodeId) || [];
    assert.ok(hubCandidatesAfterMapped.some((candidate) =>
      candidate.host === '127.0.0.2' && candidate.port === right.port &&
      candidate.source === 'signed-stun-advertisement'), JSON.stringify({
        mappedEndpoint: mappedAdvertisement.mappedEndpoint,
        peer: hub.directory.get(rightIdentity.nodeId),
        candidates: hubCandidatesAfterMapped,
        announcementsReceived: hub.discoveryStats.announcementsReceived,
        lastError: hub.lastError,
      }) + ' rendezvous imports the signed STUN server-reflexive candidate');
    const staleAdvertisement = right.identity.createAdvertisement({
      now: mappedAdvertisement.issuedAt - 1, host: '127.0.0.1', port: right.port,
    });
    await hub._onMessage(Buffer.from(JSON.stringify({
      type: 'ANNOUNCE', advertisement: staleAdvertisement,
    })), { address: '127.0.0.1', port: right.port });
    assert.ok((hub.endpointCandidateSets.get(rightIdentity.nodeId) || []).some((candidate) =>
      candidate.source === 'signed-stun-advertisement' && candidate.host === '127.0.0.2'),
    'older signed advertisements cannot roll back a fresh server-reflexive endpoint');

    const rightReferral = hub._buildPeerReferrals().find((referral) =>
      referral.nodeId === rightIdentity.nodeId);
    assert.ok(rightReferral && rightReferral.advertisement.mappedEndpoint &&
      rightReferral.advertisement.mappedEndpoint.host === '127.0.0.2',
    'rendezvous signs the STUN-derived candidate into the referral advertisement');
    const observerIdentity = NodeIdentity.loadOrCreate();
    const observer = new GalaxyNetwork({ identity: observerIdentity, host: '127.0.0.1', port: 0,
      refreshIntervalMs: 5000, discoveryFanout: 8 });
    try {
      assert.equal(observer._acceptPeerReferrals([rightReferral], hub.advertisement()), 1,
        'fresh node accepts the rendezvous-signed peer referral');
      const firstCandidate = observer._peerEndpoints(observer.directory.get(rightIdentity.nodeId))[0];
      assert.equal(firstCandidate.host, '127.0.0.2',
        'signed STUN reflexive candidate is prioritized for the fresh node connection');
      await observer.start();
      right.directory.accept(observer.advertisement());
      right.endpointCandidates.set(observerIdentity.nodeId, {
        host: '127.0.0.1', port: observer.port, source: 'test-return-path',
        observedAt: Date.now(), expiresAt: Date.now() + 30000,
      });
      const reflexivePathEstablished = await waitFor(() =>
        observer.secureChannels.get(rightIdentity.nodeId)?.state === 'established' &&
        right.secureChannels.get(observerIdentity.nodeId)?.state === 'established'
      ) || await observer.connectSecure(rightIdentity.nodeId).then(() => true).catch(() => false);
      assert.equal(reflexivePathEstablished, true,
        'a fresh third node establishes an authenticated UDP channel after selecting the signed STUN candidate');
      assert.ok(observer.endpointCandidateSets.get(rightIdentity.nodeId).some((candidate) =>
        candidate.host === '127.0.0.2' && candidate.port === right.port &&
        candidate.source === 'signed-stun-advertisement'),
      'fresh peer retains the signed reflexive candidate in its bounded candidate set');
      const newerNoMapping = right.identity.createAdvertisement({
        now: Math.max(Date.now(), mappedAdvertisement.issuedAt + 1),
        host: '127.0.0.1', port: right.port,
      });
      await hub._onMessage(Buffer.from(JSON.stringify({
        type: 'ANNOUNCE', advertisement: newerNoMapping,
      })), { address: '127.0.0.1', port: right.port });
      assert.equal(await waitFor(() => !(hub.endpointCandidateSets.get(rightIdentity.nodeId) || [])
        .some((candidate) => candidate.source === 'signed-stun-advertisement')), true,
      'a newer signed advertisement without a mapping retires the old reflexive candidate');
    } finally {
      await observer.stop();
      right.stunClient = null;
    }
    const forgedReferral = {
      protocol: 'galaxy-net/referral/1', issuerNodeId: hubIdentity.nodeId,
      nodeId: rightIdentity.nodeId, host: '127.0.0.1', port: 1,
      expiresAt: Date.now() + 10000, advertisement: right.advertisement(),
      signature: 'invalid-signature',
    };
    assert.equal(left._acceptPeerReferrals([forgedReferral], hub.advertisement()), 0,
      'unsigned or tampered rendezvous referrals are rejected');
    assert.ok(left.discoveryStats.holePunchAttempts > 0,
      'real UDP secure handshakes attempted endpoint hole punching');
    assert.ok(left.health().discovery.referralsAccepted >= 1,
      'health exposes accepted signed referral metrics');
    const candidateProbe = 'e'.repeat(64);
    for (let index = 0; index < 10; index += 1) {
      left._addEndpointCandidate(candidateProbe, '192.0.2.' + (index + 1), 30000 + index,
        'signed-peer-referral');
    }
    assert.equal(left.endpointCandidateSets.get(candidateProbe).length, 8,
      'per-peer endpoint candidates are bounded to prevent unbounded topology growth');
    assert.ok(left.health().discovery.endpointAddresses >= 1);
    assert.equal(left.health().discovery.natTraversal.strategy,
      'rendezvous-assisted-udp-hole-punch');
    assert.equal(left.health().discovery.natTraversal.symmetricNat, 'may-require-relay');
    assert.ok(hub.discoveryStats.endpointUpdates >= 2,
      'rendezvous observes independent UDP source endpoints');
    assert.ok(left.topology().some((peer) => peer.nodeId === rightIdentity.nodeId && peer.secure),
      'dynamic topology marks the discovered edge as secure');
    const sent = await left.discoverPeers();
    assert.ok(sent.sent >= 1, 'manual discovery refresh announces to configured and known peers');
    process.stdout.write('PASS Domain 11 inter-network discovery, signed referrals, dynamic topology and UDP hole-punch\n');
  } finally {
    await Promise.all([left.stop(), right.stop(), hub.stop()]);
  }
}

if (require.main === module) {
  runInterNetworkDiscoveryTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\n');
    process.exitCode = 1;
  });
}

module.exports = { runInterNetworkDiscoveryTests };
