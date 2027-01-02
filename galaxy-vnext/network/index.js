'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { SecureChannel } = require('./secureChannel');
const { RelayForwarder } = require('./relayForwarder');
const { OnionRouter } = require('./onionRouter');
const { SecureTunnelGateway, SecureTunnelClient } = require('./secureTunnel');
const { StunBindingClient } = require('./stun');
const dgram = require('node:dgram');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { fromLegacyPeerCandidate } = require('../adapters/legacyAdapters');
const { NodeRegistry } = require('../agents/network/nodeRegistry');
const { normalizeProfile } = require('../agents/network/nodeIdentity');

const DEFAULT_TTL_MS = 60_000;
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_PEERS = 2048;
const MAX_CAPABILITIES = 64;
const PATH_CONTROL_PROTOCOL = 'galaxy-net/path-control/1';
const HANDSHAKE_CONTROL_PROTOCOL = 'galaxy-net/handshake-control/1';

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ':' + canonical(value[key])
    ).join(',') + '}';
  }
  return JSON.stringify(value);
}

function publicKeyDer(publicKey) {
  const key = publicKey && publicKey.type === 'public'
    ? publicKey
    : crypto.createPublicKey(publicKey);
  return key.export({ type: 'spki', format: 'der' });
}

class NodeIdentity {
  constructor(privateKey, publicKey, profile = {}) {
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    this.nodeId = crypto.createHash('sha256').update(publicKeyDer(publicKey)).digest('hex');
    this.profile = normalizeProfile(profile);
    Object.freeze(this);
  }

  static loadOrCreate(filePath, options = {}) {
    if (!filePath) {
      const pair = crypto.generateKeyPairSync('ed25519');
      return new NodeIdentity(pair.privateKey, pair.publicKey, options.profile || {});
    }
    const target = path.resolve(filePath);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (fs.existsSync(target)) {
      const stored = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (!stored.privateKeyPem || !stored.publicKeyPem) {
        throw new Error('invalid persisted Galaxy Network identity');
      }
      const privateKey = crypto.createPrivateKey(stored.privateKeyPem);
      const publicKey = crypto.createPublicKey(stored.publicKeyPem);
      const derived = crypto.createPublicKey(privateKey);
      if (!publicKeyDer(derived).equals(publicKeyDer(publicKey))) {
        throw new Error('persisted Galaxy Network keypair mismatch');
      }
      const profile = stored.profile || options.profile || {};
      const identity = new NodeIdentity(privateKey, publicKey, profile);
      if (stored.id && stored.id !== identity.nodeId) {
        throw new Error('persisted Galaxy Network identity ID mismatch');
      }
      if (!stored.id || !stored.profile) {
        const upgraded = JSON.stringify({
          version: 1, algorithm: 'Ed25519', id: identity.nodeId,
          privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
          publicKeyPem: identity.publicKeyPem, profile: identity.profile,
        }, null, 2);
        const upgradePath = target + '.' + process.pid + '.upgrade.tmp';
        const upgradeFd = fs.openSync(upgradePath, 'wx', 0o600);
        try { fs.writeFileSync(upgradeFd, upgraded, 'utf8'); fs.fsyncSync(upgradeFd); }
        finally { fs.closeSync(upgradeFd); }
        try { fs.renameSync(upgradePath, target); }
        catch (error) { try { fs.unlinkSync(upgradePath); } catch (_) {} throw error; }
        try { fs.chmodSync(target, 0o600); } catch (_) {}
      }
      return identity;
    }
    const pair = crypto.generateKeyPairSync('ed25519');
    const document = JSON.stringify({
      version: 1,
      algorithm: 'Ed25519',
      id: crypto.createHash('sha256').update(publicKeyDer(pair.publicKey)).digest('hex'),
      privateKeyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      profile: normalizeProfile(options.profile || {}),
    }, null, 2);
    const temporary = target + '.' + process.pid + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, document, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(temporary, target);
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      if (!fs.existsSync(target)) throw error;
      return NodeIdentity.loadOrCreate(target);
    }
    try { fs.chmodSync(target, 0o600); } catch (_) {}
    return new NodeIdentity(pair.privateKey, pair.publicKey, options.profile || {});
  }

  sign(value) {
    return crypto.sign(null, Buffer.from(canonical(value)), this.privateKey).toString('base64');
  }

  createAdvertisement(options = {}) {
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    const ttlMs = Number.isSafeInteger(options.ttlMs)
      ? Math.max(5_000, Math.min(options.ttlMs, 5 * 60_000))
      : DEFAULT_TTL_MS;
    const capabilities = Array.isArray(options.capabilities)
      ? [...new Set(options.capabilities.filter((x) => typeof x === 'string' && x.length > 0))].slice(0, MAX_CAPABILITIES)
      : this.profile.capabilities.slice();
    const roles = Array.isArray(options.roles)
      ? [...new Set(options.roles.filter((x) => typeof x === 'string' && x.length > 0))].slice(0, MAX_CAPABILITIES)
      : this.profile.roles.slice();
    const baseProfile = options.profile && typeof options.profile === 'object' &&
      !Array.isArray(options.profile) ? options.profile : this.profile;
    const profile = Object.freeze({
      ...baseProfile,
      capabilities: Object.freeze(capabilities.slice()),
      roles: Object.freeze(roles.slice()),
    });
    const payload = {
      protocol: 'galaxy-net/1',
      nodeId: this.nodeId,
      publicKeyPem: this.publicKeyPem,
      host: typeof options.host === 'string' ? options.host : '127.0.0.1',
      port: Number.isInteger(options.port) && options.port >= 0 && options.port <= 65535 ? options.port : 0,
      mappedEndpoint: options.mappedEndpoint && typeof options.mappedEndpoint.host === 'string' &&
        net.isIPv4(options.mappedEndpoint.host) &&
        Number.isInteger(options.mappedEndpoint.port) && options.mappedEndpoint.port >= 1 &&
        options.mappedEndpoint.port <= 65535
        ? { host: options.mappedEndpoint.host, port: options.mappedEndpoint.port } : null,
      capabilities,
      roles,
      profile,
      issuedAt: now,
      expiresAt: now + ttlMs,
      nonce: crypto.randomBytes(16).toString('hex'),
    };
    return Object.freeze({ ...payload, signature: this.sign(payload) });
  }

  static verifyAdvertisement(advertisement, options = {}) {
    if (!advertisement || typeof advertisement !== 'object' || Array.isArray(advertisement)) return false;
    const { signature, ...payload } = advertisement;
    if (payload.protocol !== 'galaxy-net/1' ||
        typeof payload.nodeId !== 'string' ||
        typeof payload.publicKeyPem !== 'string' ||
        typeof signature !== 'string' ||
        typeof payload.host !== 'string' ||
        !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535 ||
        (payload.mappedEndpoint !== undefined && payload.mappedEndpoint !== null &&
          (typeof payload.mappedEndpoint !== 'object' || Array.isArray(payload.mappedEndpoint) ||
           typeof payload.mappedEndpoint.host !== 'string' || !net.isIPv4(payload.mappedEndpoint.host) ||
           !Number.isInteger(payload.mappedEndpoint.port) ||
           payload.mappedEndpoint.port < 1 || payload.mappedEndpoint.port > 65535)) ||
        !Array.isArray(payload.capabilities) || payload.capabilities.length > MAX_CAPABILITIES ||
        (payload.profile !== undefined && (!payload.profile || typeof payload.profile !== 'object' ||
          Array.isArray(payload.profile))) ||
        !Number.isSafeInteger(payload.issuedAt) || !Number.isSafeInteger(payload.expiresAt) ||
        typeof payload.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(payload.nonce)) return false;
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    if (payload.issuedAt > now + MAX_CLOCK_SKEW_MS ||
        payload.expiresAt <= now ||
        payload.expiresAt <= payload.issuedAt ||
        payload.expiresAt - payload.issuedAt > 5 * 60_000) return false;
    try {
      if (payload.profile && payload.profile.onionPublicKeyPem !== undefined) {
        const onionKey = crypto.createPublicKey(payload.profile.onionPublicKeyPem);
        if (onionKey.asymmetricKeyType !== 'x25519') return false;
      }
      const publicKey = crypto.createPublicKey(payload.publicKeyPem);
      const derivedId = crypto.createHash('sha256').update(publicKeyDer(publicKey)).digest('hex');
      if (derivedId !== payload.nodeId) return false;
      return crypto.verify(
        null,
        Buffer.from(canonical(payload)),
        publicKey,
        Buffer.from(signature, 'base64'),
      );
    } catch (_) {
      return false;
    }
  }
}

