'use strict';
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { StunBindingClient, parseBindingResponse, STUN_MAGIC_COOKIE } = require('../network/stun');

function responseFor(request, address, port) {
  const tx = request.subarray(8, 20);
  const attr = Buffer.alloc(12);
  attr.writeUInt16BE(0x0020, 0);
  attr.writeUInt16BE(8, 2);
  attr[4] = 0; attr[5] = 1;
  attr.writeUInt16BE(port ^ (STUN_MAGIC_COOKIE >>> 16), 6);
  const ip = address.split('.').map(Number);
  const mask = Buffer.alloc(4); mask.writeUInt32BE(STUN_MAGIC_COOKIE, 0);
  for (let i = 0; i < 4; i += 1) attr[8 + i] = ip[i] ^ mask[i];
  const out = Buffer.alloc(20 + attr.length);
  out.writeUInt16BE(0x0101, 0); out.writeUInt16BE(attr.length, 2);
  out.writeUInt32BE(STUN_MAGIC_COOKIE, 4); tx.copy(out, 8); attr.copy(out, 20);
  return out;
}
async function runStunTests() {
  const server = dgram.createSocket('udp4');
  const clientSocket = dgram.createSocket('udp4');
  await new Promise((resolve) => server.bind(0, '127.0.0.1', resolve));
  await new Promise((resolve) => clientSocket.bind(0, '127.0.0.1', resolve));
  const serverPort = server.address().port;
  const client = new StunBindingClient(clientSocket, { servers: [{ host: '127.0.0.1', port: serverPort }], timeoutMs: 1000 });
  try {
    clientSocket.on('message', (message, remote) => client.handleDatagram(message, remote));
    server.on('message', (request, remote) => {
      server.send(responseFor(request, '198.51.100.27', 45678), remote.port, remote.address);
    });
    const result = await client.discoverFirst();
    assert.ok(result, 'local STUN responder did not produce a valid mapped endpoint: ' + JSON.stringify(client.health()));
    assert.equal(result.mappedAddress, '198.51.100.27');
    assert.equal(result.mappedPort, 45678);
    assert.equal(client.health().status, 'mapped-address-discovered');
    client.lastResult.expiresAt = Date.now() - 1;
    assert.equal(client.health().status, 'mapping-stale',
      'expired NAT mapping is reported stale rather than advertised as current');
    assert.equal(client.health().mappedEndpoint, null,
      'expired NAT mapping is withheld from signed peer advertisements');
    const malformed = Buffer.from(responseFor(Buffer.alloc(20), '203.0.113.8', 1234));
    assert.equal(parseBindingResponse(malformed, Buffer.alloc(12, 1)), null, 'wrong transaction ID is rejected');
    const wrongSource = { address: '127.0.0.2', port: serverPort };
    assert.equal(client.handleDatagram(responseFor(Buffer.alloc(20), '203.0.113.8', 1234), wrongSource), false);
    process.stdout.write('PASS Domain 11 RFC 5389 STUN binding and source/transaction validation\\n');
  } finally {
    client.close();
    await new Promise((resolve) => clientSocket.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  }
}
if (require.main === module) runStunTests().catch((error) => { process.stderr.write((error.stack || String(error)) + '\\n'); process.exitCode = 1; });
module.exports = { runStunTests };
