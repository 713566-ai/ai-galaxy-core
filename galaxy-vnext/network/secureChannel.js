'use strict';

const crypto = require('node:crypto');
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ':' + canonical(value[key])
    ).join(',') + '}';
  }
  return JSON.stringify(value);
}

const PROTOCOL = 'galaxy-net/secure/1';
const HELLO_ACK_PROTOCOL = 'galaxy-net/hello-ack/1';
const MAX_CLOCK_SKEW_MS = 30_000;
const MAX_MESSAGE_BYTES = 32 * 1024;
const REPLAY_WINDOW = 64n;
const REPLAY_MASK = (1n << REPLAY_WINDOW) - 1n;

function keyId(publicKey) {
  return crypto.createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
}

function publicKeyFromPem(pem) {
  return crypto.createPublicKey(pem);
}

class SecureChannel {
  constructor(identity, peer) {
    if (!identity || !identity.privateKey || !identity.publicKey || !identity.nodeId) {
      throw new TypeError('a valid local NodeIdentity is required');
    }
    if (!peer || typeof peer.nodeId !== 'string' || typeof peer.publicKeyPem !== 'string') {
      throw new TypeError('an authenticated peer directory record is required');
    }
    this.identity = identity;
    this.peer = Object.freeze({
      nodeId: peer.nodeId,
      publicKeyPem: peer.publicKeyPem,
    });
    this.localEphemeral = null;
    this.localHello = null;
    this.remoteHello = null;
    this.session = null;
    this.sendSequence = 0n;
    this.receiveHighest = -1n;
    this.receiveBitmap = 0n;
    this.state = 'new';
    this.localHelloAcknowledged = false;
  }

  createHello(now = Date.now()) {
    if (this.localHello) return this.localHello;
    const pair = crypto.generateKeyPairSync('x25519');
    this.localEphemeral = pair;
    const payload = {
      protocol: PROTOCOL,
      nodeId: this.identity.nodeId,
      publicKeyPem: this.identity.publicKeyPem,
      ephemeralPublicKeyPem: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      issuedAt: now,
      nonce: crypto.randomBytes(16).toString('hex'),
    };
    this.localHello = Object.freeze({
      ...payload,
      signature: this.identity.sign(payload),
    });
    this.state = 'hello-sent';
    return this.localHello;
  }

  acceptHello(hello, options = {}) {
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    if (!hello || typeof hello !== 'object' || Array.isArray(hello)) {
      return { accepted: false, reason: 'invalid_hello' };
    }
    const { signature, ...payload } = hello;
    if (payload.protocol !== PROTOCOL ||
        payload.nodeId !== this.peer.nodeId ||
        payload.publicKeyPem !== this.peer.publicKeyPem ||
        typeof payload.ephemeralPublicKeyPem !== 'string' ||
        typeof signature !== 'string' ||
        !Number.isSafeInteger(payload.issuedAt) ||
        Math.abs(now - payload.issuedAt) > MAX_CLOCK_SKEW_MS ||
        typeof payload.nonce !== 'string' ||
        !/^[a-f0-9]{32}$/.test(payload.nonce)) {
      return { accepted: false, reason: 'invalid_hello_fields' };
    }
    if (this.remoteHello) {
      if (this.remoteHello.nonce === payload.nonce &&
          canonical(hello) === canonical(this.remoteHello)) {
        return {
          accepted: true,
          established: this.state === 'established',
          duplicate: true,
          response: this.localHello,
          sessionId: this.session && this.session.sessionId,
        };
      }
      return {
        accepted: false,
        reason: this.remoteHello.nonce === payload.nonce ? 'replay' : 'session_already_established',
      };
    }
    try {
      const peerSigningKey = publicKeyFromPem(payload.publicKeyPem);
      if (keyId(peerSigningKey) !== payload.nodeId ||
          !crypto.verify(null, Buffer.from(canonical(payload)), peerSigningKey, Buffer.from(signature, 'base64'))) {
        return { accepted: false, reason: 'invalid_signature' };
      }
      const remoteEphemeral = publicKeyFromPem(payload.ephemeralPublicKeyPem);
      if (remoteEphemeral.asymmetricKeyType !== 'x25519') {
        return { accepted: false, reason: 'invalid_ephemeral_key' };
      }
      if (!this.localHello) this.createHello(now);
      const sharedSecret = crypto.diffieHellman({
        privateKey: this.localEphemeral.privateKey,
        publicKey: remoteEphemeral,
      });
      this.remoteHello = Object.freeze({ ...hello });
      this._deriveSession(sharedSecret);
      this.localEphemeral = null;
      return {
        accepted: true,
        established: true,
        response: this.localHello,
        sessionId: this.session.sessionId,
      };
    } catch (_) {
      return { accepted: false, reason: 'invalid_key_or_signature' };
    }
  }