class PeerDirectory {
  constructor(options = {}) {
    this.maxPeers = Number.isInteger(options.maxPeers)
      ? Math.max(1, Math.min(options.maxPeers, MAX_PEERS))
      : MAX_PEERS;
    this.peers = new Map();
    this.seenNonces = new Map();
  }

  accept(advertisement, options = {}) {
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    if (!NodeIdentity.verifyAdvertisement(advertisement, { now })) {
      return { accepted: false, reason: 'invalid_or_expired_advertisement' };
    }
    this.prune(now);
    const nonceKey = advertisement.nodeId + ':' + advertisement.nonce;
    if (this.seenNonces.has(nonceKey)) return { accepted: false, reason: 'replay' };
    const previousPeer = this.peers.get(advertisement.nodeId) || null;
    if (previousPeer && advertisement.issuedAt < previousPeer.issuedAt) {
      return { accepted: false, reason: 'stale_advertisement' };
    }
    if (!previousPeer && this.peers.size >= this.maxPeers) {
      return { accepted: false, reason: 'directory_full' };
    }
    this.seenNonces.set(nonceKey, advertisement.expiresAt);
    const peer = Object.freeze({
      nodeId: advertisement.nodeId,
      publicKeyPem: advertisement.publicKeyPem,
      host: advertisement.host,
      port: advertisement.port,
      mappedEndpoint: advertisement.mappedEndpoint || null,
      capabilities: Object.freeze(advertisement.capabilities.slice()),
      roles: Object.freeze(Array.isArray(advertisement.roles) ? advertisement.roles.slice(0, MAX_CAPABILITIES) : []),
      profile: advertisement.profile && typeof advertisement.profile === 'object' && !Array.isArray(advertisement.profile)
        ? Object.freeze(JSON.parse(JSON.stringify(advertisement.profile)))
        : Object.freeze({}),
      issuedAt: advertisement.issuedAt,
      expiresAt: advertisement.expiresAt,
      lastSeenAt: now,
    });
    const isNew = !previousPeer;
    this.peers.set(peer.nodeId, peer);
    return { accepted: true, isNew, peer, previousPeer };
  }

  prune(now = Date.now()) {
    for (const [id, peer] of this.peers) {
      if (peer.expiresAt <= now) this.peers.delete(id);
    }
    for (const [nonce, expiresAt] of this.seenNonces) {
      if (expiresAt <= now) this.seenNonces.delete(nonce);
    }
  }

  get(nodeId) {
    this.prune();
    return this.peers.get(nodeId) || null;
  }

