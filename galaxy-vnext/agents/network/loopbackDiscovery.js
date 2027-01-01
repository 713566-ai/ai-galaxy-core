'use strict';

const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GalaxyNetwork } = require('../../network');
const { NodeIdentity } = require('./nodeIdentity');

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
    this.identityLifecycle = options.identityLifecycle || null;
    this.registry = options.registry;
    this.discoveryDirectory = path.resolve(options.discoveryDirectory ||
      path.join(os.tmpdir(), 'ai-galaxy-loopback-discovery'));
    this.intervalMs = Number.isInteger(options.intervalMs)
      ? Math.max(100, Math.min(options.intervalMs, 30_000)) : 500;
    this.timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(250, Math.min(options.timeoutMs, 15000)) : 4000;
    this.network = options.network || new GalaxyNetwork({
      identity: this.identity,
      identityLifecycle: this.identityLifecycle,
      host: '127.0.0.1',
      port: Number.isInteger(options.port) ? options.port : 0,
      seedNodes: [],
      capabilities: this.identity.profile.capabilities,
      refreshIntervalMs: options.refreshIntervalMs || 30000,
      handshakeTimeoutMs: options.handshakeTimeoutMs || 3000,
    });
    this.started = false;
    this.scanRunning = false;
    this.timer = null;
    this.announcementPath = path.join(this.discoveryDirectory, this.identity.id + '.json');
    this._onPeerEstablished = ({ nodeId }) => this._registerAuthenticatedPeer(nodeId);
    this.network.on('secure-peer-established', this._onPeerEstablished);
  }

  _registerAuthenticatedPeer(nodeId) {
    const peer = this.network.directory.get(nodeId);
    if (!peer) return null;
    try {
      const record = this.registry.register({
        ...peer,
        id: peer.nodeId,
        authenticated: true,
        firstSeenAt: peer.lastSeenAt,
        lastSeenAt: peer.lastSeenAt,
      });
      this.emit('peer-registered', record);
      return record;
    } catch (error) {
      this.emit('discovery-error', error);
      return null;
    }
  }

  _publishEndpoint() {
    const advertisement = this.network.advertisement();
    if (!NodeIdentity.verifyAdvertisement(advertisement)) {
      throw new Error('local loopback advertisement failed identity signature verification');
    }
    const temporary = this.announcementPath + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(advertisement), {
      encoding: 'utf8', mode: 0o600, flag: 'w',
    });
    fs.renameSync(temporary, this.announcementPath);
  }

  _readEndpoints() {
    const endpoints = [];
    for (const name of fs.readdirSync(this.discoveryDirectory)) {
      if (!name.endsWith('.json') || name === path.basename(this.announcementPath)) continue;
      const file = path.join(this.discoveryDirectory, name);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65_536) continue;
        const advertisement = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!NodeIdentity.verifyAdvertisement(advertisement) ||
            name !== advertisement.nodeId + '.json' ||
            !isLoopbackHost(advertisement.host) ||
            !Number.isInteger(advertisement.port) || advertisement.port < 1 ||
            advertisement.port > 65535 || advertisement.nodeId === this.identity.id) continue;
        endpoints.push({ host: '127.0.0.1', port: advertisement.port, nodeId: advertisement.nodeId });
      } catch (_) {}
    }
    return endpoints;
  }

  async _discoverEndpoints(endpoints, timeoutMs) {
    const unique = [...new Map(endpoints.map((item) => [item.host + ':' + item.port, item])).values()];
    this.network.seedNodes = unique.map(({ host, port }) => ({ host, port }));
    await this.network.announceToSeeds();
    const deadline = Date.now() + timeoutMs;
    const discovered = new Map();
    while (Date.now() < deadline) {
      for (const peer of this.network.directory.list()) {
        if (peer.nodeId === this.identity.id || discovered.has(peer.nodeId)) continue;
        try {
          await this.network.connectSecure(peer.nodeId);
          const record = this._registerAuthenticatedPeer(peer.nodeId);
          if (record) discovered.set(record.nodeId, record);
        } catch (error) {
          this.emit('discovery-error', error);
        }
      }
      if (discovered.size >= unique.length) break;
      await sleep(20);
    }
    return [...discovered.values()];
  }

  _identityActive() {
    if (!this.identityLifecycle) return true;
    if (typeof this.identityLifecycle.resolve !== 'function') return false;
    return this.identityLifecycle.resolve(this.identity.id).status === 'active';
  }

  async _scan() {
    if (!this.started || this.scanRunning) return [];
    if (!this._identityActive()) {
      this.emit('discovery-error', new Error('local node identity is not active; discovery is disabled'));
      await this.stop();
      return [];
    }
    this.scanRunning = true;
    try {
      this._publishEndpoint();
      return await this._discoverEndpoints(this._readEndpoints(), Math.min(this.timeoutMs, 1000));
    } finally {
      this.scanRunning = false;
    }
  }

  async start() {
    if (this.started) return this.health();
    if (!this._identityActive()) throw new Error('local node identity is not active; loopback discovery is denied');
    fs.mkdirSync(this.discoveryDirectory, { recursive: true, mode: 0o700 });
    const directoryStat = fs.lstatSync(this.discoveryDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      throw new Error('loopback discovery directory must be a real directory, not a symlink');
    }
    try { fs.chmodSync(this.discoveryDirectory, 0o700); } catch (_) {}
    const health = await this.network.start();
    if (health.address.host !== '127.0.0.1') {
      await this.network.stop();
      throw new Error('loopback discovery refuses non-loopback binding');
    }
    this.started = true;
    this._publishEndpoint();
    await this._scan();
    this.timer = setInterval(() => {
      this._scan().catch((error) => this.emit('discovery-error', error));
    }, this.intervalMs);
    if (this.timer.unref) this.timer.unref();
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
    const timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(250, Math.min(options.timeoutMs, this.timeoutMs)) : this.timeoutMs;
    return this._discoverEndpoints(peers, timeoutMs);
  }

  health() {
    return {
      ok: this.started && this.network.state === 'started',
      nodeId: this.identity.id,
      address: { host: this.network.host, port: this.network.port },
      discovered: this.registry.list().length,
      discoveryDirectory: this.discoveryDirectory,
      transport: this.network.health(),
    };
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.network.off('secure-peer-established', this._onPeerEstablished);
    await this.network.stop();
    this.started = false;
    try { fs.unlinkSync(this.announcementPath); } catch (_) {}
    return this.health();
  }
}

module.exports = { LoopbackDiscovery, isLoopbackHost };
