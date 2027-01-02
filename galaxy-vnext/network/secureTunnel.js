'use strict';

const net = require('node:net');
const crypto = require('node:crypto');

const PROTOCOL = 'galaxy-net/tunnel/1';
const CHUNK_BYTES = 16 * 1024;
const MAX_UNACKED = 8;
const MAX_QUEUED_BYTES = 256 * 1024;
const MAX_TUNNEL_BYTES = 10 * 1024 * 1024;
const MAX_TUNNELS_PER_PEER = 32;
const MAX_TUNNELS_TOTAL = 128;
const IDLE_TIMEOUT_MS = 60_000;
const OPEN_TIMEOUT_MS = 10_000;

function randomId() { return crypto.randomBytes(16).toString('hex'); }
function isId(value) { return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value); }
function isLoopback(host) {
  return host === '::1' || (net.isIPv4(host) && host.startsWith('127.'));
}
function normalizeTargets(targets) {
  if (!Array.isArray(targets) || targets.length > 64) throw new TypeError('allowedTargets must be an array of at most 64 entries');
  const result = new Map();
  for (const target of targets) {
    if (!target || typeof target.host !== 'string' || net.isIP(target.host) === 0 ||
        !Number.isInteger(target.port) || target.port < 1 || target.port > 65535) {
      throw new TypeError('tunnel targets must use a literal IP address and valid TCP port');
    }
    result.set(`${target.host}:${target.port}`, Object.freeze({ host: target.host, port: target.port }));
  }
  return result;
}
function decodeChunk(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(CHUNK_BYTES * 4 / 3) + 8) {
    throw new TypeError('invalid tunnel data frame');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 1 || bytes.length > CHUNK_BYTES) throw new TypeError('tunnel chunk exceeds limit');
  return bytes;
}

class SecureTunnelGateway {
  constructor(network, options = {}) {
    if (!network || typeof network.on !== 'function' || typeof network.sendSecure !== 'function' ||
        !network.identity || !network.directory) throw new TypeError('SecureTunnelGateway requires GalaxyNetwork');
    this.network = network;
    this.consentStore = options.consentStore || null;
    this.allowedTargets = normalizeTargets(options.allowedTargets || []);
    this.authorizeOpen = typeof options.authorizeOpen === 'function' ? options.authorizeOpen : () => true;
    this.maxTunnelsPerPeer = Number.isInteger(options.maxTunnelsPerPeer)
      ? Math.max(1, Math.min(options.maxTunnelsPerPeer, MAX_TUNNELS_PER_PEER)) : MAX_TUNNELS_PER_PEER;
    this.tunnels = new Map();
    this.peerCounts = new Map();
    this.closed = false;
    this.opened = 0;
    this.closedCount = 0;
    this.rejected = 0;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.lastError = null;
    this._listener = (event) => this._handle(event).catch((error) => {
      this.lastError = { code: 'tunnel.gateway_failed', message: error.message };
    });
    network.on('secure-message', this._listener);
  }

  canAdvertise() {
    return !this.closed && this.allowedTargets.size > 0 && Boolean(this.consentStore &&
      typeof this.consentStore.hasValidRole === 'function' &&
      this.consentStore.hasValidRole('vpn-gateway', 'vpn'));
  }

  _reject(reason) {
    this.rejected += 1;
    this.lastError = { code: 'tunnel.packet_rejected', reason };
    return false;
  }

  async _send(peerId, frame) {
    try { await this.network.sendSecure(peerId, { protocol: PROTOCOL, ...frame }); return true; }
    catch (error) { this.lastError = { code: 'tunnel.send_failed', message: error.message }; return false; }
  }

  async _handle(event) {
    if (this.closed || !event || !event.value || event.value.protocol !== PROTOCOL) return;
    const frame = event.value;
    if (frame.action === 'open') return this._open(event, frame);
    if (typeof frame.tunnelId !== 'string') return this._reject('missing_tunnel_id');
    const state = this.tunnels.get(frame.tunnelId);
    if (!state || state.peerId !== event.from) return this._reject('unknown_tunnel_or_peer');
    if (frame.action === 'data') return this._receiveData(state, frame, 'client-to-gateway');
    if (frame.action === 'ack') return this._receiveAck(state, frame, 'gateway-to-client');
    if (frame.action === 'close') return this._closeState(state, frame.reason || 'peer_closed', false);
    return this._reject('unknown_action');
  }

