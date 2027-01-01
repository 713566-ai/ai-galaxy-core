'use strict';

const assert = require('node:assert/strict');
const { GalaxyNetwork, NodeIdentity } = require('../network');

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

async function runTransportRecoveryTests() {
  const a = new GalaxyNetwork({ identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', port: 0,
    handshakeTimeoutMs: 4000, refreshIntervalMs: 30000 });
  const b = new GalaxyNetwork({ identity: NodeIdentity.loadOrCreate(), host: '127.0.0.1', port: 0,
    handshakeTimeoutMs: 4000, refreshIntervalMs: 30000 });
  let dropped = false;
  let attempts = 0;
  let droppedResponse = false;
  let responseAttempts = 0;
  const send = a._sendDatagram.bind(a);
  const sendB = b._sendDatagram.bind(b);
  let aAckSent = 0;
  let bAckSent = 0;
  let aAckReceived = 0;
  let bAckReceived = 0;
  const aAckTargets = [];
  const aAckSendResults = [];
  const bRawAcks = [];
  const bRawPackets = [];
  const originalAHandleAck = a._handleSecureHelloAck.bind(a);
  const originalBHandleAck = b._handleSecureHelloAck.bind(b);
  a._handleSecureHelloAck = (ack, remote) => { aAckReceived += 1; return originalAHandleAck(ack, remote); };
  b._handleSecureHelloAck = (ack, remote) => { bAckReceived += 1; return originalBHandleAck(ack, remote); };
  let aEstablishedEvents = 0;
  let bEstablishedEvents = 0;
  a.on('secure-peer-established', () => { aEstablishedEvents += 1; });
  b.on('secure-peer-established', () => { bEstablishedEvents += 1; });
  a._sendDatagram = async (packet, host, port) => {
    if (packet && packet.type === 'SECURE_HELLO_ACK') {
      aAckSent += 1;
      aAckTargets.push({ host, port, ack: packet.ack });
      return send(packet, host, port).then((value) => {
        aAckSendResults.push('sent');
        return value;
      }, (error) => {
        aAckSendResults.push('error:' + error.message);
        throw error;
      });
    }
    if (packet && packet.type === 'SECURE_HELLO' && !dropped) {
      dropped = true;
      attempts += 1;
      return;
    }
    if (packet && packet.type === 'SECURE_HELLO') attempts += 1;
    return send(packet, host, port);
  };
  b._sendDatagram = async (packet, host, port) => {
    if (packet && packet.type === 'SECURE_HELLO_ACK') bAckSent += 1;
    if (packet && packet.type === 'SECURE_HELLO') {
      responseAttempts += 1;
      if (!droppedResponse) {
        droppedResponse = true;
        return;
      }
    }
    return sendB(packet, host, port);
  };
  try {
    await Promise.all([a.start(), b.start()]);
    b.socket.on('message', (buffer, remote) => {
      try {
        const packet = JSON.parse(buffer.toString('utf8'));
        bRawPackets.push({ type: packet.type, remote });
        if (packet.type === 'SECURE_HELLO_ACK') bRawAcks.push({ remote, ack: packet.ack });
      } catch (_) { bRawPackets.push({ type: 'unparsed', remote }); }
    });
    const aPeer = a.directory.accept(b.advertisement());
    const bPeer = b.directory.accept(a.advertisement());
    await a._sendDatagram({ type: 'RAW_PROBE' }, '127.0.0.1', b.port);
    assert.equal(await waitFor(() => bRawPackets.some((packet) => packet.type === 'RAW_PROBE')), true,
      'test harness confirms A-to-B UDP delivery to the same socket and port used by hello ACKs');
    assert.equal(aPeer.accepted, true);
    assert.equal(bPeer.accepted, true);
    a.endpointCandidates.set(b.identity.nodeId, { host: '127.0.0.1', port: b.port,
      source: 'test-known-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    b.endpointCandidates.set(a.identity.nodeId, { host: '127.0.0.1', port: a.port,
      source: 'test-known-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    const connected = await a.connectSecure(b.identity.nodeId);
    assert.equal(connected.state, 'established');
    assert.equal(await waitFor(() =>
      b.secureChannels.get(a.identity.nodeId)?.localHelloAcknowledged === true, 1500), true,
    'the responder receives the signed acknowledgement for its own hello');
    assert.equal(dropped, true, 'first real UDP handshake datagram was intentionally lost');
    assert.ok(attempts >= 2, 'bounded retry sent another real UDP handshake datagram');
    assert.equal(droppedResponse, true, 'first real UDP handshake response was intentionally lost');
    assert.ok(responseAttempts >= 2,
      'receiver replays its cached signed response when the exact same hello is retransmitted');
    assert.equal(b.secureChannels.get(a.identity.nodeId)?.state, 'established');
    assert.equal(a.secureChannels.get(b.identity.nodeId)?.localHelloAcknowledged, true);
    assert.equal(b.secureChannels.get(a.identity.nodeId)?.localHelloAcknowledged, true, JSON.stringify({
      aError: a.lastError, bError: b.lastError,
      aChannel: a.secureChannels.get(b.identity.nodeId)?.health(),
      bChannel: b.secureChannels.get(a.identity.nodeId)?.health(),
      responseAttempts, droppedResponse, aAckSent, bAckSent, aAckReceived, bAckReceived,
      aAckTargets, aAckSendResults, bRawAcks, bRawPackets, bPort: b.port, aPort: a.port,
    }));
    assert.equal(aEstablishedEvents, 1, 'handshake retries emit one peer-established lifecycle event');
    assert.equal(bEstablishedEvents, 1, 'duplicate hellos do not repeat peer-established lifecycle events');

    await Promise.all([a.stop(), b.stop()]);
    await Promise.all([a.start(), b.start()]);
    a.directory.accept(b.advertisement());
    b.directory.accept(a.advertisement());
    a.endpointCandidates.set(b.identity.nodeId, { host: '127.0.0.1', port: b.port,
      source: 'restart-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    b.endpointCandidates.set(a.identity.nodeId, { host: '127.0.0.1', port: a.port,
      source: 'restart-endpoint', observedAt: Date.now(), expiresAt: Date.now() + 30000 });
    const reconnected = await a.connectSecure(b.identity.nodeId);
    assert.equal(reconnected.state, 'established', 'secure UDP channel reconnects after both nodes restart');
    process.stdout.write('PASS Domain 11 UDP packet-loss retry and post-restart secure reconnection\\n');
  } finally {
    await Promise.all([a.stop(), b.stop()]);
  }
}

if (require.main === module) {
  runTransportRecoveryTests().catch((error) => {
    process.stderr.write((error.stack || String(error)) + '\\n');
    process.exitCode = 1;
  });
}

module.exports = { runTransportRecoveryTests };
