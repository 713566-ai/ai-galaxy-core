'use strict';

const crypto = require('node:crypto');

const MAGIC = Buffer.from([0x47, 0x4e]);
const VERSION = 1;
const HEADER_BYTES = 16;
const DEFAULT_MTU = 23;
const MAX_MTU = 517;
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_FRAGMENTS = 512;

function normalizeMtu(value) {
  if (!Number.isInteger(value)) return DEFAULT_MTU;
  return Math.max(DEFAULT_MTU, Math.min(value, MAX_MTU));
}

function normalizePayload(value) {
  if (Buffer.isBuffer(value)) return Buffer.from(value);
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError('BLE payload must be a Buffer or Uint8Array');
}

function encodeMessage(value, options = {}) {
  const payload = normalizePayload(value);
  if (payload.length > MAX_MESSAGE_BYTES) throw new RangeError('BLE message exceeds the configured size limit');
  const mtu = normalizeMtu(options.mtu);
  const maxValueBytes = mtu - 3;
  const fragmentPayloadBytes = maxValueBytes - HEADER_BYTES;
  if (fragmentPayloadBytes < 1) throw new RangeError('negotiated BLE MTU cannot carry the frame header');
  const fragmentCount = Math.max(1, Math.ceil(payload.length / fragmentPayloadBytes));
  if (fragmentCount > MAX_FRAGMENTS) throw new RangeError('BLE message requires too many fragments');
  const messageId = Number.isInteger(options.messageId)
    ? options.messageId >>> 0
    : crypto.randomBytes(4).readUInt32BE(0);
  const frames = [];
  for (let index = 0; index < fragmentCount; index += 1) {
    const start = index * fragmentPayloadBytes;
    const chunk = payload.subarray(start, Math.min(payload.length, start + fragmentPayloadBytes));
    const frame = Buffer.allocUnsafe(HEADER_BYTES + chunk.length);
    MAGIC.copy(frame, 0);
    frame.writeUInt8(VERSION, 2);
    frame.writeUInt8(0, 3);
    frame.writeUInt32BE(messageId, 4);
    frame.writeUInt16BE(index, 8);
    frame.writeUInt16BE(fragmentCount, 10);
    frame.writeUInt32BE(payload.length, 12);
    chunk.copy(frame, HEADER_BYTES);
    frames.push(frame);
  }
  return Object.freeze({ messageId, fragmentCount, payloadBytes: payload.length, frames });
}

function decodeFragment(value, options = {}) {
  const frame = normalizePayload(value);
  const mtu = normalizeMtu(options.mtu);
  const maxValueBytes = mtu - 3;
  if (frame.length < HEADER_BYTES || frame.length > maxValueBytes) {
    return { accepted: false, reason: 'invalid_frame_length' };
  }
  if (!frame.subarray(0, 2).equals(MAGIC) || frame.readUInt8(2) !== VERSION ||
      frame.readUInt8(3) !== 0) {
    return { accepted: false, reason: 'invalid_frame_header' };
  }
  const messageId = frame.readUInt32BE(4);
  const fragmentIndex = frame.readUInt16BE(8);
  const fragmentCount = frame.readUInt16BE(10);
  const totalLength = frame.readUInt32BE(12);
  if (!fragmentCount || fragmentCount > MAX_FRAGMENTS || fragmentIndex >= fragmentCount ||
      totalLength > MAX_MESSAGE_BYTES) {
    return { accepted: false, reason: 'invalid_fragment_metadata' };
  }
  const payload = Buffer.from(frame.subarray(HEADER_BYTES));
  if (payload.length > maxValueBytes - HEADER_BYTES ||
      (totalLength === 0 && (fragmentCount !== 1 || payload.length !== 0)) ||
      (totalLength > 0 && payload.length === 0)) {
    return { accepted: false, reason: 'invalid_fragment_payload' };
  }
  return {
    accepted: true,
    messageId,
    fragmentIndex,
    fragmentCount,
    totalLength,
    payload,
  };
}

class BleFragmentReassembler {
  constructor(options = {}) {
    this.maxConcurrentMessages = Number.isInteger(options.maxConcurrentMessages)
      ? Math.max(1, Math.min(options.maxConcurrentMessages, 256)) : 32;
    this.maxBufferedBytes = Number.isInteger(options.maxBufferedBytes)
      ? Math.max(1024, Math.min(options.maxBufferedBytes, 4 * 1024 * 1024)) : 256 * 1024;
    this.ttlMs = Number.isInteger(options.ttlMs)
      ? Math.max(1000, Math.min(options.ttlMs, 60_000)) : 10_000;
    this.clock = typeof options.clock === 'function' ? options.clock : Date.now;
    this.messages = new Map();
    this.bufferedBytes = 0;
    this.expiredMessages = 0;
    this.rejectedFragments = 0;
  }

