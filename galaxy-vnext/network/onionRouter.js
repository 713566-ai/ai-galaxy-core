'use strict';

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const PROTOCOL = 'galaxy-net/onion/1';
const MAX_HOPS = 4;
const MAX_TTL_MS = 30_000;
const MAX_PLAINTEXT_BYTES = 24 * 1024;
const MAX_REPLAYS = 20_000;
const MAX_TRACKED_PEERS = 4096;
const MAX_IN_FLIGHT = 1024;
const RATE_WINDOW_MS = 60_000;

function randomId() { return crypto.randomBytes(16).toString('hex'); }
function isId(value) { return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value); }
function aad(circuitId, recipientId, hopIndex) {
  return Buffer.from(`${PROTOCOL}|${circuitId}|${recipientId}|${hopIndex}`);
}
function derive(privateKey, ephemeralPublicKey, circuitId, recipientId, hopIndex) {
  const shared = crypto.diffieHellman({ privateKey, publicKey: ephemeralPublicKey });
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(circuitId, 'hex'),
    Buffer.from(`${PROTOCOL}|${recipientId}|${hopIndex}`), 32));
}

function sealLayer(recipientPublicKeyPem, value, circuitId, recipientId, hopIndex) {
  if (!isId(circuitId) || typeof recipientId !== 'string' ||
      !Number.isInteger(hopIndex) || hopIndex < -1 || hopIndex >= MAX_HOPS) {
    throw new TypeError('invalid onion layer context');
  }
  const recipient = crypto.createPublicKey(recipientPublicKeyPem);
  if (recipient.asymmetricKeyType !== 'x25519') throw new TypeError('recipient key must be X25519');
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const key = derive(ephemeral.privateKey, recipient, circuitId, recipientId, hopIndex);
  const nonce = crypto.randomBytes(12);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error('onion layer exceeds size limit');
  const cipher = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad(circuitId, recipientId, hopIndex), { plaintextLength: plaintext.length });
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    ephemeralPublicKeyPem: ephemeral.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    nonce: nonce.toString('base64'),
    ciphertext: ciphertext.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

function openLayer(recipientPrivateKey, layer, circuitId, recipientId, hopIndex) {
  if (!isId(circuitId) || typeof recipientId !== 'string' ||
      !Number.isInteger(hopIndex) || hopIndex < -1 || hopIndex >= MAX_HOPS ||
      !layer || typeof layer !== 'object' || Array.isArray(layer) ||
      typeof layer.ephemeralPublicKeyPem !== 'string' ||
      typeof layer.nonce !== 'string' || typeof layer.ciphertext !== 'string' ||
      typeof layer.tag !== 'string' || layer.ciphertext.length > MAX_PLAINTEXT_BYTES * 2) {
    throw new TypeError('invalid onion layer');
  }
  const privateKey = recipientPrivateKey && recipientPrivateKey.type === 'private'
    ? recipientPrivateKey : crypto.createPrivateKey(recipientPrivateKey);
  const ephemeral = crypto.createPublicKey(layer.ephemeralPublicKeyPem);
  if (privateKey.asymmetricKeyType !== 'x25519' || ephemeral.asymmetricKeyType !== 'x25519') {
    throw new TypeError('onion keys must be X25519');
  }
  const nonce = Buffer.from(layer.nonce, 'base64');
  const ciphertext = Buffer.from(layer.ciphertext, 'base64');
  const tag = Buffer.from(layer.tag, 'base64');
  if (nonce.length !== 12 || tag.length !== 16 || ciphertext.length > MAX_PLAINTEXT_BYTES) {
    throw new TypeError('invalid onion ciphertext encoding');
  }
  const key = derive(privateKey, ephemeral, circuitId, recipientId, hopIndex);
  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  decipher.setAAD(aad(circuitId, recipientId, hopIndex), { plaintextLength: ciphertext.length });
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const value = JSON.parse(plaintext.toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('onion payload must be an object');
  }
  return value;
}

