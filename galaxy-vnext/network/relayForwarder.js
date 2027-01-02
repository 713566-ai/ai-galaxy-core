'use strict';

const crypto = require('node:crypto');

const PROTOCOL = 'galaxy-net/relay/1';
const SECURE_PROTOCOL = 'galaxy-net/secure/1';
const MAX_ROUTE_HOPS = 4;
const MAX_TTL_MS = 30_000;
const MAX_REPLAY_ENTRIES = 20_000;
const MAX_PER_PEER_PER_MINUTE = 120;
const RATE_WINDOW_MS = 60_000;
const MAX_TRACKED_PEER_RATES = 4096;
const MAX_IN_FLIGHT = 1024;

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

function unsignedPacket(packet) {
  const { originSignature, hopProof, routeIndex, ...payload } = packet;
  return payload;
}

function hopPayload(packet, routeIndex, signerNodeId, nextNodeId) {
  return { protocol: PROTOCOL, routeId: packet.routeId, routeIndex, signerNodeId, nextNodeId, expiresAt: packet.expiresAt };
}

/**
 * Opaque forwarding for an already established origin-to-destination
 * SecureChannel. This is deliberately NOT onion routing or a VPN.
 */
class RelayForwarder {
  constructor(network, options = {}) {
    if (!network || typeof network.on !== 'function' ||
        typeof network.sendSecure !== 'function' ||
        typeof network._sendDatagram !== 'function' ||
        !network.identity || !network.directory) {
      throw new TypeError('RelayForwarder requires a GalaxyNetwork');
    }
    this.network = network;
    this.consentStore = options.consentStore && typeof options.consentStore.authorize === 'function'
      ? options.consentStore : null;
    this.consentUsageProvider = typeof options.consentUsageProvider === 'function'
      ? options.consentUsageProvider : null;
    // This callback is an additional local policy gate. Owner consent is always mandatory.
    this.authorizeForward = typeof options.authorizeForward === 'function'
      ? options.authorizeForward : () => true;
    this.maxRouteHops = Number.isInteger(options.maxRouteHops)
      ? Math.max(1, Math.min(options.maxRouteHops, MAX_ROUTE_HOPS)) : MAX_ROUTE_HOPS;
    this.maxPerPeerPerMinute = Number.isInteger(options.maxPerPeerPerMinute)
      ? Math.max(1, Math.min(options.maxPerPeerPerMinute, MAX_PER_PEER_PER_MINUTE))
      : MAX_PER_PEER_PER_MINUTE;
    this.replays = new Map();
    this.processing = new Set();
    this.peerRates = new Map();
    this.closed = false;
    this.lastError = null;
    this.forwarded = 0;
    this.rejected = 0;
    this._onSecureMessage = (event) => {
      this._handle(event).catch((error) => {
        this.lastError = { code: 'relay.forward_failed', message: error.message };
      });
    };
    network.on('secure-message', this._onSecureMessage);
  }

  static async send(network, route, destinationNodeId, value, options = {}) {
    if (!network || network.state !== 'started') throw new Error('Galaxy Network is not started');
    if (!Array.isArray(route) || route.length < 1 || route.length > MAX_ROUTE_HOPS ||
        route.some((nodeId) => typeof nodeId !== 'string' || nodeId.length === 0) ||
        new Set(route).size !== route.length || route.includes(network.identity.nodeId) ||
        route.includes(destinationNodeId) || typeof destinationNodeId !== 'string') {
      throw new TypeError('route must contain 1-4 unique relay node IDs, excluding origin and destination');
    }
    const destination = network.directory.get(destinationNodeId);
    if (!destination) throw new Error('destination is not present in the signed peer directory');
    // This handshake is end-to-end and currently requires destination discovery.
    await network.connectSecure(destinationNodeId);
    const channel = network.secureChannels.get(destinationNodeId);
    if (!channel || channel.state !== 'established') throw new Error('end-to-end channel unavailable');
    const dataClass = typeof options.dataClass === 'string' && options.dataClass.trim()
      ? options.dataClass.trim() : 'galaxy-internal';
    if (dataClass.length > 96) throw new TypeError('relay dataClass exceeds 96 characters');
    const now = Date.now();
    const ttlMs = Number.isInteger(options.ttlMs)
      ? Math.max(1000, Math.min(options.ttlMs, MAX_TTL_MS)) : MAX_TTL_MS;
    const envelope = channel.encrypt(value);
    const packet = {
      protocol: PROTOCOL, action: 'forward',
      routeId: crypto.randomBytes(16).toString('hex'),
      originNodeId: network.identity.nodeId, destinationNodeId, dataClass,
      route: route.slice(), routeIndex: 0,
      issuedAt: now, expiresAt: now + ttlMs, envelope,
    };
    packet.originSignature = network.identity.sign(unsignedPacket(packet));
    packet.hopProof = {
      routeIndex: 0, signerNodeId: network.identity.nodeId,
      signature: network.identity.sign(hopPayload(packet, 0, network.identity.nodeId, route[0])),
    };
    await network.sendSecure(route[0], packet);
    return { sent: true, routeId: packet.routeId, destinationNodeId, relayCount: route.length };
  }

