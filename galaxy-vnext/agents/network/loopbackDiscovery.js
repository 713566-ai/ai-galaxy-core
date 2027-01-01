'use strict';

const { EventEmitter } = require('node:events');
const { GalaxyNetwork } = require('../../network');

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function isLoopbackHost(host) {
  return typeof host === 'string' && LOOPBACK.has(host.toLowerCase());
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

class LoopbackDiscovery extends EventEmitter {
  constructor(options = {}) {
    super();
    if (!options.identity) throw new TypeError('a persistent node identity is required');
    if (!options.registry || typeof options.registry.register !== 'function') {
      throw new TypeError('a persistent node registry is required');
    }
    this.identity = options.identity;
    this.registry = options.registry;
    this.timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(250, Math.min(options.timeoutMs, 15000)) : 4000;
    this.network = options.network || new GalaxyNetwork({
      identity: this.identity,
      host: '127.0.0.1',
      port: Number.isInteger(options.port) ? options.port : 0,
      seedNodes: [],
      capabilities: this.identity.profile.capabilities,
      refreshIntervalMs: options.refreshIntervalMs || 30000,
      handshakeTimeoutMs: options.handshakeTimeoutMs || 3000,
    });
    this.started = false;
    this._onPeerEstablished = ({ nodeId }) => {
      const peer = this.network.directory.get(nodeId);
      if (!peer) return;
      try {
        const record = this.registry.register({
          ...peer,
          id: peer.nodeId,
          authenticated: true,
          firstSeenAt: peer.lastSeenAt,
          lastSeenAt: peer.lastSeenAt,
        });
        this.emit('peer-registered', record);
      } catch (error) {
        this.emit('discovery-error', error);
      }
    };
    this.network.on('secure-peer-established', this._onPeerEstablished);
  }

  async start() {
    if (this.started) return this.health();
    const health = await this.network.start();
    if (health.address.host !== '127.0.0.1') {
      await this.network.stop();
      throw new Error('loopback discovery refuses non-loopback binding');
    }
    this.started = true;
    return this.health();
  }

  async discover(endpoints, options = {}) {
    if (!this.started) throw new Error('loopback discovery must be started before discover()');
    if (!Array.isArray(endpoints) || endpoints.length > 128) {
      throw new TypeError('endpoints must be an array of at most 128 loopback peers');
    }
    const peers = endpoints.map((endpoint) => {
      if (!endpoint || !isLoopbackHost(endpoint.host) ||
          !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) {
        throw new TypeError('discovery accepts only explicit loopback host/port endpoints');
      }
      return { host: endpoint.host, port: endpoint.port };
    });
    this.network.seedNodes = peers;
    await this.network.announceToSeeds();
    const timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(250, Math.min(options.timeoutMs, this.timeoutMs)) : this.timeoutMs;
    const deadline = Date.now() + timeoutMs;
    const discovered = new Map();
    while (Date.now() < deadline) {
      for (const peer of this.network.directory.list()) {
        if (peer.nodeId === this.identity.id || discovered.has(peer.nodeId)) continue;
        try {
          await this.network.connectSecure(peer.nodeId);
          const record = this.registry.register({
            ...peer,
            id: peer.nodeId,
            authenticated: true,
            firstSeenAt: peer.lastSeenAt,
            lastSeenAt: peer.lastSeenAt,
          });
          discovered.set(record.nodeId, record);
          this.emit('peer-registered', record);
        } catch (error) {
          this.emit('discovery-error', error);
        }
      }
      if (discovered.size >= peers.length) break;
      await sleep(20);
    }
    return [...discovered.values()];
  }

  health() {
    return {
      ok: this.started && this.network.state === 'started',
      nodeId: this.identity.id,
      address: { host: this.network.host, port: this.network.port },
      discovered: this.registry.list().length,
      transport: this.network.health(),
    };
  }

  async stop() {
    this.network.off('secure-peer-established', this._onPeerEstablished);
    await this.network.stop();
    this.started = false;
    return this.health();
  }
}

module.exports = { LoopbackDiscovery, isLoopbackHost };