class OnionRouter extends EventEmitter {
  constructor(network, options = {}) {
    super();
    if (!network || typeof network.on !== 'function' ||
        typeof network.sendSecure !== 'function' || !network.identity || !network.directory) {
      throw new TypeError('OnionRouter requires a GalaxyNetwork');
    }
    this.network = network;
    this.keyPair = crypto.generateKeyPairSync('x25519');
    this.publicKeyPem = this.keyPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    this.consentStore = options.consentStore || null;
    this.consentUsageProvider = typeof options.consentUsageProvider === 'function'
      ? options.consentUsageProvider : null;
    this.authorizeForward = typeof options.authorizeForward === 'function'
      ? options.authorizeForward : () => true;
    this.maxRouteHops = Number.isInteger(options.maxRouteHops)
      ? Math.max(1, Math.min(options.maxRouteHops, MAX_HOPS)) : MAX_HOPS;
    this.replays = new Map();
    this.processing = new Set();
    this.peerRates = new Map();
    this.closed = false;
    this.forwarded = 0;
    this.delivered = 0;
    this.rejected = 0;
    this.lastError = null;
    this._listener = (event) => this._handle(event).catch((error) => {
      this.lastError = { code: 'onion.handle_failed', message: error.message };
    });
    network.on('secure-message', this._listener);
  }

  canRelay() {
    return !this.closed && Boolean(this.consentStore &&
      typeof this.consentStore.hasValidRole === 'function' &&
      this.consentStore.hasValidRole('onion-relay', 'onion'));
  }

  _reject(reason) {
    this.rejected += 1;
    this.lastError = { code: 'onion.packet_rejected', reason };
    return false;
  }

  _prune(now) {
    for (const [id, expiry] of this.replays) if (expiry <= now) this.replays.delete(id);
    for (const [id, bucket] of this.peerRates) {
      if (now - bucket.startedAt >= RATE_WINDOW_MS) this.peerRates.delete(id);
    }
    // Never evict unexpired replay IDs: doing so would reopen accepted circuits.
    // New traffic is rejected at capacity until expired entries can be pruned.
  }

  _rateAllowed(peerId, now) {
    let bucket = this.peerRates.get(peerId);
    if (!bucket) {
      if (this.peerRates.size >= MAX_TRACKED_PEERS) return false;
      bucket = { startedAt: now, count: 0 };
      this.peerRates.set(peerId, bucket);
    } else if (now - bucket.startedAt >= RATE_WINDOW_MS) {
      bucket = { startedAt: now, count: 0 };
      this.peerRates.set(peerId, bucket);
    }
    bucket.count += 1;
    return bucket.count <= 120;
  }

  async send(route, destinationNodeId, value, options = {}) {
    if (this.closed || this.network.state !== 'started') throw new Error('Galaxy Network is not started');
    if (!Array.isArray(route) || route.length < 1 || route.length > this.maxRouteHops ||
        route.some((id) => typeof id !== 'string' || !id) || new Set(route).size !== route.length ||
        route.includes(this.network.identity.nodeId) || route.includes(destinationNodeId) ||
        typeof destinationNodeId !== 'string') {
      throw new TypeError('onion route must contain 1-4 unique relay IDs excluding origin and destination');
    }
    const destination = this.network.directory.get(destinationNodeId);
    if (!destination || !destination.capabilities.includes('onion-endpoint') ||
        !destination.profile || typeof destination.profile.onionPublicKeyPem !== 'string') {
      throw new Error('destination has no signed onion endpoint key');
    }
    const relays = route.map((id) => this.network.directory.get(id));
    if (relays.some((peer) => !peer || !peer.capabilities.includes('onion-routing') ||
        !peer.profile || typeof peer.profile.onionPublicKeyPem !== 'string')) {
      throw new Error('every relay must advertise an authorized onion-routing capability');
    }
    const dataClass = typeof options.dataClass === 'string' && options.dataClass.trim()
      ? options.dataClass.trim() : 'galaxy-internal';
    if (dataClass.length > 96) throw new TypeError('onion dataClass exceeds 96 characters');
    const now = Date.now();
    const ttlMs = Number.isInteger(options.ttlMs) ? Math.max(1000, Math.min(options.ttlMs, MAX_TTL_MS)) : MAX_TTL_MS;
    const expiresAt = now + ttlMs;
    const deliveryId = randomId();
    let inner = sealLayer(destination.profile.onionPublicKeyPem,
      { kind: 'message', deliveryId, expiresAt, dataClass, value },
      deliveryId, destinationNodeId, -1);
    const circuitIds = route.map(() => randomId());
    for (let index = route.length - 1; index >= 0; index -= 1) {
      const last = index === route.length - 1;
      const nextNodeId = last ? destinationNodeId : route[index + 1];
      const nextCircuitId = last ? deliveryId : circuitIds[index + 1];
      inner = sealLayer(relays[index].profile.onionPublicKeyPem, {
        kind: last ? 'deliver' : 'forward', nextNodeId, nextCircuitId,
        expiresAt, dataClass, inner,
      }, circuitIds[index], route[index], index);
    }
    await this.network.sendSecure(route[0], {
      protocol: PROTOCOL, action: 'forward', circuitId: circuitIds[0], hopIndex: 0,
      expiresAt, dataClass, layer: inner,
    });
    return { sent: true, deliveryId, relayCount: route.length, mode: 'onion-multi-hop' };
  }