  _reject(reason) {
    this.rejected += 1;
    this.lastError = { code: 'relay.packet_rejected', reason };
    return false;
  }

  _prune(now) {
    for (const [id, expiry] of this.replays) if (expiry <= now) this.replays.delete(id);
    for (const [id, bucket] of this.peerRates) {
      if (now - bucket.startedAt >= RATE_WINDOW_MS) this.peerRates.delete(id);
    }
    while (this.replays.size > MAX_REPLAY_ENTRIES) {
      this.replays.delete(this.replays.keys().next().value);
    }
  }

  _rateAllowed(peerId, now) {
    let bucket = this.peerRates.get(peerId);
    if (!bucket) {
      if (this.peerRates.size >= MAX_TRACKED_PEER_RATES) return false;
      bucket = { startedAt: now, count: 0 };
      this.peerRates.set(peerId, bucket);
    } else if (now - bucket.startedAt >= RATE_WINDOW_MS) {
      bucket = { startedAt: now, count: 0 };
      this.peerRates.set(peerId, bucket);
    }
    bucket.count += 1;
    return bucket.count <= this.maxPerPeerPerMinute;
  }

  _validPacket(packet, from, now) {
    if (!packet || packet.protocol !== PROTOCOL || packet.action !== 'forward' ||
        typeof packet.routeId !== 'string' || !/^[a-f0-9]{32}$/.test(packet.routeId) ||
        typeof packet.originNodeId !== 'string' || typeof packet.destinationNodeId !== 'string' ||
        typeof packet.dataClass !== 'string' || !packet.dataClass.trim() || packet.dataClass.length > 96 ||
        !Array.isArray(packet.route) || packet.route.length < 1 ||
        packet.route.length > this.maxRouteHops || new Set(packet.route).size !== packet.route.length ||
        packet.route.includes(packet.originNodeId) || packet.route.includes(packet.destinationNodeId) ||
        !Number.isSafeInteger(packet.routeIndex) || packet.routeIndex < 0 ||
        packet.routeIndex >= packet.route.length ||
        !Number.isSafeInteger(packet.issuedAt) || !Number.isSafeInteger(packet.expiresAt) ||
        packet.issuedAt > now + 5000 || packet.expiresAt <= now ||
        packet.expiresAt <= packet.issuedAt || packet.expiresAt - packet.issuedAt > MAX_TTL_MS ||
        !packet.envelope || packet.envelope.protocol !== SECURE_PROTOCOL ||
        packet.envelope.sender !== packet.originNodeId ||
        packet.envelope.recipient !== packet.destinationNodeId ||
        typeof packet.envelope.sessionId !== 'string' ||
        typeof packet.envelope.sequence !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(packet.envelope.sequence) ||
        typeof packet.envelope.nonce !== 'string' ||
        typeof packet.envelope.ciphertext !== 'string' || packet.envelope.ciphertext.length > 44_000 ||
        typeof packet.envelope.tag !== 'string' || typeof from !== 'string') return false;
    if (packet.route[packet.routeIndex] !== this.network.identity.nodeId) return false;
    if (typeof packet.originSignature !== 'string') return false;
    const originPeer = this.network.directory.get(packet.originNodeId);
    if (!originPeer || typeof originPeer.publicKeyPem !== 'string') return false;
    try {
      const originKey = crypto.createPublicKey(originPeer.publicKeyPem);
      if (!crypto.verify(null, Buffer.from(canonical(unsignedPacket(packet))), originKey, Buffer.from(packet.originSignature, 'base64'))) return false;
    } catch (_) { return false; }
    const expectedSender = packet.routeIndex === 0
      ? packet.originNodeId : packet.route[packet.routeIndex - 1];
    if (from !== expectedSender || !packet.hopProof ||
        packet.hopProof.routeIndex !== packet.routeIndex ||
        packet.hopProof.signerNodeId !== expectedSender ||
        typeof packet.hopProof.signature !== 'string') return false;
    const signerPeer = this.network.directory.get(expectedSender);
    if (!signerPeer || typeof signerPeer.publicKeyPem !== 'string') return false;
    try {
      const signerKey = crypto.createPublicKey(signerPeer.publicKeyPem);
      const nextNodeId = this.network.identity.nodeId;
      return crypto.verify(null,
        Buffer.from(canonical(hopPayload(packet, packet.routeIndex, expectedSender, nextNodeId))),
        signerKey, Buffer.from(packet.hopProof.signature, 'base64'));
    } catch (_) { return false; }
  }