  async _open(event, frame) {
    if (typeof event.from !== 'string' || !this.network.directory.get(event.from) ||
        !isId(frame.tunnelId) || typeof frame.targetHost !== 'string' ||
        net.isIP(frame.targetHost) === 0 || !Number.isInteger(frame.targetPort) ||
        frame.targetPort < 1 || frame.targetPort > 65535 ||
        typeof frame.dataClass !== 'string' || !frame.dataClass.trim() || frame.dataClass.length > 96) {
      return this._reject('invalid_open_request');
    }
    if (!this.canAdvertise()) return this._send(event.from, {
      action: 'open-error', tunnelId: frame.tunnelId, reason: 'gateway_not_authorized',
    });
    const target = this.allowedTargets.get(`${frame.targetHost}:${frame.targetPort}`);
    if (!target) return this._send(event.from, {
      action: 'open-error', tunnelId: frame.tunnelId, reason: 'target_not_allowlisted',
    });
    const consent = this.consentStore.authorize({
      role: 'vpn-gateway', mode: 'vpn', destination: event.from,
      segment: target.host, dataClass: frame.dataClass,
    });
    if (!consent || consent.allowed !== true) return this._send(event.from, {
      action: 'open-error', tunnelId: frame.tunnelId, reason: 'owner_consent_denied',
    });
    if (await this.authorizeOpen({ peerId: event.from, target, dataClass: frame.dataClass }) !== true) {
      return this._send(event.from, { action: 'open-error', tunnelId: frame.tunnelId, reason: 'gateway_policy_denied' });
    }
    const peerCount = this.peerCounts.get(event.from) || 0;
    if (this.tunnels.size >= MAX_TUNNELS_TOTAL || peerCount >= this.maxTunnelsPerPeer ||
        this.tunnels.has(frame.tunnelId)) {
      return this._send(event.from, { action: 'open-error', tunnelId: frame.tunnelId, reason: 'tunnel_capacity' });
    }
    const socket = net.createConnection({ host: target.host, port: target.port });
    const state = {
      tunnelId: frame.tunnelId, peerId: event.from, socket, dataClass: frame.dataClass,
      opened: false, closed: false, expectedInboundSeq: 0, nextOutboundSeq: 0,
      pending: new Map(), queue: [], queueBytes: 0, bytesIn: 0, bytesOut: 0, flushing: false,
    };
    this.tunnels.set(state.tunnelId, state);
    this.peerCounts.set(event.from, peerCount + 1);
    socket.setTimeout(OPEN_TIMEOUT_MS, () =>
      this._closeState(state, state.opened ? 'idle_timeout' : 'open_timeout'));
    socket.on('connect', async () => {
      if (state.closed) return;
      socket.setTimeout(IDLE_TIMEOUT_MS, () => this._closeState(state, 'idle_timeout'));
      if (!await this._send(state.peerId, { action: 'open-ok', tunnelId: state.tunnelId })) {
        return this._closeState(state, 'transport_send_failed');
      }
      state.opened = true;
      this._flush(state);
    });
    socket.on('data', (chunk) => this._queue(state, chunk));
    socket.on('error', (error) => {
      this.lastError = { code: 'tunnel.target_error', message: error.message };
      this._closeState(state, 'target_error');
    });
    socket.on('close', () => this._closeState(state, 'target_closed'));
    this.opened += 1;
  }

  _queue(state, chunk) {
    if (state.closed) return;
    for (let offset = 0; offset < chunk.length; offset += CHUNK_BYTES) {
      const part = chunk.subarray(offset, Math.min(offset + CHUNK_BYTES, chunk.length));
      state.queue.push(part);
      state.queueBytes += part.length;
    }
    if (state.queueBytes > MAX_QUEUED_BYTES) return this._closeState(state, 'backpressure_queue_limit');
    if (state.pending.size >= MAX_UNACKED) state.socket.pause();
    this._flush(state);
  }

