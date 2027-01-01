'use strict';
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const MAGIC_COOKIE = 0x2112a442;
const BINDING_REQUEST = 0x0001;
const BINDING_SUCCESS = 0x0101;
const XOR_MAPPED_ADDRESS = 0x0020;
const MAPPED_ADDRESS = 0x0001;
function parseAddressAttribute(value, type) {
  if (value.length !== 8 || value[0] !== 0 || value[1] !== 1) return null;
  let port = value.readUInt16BE(2);
  const address = Buffer.from(value.subarray(4, 8));
  if (type === XOR_MAPPED_ADDRESS) {
    port ^= MAGIC_COOKIE >>> 16;
    const mask = Buffer.alloc(4); mask.writeUInt32BE(MAGIC_COOKIE, 0);
    for (let i = 0; i < 4; i += 1) address[i] ^= mask[i];
  }
  return { address: Array.from(address).join('.'), port };
}
function parseBindingResponse(message, transactionId) {
  if (!Buffer.isBuffer(message) || message.length < 20 || message.length > 2048) return null;
  const length = message.readUInt16BE(2);
  if (message.readUInt16BE(0) !== BINDING_SUCCESS || (length & 3) ||
      length + 20 !== message.length || message.readUInt32BE(4) !== MAGIC_COOKIE ||
      !message.subarray(8, 20).equals(transactionId)) return null;
  let mapped = null;
  for (let offset = 20; offset + 4 <= message.length;) {
    const type = message.readUInt16BE(offset), size = message.readUInt16BE(offset + 2);
    const start = offset + 4, end = start + size;
    if (end > message.length) return null;
    if (type === XOR_MAPPED_ADDRESS) mapped = parseAddressAttribute(message.subarray(start, end), type) || mapped;
    if (type === MAPPED_ADDRESS && !mapped) mapped = parseAddressAttribute(message.subarray(start, end), type);
    offset = start + ((size + 3) & ~3);
  }
  return mapped && mapped.port > 0 ? mapped : null;
}
class StunBindingClient {
  constructor(socket, options = {}) {
    if (!socket || typeof socket.send !== 'function') throw new TypeError('STUN requires the bound Galaxy UDP socket');
    this.socket = socket;
    this.servers = Array.isArray(options.servers) ? options.servers.slice(0, 8) : [];
    this.timeoutMs = Number.isInteger(options.timeoutMs) ? Math.max(500, Math.min(options.timeoutMs, 5000)) : 1800;
    this.resultTtlMs = Number.isInteger(options.resultTtlMs)
      ? Math.max(60_000, Math.min(options.resultTtlMs, 30 * 60_000)) : 10 * 60_000;
    this.pending = new Map(); this.lastResult = null; this.lastError = null; this.closed = false;
  }
  async discover(server) {
    if (this.closed) throw new Error('STUN client is closed');
    if (!server || typeof server.host !== 'string' || !server.host.trim() ||
        !Number.isInteger(server.port) || server.port < 1 || server.port > 65535) throw new TypeError('STUN server requires host and UDP port');
    const resolved = await dns.lookup(server.host.trim(), { family: 4 });
    const transactionId = crypto.randomBytes(12), request = Buffer.alloc(20);
    request.writeUInt16BE(BINDING_REQUEST, 0); request.writeUInt32BE(MAGIC_COOKIE, 4); transactionId.copy(request, 8);
    return new Promise((resolve, reject) => {
      const key = transactionId.toString('hex');
      const timer = setTimeout(() => { this.pending.delete(key); this.lastError = { code: 'stun.timeout', server: server.host }; reject(new Error('STUN binding request timed out')); }, this.timeoutMs);
      this.pending.set(key, { transactionId, address: resolved.address, port: server.port, timer,
        reject,
        resolve: (mapped) => { this.lastResult = { server: resolved.address + ':' + server.port, mappedAddress: mapped.address, mappedPort: mapped.port, observedAt: Date.now(), expiresAt: Date.now() + this.resultTtlMs }; this.lastError = null; resolve(this.lastResult); } });
      this.socket.send(request, server.port, resolved.address, (error) => {
        if (!error) return;
        clearTimeout(timer); this.pending.delete(key); this.lastError = { code: 'stun.send_failed', message: error.message }; reject(error);
      });
    });
  }
  handleDatagram(message, remote) {
    if (this.closed || !Buffer.isBuffer(message) || message.length < 20 || message.readUInt32BE(4) !== MAGIC_COOKIE) return false;
    const key = message.subarray(8, 20).toString('hex'), pending = this.pending.get(key);
    if (!pending || !remote || remote.address !== pending.address || remote.port !== pending.port) return false;
    const mapped = parseBindingResponse(message, pending.transactionId);
    if (!mapped) return false;
    clearTimeout(pending.timer); this.pending.delete(key); pending.resolve(mapped); return true;
  }
  async discoverFirst() {
    const errors = [];
    for (const server of this.servers) { try { return await this.discover(server); } catch (error) { errors.push(error.message); } }
    if (this.servers.length) this.lastError = { code: 'stun.all_servers_failed', errors };
    return null;
  }
  health() {
    const fresh = Boolean(this.lastResult && this.lastResult.expiresAt > Date.now());
    return { configured: this.servers.length, mappedEndpoint: fresh ? this.lastResult : null,
      lastResultAt: this.lastResult ? this.lastResult.observedAt : null,
      lastError: this.lastError,
      status: fresh ? 'mapped-address-discovered' : (this.lastResult ? 'mapping-stale' : (this.servers.length ? 'not-discovered' : 'disabled')) };
  }
  close() {
    this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('STUN client closed')); }
    this.pending.clear();
  }
}
module.exports = { StunBindingClient, parseBindingResponse, STUN_MAGIC_COOKIE: MAGIC_COOKIE };