  createHelloAck(now = Date.now()) {
    if (!this.remoteHello || !this.localHello || !this.session) {
      throw new Error('cannot acknowledge a hello before the secure session is established');
    }
    const payload = {
      protocol: HELLO_ACK_PROTOCOL,
      nodeId: this.identity.nodeId,
      peerNodeId: this.peer.nodeId,
      sessionId: this.session.sessionId,
      helloNonce: this.remoteHello.nonce,
      issuedAt: now,
    };
    return Object.freeze({ ...payload, signature: this.identity.sign(payload) });
  }

  acceptHelloAck(ack, options = {}) {
    const now = Number.isSafeInteger(options.now) ? options.now : Date.now();
    if (!ack || typeof ack !== 'object' || Array.isArray(ack) ||
        ack.protocol !== HELLO_ACK_PROTOCOL ||
        ack.nodeId !== this.peer.nodeId || ack.peerNodeId !== this.identity.nodeId ||
        !this.session || ack.sessionId !== this.session.sessionId ||
        !this.localHello || ack.helloNonce !== this.localHello.nonce ||
        !Number.isSafeInteger(ack.issuedAt) ||
        Math.abs(now - ack.issuedAt) > MAX_CLOCK_SKEW_MS ||
        typeof ack.signature !== 'string') {
      return { accepted: false, reason: 'invalid_hello_ack' };
    }
    const { signature, ...payload } = ack;
    try {
      const peerSigningKey = publicKeyFromPem(this.peer.publicKeyPem);
      if (keyId(peerSigningKey) !== this.peer.nodeId ||
          !crypto.verify(null, Buffer.from(canonical(payload)), peerSigningKey, Buffer.from(signature, 'base64'))) {
        return { accepted: false, reason: 'invalid_hello_ack_signature' };
      }
    } catch (_) {
      return { accepted: false, reason: 'invalid_hello_ack_signature' };
    }
    this.localHelloAcknowledged = true;
    return { accepted: true, duplicate: false, sessionId: this.session.sessionId };
  }