  async _handle(event) {
    if (this.closed || !event || !event.value || event.value.protocol !== PROTOCOL) return;
    const packet = event.value;
    const now = Date.now();
    this._prune(now);
    if (!this._validPacket(packet, event.from, now)) return this._reject('invalid_packet_or_route_sender');
    if (this.replays.has(packet.routeId) || this.processing.has(packet.routeId)) return this._reject('replay');
    if (this.processing.size >= MAX_IN_FLIGHT) return this._reject('in_flight_limit');
    if (!this._rateAllowed(event.from, now)) return this._reject('peer_rate_limit');
    this.processing.add(packet.routeId);
    try {
      if (!this.consentStore) return this._reject('owner_consent_store_missing');
      const consentUsage = this.consentUsageProvider
        ? this.consentUsageProvider({
            from: event.from, originNodeId: packet.originNodeId,
            destinationNodeId: packet.destinationNodeId, dataClass: packet.dataClass,
            routeIndex: packet.routeIndex,
          })
        : undefined;
      const consent = this.consentStore.authorize({
        role: 'mesh-relay', mode: 'p2p/mesh',
        destination: packet.destinationNodeId, dataClass: packet.dataClass,
        usage: consentUsage,
      });
      if (!consent || consent.allowed !== true) {
        return this._reject('owner_consent_denied:' + (consent && consent.reason || 'invalid_decision'));
      }
      const authorization = await this.authorizeForward({
        from: event.from, originNodeId: packet.originNodeId,
        destinationNodeId: packet.destinationNodeId, dataClass: packet.dataClass,
        routeId: packet.routeId, route: packet.route.slice(),
        routeIndex: packet.routeIndex, expiresAt: packet.expiresAt,
      });
      if (authorization !== true) return this._reject('forwarding_not_authorized');

      const nextIndex = packet.routeIndex + 1;
      if (nextIndex < packet.route.length) {
        const nextPacket = { ...packet, routeIndex: nextIndex };
        nextPacket.hopProof = {
          routeIndex: nextIndex, signerNodeId: this.network.identity.nodeId,
          signature: this.network.identity.sign(hopPayload(nextPacket, nextIndex, this.network.identity.nodeId, packet.route[nextIndex])),
        };
        await this.network.sendSecure(packet.route[nextIndex], nextPacket);
      } else {
        const destination = this.network.directory.get(packet.destinationNodeId);
        if (!destination) return this._reject('destination_not_discovered');
        await this.network._sendDatagram(
          { type: 'SECURE_MESSAGE', message: packet.envelope },
          destination.host, destination.port
        );
      }
      this.replays.set(packet.routeId, packet.expiresAt);
    } finally {
      this.processing.delete(packet.routeId);
    }
    this._prune(now);
    this.forwarded += 1;
  }

  canAdvertise() {
    return !this.closed && Boolean(this.consentStore &&
      typeof this.consentStore.hasValidRole === 'function' &&
      this.consentStore.hasValidRole('mesh-relay', 'p2p/mesh'));
  }

  health() {
    return {
      enabled: !this.closed, forwarded: this.forwarded, rejected: this.rejected,
      replayEntries: this.replays.size, trackedPeers: this.peerRates.size,
      inFlight: this.processing.size,
      lastError: this.lastError,
      mode: 'opaque-relay-only',
      privacy: 'payload-is-end-to-end-encrypted; route metadata is visible to relays',
      consentRequired: true,
      consentConfigured: Boolean(this.consentStore),
      consentActive: this.canAdvertise(),
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.network.off('secure-message', this._onSecureMessage);
    this.replays.clear();
    this.processing.clear();
    this.peerRates.clear();
  }
}

module.exports = { RelayForwarder, RELAY_PROTOCOL: PROTOCOL };