  list() {
    this.prune();
    return [...this.peers.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }

  stats() {
    this.prune();
    return { peerCount: this.peers.size, replayEntries: this.seenNonces.size, maxPeers: this.maxPeers };
  }
}

class GalaxyNetwork extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = { ...options };
    this.identity = options.identity || NodeIdentity.loadOrCreate(options.identityPath, {
      profile: options.identityProfile || {},
    });
    this.identityLifecycle = options.identityLifecycle || null;
    this.directory = options.directory || new PeerDirectory(options.directoryOptions);
    this.registry = options.registry || (options.registryPath
      ? new NodeRegistry({ filePath: options.registryPath }) : null);
    this.ownsRegistry = !options.registry && Boolean(options.registryPath);
    this.host = options.host || '127.0.0.1';
    this.publicHost = typeof options.publicHost === 'string' && options.publicHost.trim()
      ? options.publicHost.trim() : this.host;
    this.port = Number.isInteger(options.port) ? options.port : 0;
    this.ingressRateLimitPerMinute = Number.isInteger(options.ingressRateLimitPerMinute)
      ? Math.max(1, Math.min(options.ingressRateLimitPerMinute, 60_000)) : 240;
    this.maxIngressRateSources = Number.isInteger(options.maxIngressRateSources)
      ? Math.max(1, Math.min(options.maxIngressRateSources, 65_536)) : 4096;
    this.ingressRates = new Map();
    this.ingressStats = { accepted: 0, rateLimited: 0, invalidSource: 0 };
    this.seedNodes = Array.isArray(options.seedNodes) ? options.seedNodes.slice() : [];
    this.endpointCandidates = new Map();
    this.endpointCandidateSets = new Map();
    this.advertisementCache = new Map();
    this.discoveryStats = { announcementsSent: 0, announcementsReceived: 0, referralsAccepted: 0,
      endpointUpdates: 0, holePunchAttempts: 0 };
    this.discoveryFanout = Number.isInteger(options.discoveryFanout)
      ? Math.max(1, Math.min(options.discoveryFanout, 64)) : 16;
    this.endpointTtlMs = Number.isInteger(options.endpointTtlMs)
      ? Math.max(10_000, Math.min(options.endpointTtlMs, 10 * 60_000)) : 120_000;
    this.legacyPeerCandidates = new Map();
    this.importLegacyPeers(options.legacyPeers || []);
    this.capabilityProvider = typeof options.capabilityProvider === 'function'
      ? options.capabilityProvider
      : () => options.capabilities ||
        (this.identity.profile && this.identity.profile.capabilities.length
          ? this.identity.profile.capabilities : ['galaxy-node', 'peer-discovery']);
    this.socket = null;
    this.lanDiscoveryEnabled = options.lanDiscovery === true;
    this.lanMulticastAddress = options.lanMulticastAddress || '239.255.42.99';
    this.lanMulticastPort = Number.isInteger(options.lanMulticastPort)
      ? Math.max(1024, Math.min(options.lanMulticastPort, 65535)) : 45872;
    this.lanSocket = null;
    this.lanDiscoveryStats = { packetsSent: 0, packetsReceived: 0, peersAccepted: 0 };
    this.state = 'stopped';
    this.lastError = null;
    this.refreshIntervalMs = Number.isInteger(options.refreshIntervalMs)
      ? Math.max(5_000, Math.min(options.refreshIntervalMs, 5 * 60_000))
      : 30_000;
    this.refreshTimer = null;
    this.secureChannels = new Map();
    this.pendingHandshakes = new Map();
    this.blockedPeers = new Map();
    this.selectedPeerPaths = new Map();
    this.peerPathHealth = new Map();
    this.pendingPathProbes = new Map();
    this.lastPeerRekeyAt = new Map();
    this.pathProbeIntervalMs = Number.isInteger(options.pathProbeIntervalMs)
      ? Math.max(100, Math.min(options.pathProbeIntervalMs, 5 * 60_000)) : 15_000;
    this.pathProbeTimeoutMs = Number.isInteger(options.pathProbeTimeoutMs)
      ? Math.max(50, Math.min(options.pathProbeTimeoutMs, 30_000)) : 5_000;
    this.pathProbeMaxMisses = Number.isInteger(options.pathProbeMaxMisses)
      ? Math.max(1, Math.min(options.pathProbeMaxMisses, 10)) : 3;
    this.pathProbeTimer = null;
    this.relayForwarder = options.relay && options.relay.enabled === true
      ? new RelayForwarder(this, options.relay)
      : null;
    this.onionRouter = options.onion && options.onion.enabled === true
      ? new OnionRouter(this, options.onion)
      : null;
    this.tunnelGateway = options.tunnelGateway && options.tunnelGateway.enabled === true
      ? new SecureTunnelGateway(this, options.tunnelGateway)
      : null;
    this.tunnelClient = options.tunnelClient && options.tunnelClient.enabled === true
      ? new SecureTunnelClient(this, options.tunnelClient)
      : null;
    this.handshakeTimeoutMs = Number.isInteger(options.handshakeTimeoutMs)
      ? Math.max(1000, Math.min(options.handshakeTimeoutMs, 15000)) : 5000;
    this.stunServers = Array.isArray(options.stunServers) ? options.stunServers.slice(0, 8) : [];
    this.stunRefreshIntervalMs = Number.isInteger(options.stunRefreshIntervalMs)
      ? Math.max(60_000, Math.min(options.stunRefreshIntervalMs, 30 * 60_000)) : 5 * 60_000;
    this.stunClient = null;
    this.stunRefreshTimer = null;
  }

  importLegacyPeers(records) {
    if (!Array.isArray(records)) return { imported: 0, rejected: 1 };
    let imported = 0;
    let rejected = 0;
    for (const raw of records.slice(0, 512)) {
      const candidate = fromLegacyPeerCandidate(raw);
      if (!candidate) { rejected += 1; continue; }
      const key = candidate.host + ':' + candidate.port;
      if (!this.legacyPeerCandidates.has(key)) {
        this.legacyPeerCandidates.set(key, candidate);
        if (!this.seedNodes.some((seed) => seed && seed.host === candidate.host && seed.port === candidate.port)) {
          this.seedNodes.push({ host: candidate.host, port: candidate.port });
        }
        imported += 1;
      }
    }
    return { imported, rejected };
  }

  _identityActive() {
    if (!this.identityLifecycle) return true;
    return typeof this.identityLifecycle.resolve === 'function' &&
      this.identityLifecycle.resolve(this.identity.nodeId).status === 'active';
  }

  advertisement() {
    if (!this._identityActive()) throw new Error('local node identity is not active; advertisement denied');
    const capabilities = this.capabilityProvider();
    const advertisedCapabilities = Array.isArray(capabilities) ? capabilities.slice() : [];
    const relayAuthorized = Boolean(this.relayForwarder && this.relayForwarder.canAdvertise());
    const onionEnabled = Boolean(this.onionRouter && !this.onionRouter.closed);
    const onionRelayAuthorized = Boolean(onionEnabled && this.onionRouter.canRelay());
    const tunnelGatewayAuthorized = Boolean(this.tunnelGateway && this.tunnelGateway.canAdvertise());
    const tunnelClientEnabled = Boolean(this.tunnelClient && !this.tunnelClient.closed);
    const filteredCapabilities = advertisedCapabilities.filter((capability) =>
      (capability !== 'relay-forwarding' || relayAuthorized) &&
      (capability !== 'onion-routing' || onionRelayAuthorized) &&
      (capability !== 'secure-tunnel-gateway' || tunnelGatewayAuthorized) &&
      (capability !== 'secure-tunnel-client' || tunnelClientEnabled)
    );
    if (relayAuthorized && !filteredCapabilities.includes('relay-forwarding')) {
      filteredCapabilities.push('relay-forwarding');
    }
    if (onionEnabled && !filteredCapabilities.includes('onion-endpoint')) {
      filteredCapabilities.push('onion-endpoint');
    }
    if (onionRelayAuthorized && !filteredCapabilities.includes('onion-routing')) {
      filteredCapabilities.push('onion-routing');
    }
    if (tunnelGatewayAuthorized && !filteredCapabilities.includes('secure-tunnel-gateway')) {
      filteredCapabilities.push('secure-tunnel-gateway');
    }
    if (tunnelClientEnabled && !filteredCapabilities.includes('secure-tunnel-client')) {
      filteredCapabilities.push('secure-tunnel-client');
    }
    const profile = onionEnabled
      ? { ...this.identity.profile, onionPublicKeyPem: this.onionRouter.publicKeyPem }
      : this.identity.profile;
    const identityRoles = this.identity.profile && Array.isArray(this.identity.profile.roles)
      ? this.identity.profile.roles : [];
    const advertisedRoles = identityRoles.filter((role) =>
      role !== 'mesh-relay' || relayAuthorized
    );
    return this.identity.createAdvertisement({
      host: this.publicHost,
      port: this.port,
      mappedEndpoint: this.stunClient && this.stunClient.health().mappedEndpoint
        ? { host: this.stunClient.health().mappedEndpoint.mappedAddress,
          port: this.stunClient.health().mappedEndpoint.mappedPort }
        : null,
      capabilities: filteredCapabilities,
      roles: advertisedRoles,
      profile,
    });
  }

  async start() {
    if (!this._identityActive()) throw new Error('local node identity is not active; Galaxy Network start denied');
    if (this.state === 'started') return this.health();
    if (this.state !== 'stopped') throw new Error('Galaxy Network is not in a startable state');
    const socket = dgram.createSocket('udp4');
    this.socket = socket;
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => { socket.off('listening', onListening); reject(error); };
        const onListening = () => { socket.off('error', onError); resolve(); };
        socket.once('error', onError);
        socket.once('listening', onListening);
        socket.bind(this.port, this.host);
      });
      this.port = socket.address().port;
      this.stunClient = new StunBindingClient(socket, { servers: this.stunServers });
      socket.on('message', (message, remote) => this._onMessage(message, remote));
      socket.on('error', (error) => {
        this.lastError = { code: 'galaxy_net.socket_error', message: error.message };
      });
      this.state = 'started';
      if (this.lanDiscoveryEnabled) await this._startLanDiscovery();
      await this.announceToSeeds();
      if (this.stunServers.length) {
        this.stunClient.discoverFirst().then((result) => {
          if (result) return this.announceToSeeds();
          return null;
        }).catch((error) => {
          this.lastError = { code: 'galaxy_net.stun_discovery_failed', message: error.message };
        });
        this.stunRefreshTimer = setInterval(() => {
          this.stunClient.discoverFirst().then((result) => {
            if (result) return this.announceToSeeds();
            return null;
          }).catch((error) => {
            this.lastError = { code: 'galaxy_net.stun_discovery_failed', message: error.message };
          });
        }, this.stunRefreshIntervalMs);
        if (typeof this.stunRefreshTimer.unref === 'function') this.stunRefreshTimer.unref();
      }
      this.refreshTimer = setInterval(() => {
        if (!this._identityActive()) {
          this.lastError = { code: 'galaxy_net.identity_inactive' };
          this.stop().catch(() => {});
          return;
        }
        this.directory.prune();
        if (this.lanDiscoveryEnabled) this._announceLan().catch((error) => {
          this.lastError = { code: 'galaxy_net.lan_announce_failed', message: error.message };
        });
        this.announceToSeeds().catch((error) => {
          this.lastError = { code: 'galaxy_net.announce_failed', message: error.message };
        });
      }, this.refreshIntervalMs);
      if (typeof this.refreshTimer.unref === 'function') this.refreshTimer.unref();
      this.pathProbeTimer = setInterval(() => {
        this._probeSecurePeers().catch((error) => {
          this.lastError = { code: 'galaxy_net.path_probe_failed', message: error.message };
        });
      }, this.pathProbeIntervalMs);
      if (typeof this.pathProbeTimer.unref === 'function') this.pathProbeTimer.unref();
      return this.health();
    } catch (error) {
      this.lastError = { code: 'galaxy_net.start_failed', message: error.message };
      socket.close();
      this.socket = null;
      this.state = 'stopped';
      throw error;
    }
  }

  async _startLanDiscovery() {
    if (this.lanSocket) return;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.lanSocket = socket;
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => { socket.off('listening', onListening); reject(error); };
        const onListening = () => { socket.off('error', onError); resolve(); };
        socket.once('error', onError);
        socket.once('listening', onListening);
        socket.bind(this.lanMulticastPort, '0.0.0.0');
      });
      socket.addMembership(this.lanMulticastAddress);
      socket.setMulticastTTL(1);
      socket.setMulticastLoopback(true);
      socket.on('message', (message, remote) => {
        if (!this._identityActive() || message.length > 65507) return;
        let packet;
        try { packet = JSON.parse(message.toString('utf8')); } catch (_) { return; }
        if (!packet || packet.type !== 'LAN_ANNOUNCE' ||
            !NodeIdentity.verifyAdvertisement(packet.advertisement)) return;
        const advertisement = packet.advertisement;
        if (advertisement.nodeId === this.identity.nodeId) return;
        this.lanDiscoveryStats.packetsReceived += 1;
        const accepted = this.directory.accept(advertisement);
        if (!accepted.accepted) return;
        this.advertisementCache.set(accepted.peer.nodeId, advertisement);
        this._updateSignedMappedEndpoint(accepted.peer.nodeId, advertisement, accepted.previousPeer);
        // The signed advertisement authenticates identity and transport port;
        // the datagram source supplies the local-interface address.
        this._addEndpointCandidate(accepted.peer.nodeId, remote.address, advertisement.port,
          'lan-multicast', Math.min(advertisement.expiresAt, Date.now() + this.endpointTtlMs));
        this.lanDiscoveryStats.peersAccepted += 1;
        this.connectSecure(accepted.peer.nodeId).catch((error) => {
          this.lastError = { code: 'galaxy_net.lan_handshake_failed', message: error.message };
        });
      });
      await this._announceLan();
    } catch (error) {
      try { socket.close(); } catch (_) {}
      this.lanSocket = null;
      throw error;
    }
  }

  async _announceLan() {
    if (!this.lanSocket || !this._identityActive()) return { sent: false };
    const packet = Buffer.from(JSON.stringify({
      type: 'LAN_ANNOUNCE',
      advertisement: this.advertisement(),
    }));
    if (packet.length > 65507) throw new Error('LAN discovery datagram exceeds UDP limit');
    await new Promise((resolve, reject) => {
      this.lanSocket.send(packet, this.lanMulticastPort, this.lanMulticastAddress,
        (error) => error ? reject(error) : resolve());
    });
    this.lanDiscoveryStats.packetsSent += 1;
    return { sent: true };
  }

  _allowIngress(remote, now = Date.now()) {
    const address = remote && typeof remote.address === 'string'
      ? remote.address.replace(/^::ffff:/, '') : '';
    if (!address || address.length > 64) {
      this.ingressStats.invalidSource += 1;
      return false;
    }
    let bucket = this.ingressRates.get(address);
    if (!bucket || now < bucket.startedAt || now - bucket.startedAt >= 60_000) {
      if (!bucket) {
        if (this.ingressRates.size >= this.maxIngressRateSources) {
          for (const [source, entry] of this.ingressRates) {
            if (now < entry.startedAt || now - entry.startedAt >= 60_000) this.ingressRates.delete(source);
          }
          if (this.ingressRates.size >= this.maxIngressRateSources) {
            this.ingressRates.delete(this.ingressRates.keys().next().value);
          }
        }
      }
      bucket = { startedAt: now, count: 0 };
      this.ingressRates.set(address, bucket);
    }
    if (bucket.count >= this.ingressRateLimitPerMinute) {
      this.ingressStats.rateLimited += 1;
      return false;
    }
    bucket.count += 1;
    this.ingressStats.accepted += 1;
    return true;
  }

  async _onMessage(message, remote) {
    if (!this._identityActive()) {
      this.lastError = { code: 'galaxy_net.identity_inactive' };
      this.stop().catch(() => {});
      return;
    }
    if (!Buffer.isBuffer(message) || message.length > 65507) return;
    if (!this._allowIngress(remote)) return;
    if (this.stunClient && this.stunClient.handleDatagram(message, remote)) return;
    let envelope;
    try { envelope = JSON.parse(message.toString('utf8')); } catch (_) { return; }
    if (!envelope || typeof envelope !== 'object') return;
    if (envelope.type === 'SECURE_HELLO') {
      this._handleSecureHello(envelope.hello, remote);
      return;
    }
    if (envelope.type === 'SECURE_HELLO_ACK') {
      this._handleSecureHelloAck(envelope.ack, remote);
      return;
    }
    if (envelope.type === 'SECURE_MESSAGE') {
      this._handleSecureMessage(envelope.message, remote);
      return;
    }
    if (envelope.type !== 'ANNOUNCE' || !envelope.advertisement) return;
    const result = this.directory.accept(envelope.advertisement);
    if (!result.accepted || !this.socket) return;
    this.discoveryStats.announcementsReceived += 1;
    this.advertisementCache.set(result.peer.nodeId, envelope.advertisement);
    this._updateSignedMappedEndpoint(result.peer.nodeId, envelope.advertisement, result.previousPeer);
    const endpointChanged = this._rememberEndpoint(result.peer.nodeId, remote, 'observed');
    if (endpointChanged) this.discoveryStats.endpointUpdates += 1;
    if (Array.isArray(envelope.knownPeers)) {
      this._acceptPeerReferrals(envelope.knownPeers, envelope.advertisement);
    }
    if (envelope.response !== true) {
      const response = Buffer.from(JSON.stringify({
        type: 'ANNOUNCE', response: true, advertisement: this.advertisement(),
        knownPeers: this._buildPeerReferrals(),
      }));
      this.socket.send(response, remote.port, remote.address, () => {});
    }
    // A newly learned peer is gossiped to existing peers, bounded by fanout.
    if (result.isNew) this._broadcastPeerSnapshot(result.peer.nodeId).catch(() => {});
    this.connectSecure(result.peer.nodeId).catch((error) => {
      this.lastError = { code: 'galaxy_net.discovery_handshake_failed', message: error.message };
    });
  }

  _buildPeerReferrals() {
    const referrals = [];
    for (const peer of this.directory.list()) {
      if (peer.nodeId === this.identity.nodeId) continue;
      const advertisement = this.advertisementCache.get(peer.nodeId);
      const endpoint = this._peerEndpoints(peer)[0];
      if (!advertisement || !endpoint) continue;
      const payload = {
        protocol: 'galaxy-net/referral/1',
        issuerNodeId: this.identity.nodeId,
        nodeId: peer.nodeId,
        host: endpoint.host,
        port: endpoint.port,
        expiresAt: Math.min(peer.expiresAt, Date.now() + this.endpointTtlMs),
      };
      referrals.push({ advertisement, ...payload, signature: this.identity.sign(payload) });
      if (referrals.length >= this.discoveryFanout) break;
    }
    return referrals;
  }

  _acceptPeerReferrals(referrals, issuerAdvertisement) {
    if (!Array.isArray(referrals) || referrals.length > this.discoveryFanout ||
        !issuerAdvertisement || !NodeIdentity.verifyAdvertisement(issuerAdvertisement)) return 0;
    let accepted = 0;
    for (const referral of referrals) {
      if (!referral || referral.protocol !== 'galaxy-net/referral/1' ||
          referral.issuerNodeId !== issuerAdvertisement.nodeId ||
          typeof referral.nodeId !== 'string' || typeof referral.host !== 'string' ||
          !Number.isInteger(referral.port) || referral.port < 1 || referral.port > 65535 ||
          !Number.isSafeInteger(referral.expiresAt) || referral.expiresAt <= Date.now() ||
          !NodeIdentity.verifyAdvertisement(referral.advertisement) ||
          referral.advertisement.nodeId !== referral.nodeId ||
          referral.nodeId === this.identity.nodeId ||
          typeof referral.signature !== 'string') continue;
      const { signature, advertisement, ...payload } = referral;
      try {
        const issuerKey = crypto.createPublicKey(issuerAdvertisement.publicKeyPem);
        if (!crypto.verify(null, Buffer.from(canonical(payload)), issuerKey,
          Buffer.from(signature, 'base64'))) continue;
      } catch (_) { continue; }
      const result = this.directory.accept(advertisement);
      if (!result.accepted) continue;
      this.advertisementCache.set(result.peer.nodeId, advertisement);
      this._updateSignedMappedEndpoint(result.peer.nodeId, advertisement, result.previousPeer);
      this._addEndpointCandidate(result.peer.nodeId, referral.host, referral.port,
        'signed-peer-referral', referral.expiresAt);
      accepted += 1;
      this.discoveryStats.referralsAccepted += 1;
      this.connectSecure(result.peer.nodeId).catch((error) => {
        this.lastError = { code: 'galaxy_net.referral_handshake_failed', message: error.message };
      });
    }
    return accepted;
  }

  async _broadcastPeerSnapshot(excludeNodeId) {
    if (!this.socket) return;
    const knownPeers = this._buildPeerReferrals();
    if (!knownPeers.length) return;
    const packet = { type: 'ANNOUNCE', response: true,
      advertisement: this.advertisement(), knownPeers };
    const targets = this.directory.list().filter((peer) => peer.nodeId !== excludeNodeId)
      .slice(0, this.discoveryFanout);
    for (const peer of targets) {
      const endpoint = this._peerEndpoints(peer)[0];
      if (!endpoint) continue;
      try { await this._sendDatagram(packet, endpoint.host, endpoint.port); } catch (_) {}
    }
  }

  _addEndpointCandidate(nodeId, host, port, source, expiresAt = Date.now() + this.endpointTtlMs) {
    if (typeof nodeId !== 'string' || !nodeId ||
        typeof host !== 'string' || !host.trim() ||
        !Number.isInteger(port) || port < 1 || port > 65535 ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return false;
    const candidates = this.endpointCandidateSets.get(nodeId) || [];
    const key = host + ':' + port;
    const now = Date.now();
    const priority = (item) => item.source === 'authenticated-handshake-source' ||
      item.source === 'authenticated-message-source' ? 0
      : item.source === 'signed-stun-advertisement' ? 1
      : item.source === 'signed-peer-referral' ? 2
      : item.source === 'lan-multicast' ? 3
      : item.source === 'observed' ? 4 : 5;
    const existing = candidates.find((candidate) =>
      candidate.host + ':' + candidate.port === key && candidate.expiresAt > now);
    const selectedSource = existing && priority(existing) <= priority({ source })
      ? existing.source : source;
    const selectedExpiry = existing ? Math.max(existing.expiresAt, expiresAt) : expiresAt;
    const changed = !existing || existing.source !== selectedSource || existing.expiresAt !== selectedExpiry;
    const candidate = { host, port, source: selectedSource,
      observedAt: existing ? Math.max(existing.observedAt, now) : now, expiresAt: selectedExpiry };
    const next = candidates.filter((item) => item.host + ':' + item.port !== key && item.expiresAt > now);
    next.push(candidate);
    next.sort((a, b) => priority(a) - priority(b) || b.observedAt - a.observedAt);
    if (next.length > 8) next.length = 8;
    this.endpointCandidateSets.set(nodeId, next);
    this.endpointCandidates.set(nodeId, next[0]);
    return changed;
  }

  _rememberEndpoint(nodeId, remote, source) {
    if (!remote || typeof remote.address !== 'string' ||
        !Number.isInteger(remote.port) || remote.port < 1 || remote.port > 65535) return false;
    const changed = this._addEndpointCandidate(nodeId, remote.address, remote.port, source);
    if (source === 'authenticated-handshake-source' || source === 'authenticated-message-source') {
      this.selectedPeerPaths.set(nodeId, { host: remote.address, port: remote.port, source, selectedAt: Date.now() });
    }
    return changed;
  }

  _removeEndpointCandidateSource(nodeId, source) {
    const candidates = this.endpointCandidateSets.get(nodeId) || [];
    const next = candidates.filter((candidate) => candidate.source !== source);
    if (next.length === candidates.length) return false;
    if (next.length) {
      this.endpointCandidateSets.set(nodeId, next);
      this.endpointCandidates.set(nodeId, next[0]);
    } else {
      this.endpointCandidateSets.delete(nodeId);
      this.endpointCandidates.delete(nodeId);
    }
    return true;
  }

  _updateSignedMappedEndpoint(nodeId, advertisement, previousPeer) {
    const previous = previousPeer && previousPeer.mappedEndpoint;
    const next = advertisement && advertisement.mappedEndpoint;
    const changed = previous && (!next || previous.host !== next.host || previous.port !== next.port);
    if (changed) this._removeEndpointCandidateSource(nodeId, 'signed-stun-advertisement');
    if (next) {
      this._addEndpointCandidate(nodeId, next.host, next.port, 'signed-stun-advertisement',
        Math.min(advertisement.expiresAt, Date.now() + this.endpointTtlMs));
    }
  }

  _peerEndpoints(peer) {
    const endpoints = (this.endpointCandidateSets.get(peer.nodeId) || [])
      .filter((item) => item.expiresAt > Date.now()).slice();
    const primary = this.endpointCandidates.get(peer.nodeId);
    if (primary && primary.expiresAt > Date.now() &&
        !endpoints.some((item) => item.host === primary.host && item.port === primary.port)) {
      endpoints.push(primary);
    }
    if (peer.host && peer.port > 0 &&
        !endpoints.some((item) => item.host === peer.host && item.port === peer.port)) {
      endpoints.push({ host: peer.host, port: peer.port, source: 'signed-advertisement' });
    }
    const selected = this.selectedPeerPaths.get(peer.nodeId);
    if (selected) {
      const index = endpoints.findIndex((item) => item.host === selected.host && item.port === selected.port);
      if (index > 0) endpoints.unshift(endpoints.splice(index, 1)[0]);
    }
    return endpoints.slice(0, 8);
  }

  _sendDatagram(payload, host, port) {
    if (!this._identityActive()) return Promise.reject(new Error('local node identity is not active'));
    if (!this.socket) return Promise.reject(new Error('Galaxy Network is not started'));
    const packet = Buffer.from(JSON.stringify(payload));
    if (packet.length > 65507) return Promise.reject(new Error('Galaxy Network datagram exceeds UDP limit'));
    return new Promise((resolve, reject) => {
      this.socket.send(packet, port, host, (error) => error ? reject(error) : resolve());
    });
  }

  _peerForRemote(nodeId, remote) {
    const peer = this.directory.get(nodeId);
    if (!peer) return null;
    // The authenticated advertisement supplies the destination. The observed
    // source endpoint is retained for diagnostics, not treated as identity.
    return peer;
  }

  _completeSecureHandshake(peer, channel, remote) {
    if (!peer || !channel || channel.state !== 'established' || !channel.localHelloAcknowledged) return false;
    const pending = this.pendingHandshakes.get(peer.nodeId);
    if (pending) {
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearInterval(pending.retryTimer);
      this.pendingHandshakes.delete(peer.nodeId);
      pending.resolve(channel);
    }
    this.selectedPeerPaths.set(peer.nodeId, {
      host: remote.address, port: remote.port, source: 'authenticated-handshake-source', selectedAt: Date.now(),
    });
    this.peerPathHealth.set(peer.nodeId, {
      status: 'healthy', missedProbes: 0, lastAuthenticatedAt: Date.now(),
      selectedEndpoint: { host: remote.address, port: remote.port },
    });
    if (this.registry) {
      try {
        this.registry.register({
          ...peer, id: peer.nodeId, authenticated: true,
          firstSeenAt: peer.lastSeenAt, lastSeenAt: Date.now(),
        });
      } catch (error) {
        this.lastError = { code: 'galaxy_net.registry_admission_failed', message: error.message };
      }
    }
    if (!channel.establishedNotified) {
      channel.establishedNotified = true;
      this.emit('secure-peer-established', { nodeId: peer.nodeId, sessionId: channel.health().sessionId });
    }
    return true;
  }

  _handleSecureHelloAck(ack, remote) {
    if (!ack || typeof ack.nodeId !== 'string' || this.blockedPeers.has(ack.nodeId)) return;
    const peer = this.directory.get(ack.nodeId);
    const channel = this.secureChannels.get(ack.nodeId);
    if (!peer || !channel) return;
    const wasAcknowledged = channel.localHelloAcknowledged;
    const result = channel.acceptHelloAck(ack);
    if (!result.accepted) {
      this.lastError = { code: 'galaxy_net.handshake_ack_rejected', reason: result.reason };
      return;
    }
    this._rememberEndpoint(peer.nodeId, remote, 'authenticated-handshake-source');
    this._completeSecureHandshake(peer, channel, remote);
    // A signed ACK can reach one side while the reverse UDP ACK is lost.
    // Confirm the completed transcript with an authenticated encrypted frame;
    // receipt proves to the peer that its local hello was also acknowledged.
    if (!wasAcknowledged) {
      try {
        const confirmation = channel.encrypt({
          protocol: HANDSHAKE_CONTROL_PROTOCOL,
          type: 'confirmed',
          sessionId: channel.health().sessionId,
        });
        this._sendDatagram({ type: 'SECURE_MESSAGE', message: confirmation }, remote.address, remote.port)
          .catch((error) => {
            this.lastError = { code: 'galaxy_net.handshake_confirmation_failed', message: error.message };
          });
      } catch (error) {
        this.lastError = { code: 'galaxy_net.handshake_confirmation_failed', message: error.message };
      }
    }
  }

  _handleSecureHello(hello, remote) {
    if (!hello || typeof hello.nodeId !== 'string' || this.blockedPeers.has(hello.nodeId)) return;
    const peer = this._peerForRemote(hello.nodeId, remote);
    if (!peer) return;
    let channel = this.secureChannels.get(peer.nodeId);
    if (channel && channel.state === 'established' && channel.remoteHello &&
        channel.remoteHello.nonce !== hello.nonce) {
      const previousIssuedAt = channel.remoteHello.issuedAt;
      const lastRekeyAt = this.lastPeerRekeyAt.get(peer.nodeId) || 0;
      if (!Number.isSafeInteger(hello.issuedAt) || hello.issuedAt < previousIssuedAt ||
          Date.now() - lastRekeyAt < 1000) {
        this.lastError = { code: 'galaxy_net.rekey_rejected', reason: 'stale_or_rate_limited_peer_hello' };
        return;
      }
      channel = new SecureChannel(this.identity, peer);
      this.secureChannels.set(peer.nodeId, channel);
      this.lastPeerRekeyAt.set(peer.nodeId, Date.now());
    }
    if (!channel) {
      channel = new SecureChannel(this.identity, peer);
      this.secureChannels.set(peer.nodeId, channel);
    }
    const result = channel.acceptHello(hello);
    if (!result.accepted) {
      this.lastError = { code: 'galaxy_net.handshake_rejected', reason: result.reason };
      return;
    }
    this._rememberEndpoint(peer.nodeId, remote, 'authenticated-handshake-source');
    // Retry our hello until the peer explicitly acknowledges it. This recovers
    // a lost response without creating an unbounded hello-response ping-pong.
    if (!channel.localHelloAcknowledged) {
      this._sendDatagram({ type: 'SECURE_HELLO', hello: result.response }, remote.address, remote.port)
        .catch((error) => {
          this.lastError = { code: 'galaxy_net.handshake_response_failed', message: error.message };
        });
    }
    try {
      const ack = channel.createHelloAck();
      this._sendDatagram({ type: 'SECURE_HELLO_ACK', ack }, remote.address, remote.port)
        .catch((error) => {
          this.lastError = { code: 'galaxy_net.handshake_ack_send_failed', message: error.message };
        });
    } catch (error) {
      this.lastError = { code: 'galaxy_net.handshake_ack_create_failed', message: error.message };
    }
    this._completeSecureHandshake(peer, channel, remote);
  }

  _handleSecureMessage(message, remote) {
    if (!message || typeof message.sender !== 'string' || this.blockedPeers.has(message.sender)) return;
    const peer = this.directory.get(message.sender);
    const channel = this.secureChannels.get(message.sender);
    if (!peer || !channel) return;
    const result = channel.decrypt(message);
    if (!result.accepted) {
      this.lastError = { code: 'galaxy_net.secure_message_rejected', reason: result.reason };
      return;
    }
    this._rememberEndpoint(peer.nodeId, remote, 'authenticated-message-source');
    // An authenticated encrypted message also proves that the peer received
    // our local hello, even if its standalone signed ACK was lost.
    channel.localHelloAcknowledged = true;
    this._completeSecureHandshake(peer, channel, remote);
    const pathState = this.peerPathHealth.get(peer.nodeId) || { status: 'healthy', missedProbes: 0 };
    pathState.status = 'healthy';
    pathState.missedProbes = 0;
    pathState.lastAuthenticatedAt = Date.now();
    pathState.selectedEndpoint = { host: remote.address, port: remote.port };
    this.peerPathHealth.set(peer.nodeId, pathState);
    if (result.value && result.value.protocol === HANDSHAKE_CONTROL_PROTOCOL) {
      if (result.value.type === 'confirmed' && result.value.sessionId === channel.health().sessionId) {
        return;
      }
      this.lastError = { code: 'galaxy_net.handshake_confirmation_rejected' };
      return;
    }
    if (result.value && result.value.protocol === PATH_CONTROL_PROTOCOL) {
      if (result.value.type === 'ping' && typeof result.value.nonce === 'string' &&
          /^[a-f0-9]{32}$/.test(result.value.nonce)) {
        this.sendSecure(peer.nodeId, {
          protocol: PATH_CONTROL_PROTOCOL, type: 'pong',
          nonce: result.value.nonce, echoedAt: result.value.sentAt,
        }).catch((error) => {
          this.lastError = { code: 'galaxy_net.path_pong_failed', message: error.message };
        });
      } else if (result.value.type === 'pong' && typeof result.value.nonce === 'string') {
        const pending = this.pendingPathProbes.get(peer.nodeId);
        if (pending && pending.nonce === result.value.nonce) {
          clearTimeout(pending.timer);
          this.pendingPathProbes.delete(peer.nodeId);
          pathState.lastPongAt = Date.now();
          pathState.lastRttMs = Math.max(0, Date.now() - pending.sentAt);
          pathState.missedProbes = 0;
          pathState.status = 'healthy';
          this.emit('peer-path-healthy', { nodeId: peer.nodeId, rttMs: pathState.lastRttMs });
        }
      }
      return;
    }
    this.emit('secure-message', {
      from: peer.nodeId,
      value: result.value,
      sequence: result.sequence,
      remote: { address: remote.address, port: remote.port },
    });
  }

  async _probeSecurePeers() {
    if (this.state !== 'started') return;
    for (const peer of this.directory.list()) {
      if (this.blockedPeers.has(peer.nodeId)) continue;
      const channel = this.secureChannels.get(peer.nodeId);
      if (!channel || channel.state !== 'established' || !channel.localHelloAcknowledged) {
        if (!this.pendingHandshakes.has(peer.nodeId) && this._peerEndpoints(peer).length) {
          this.connectSecure(peer.nodeId).catch(() => {});
        }
        continue;
      }
      if (this.pendingPathProbes.has(peer.nodeId)) continue;
      const nonce = crypto.randomBytes(16).toString('hex');
      const sentAt = Date.now();
      const timer = setTimeout(() => {
        this.pendingPathProbes.delete(peer.nodeId);
        const state = this.peerPathHealth.get(peer.nodeId) || { missedProbes: 0 };
        state.missedProbes = (state.missedProbes || 0) + 1;
        state.lastProbeTimeoutAt = Date.now();
        if (state.missedProbes >= this.pathProbeMaxMisses) {
          state.status = 'suspect';
          this.secureChannels.delete(peer.nodeId);
          this.selectedPeerPaths.delete(peer.nodeId);
          this.emit('peer-path-suspect', { nodeId: peer.nodeId, missedProbes: state.missedProbes });
          if (!this.pendingHandshakes.has(peer.nodeId)) this.connectSecure(peer.nodeId).catch(() => {});
        } else {
          state.status = 'degraded';
        }
        this.peerPathHealth.set(peer.nodeId, state);
      }, this.pathProbeTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pendingPathProbes.set(peer.nodeId, { nonce, sentAt, timer });
      this.sendSecure(peer.nodeId, {
        protocol: PATH_CONTROL_PROTOCOL, type: 'ping', nonce, sentAt,
      }).catch((error) => {
        const pending = this.pendingPathProbes.get(peer.nodeId);
        if (pending && pending.nonce === nonce) {
          clearTimeout(pending.timer);
          this.pendingPathProbes.delete(peer.nodeId);
          const state = this.peerPathHealth.get(peer.nodeId) || { missedProbes: 0 };
          state.missedProbes = (state.missedProbes || 0) + 1;
          state.status = state.missedProbes >= this.pathProbeMaxMisses ? 'suspect' : 'degraded';
          this.peerPathHealth.set(peer.nodeId, state);
        }
        this.lastError = { code: 'galaxy_net.path_probe_send_failed', message: error.message };
      });
    }
  }

  async connectSecure(peerNodeId) {
    if (this.blockedPeers.has(peerNodeId)) {
      throw Object.assign(new Error('peer is blocked by a verified owner revocation'), { code: 'galaxy_net.peer_revoked' });
    }
    if (this.state !== 'started' || !this.socket) throw new Error('Galaxy Network is not started');
    const peer = this.directory.get(peerNodeId);
    if (!peer) throw new Error('peer is not present in the signed peer directory');
    let channel = this.secureChannels.get(peerNodeId);
    if (channel && channel.state === 'established' && channel.localHelloAcknowledged) return channel.health();
    if (this.pendingHandshakes.has(peerNodeId)) {
      return this.pendingHandshakes.get(peerNodeId).promise.then((ready) => ready.health());
    }
    if (!channel) {
      channel = new SecureChannel(this.identity, peer);
      this.secureChannels.set(peerNodeId, channel);
    }
    const hello = channel.createHello();
    let resolvePending;
    let rejectPending;
    const promise = new Promise((resolve, reject) => {
      resolvePending = resolve;
      rejectPending = reject;
    });
    const pending = { promise, resolve: resolvePending, reject: rejectPending, timer: null, retryTimer: null };
    const finishFailure = (error) => {
      if (this.pendingHandshakes.get(peerNodeId) !== pending) return;
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearInterval(pending.retryTimer);
      this.pendingHandshakes.delete(peerNodeId);
      rejectPending(error);
    };
    pending.timer = setTimeout(() => {
      finishFailure(new Error('secure peer handshake timed out after UDP retries'));
    }, this.handshakeTimeoutMs);
    if (typeof pending.timer.unref === 'function') pending.timer.unref();
    this.pendingHandshakes.set(peerNodeId, pending);
    const sendHello = async () => {
      if (this.pendingHandshakes.get(peerNodeId) !== pending || !this.socket) return;
      const endpoints = this._peerEndpoints(peer);
      if (!endpoints.length) return;
      this.discoveryStats.holePunchAttempts += endpoints.length;
      const results = await Promise.allSettled(endpoints.map((endpoint) =>
        this._sendDatagram({ type: 'SECURE_HELLO', hello }, endpoint.host, endpoint.port)
      ));
      if (results.every((result) => result.status === 'rejected')) {
        this.lastError = { code: 'galaxy_net.handshake_send_failed',
          message: results[0].reason && results[0].reason.message || 'UDP send failed' };
      }
    };
    try {
      await sendHello();
      pending.retryTimer = setInterval(() => {
        sendHello().catch((error) => {
          this.lastError = { code: 'galaxy_net.handshake_retry_failed', message: error.message };
        });
      }, 350);
      if (typeof pending.retryTimer.unref === 'function') pending.retryTimer.unref();
    } catch (error) {
      finishFailure(error);
    }
    return promise.then((ready) => ready.health());
  }

  async sendSecure(peerNodeId, value) {
    if (this.blockedPeers.has(peerNodeId)) {
      throw Object.assign(new Error('peer is blocked by a verified owner revocation'), { code: 'galaxy_net.peer_revoked' });
    }
    if (this.state !== 'started') throw new Error('Galaxy Network is not started');
    let channel = this.secureChannels.get(peerNodeId);
    if (!channel || channel.state !== 'established' || !channel.localHelloAcknowledged) {
      await this.connectSecure(peerNodeId);
      channel = this.secureChannels.get(peerNodeId);
    }
    const peer = this.directory.get(peerNodeId);
    if (!peer || !channel || channel.state !== 'established' || !channel.localHelloAcknowledged) {
      throw new Error('secure peer channel was not established');
    }
    const message = channel.encrypt(value);
    const endpoints = this._peerEndpoints(peer);
    if (!endpoints.length) throw new Error('peer has no usable network endpoint');
    const pathState = this.peerPathHealth.get(peerNodeId);
    const targets = pathState && pathState.status === 'suspect' ? endpoints : endpoints.slice(0, 1);
    const results = await Promise.allSettled(targets.map((endpoint) =>
      this._sendDatagram({ type: 'SECURE_MESSAGE', message }, endpoint.host, endpoint.port)
    ));
    const sent = results.filter((result) => result.status === 'fulfilled').length;
    if (!sent) throw (results[0].reason || new Error('secure datagram send failed'));
    return { sent: true, peerNodeId, sequence: message.sequence, sessionId: message.sessionId,
      endpointAttempts: targets.length, datagramsSent: sent };
  }

  blockPeer(peerNodeId, reason = 'owner-revocation') {
    if (typeof peerNodeId !== 'string' || !/^[a-f0-9]{64}$/.test(peerNodeId)) {
      throw new TypeError('valid peer node identity is required');
    }
    const alreadyBlocked = this.blockedPeers.has(peerNodeId);
    this.blockedPeers.set(peerNodeId, String(reason).slice(0, 128));
    this.secureChannels.delete(peerNodeId);
    this.selectedPeerPaths.delete(peerNodeId);
    const pathProbe = this.pendingPathProbes.get(peerNodeId);
    if (pathProbe) clearTimeout(pathProbe.timer);
    this.pendingPathProbes.delete(peerNodeId);
    const pending = this.pendingHandshakes.get(peerNodeId);
    if (pending) {
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearInterval(pending.retryTimer);
      this.pendingHandshakes.delete(peerNodeId);
      pending.reject(Object.assign(new Error('peer blocked by owner revocation'), {
        code: 'galaxy_net.peer_revoked',
      }));
    }
    if (!alreadyBlocked) {
      this.emit('peer-blocked', { nodeId: peerNodeId, reason: this.blockedPeers.get(peerNodeId) });
    }
    return { blocked: true, nodeId: peerNodeId };
  }

  async sendViaRelay(route, destinationNodeId, value, options = {}) {
    return RelayForwarder.send(this, route, destinationNodeId, value, options);
  }

  async announceToSeeds() {
    if (!this.socket) return { sent: 0 };
    const targets = new Map();
    for (const seed of this.seedNodes) {
      if (seed && typeof seed.host === 'string' &&
          Number.isInteger(seed.port) && seed.port > 0 && seed.port <= 65535) {
        targets.set(seed.host + ':' + seed.port, seed);
      }
    }
    // Dynamic topology: periodically refresh already-known peers as well as seeds.
    for (const peer of this.directory.list().slice(0, this.discoveryFanout)) {
      const endpoint = this._peerEndpoints(peer)[0];
      if (endpoint) targets.set(endpoint.host + ':' + endpoint.port, endpoint);
    }
    const advertisement = this.advertisement();
    let sent = 0;
    for (const target of targets.values()) {
      if (target.host === this.host && target.port === this.port) continue;
      try {
        await this._sendDatagram({ type: 'ANNOUNCE', advertisement }, target.host, target.port);
        sent += 1;
      } catch (_) {}
    }
    this.discoveryStats.announcementsSent += sent;
    return { sent, targets: targets.size };
  }

  async discoverPeers() {
    if (this.state !== 'started') throw new Error('Galaxy Network is not started');
    const result = await this.announceToSeeds();
    return { ...result, peers: this.directory.stats(), topology: this.topology() };
  }

  topology() {
    const now = Date.now();
    const peers = this.directory.list().map((peer) => {
      const endpoint = this._peerEndpoints(peer)[0] || null;
      return {
        nodeId: peer.nodeId,
        endpoint: endpoint ? { host: endpoint.host, port: endpoint.port, source: endpoint.source } : null,
        secure: Boolean(this.secureChannels.get(peer.nodeId) &&
          this.secureChannels.get(peer.nodeId).state === 'established' &&
          this.secureChannels.get(peer.nodeId).localHelloAcknowledged),
        expiresAt: peer.expiresAt,
      };
    });
    for (const [id, candidates] of this.endpointCandidateSets) {
      const live = candidates.filter((endpoint) => endpoint.expiresAt > now);
      if (live.length) {
        this.endpointCandidateSets.set(id, live);
        this.endpointCandidates.set(id, live[0]);
      } else {
        this.endpointCandidateSets.delete(id);
        this.endpointCandidates.delete(id);
      }
    }
    return peers;
  }

  health() {
    return {
      ok: this.state === 'started',
      state: this.state,
      nodeId: this.identity.nodeId,
      identityStatus: this.identityLifecycle ? this.identityLifecycle.resolve(this.identity.nodeId).status : 'unmanaged',
      address: { host: this.host, publicHost: this.publicHost, port: this.port },
      peers: this.directory.stats(),
      ingressAdmission: {
        limitPerSourcePerMinute: this.ingressRateLimitPerMinute,
        trackedSources: this.ingressRates.size,
        maxTrackedSources: this.maxIngressRateSources,
        ...this.ingressStats,
      },
      discovery: {
        ...this.discoveryStats,
        lan: { enabled: this.lanDiscoveryEnabled, ...this.lanDiscoveryStats,
          multicastAddress: this.lanMulticastAddress, multicastPort: this.lanMulticastPort },
        endpointCandidates: this.endpointCandidates.size,
        endpointAddresses: [...this.endpointCandidateSets.values()].reduce((count, items) => count + items.length, 0),
        topologyNodes: this.topology().length,
        fanout: this.discoveryFanout,
        stun: this.stunClient ? this.stunClient.health() : { configured: 0, status: 'disabled', mappedEndpoint: null, lastError: null },
        natTraversal: {
          strategy: this.stunServers.length ? 'stun-mapping-diagnostics-plus-rendezvous-assisted-udp-hole-punch' : 'rendezvous-assisted-udp-hole-punch',
          enabled: this.state === 'started',
          requiresReachableRendezvous: true,
          symmetricNat: 'may-require-relay',
        },
      },
      registry: this.registry
        ? { enabled: true, persistent: Boolean(this.registry.filePath), nodeCount: this.registry.list().length }
        : { enabled: false, persistent: false, nodeCount: 0 },
      legacyBootstrapCandidates: this.legacyPeerCandidates.size,
      secureChannels: [...this.secureChannels.values()].filter((channel) =>
        channel.state === 'established' && channel.localHelloAcknowledged).length,
      blockedPeers: this.blockedPeers.size,
      pendingHandshakes: this.pendingHandshakes.size,
      peerPaths: [...this.peerPathHealth.entries()].map(([nodeId, state]) => ({ nodeId, ...state })),
      pendingPathProbes: this.pendingPathProbes.size,
      relay: this.relayForwarder ? this.relayForwarder.health() : { enabled: false },
      onion: this.onionRouter ? this.onionRouter.health() : { enabled: false },
      tunnelGateway: this.tunnelGateway ? this.tunnelGateway.health() : { enabled: false },
      tunnelClient: this.tunnelClient ? this.tunnelClient.health() : { enabled: false },
      lastError: this.lastError,
    };
  }

  async stop() {
    if (!this.socket) {
      if (this.relayForwarder) {
        this.relayForwarder.close();
        this.relayForwarder = null;
      }
      if (this.onionRouter) { this.onionRouter.close(); this.onionRouter = null; }
      if (this.tunnelGateway) { this.tunnelGateway.close(); this.tunnelGateway = null; }
      if (this.tunnelClient) { this.tunnelClient.close(); this.tunnelClient = null; }
      if (this.ownsRegistry && this.registry) this.registry.close();
      this.ingressRates.clear();
      this.state = 'stopped';
      return this.health();
    }
    const socket = this.socket;
    this.socket = null;
    if (this.lanSocket) {
      const lanSocket = this.lanSocket;
      this.lanSocket = null;
      try { lanSocket.dropMembership(this.lanMulticastAddress); } catch (_) {}
      await new Promise((resolve) => lanSocket.close(() => resolve()));
    }
    for (const pending of this.pendingHandshakes.values()) {
      clearTimeout(pending.timer);
      if (pending.retryTimer) clearInterval(pending.retryTimer);
      pending.reject(new Error('Galaxy Network stopped during handshake'));
    }
    this.pendingHandshakes.clear();
    this.secureChannels.clear();
    this.ingressRates.clear();
    if (this.relayForwarder) {
      this.relayForwarder.close();
      this.relayForwarder = null;
    }
    if (this.onionRouter) { this.onionRouter.close(); this.onionRouter = null; }
    if (this.tunnelGateway) { this.tunnelGateway.close(); this.tunnelGateway = null; }
    if (this.tunnelClient) { this.tunnelClient.close(); this.tunnelClient = null; }
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    if (this.pathProbeTimer) clearInterval(this.pathProbeTimer);
    this.pathProbeTimer = null;
    for (const pending of this.pendingPathProbes.values()) clearTimeout(pending.timer);
    this.pendingPathProbes.clear();
    this.selectedPeerPaths.clear();
    this.peerPathHealth.clear();
    this.lastPeerRekeyAt.clear();
    if (this.stunRefreshTimer) clearInterval(this.stunRefreshTimer);
    this.stunRefreshTimer = null;
    if (this.stunClient) this.stunClient.close();
    this.stunClient = null;
    await new Promise((resolve) => socket.close(() => resolve()));
    if (this.ownsRegistry && this.registry) this.registry.close();
    this.state = 'stopped';
    return this.health();
  }
}

module.exports = { NodeIdentity, PeerDirectory, GalaxyNetwork, RelayForwarder, OnionRouter, SecureTunnelGateway, SecureTunnelClient, canonical };