  _deriveSession(sharedSecret) {
    const lower = [this.identity.nodeId, this.peer.nodeId].sort()[0];
    const higher = lower === this.identity.nodeId ? this.peer.nodeId : this.identity.nodeId;
    const transcript = [this.localHello, this.remoteHello]
      .sort((a, b) => a.nodeId.localeCompare(b.nodeId));
    const transcriptHash = crypto.createHash('sha256')
      .update(canonical(transcript))
      .digest('hex');
    const context = Buffer.from(PROTOCOL + '|' + lower + '|' + higher + '|' + transcriptHash, 'utf8');
    const material = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, Buffer.alloc(32), context, 72));
    const firstKey = material.subarray(0, 32);
    const firstPrefix = material.subarray(32, 36);
    const secondKey = material.subarray(36, 68);
    const secondPrefix = material.subarray(68, 72);
    const localIsLower = this.identity.nodeId === lower;
    this.session = Object.freeze({
      sessionId: crypto.createHash('sha256')
        .update(context)
        .update(this.localHello.nonce < this.remoteHello.nonce
          ? this.localHello.nonce + this.remoteHello.nonce
          : this.remoteHello.nonce + this.localHello.nonce)
        .digest('hex').slice(0, 32),
      sendKey: localIsLower ? firstKey : secondKey,
      sendPrefix: localIsLower ? firstPrefix : secondPrefix,
      receiveKey: localIsLower ? secondKey : firstKey,
      receivePrefix: localIsLower ? secondPrefix : firstPrefix,
    });
    this.state = 'established';
  }

  encrypt(value) {
    if (this.state !== 'established' || !this.session) {
      throw new Error('secure channel is not established');
    }
    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    if (plaintext.length > MAX_MESSAGE_BYTES) throw new Error('secure message exceeds size limit');
    if (this.sendSequence > 0xffffffffffffffffn) throw new Error('secure channel sequence exhausted');
    const sequence = this.sendSequence++;
    const header = {
      protocol: PROTOCOL,
      sender: this.identity.nodeId,
      recipient: this.peer.nodeId,
      sessionId: this.session.sessionId,
      sequence: sequence.toString(),
    };
    const nonce = Buffer.alloc(12);
    this.session.sendPrefix.copy(nonce, 0);
    nonce.writeBigUInt64BE(sequence, 4);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.session.sendKey, nonce);
    cipher.setAAD(Buffer.from(canonical(header)));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Object.freeze({
      ...header,
      nonce: nonce.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    });
  }

  decrypt(envelope) {
    if (this.state !== 'established' || !this.session) {
      return { accepted: false, reason: 'secure_channel_not_established' };
    }
    if (!envelope || envelope.protocol !== PROTOCOL ||
        envelope.sender !== this.peer.nodeId ||
        envelope.recipient !== this.identity.nodeId ||
        envelope.sessionId !== this.session.sessionId ||
        typeof envelope.sequence !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(envelope.sequence) ||
        typeof envelope.nonce !== 'string' ||
        typeof envelope.ciphertext !== 'string' ||
        typeof envelope.tag !== 'string') {
      return { accepted: false, reason: 'invalid_secure_envelope' };
    }
    const sequence = BigInt(envelope.sequence);
    if (sequence > 0xffffffffffffffffn) return { accepted: false, reason: 'invalid_sequence' };
    if (this.receiveHighest >= 0n && sequence + REPLAY_WINDOW <= this.receiveHighest) {
      return { accepted: false, reason: 'replay_or_too_old' };
    }
    const nonce = Buffer.alloc(12);
    this.session.receivePrefix.copy(nonce, 0);
    nonce.writeBigUInt64BE(sequence, 4);
    let suppliedNonce;
    try { suppliedNonce = Buffer.from(envelope.nonce, 'base64'); } catch (_) {
      return { accepted: false, reason: 'invalid_nonce' };
    }
    if (!suppliedNonce.equals(nonce)) return { accepted: false, reason: 'nonce_mismatch' };
    const header = {
      protocol: envelope.protocol,
      sender: envelope.sender,
      recipient: envelope.recipient,
      sessionId: envelope.sessionId,
      sequence: envelope.sequence,
    };
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.session.receiveKey, nonce);
      decipher.setAAD(Buffer.from(canonical(header)));
      decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
        decipher.final(),
      ]);
      if (plaintext.length > MAX_MESSAGE_BYTES) return { accepted: false, reason: 'message_too_large' };
      let value;
      try { value = JSON.parse(plaintext.toString('utf8')); } catch (_) {
        return { accepted: false, reason: 'invalid_plaintext' };
      }
      if (this.receiveHighest < sequence) {
        const shift = this.receiveHighest < 0n ? REPLAY_WINDOW : sequence - this.receiveHighest;
        this.receiveBitmap = shift >= REPLAY_WINDOW
          ? 1n
          : ((this.receiveBitmap << shift) | 1n) & REPLAY_MASK;
        this.receiveHighest = sequence;
      } else {
        const offset = this.receiveHighest - sequence;
        const bit = 1n << offset;
        if ((this.receiveBitmap & bit) !== 0n) return { accepted: false, reason: 'replay' };
        this.receiveBitmap |= bit;
      }
      return { accepted: true, value, sequence: sequence.toString() };
    } catch (_) {
      return { accepted: false, reason: 'authentication_failed' };
    }
  }

  health() {
    return {
      state: this.state,
      localHelloAcknowledged: this.localHelloAcknowledged,
      peerNodeId: this.peer.nodeId,
      sessionId: this.session ? this.session.sessionId : null,
      sendSequence: this.sendSequence.toString(),
      receiveHighest: this.receiveHighest.toString(),
    };
  }
}

module.exports = { SecureChannel, SECURE_CHANNEL_PROTOCOL: PROTOCOL };