  prune(now = this.clock()) {
    for (const [key, entry] of this.messages) {
      if (entry.expiresAt <= now) {
        this.bufferedBytes -= entry.receivedBytes;
        this.messages.delete(key);
        this.expiredMessages += 1;
      }
    }
  }

  accept(peerId, value, options = {}) {
    if (typeof peerId !== 'string' || !peerId.trim() || peerId.length > 256) {
      this.rejectedFragments += 1;
      return { accepted: false, reason: 'invalid_peer_id' };
    }
    const fragment = decodeFragment(value, options);
    if (!fragment.accepted) {
      this.rejectedFragments += 1;
      return fragment;
    }
    const now = this.clock();
    this.prune(now);
    const key = peerId + ':' + fragment.messageId;
    let entry = this.messages.get(key);
    if (!entry) {
      if (this.messages.size >= this.maxConcurrentMessages) {
        this.rejectedFragments += 1;
        return { accepted: false, reason: 'reassembly_capacity' };
      }
      entry = {
        peerId,
        messageId: fragment.messageId,
        fragmentCount: fragment.fragmentCount,
        totalLength: fragment.totalLength,
        fragments: new Map(),
        receivedBytes: 0,
        expiresAt: now + this.ttlMs,
      };
      this.messages.set(key, entry);
    }
    if (entry.fragmentCount !== fragment.fragmentCount ||
        entry.totalLength !== fragment.totalLength) {
      this.bufferedBytes -= entry.receivedBytes;
      this.messages.delete(key);
      this.rejectedFragments += 1;
      return { accepted: false, reason: 'fragment_metadata_conflict' };
    }
    const previous = entry.fragments.get(fragment.fragmentIndex);
    if (previous) {
      if (previous.equals(fragment.payload)) {
        return { accepted: true, complete: false, duplicate: true, messageId: fragment.messageId };
      }
      this.bufferedBytes -= entry.receivedBytes;
      this.messages.delete(key);
      this.rejectedFragments += 1;
      return { accepted: false, reason: 'fragment_content_conflict' };
    }
    if (entry.receivedBytes + fragment.payload.length > entry.totalLength ||
        this.bufferedBytes + fragment.payload.length > this.maxBufferedBytes) {
      this.bufferedBytes -= entry.receivedBytes;
      this.messages.delete(key);
      this.rejectedFragments += 1;
      return { accepted: false, reason: 'reassembly_byte_limit' };
    }
    entry.fragments.set(fragment.fragmentIndex, fragment.payload);
    entry.receivedBytes += fragment.payload.length;
    entry.expiresAt = now + this.ttlMs;
    this.bufferedBytes += fragment.payload.length;
    if (entry.fragments.size !== entry.fragmentCount) {
      return { accepted: true, complete: false, duplicate: false, messageId: fragment.messageId };
    }
    if (entry.receivedBytes !== entry.totalLength) {
      this.bufferedBytes -= entry.receivedBytes;
      this.messages.delete(key);
      this.rejectedFragments += 1;
      return { accepted: false, reason: 'reassembled_length_mismatch' };
    }
    const payload = Buffer.concat(Array.from({ length: entry.fragmentCount },
      (_, index) => entry.fragments.get(index)));
    this.bufferedBytes -= entry.receivedBytes;
    this.messages.delete(key);
    return {
      accepted: true,
      complete: true,
      duplicate: false,
      messageId: fragment.messageId,
      peerId,
      payload,
    };
  }

  health() {
    return {
      pendingMessages: this.messages.size,
      bufferedBytes: this.bufferedBytes,
      maxConcurrentMessages: this.maxConcurrentMessages,
      maxBufferedBytes: this.maxBufferedBytes,
      expiredMessages: this.expiredMessages,
      rejectedFragments: this.rejectedFragments,
    };
  }

  clear() {
    this.messages.clear();
    this.bufferedBytes = 0;
  }
}

module.exports = {
  BleFragmentReassembler,
  decodeFragment,
  encodeMessage,
  BLE_FRAME_LIMITS: Object.freeze({
    headerBytes: HEADER_BYTES,
    defaultMtu: DEFAULT_MTU,
    maxMtu: MAX_MTU,
    maxMessageBytes: MAX_MESSAGE_BYTES,
    maxFragments: MAX_FRAGMENTS,
  }),
};