  async _handle(event) {
    if (this.closed || !event || !event.value || event.value.protocol !== PROTOCOL) return;
    const packet = event.value;
    const now = Date.now();
    this._prune(now);
    if (packet.action === 'deliver') return this._deliver(event, packet, now);
    if (packet.action !== 'forward' || !isId(packet.circuitId) ||
        !Number.isSafeInteger(packet.hopIndex) || packet.hopIndex < 0 ||
        packet.hopIndex >= this.maxRouteHops ||
        !Number.isSafeInteger(packet.expiresAt) || packet.expiresAt <= now ||
        packet.expiresAt - now > MAX_TTL_MS ||
        typeof packet.dataClass !== 'string' || !packet.dataClass.trim() ||
        packet.dataClass.length > 96 || typeof event.from !== 'string' ||
        !packet.layer || typeof packet.layer !== 'object') return this._reject('invalid_forward_packet');
    if (!this.network.directory.get(event.from)) return this._reject('unknown_previous_hop');
    if (this.replays.has(packet.circuitId) || this.processing.has(packet.circuitId)) return this._reject('replay');
    if (this.replays.size >= MAX_REPLAYS) return this._reject('replay_cache_full');
    if (this.processing.size >= MAX_IN_FLIGHT) return this._reject('in_flight_limit');
    if (!this._rateAllowed(event.from, now)) return this._reject('peer_rate_limit');
    this.processing.add(packet.circuitId);
    try {
      if (!this.canRelay()) return this._reject('owner_onion_consent_missing');
      let layer;
      try { layer = openLayer(this.keyPair.privateKey, packet.layer,
        packet.circuitId, this.network.identity.nodeId, packet.hopIndex); }
      catch (_) { return this._reject('onion_layer_authentication_failed'); }
      if (!layer || !['forward', 'deliver'].includes(layer.kind) ||
          typeof layer.nextNodeId !== 'string' || !isId(layer.nextCircuitId) ||
          layer.nextNodeId === this.network.identity.nodeId || layer.nextNodeId === event.from ||
          layer.expiresAt !== packet.expiresAt || layer.dataClass !== packet.dataClass ||
          !layer.inner || typeof layer.inner !== 'object') return this._reject('invalid_decrypted_layer');
      if (layer.kind === 'forward' && packet.hopIndex + 1 >= this.maxRouteHops) {
        return this._reject('route_hop_limit');
      }
      const usage = this.consentUsageProvider ? this.consentUsageProvider({
        from: event.from, nextNodeId: layer.nextNodeId, dataClass: packet.dataClass,
        circuitId: packet.circuitId, hopIndex: packet.hopIndex,
      }) : undefined;
      const consent = this.consentStore.authorize({
        role: 'onion-relay', mode: 'onion', destination: layer.nextNodeId,
        dataClass: packet.dataClass, usage,
      });
      if (!consent || consent.allowed !== true) {
        return this._reject('owner_consent_denied:' + (consent && consent.reason || 'invalid_decision'));
      }
      if (await this.authorizeForward({
        from: event.from, nextNodeId: layer.nextNodeId, dataClass: packet.dataClass,
        circuitId: packet.circuitId, hopIndex: packet.hopIndex, expiresAt: packet.expiresAt,
      }) !== true) return this._reject('forwarding_not_authorized');
      const next = this.network.directory.get(layer.nextNodeId);
      if (!next) return this._reject('next_hop_not_discovered');
      if (layer.kind === 'forward') {
        if (!next.capabilities.includes('onion-routing')) return this._reject('next_hop_not_onion_relay');
        await this.network.sendSecure(layer.nextNodeId, {
          protocol: PROTOCOL, action: 'forward', circuitId: layer.nextCircuitId,
          hopIndex: packet.hopIndex + 1, expiresAt: packet.expiresAt,
          dataClass: packet.dataClass, layer: layer.inner,
        });
      } else {
        if (!next.capabilities.includes('onion-endpoint')) return this._reject('destination_not_onion_endpoint');
        await this.network.sendSecure(layer.nextNodeId, {
          protocol: PROTOCOL, action: 'deliver', deliveryId: layer.nextCircuitId,
          expiresAt: packet.expiresAt, dataClass: packet.dataClass, layer: layer.inner,
        });
      }
      this.replays.set(packet.circuitId, packet.expiresAt);
      this.forwarded += 1;
    } finally {
      this.processing.delete(packet.circuitId);
    }
    this._prune(now);
  }