  async _flush(state) {
    if (state.flushing || state.closed || !state.opened) return;
    state.flushing = true;
    try {
      while (!state.closed && state.queue.length && state.pending.size < MAX_UNACKED) {
        const part = state.queue.shift();
        state.queueBytes -= part.length;
        const seq = state.nextOutboundSeq++;
        state.pending.set(seq, Date.now());
        state.bytesOut += part.length;
        this.bytesOut += part.length;
        if (state.bytesIn + state.bytesOut > MAX_TUNNEL_BYTES) {
          return this._closeState(state, 'tunnel_byte_limit');
        }
        if (!await this._send(state.peerId, {
          action: 'data', tunnelId: state.tunnelId, direction: 'gateway-to-client',
          seq, data: part.toString('base64'),
        })) return this._closeState(state, 'transport_send_failed');
      }
      if (!state.closed && state.pending.size >= MAX_UNACKED) state.socket.pause();
    } finally {
      state.flushing = false;
    }
  }

  _receiveData(state, frame, expectedDirection) {
    if (frame.direction !== expectedDirection || !Number.isSafeInteger(frame.seq) ||
        frame.seq !== state.expectedInboundSeq) return this._closeState(state, 'invalid_data_sequence');
    let chunk;
    try { chunk = decodeChunk(frame.data); }
    catch (_) { return this._closeState(state, 'invalid_data_chunk'); }
    state.expectedInboundSeq += 1;
    state.bytesIn += chunk.length;
    this.bytesIn += chunk.length;
    if (state.bytesIn + state.bytesOut > MAX_TUNNEL_BYTES) return this._closeState(state, 'tunnel_byte_limit');
    state.socket.write(chunk, (error) => {
      if (error) return this._closeState(state, 'target_write_error');
      this._send(state.peerId, {
        action: 'ack', tunnelId: state.tunnelId, direction: 'client-to-gateway', seq: frame.seq,
      });
    });
  }

  _receiveAck(state, frame, expectedDirection) {
    if (frame.direction !== expectedDirection || !Number.isSafeInteger(frame.seq) ||
        !state.pending.delete(frame.seq)) return this._closeState(state, 'invalid_ack');
    if (state.pending.size < MAX_UNACKED) state.socket.resume();
    this._flush(state);
  }

  _closeState(state, reason, notifyPeer = true) {
    if (!state || state.closed) return;
    state.closed = true;
    this.tunnels.delete(state.tunnelId);
    const count = Math.max(0, (this.peerCounts.get(state.peerId) || 1) - 1);
    if (count) this.peerCounts.set(state.peerId, count); else this.peerCounts.delete(state.peerId);
    if (notifyPeer) this._send(state.peerId, { action: 'close', tunnelId: state.tunnelId, reason });
    if (!state.socket.destroyed) state.socket.destroy();
    this.closedCount += 1;
  }

  health() {
    return { enabled: !this.closed, authorized: this.canAdvertise(), allowedTargets: this.allowedTargets.size,
      activeTunnels: this.tunnels.size, trackedPeers: this.peerCounts.size, opened: this.opened,
      closed: this.closedCount, rejected: this.rejected, bytesIn: this.bytesIn,
      bytesOut: this.bytesOut, lastError: this.lastError };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.network.off('secure-message', this._listener);
    for (const state of Array.from(this.tunnels.values())) this._closeState(state, 'gateway_shutdown', false);
    this.peerCounts.clear();
  }
}