  _deliver(event, packet, now) {
    if (!isId(packet.deliveryId) || !Number.isSafeInteger(packet.expiresAt) ||
        packet.expiresAt <= now || packet.expiresAt - now > MAX_TTL_MS ||
        typeof packet.dataClass !== 'string' || !packet.dataClass.trim() ||
        packet.dataClass.length > 96 || typeof event.from !== 'string' ||
        !this.network.directory.get(event.from) || !packet.layer || typeof packet.layer !== 'object') {
      return this._reject('invalid_delivery_packet');
    }
    if (this.replays.has(packet.deliveryId) || this.processing.has(packet.deliveryId)) {
      return this._reject('delivery_replay');
    }
    if (this.replays.size >= MAX_REPLAYS) return this._reject('replay_cache_full');
    if (this.processing.size >= MAX_IN_FLIGHT) return this._reject('in_flight_limit');
    if (!this._rateAllowed(event.from, now)) return this._reject('peer_rate_limit');
    this.processing.add(packet.deliveryId);
    try {
      let payload;
      try { payload = openLayer(this.keyPair.privateKey, packet.layer,
        packet.deliveryId, this.network.identity.nodeId, -1); }
      catch (_) { return this._reject('onion_delivery_authentication_failed'); }
      if (payload.kind !== 'message' || payload.deliveryId !== packet.deliveryId ||
          payload.expiresAt !== packet.expiresAt || payload.dataClass !== packet.dataClass ||
          !Object.prototype.hasOwnProperty.call(payload, 'value')) return this._reject('invalid_delivery_payload');
      this.replays.set(packet.deliveryId, packet.expiresAt);
      this.delivered += 1;
      this.emit('message', { from: event.from, deliveryId: packet.deliveryId,
        dataClass: packet.dataClass, value: payload.value, receivedAt: now });
    } finally {
      this.processing.delete(packet.deliveryId);
    }
    this._prune(now);
  }

  health() {
    return { enabled: !this.closed, relayAuthorized: this.canRelay(), forwarded: this.forwarded,
      delivered: this.delivered, rejected: this.rejected, replayEntries: this.replays.size,
      trackedPeers: this.peerRates.size, inFlight: this.processing.size,
      maxRouteHops: this.maxRouteHops, mode: 'onion-multi-hop',
      privacy: 'each relay learns only its previous hop and next hop; global traffic analysis is not prevented',
      consentRequired: true, lastError: this.lastError };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.network.off('secure-message', this._listener);
    this.replays.clear();
    this.processing.clear();
    this.peerRates.clear();
  }
}

module.exports = { OnionRouter, ONION_PROTOCOL: PROTOCOL, sealLayer, openLayer };