class SecureTunnelClient {
  constructor(network, options = {}) {
    if (!network || typeof network.on !== 'function' || typeof network.sendSecure !== 'function' ||
        !network.identity || !network.directory) throw new TypeError('SecureTunnelClient requires GalaxyNetwork');
    this.network = network;
    this.maxConnections = Number.isInteger(options.maxConnections)
      ? Math.max(1, Math.min(options.maxConnections, MAX_TUNNELS_PER_PEER)) : MAX_TUNNELS_PER_PEER;
    this.listeners = new Set();
    this.tunnels = new Map();
    this.closed = false;
    this.opened = 0;
    this.closedCount = 0;
    this.rejected = 0;
    this._listener = (event) => this._handle(event).catch(() => { this.rejected += 1; });
    network.on('secure-message', this._listener);
  }

  async openLocalTcp(options = {}) {
    if (this.closed || this.network.state !== 'started') throw new Error('Galaxy Network is not started');
    const { gatewayNodeId, targetHost, targetPort } = options;
    const localHost = options.localHost || '127.0.0.1';
    const localPort = Number.isInteger(options.localPort) ? options.localPort : 0;
    const gateway = typeof gatewayNodeId === 'string' ? this.network.directory.get(gatewayNodeId) : null;
    if (typeof gatewayNodeId !== 'string' || !gateway ||
        !gateway.capabilities.includes('secure-tunnel-gateway') ||
        typeof targetHost !== 'string' || net.isIP(targetHost) === 0 ||
        !Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535 ||
        !isLoopback(localHost) || !Number.isInteger(localPort) || localPort < 0 || localPort > 65535) {
      throw new TypeError('invalid secure tunnel endpoint; local listener must bind to loopback');
    }
    const listener = { gatewayNodeId, targetHost, targetPort,
      dataClass: options.dataClass || 'galaxy-internal', server: null };
    const server = net.createServer((socket) => this._accept(listener, socket));
    listener.server = server;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: localHost, port: localPort }, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    this.listeners.add(listener);
    const address = server.address();
    return {
      server, address,
      close: async () => {
        this.listeners.delete(listener);
        for (const state of Array.from(this.tunnels.values())) {
          if (state.listener === listener) this._closeState(state, 'local_listener_closed');
        }
        await new Promise((resolve) => server.close(() => resolve()));
      },
    };
  }

  _accept(listener, socket) {
    if (this.closed || this.tunnels.size >= this.maxConnections) return socket.destroy();
    const tunnelId = randomId();
    const state = {
      tunnelId, listener, gatewayNodeId: listener.gatewayNodeId, socket,
      opened: false, closed: false, expectedInboundSeq: 0, nextOutboundSeq: 0,
      pending: new Map(), queue: [], queueBytes: 0, bytesIn: 0, bytesOut: 0, flushing: false,
    };
    this.tunnels.set(tunnelId, state);
    socket.setTimeout(IDLE_TIMEOUT_MS, () => this._closeState(state, 'idle_timeout'));
    socket.on('data', (chunk) => this._queue(state, chunk));
    socket.on('error', () => this._closeState(state, 'local_socket_error'));
    socket.on('close', () => this._closeState(state, 'local_socket_closed'));
    const timer = setTimeout(() => this._closeState(state, 'open_timeout'), OPEN_TIMEOUT_MS);
    state.openTimer = timer;
    this._send(state.gatewayNodeId, {
      action: 'open', tunnelId, targetHost: listener.targetHost,
      targetPort: listener.targetPort, dataClass: listener.dataClass,
    }).then((sent) => { if (!sent) this._closeState(state, 'transport_send_failed'); });
    this.opened += 1;
  }

  async _send(peerId, frame) {
    try { await this.network.sendSecure(peerId, { protocol: PROTOCOL, ...frame }); return true; }
    catch (_) { this.rejected += 1; return false; }
  }

  async _handle(event) {
    if (this.closed || !event || !event.value || event.value.protocol !== PROTOCOL) return;
    const frame = event.value;
    const state = this.tunnels.get(frame.tunnelId);
    if (!state || state.gatewayNodeId !== event.from) return;
    if (frame.action === 'open-ok') {
      state.opened = true;
      clearTimeout(state.openTimer);
      this._flush(state);
      return;
    }
    if (frame.action === 'open-error') return this._closeState(state, frame.reason || 'gateway_open_denied');
    if (frame.action === 'data') return this._receiveData(state, frame, 'gateway-to-client');
    if (frame.action === 'ack') return this._receiveAck(state, frame, 'client-to-gateway');
    if (frame.action === 'close') return this._closeState(state, frame.reason || 'gateway_closed', false);
    this._closeState(state, 'unknown_gateway_action');
  }

  _queue(state, chunk) {
    if (state.closed) return;
    for (let offset = 0; offset < chunk.length; offset += CHUNK_BYTES) {
      const part = chunk.subarray(offset, Math.min(offset + CHUNK_BYTES, chunk.length));
      state.queue.push(part);
      state.queueBytes += part.length;
    }
    if (state.queueBytes > MAX_QUEUED_BYTES) return this._closeState(state, 'backpressure_queue_limit');
    if (state.pending.size >= MAX_UNACKED) state.socket.pause();
    this._flush(state);
  }

  async _flush(state) {
    if (state.flushing || state.closed || !state.opened) return;
    state.flushing = true;
    try {
      while (!state.closed && state.queue.length && state.pending.size < MAX_UNACKED) {
        const part = state.queue.shift();
        state.queueBytes -= part.length;
        const seq = state.nextOutboundSeq++;
        state.pending.set(seq, Date.now());
        state.bytesOut += part.length;
        if (state.bytesIn + state.bytesOut > MAX_TUNNEL_BYTES) {
          return this._closeState(state, 'tunnel_byte_limit');
        }
        if (!await this._send(state.gatewayNodeId, {
          action: 'data', tunnelId: state.tunnelId, direction: 'client-to-gateway',
          seq, data: part.toString('base64'),
        })) return this._closeState(state, 'transport_send_failed');
      }
      if (!state.closed && state.pending.size >= MAX_UNACKED) state.socket.pause();
    } finally {
      state.flushing = false;
    }
  }

  _receiveData(state, frame, expectedDirection) {
    if (frame.direction !== expectedDirection || !Number.isSafeInteger(frame.seq) ||
        frame.seq !== state.expectedInboundSeq) return this._closeState(state, 'invalid_data_sequence');
    let chunk;
    try { chunk = decodeChunk(frame.data); }
    catch (_) { return this._closeState(state, 'invalid_data_chunk'); }
    state.expectedInboundSeq += 1;
    state.bytesIn += chunk.length;
    if (state.bytesIn + state.bytesOut > MAX_TUNNEL_BYTES) return this._closeState(state, 'tunnel_byte_limit');
    state.socket.write(chunk, (error) => {
      if (error) return this._closeState(state, 'local_write_error');
      this._send(state.gatewayNodeId, {
        action: 'ack', tunnelId: state.tunnelId, direction: 'gateway-to-client', seq: frame.seq,
      });
    });
  }

  _receiveAck(state, frame, expectedDirection) {
    if (frame.direction !== expectedDirection || !Number.isSafeInteger(frame.seq) ||
        !state.pending.delete(frame.seq)) return this._closeState(state, 'invalid_ack');
    if (state.pending.size < MAX_UNACKED) state.socket.resume();
    this._flush(state);
  }

  _closeState(state, reason, notifyPeer = true) {
    if (!state || state.closed) return;
    state.closed = true;
    clearTimeout(state.openTimer);
    this.tunnels.delete(state.tunnelId);
    if (notifyPeer) this._send(state.gatewayNodeId, { action: 'close', tunnelId: state.tunnelId, reason });
    if (!state.socket.destroyed) state.socket.destroy();
    this.closedCount += 1;
  }

  health() {
    return { enabled: !this.closed, listeners: this.listeners.size, activeTunnels: this.tunnels.size,
      opened: this.opened, closed: this.closedCount, rejected: this.rejected };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.network.off('secure-message', this._listener);
    for (const state of Array.from(this.tunnels.values())) this._closeState(state, 'client_shutdown');
    for (const listener of this.listeners) listener.server.close();
    this.listeners.clear();
  }
}

module.exports = { SecureTunnelGateway, SecureTunnelClient, TUNNEL_PROTOCOL: PROTOCOL };
