'use strict';

const fs = require('fs');
const path = require('path');
const { canonicalJSON, deepClone, hashObject } = require('../../kernel/canonical');
const { validateEventShape } = require('../../kernel/recovery');
const { syncWriteAtomic } = require('../../persistence/persistence');

const CONTRACT_VERSION = 1;
const STORE_SCHEMA_VERSION = 1;
const ACTIVE_INGRESS_LOCKS = new Map();
const STATES = Object.freeze({ CREATED: 'created', RUNNING: 'running', CLOSING: 'closing', CLOSED: 'closed' });
const EVENT_STATES = Object.freeze({
  ACCEPTED: 'accepted',
  DELIVERED: 'delivered',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  FAILED: 'failed',
  REJECTED: 'rejected',
});

class SubsystemIngress {
  #kernelTrustToken;

  constructor({
    domain,
    allowedEventTypes,
    allowedSources = ['kernel'],
    kernelTrustToken = null,
    maxRecords = 2048,
    shutdownTimeoutMs = 5000,
    dataDir = null,
    fsAdapter = fs,
  }) {
    this.domain = domain;
    this.allowedEventTypes = new Set(allowedEventTypes);
    this.allowedSources = new Set(allowedSources);
    this.#kernelTrustToken = kernelTrustToken;
    this.maxRecords = boundedInt(maxRecords, 2048, 1, 100000);
    this.shutdownTimeoutMs = boundedInt(shutdownTimeoutMs, 5000, 1, 120000);
    this.fs = fsAdapter;
    this.statePath = dataDir ? path.join(path.resolve(dataDir), `${domain}-ingress.json`) : null;
    this.lockPath = this.statePath ? path.join(path.dirname(this.statePath), `${domain}-ingress.lock`) : null;
    this.recoveryGatePath = this.statePath ? path.join(path.dirname(this.statePath), `${domain}-ingress.recovery.gate`) : null;
    this.writerClaimPath = this.statePath
      ? path.join(path.dirname(this.statePath), `${domain}-ingress.writer-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.claim`)
      : null;
    this.writerClaimOwned = false;
    this.lockToken = null;
    this.state = STATES.CREATED;
    this.handlers = new Map();
    this.records = new Map();
    this.lastSequence = new Map();
    this.processedCursor = new Map();
    this.queue = [];
    this.processing = false;
    this.activeHandlers = 0;
    this.nextToken = 0;
    this._pumpPromise = null;
    this.counters = { accepted: 0, delivered: 0, processed: 0, failed: 0, rejected: 0, duplicate: 0 };
    if (this.statePath) this._acquireStoreLock();
    try {
      this._loadState();
    } catch (error) {
      this._releaseStoreLock();
      throw error;
    }
  }

  subscribe(handler, options = {}) {
    if (this.state === STATES.CLOSING || this.state === STATES.CLOSED) {
      throw ingressError('ingress.closed', `${this.domain} ingress is ${this.state}`);
    }
    if (typeof handler !== 'function') throw new TypeError('ingress handler must be a function');
    const id = options.id || `${this.domain}_handler_${this.nextToken + 1}`;
    if (this.handlers.has(id)) throw new Error(`ingress handler already registered: ${id}`);
    const registration = { id, token: ++this.nextToken, handler };
    this.handlers.set(id, registration);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      if (this.handlers.get(id)?.token !== registration.token) return false;
      return this.handlers.delete(id);
    };
  }

  async accept(message, senderContext = null) {
    void senderContext;
    return this._reject(extractId(message), 'ingress.trusted_boundary_required',
      'events must arrive through the trusted KernelEventAdapter route');
  }

  async acceptFromKernel(message, kernelTrustToken) {
    if (!this.#kernelTrustToken || kernelTrustToken !== this.#kernelTrustToken) {
      return this._reject(extractId(message), 'ingress.trusted_boundary_required',
        'internal kernel-origin capability required');
    }
    if (this.state === STATES.CLOSING || this.state === STATES.CLOSED) {
      return this._reject(extractId(message), 'ingress.closed', `ingress is ${this.state}`);
    }
    const validation = this._validate(message);
    if (!validation.ok) return this._reject(validation.eventId, validation.code, validation.message);

    const { envelope, fingerprint, sourceKey } = validation;
    const existing = this.records.get(envelope.eventId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        return this._reject(envelope.eventId, 'event.id_conflict', 'eventId reused with different content');
      }
      this.counters.duplicate += 1;
      return { status: 'duplicate', eventId: envelope.eventId, processingStatus: existing.status };
    }
    if (!this._makeRoom()) return this._reject(envelope.eventId, 'ingress.capacity', 'ingress result capacity is full');

    const previous = this.lastSequence.get(sourceKey);
    if (previous && (envelope.seq <= previous.seq ||
        envelope.tick < previous.tick || envelope.simTimeMs < previous.simTimeMs)) {
      return this._reject(envelope.eventId, 'event.sequence_out_of_order', 'event sequence/time moved backwards');
    }
    const previousSequence = this.lastSequence.get(sourceKey);
    this.lastSequence.set(sourceKey, {
      seq: envelope.seq,
      tick: envelope.tick,
      simTimeMs: envelope.simTimeMs,
    });

    const record = {
      eventId: envelope.eventId,
      fingerprint,
      status: EVENT_STATES.ACCEPTED,
      source: deepClone(envelope.source),
      seq: envelope.seq,
      contractVersion: message.contractVersion,
      sourceKey,
      recipientIds: [...this.handlers.keys()],
      deliveredHandlerIds: new Set(),
      recipients: [],
      deliveredTokens: new Set(),
      failures: [],
      acceptedAt: Date.now(),
      _envelope: deepClone(envelope),
    };
    this.records.set(envelope.eventId, record);
    this.counters.accepted += 1;
    try {
      this._persistState();
    } catch (error) {
      this.records.delete(envelope.eventId);
      if (previousSequence) this.lastSequence.set(sourceKey, previousSequence);
      else this.lastSequence.delete(sourceKey);
      this.counters.accepted -= 1;
      throw ingressError('ingress.persistence_failed', `could not persist accepted event: ${error.message}`);
    }
    if (record.recipientIds.length) {
      record.recipients = record.recipientIds
        .map((id) => this.handlers.get(id))
        .filter(Boolean);
      if (record.recipients.length !== record.recipientIds.length) {
        record.recipients = [];
        record.recipientIds = [];
      } else {
        const previousStatus = record.status;
        this.counters.delivered += 1;
        record.status = EVENT_STATES.DELIVERED;
        try {
          this._persistState();
        } catch (error) {
          this.counters.delivered -= 1;
          record.status = previousStatus;
          record.recipients = [];
          record.recipientIds = [];
          throw ingressError('ingress.persistence_failed', `could not persist delivery intent: ${error.message}`);
        }
      }
    }
    if (record.recipients.length) {
      this.state = STATES.RUNNING;
      this.queue.push({ record, envelope: deepClone(envelope) });
      if (this.failedCount() === 0) this._pump();
    }
    return { status: EVENT_STATES.ACCEPTED, processingStatus: record.status, eventId: envelope.eventId };
  }

  getReceipt(eventId) {
    const record = this.records.get(eventId);
    return record ? snapshotRecord(record) : null;
  }

  async dispatchAccepted(eventId) {
    if (this.state === STATES.CLOSING || this.state === STATES.CLOSED) {
      return { status: this.state, eventId };
    }
    const record = this.records.get(eventId);
    if (!record || record.status !== EVENT_STATES.ACCEPTED) {
      return { status: record ? record.status : EVENT_STATES.REJECTED, eventId };
    }
    if (!record.recipients.length) {
      const recipientIds = record.recipientIds && record.recipientIds.length
        ? record.recipientIds
        : [...this.handlers.keys()];
      record.recipients = recipientIds.map((id) => this.handlers.get(id)).filter(Boolean);
      if (record.recipients.length !== recipientIds.length) {
        return { status: EVENT_STATES.ACCEPTED, eventId, missingHandlers: recipientIds.filter((id) => !this.handlers.has(id)) };
      }
      record.recipientIds = recipientIds;
    }
    if (!record.recipients.length) return { status: EVENT_STATES.ACCEPTED, eventId };
    const previousStatus = record.status;
    record.status = EVENT_STATES.DELIVERED;
    this.counters.delivered += 1;
    try {
      this._persistState();
    } catch (error) {
      record.status = previousStatus;
      this.counters.delivered -= 1;
      throw ingressError('ingress.persistence_failed', `could not persist delivery intent: ${error.message}`);
    }
    this.state = STATES.RUNNING;
    this.queue.push({ record, envelope: deepClone(record._envelope) });
    if (this.failedCount() > 0) return { status: EVENT_STATES.ACCEPTED, eventId };
    await this._pump();
    return { status: record.status, eventId };
  }

  async dispatchPending() {
    const results = [];
    for (const record of this.records.values()) {
      if (record.status === EVENT_STATES.ACCEPTED) {
        results.push(await this.dispatchAccepted(record.eventId));
      }
    }
    return results;
  }

  getCheckpoint() {
    let checkpoint = 0;
    for (const value of this.processedCursor.values()) checkpoint = Math.max(checkpoint, value.seq);
    return checkpoint;
  }

  async retryFailed(eventId) {
    if (this.state !== STATES.RUNNING && this.state !== STATES.CLOSING) {
      return { status: this.state, retried: 0, pending: this.counters.failed };
    }
    if (this.processing) await this._pumpPromise;
    if (this.state !== STATES.RUNNING && this.state !== STATES.CLOSING) {
      return { status: this.state, retried: 0, pending: this.counters.failed };
    }
    const record = eventId ? this.records.get(eventId) : null;
    const retryRecords = record
      ? (record.status === EVENT_STATES.FAILED ? [record] : [])
      : [...this.records.values()].filter((item) => item.status === EVENT_STATES.FAILED);
    const retryQueue = [];
    for (const item of retryRecords) {
      const previousStatus = item.status;
      item.status = EVENT_STATES.ACCEPTED;
      item.failures = [];
      item.recipients = (item.recipientIds || [])
        .map((id) => this.handlers.get(id))
        .filter(Boolean);
      if (item.recipientIds && item.recipients.length !== item.recipientIds.length) {
        item.status = previousStatus;
        continue;
      }
      const sourceEnvelope = item._envelope;
      if (sourceEnvelope) retryQueue.push({ record: item, envelope: deepClone(sourceEnvelope) });
    }
    try {
      this._persistState();
    } catch (error) {
      for (const item of retryRecords) {
        if (item.status === EVENT_STATES.ACCEPTED) item.status = EVENT_STATES.FAILED;
      }
      throw ingressError('ingress.persistence_failed', `could not persist retry intent: ${error.message}`);
    }
    this.queue.unshift(...retryQueue);
    await this._pump();
    return { status: this.state, retried: retryRecords.length, pending: this.counters.failed };
  }

  async drain() {
    if (this.processing) await this._pumpPromise;
    else if (this.queue.length && (this.state === STATES.RUNNING || this.state === STATES.CLOSING) &&
        this.failedCount() === 0) await this._pump();
    return this.stats();
  }

  async stop(options = {}) {
    if (this.state === STATES.CLOSED) return this._stopResult(false);
    this.state = STATES.CLOSING;
    const timeoutMs = boundedInt(options.timeoutMs, this.shutdownTimeoutMs, 1, 120000);
    if (!this.processing && this.queue.length && this.failedCount() === 0) this._pump();
    const work = this.processing ? this._pumpPromise : Promise.resolve();
    let timer;
    const completed = await Promise.race([
      work.then(() => true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
    if (timer) clearTimeout(timer);
    if (!completed) return this._stopResult(true, timeoutMs);
    if (this.queue.length === 0 && this.failedCount() === 0 && this._pendingAcceptedCount() === 0) {
      this._finalizeClosed();
    }
    return this._stopResult(false);
  }

  stats() {
    const pendingEventIds = this._pendingEventIds();
    return {
      domain: this.domain,
      state: this.state,
      ...this.counters,
      handlers: this.handlers.size,
      queued: this.queue.length,
      activeHandlers: this.activeHandlers,
      failedPending: this.failedCount(),
      pendingEvents: pendingEventIds.length,
      pendingEventIds,
    };
  }

  _stopResult(timedOut, timeoutMs) {
    return {
      ...this.stats(),
      timedOut,
      closed: this.state === STATES.CLOSED,
      timeoutMs: timedOut ? timeoutMs : undefined,
    };
  }

  _pendingEventIds() {
    const pending = [...this.records.values()].filter((record) =>
      record.status === EVENT_STATES.FAILED || record.status === EVENT_STATES.ACCEPTED ||
      record.status === EVENT_STATES.DELIVERED || record.status === EVENT_STATES.PROCESSING
    );
    return pending.map((record) => record.eventId);
  }

  _validate(message) {
    const eventId = extractId(message);
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return invalid('ingress.message_invalid', 'ingress message must be an object', eventId);
    }
    if (message.contractVersion !== CONTRACT_VERSION) {
      return invalid('ingress.version_unsupported', `unsupported ingress contract version: ${message.contractVersion}`, eventId);
    }
    const envelope = message.event;
    try {
      validateEventShape(envelope);
    } catch (error) {
      return invalid('ingress.envelope_invalid', error.message, eventId);
    }
    if (typeof envelope.eventId !== 'string' || envelope.eventId.length > 160) {
      return invalid('ingress.event_id_invalid', 'eventId is invalid', eventId);
    }
    if (!this.allowedSources.has(envelope.source?.kind)) {
      return invalid('ingress.source_forbidden', 'event source is not allowed for this ingress', envelope.eventId);
    }
    if (!this.allowedEventTypes.has(envelope.type)) {
      return invalid('ingress.type_forbidden', 'event type is not allowed for this ingress', envelope.eventId);
    }
    if (!Number.isSafeInteger(envelope.seq) || envelope.seq <= 0 ||
        !Number.isSafeInteger(envelope.tick) || envelope.tick < 0 ||
        !Number.isFinite(envelope.simTimeMs) || envelope.simTimeMs < 0) {
      return invalid('ingress.sequence_invalid', 'event sequence or time fields are invalid', envelope.eventId);
    }
    const sourceKey = `${envelope.source.kind}:${envelope.source.id || envelope.source.name || ''}`;
    return {
      ok: true,
      envelope,
      sourceKey,
      fingerprint: hashObject({ contractVersion: message.contractVersion, event: envelope }),
    };
  }

  _reject(eventId, code, message) {
    this.counters.rejected += 1;
    const result = { status: EVENT_STATES.REJECTED, eventId: eventId || null, code, message };
    if (eventId && !this.records.has(eventId) && this._makeRoom()) {
      this.records.set(eventId, { eventId, status: EVENT_STATES.REJECTED, code, message, rejectedAt: Date.now() });
      try {
        this._persistState();
      } catch (error) {
        this.records.delete(eventId);
        this.counters.rejected -= 1;
        throw ingressError('ingress.persistence_failed', `could not persist rejection: ${error.message}`);
      }
    }
    return result;
  }

  _makeRoom() {
    while (this.records.size >= this.maxRecords) {
      const removable = [...this.records].find(([, record]) =>
        record.status === EVENT_STATES.PROCESSED || record.status === EVENT_STATES.REJECTED
      );
      if (!removable) return false;
      this.records.delete(removable[0]);
    }
    return true;
  }

  async _pump() {
    if (this.processing) return this._pumpPromise;
    if (!this.queue.length) return;
    this.processing = true;
    const work = (async () => {
      try {
        while (this.queue.length) {
          const { record, envelope } = this.queue[0];
          const previousStatus = record.status;
          record.status = EVENT_STATES.DELIVERED;
          record._envelope = deepClone(envelope);
          record.failures = [];
          try {
            record.status = EVENT_STATES.PROCESSING;
            this._persistState();
          } catch (error) {
            record.status = previousStatus;
            throw error;
          }
          for (const recipient of record.recipients) {
            if (record.deliveredHandlerIds.has(recipient.id)) continue;
            this.activeHandlers += 1;
            try {
              await recipient.handler(deepClone(envelope));
              record.deliveredTokens.add(recipient.token);
              record.deliveredHandlerIds.add(recipient.id);
              try {
                this._persistState();
              } catch (error) {
                record.deliveredTokens.delete(recipient.token);
                record.deliveredHandlerIds.delete(recipient.id);
                throw error;
              }
            } catch (error) {
              record.failures.push({ handlerId: recipient.id, code: error.code || 'handler.failed', message: error.message });
            } finally {
              this.activeHandlers -= 1;
            }
          }
          if (record.failures.length) {
            const previousStatus = record.status;
            record.status = EVENT_STATES.FAILED;
            this.counters.failed += 1;
            try {
              this._persistState();
            } catch (error) {
              this.counters.failed -= 1;
              record.status = previousStatus;
              throw error;
            }
            this.queue.shift();
            // Preserve source order until the failed event's failed recipients retry.
            break;
          } else {
            const previousStatus = record.status;
            const previousProcessed = this.counters.processed;
            record.status = EVENT_STATES.PROCESSED;
            this.counters.processed += 1;
            const previous = this.processedCursor.get(record.sourceKey);
            if (!previous || record.seq > previous.seq) {
              this.processedCursor.set(record.sourceKey, {
                seq: record.seq,
                tick: envelope.tick,
                simTimeMs: envelope.simTimeMs,
              });
            }
            try {
              this._persistState();
            } catch (error) {
              record.status = previousStatus;
              this.counters.processed = previousProcessed;
              if (previous) this.processedCursor.set(record.sourceKey, previous);
              else this.processedCursor.delete(record.sourceKey);
              throw error;
            }
            this.queue.shift();
          }
        }
      } finally {
        this.processing = false;
        this._pumpPromise = null;
        if (this.state === STATES.CLOSING && this.queue.length === 0 &&
            this.failedCount() === 0 && this._pendingAcceptedCount() === 0) this._finalizeClosed();
      }
    })();
    this._pumpPromise = work.catch((error) => {
      this.counters.failed += 1;
      this.processing = false;
      this._pumpPromise = null;
      if (this.state === STATES.CLOSING && this.queue.length === 0 &&
          this.failedCount() === 0 && this._pendingAcceptedCount() === 0) this._finalizeClosed();
      return { internalError: error.message };
    });
    return this._pumpPromise;
  }

  _finalizeClosed() {
    this.state = STATES.CLOSED;
    this.handlers.clear();
    this._releaseStoreLock();
  }

  failedCount() {
    return [...this.records.values()].filter((record) => record.status === EVENT_STATES.FAILED).length;
  }

  _pendingAcceptedCount() {
    return [...this.records.values()].filter((record) =>
      record.status === EVENT_STATES.ACCEPTED || record.status === EVENT_STATES.DELIVERED ||
      record.status === EVENT_STATES.PROCESSING
    ).length;
  }

  _loadState() {
    if (!this.statePath || !this.fs.existsSync(this.statePath)) return;
    let saved;
    try {
      saved = JSON.parse(this.fs.readFileSync(this.statePath, 'utf8'));
    } catch (error) {
      throw ingressError('ingress.state_corrupt', `cannot read ingress state for ${this.domain}: ${error.message}`);
    }
    if (!saved || saved.schemaVersion !== STORE_SCHEMA_VERSION || saved.domain !== this.domain ||
        !Array.isArray(saved.records) || !Array.isArray(saved.lastSequence) ||
        !Array.isArray(saved.processedCursor) || !saved.counters ||
        saved.checksumSha256 !== hashObject({
          schemaVersion: saved.schemaVersion,
          domain: saved.domain,
          records: saved.records,
          lastSequence: saved.lastSequence,
          processedCursor: saved.processedCursor,
          counters: saved.counters,
        })) {
      throw ingressError('ingress.state_corrupt', `ingress state checksum/schema invalid for ${this.domain}`);
    }
    if (saved.records.length > this.maxRecords) {
      throw ingressError('ingress.state_limit', `persisted ingress state exceeds maxRecords for ${this.domain}`);
    }
    for (const [key, value] of saved.lastSequence) {
      if (typeof key !== 'string' || !validCursor(value)) {
        throw ingressError('ingress.state_corrupt', `invalid sequence checkpoint for ${this.domain}`);
      }
      this.lastSequence.set(key, value);
    }
    for (const [key, value] of saved.processedCursor) {
      if (typeof key !== 'string' || !validCursor(value)) {
        throw ingressError('ingress.state_corrupt', `invalid processed checkpoint for ${this.domain}`);
      }
      this.processedCursor.set(key, value);
    }
    for (const item of saved.records) {
      if (!item || typeof item.eventId !== 'string' || !Object.values(EVENT_STATES).includes(item.status)) {
        throw ingressError('ingress.state_corrupt', `invalid persisted receipt for ${this.domain}`);
      }
      const status = item.status === EVENT_STATES.PROCESSED || item.status === EVENT_STATES.REJECTED
        ? item.status
        : EVENT_STATES.ACCEPTED;
      this.records.set(item.eventId, {
        ...deepClone(item),
        status,
        recipients: [],
        recipientIds: Array.isArray(item.recipientIds) ? item.recipientIds : [],
        deliveredHandlerIds: new Set(Array.isArray(item.deliveredHandlerIds) ? item.deliveredHandlerIds : []),
        deliveredTokens: new Set(),
        _envelope: item.envelope ? deepClone(item.envelope) : null,
        failures: Array.isArray(item.failures) ? deepClone(item.failures) : [],
      });
    }
    for (const key of Object.keys(this.counters)) {
      if (Number.isSafeInteger(saved.counters[key]) && saved.counters[key] >= 0) {
        this.counters[key] = saved.counters[key];
      }
    }
  }

  _acquireStoreLock() {
    const resolvedPath = path.resolve(this.lockPath);
    this.fs.mkdirSync(path.dirname(this.lockPath), { recursive: true });
    const claim = {
      schemaVersion: 1,
      pid: process.pid,
      token: `${process.pid}:${Date.now()}:${Math.random().toString(16).slice(2)}`,
      domain: this.domain,
      statePath: path.resolve(this.statePath),
      acquiredAtWallMs: Date.now(),
    };
    let claimFd;
    try {
      this._assertNoBackupCaptureGate();
      this._assertNoRecoveryGate();
      claimFd = this.fs.openSync(this.writerClaimPath, 'wx', 0o600);
      this.writerClaimOwned = true;
      this.fs.writeFileSync(claimFd, canonicalJSON(claim), 'utf8');
      this.fs.fsyncSync(claimFd);
      this.fs.closeSync(claimFd);
      claimFd = undefined;
      this._assertNoRecoveryGate();
      this._assertNoBackupCaptureGate();
      this._assertNoRestoreFence();
      if (ACTIVE_INGRESS_LOCKS.has(resolvedPath)) {
        throw ingressError('ingress.store_locked', `ingress store already has a writer in this process: ${this.domain}`);
      }
      const lock = { ...claim };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let fd;
        let createdLock = false;
        try {
          fd = this.fs.openSync(this.lockPath, 'wx', 0o600);
          createdLock = true;
          this.fs.writeFileSync(fd, canonicalJSON(lock), 'utf8');
          this.fs.fsyncSync(fd);
          this.fs.closeSync(fd);
          fd = undefined;
          this._assertNoRecoveryGate();
          this._assertNoBackupCaptureGate();
          this._assertNoRestoreFence();
          this.lockToken = lock.token;
          ACTIVE_INGRESS_LOCKS.set(resolvedPath, lock.token);
          return;
        } catch (error) {
          if (fd !== undefined) {
            try { this.fs.closeSync(fd); } catch (_) {}
          }
          if (createdLock) {
            try {
              const current = JSON.parse(this.fs.readFileSync(this.lockPath, 'utf8'));
              if (current.token === lock.token) this.fs.unlinkSync(this.lockPath);
            } catch (cleanupError) {
              if (cleanupError.code !== 'ENOENT') {
                try { error.cleanupError = cleanupError; } catch (_) {}
              }
            }
          }
          if (error.code !== 'EEXIST') throw error;
          let existing;
          try {
            existing = JSON.parse(this.fs.readFileSync(this.lockPath, 'utf8'));
          } catch (readError) {
            throw ingressError('ingress.lock_corrupt', `cannot verify ingress writer lock: ${readError.message}`);
          }
          if (!existing || existing.schemaVersion !== 1 || !Number.isSafeInteger(existing.pid) ||
              existing.pid <= 0 || typeof existing.token !== 'string' ||
              existing.statePath !== path.resolve(this.statePath)) {
            throw ingressError('ingress.lock_corrupt', 'ingress writer lock has invalid owner metadata');
          }
          if (isPidAlive(existing.pid)) {
            throw ingressError('ingress.store_locked', `ingress store is owned by live pid ${existing.pid}`);
          }
          throw ingressError('ingress.lock_stale_requires_recovery',
            'ingress lock owner is no longer alive; use the guarded offline recovery utility');
        }
      }
      throw ingressError('ingress.store_locked', `could not acquire ingress writer lock: ${this.domain}`);
    } catch (error) {
      if (claimFd !== undefined) {
        try { this.fs.closeSync(claimFd); } catch (_) {}
      }
      this._releaseWriterClaim();
      if (typeof error.code === 'string' && error.code.startsWith('ingress.')) throw error;
      throw ingressError('ingress.lock_failed', `cannot acquire ingress writer lock: ${error.message}`);
    }
  }

  _assertNoRecoveryGate() {
    try {
      this.fs.lstatSync(this.recoveryGatePath);
      throw ingressError('ingress.recovery_in_progress', `ingress recovery is fenced for ${this.domain}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  _assertNoBackupCaptureGate() {
    const ingressDir = path.dirname(path.resolve(this.statePath));
    const candidates = [
      path.join(ingressDir, 'galaxy.backup.capture.lock'),
      path.join(path.dirname(ingressDir), 'galaxy.backup.capture.lock'),
    ];
    if (candidates.some((filePath) => this.fs.existsSync(filePath))) {
      throw ingressError('ingress.backup_capture_in_progress',
        'ingress data is fenced for quiescent backup capture');
    }
  }

  _releaseWriterClaim() {
    if (!this.writerClaimOwned) return;
    try { this.fs.unlinkSync(this.writerClaimPath); } catch (error) {
      if (error.code !== 'ENOENT') { /* stale claims remain fail-closed */ }
    } finally {
      this.writerClaimOwned = false;
    }
  }

  _assertNoRestoreFence() {
    const ingressDir = path.dirname(path.resolve(this.statePath));
    const candidates = [
      path.join(ingressDir, 'galaxy.restore.lock'),
      path.join(path.dirname(ingressDir), 'galaxy.restore.lock'),
    ];
    if (candidates.some((filePath) => this.fs.existsSync(filePath))) {
      throw ingressError('ingress.restore_in_progress', 'ingress data is fenced for backup restore');
    }
  }

  _releaseStoreLock() {
    if (!this.lockPath || !this.lockToken) {
      this._releaseWriterClaim();
      return;
    }
    const resolvedPath = path.resolve(this.lockPath);
    try {
      const current = JSON.parse(this.fs.readFileSync(this.lockPath, 'utf8'));
      if (current.token === this.lockToken) this.fs.unlinkSync(this.lockPath);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        // Keep shutdown idempotent; a leftover lock is conservatively recovered by PID.
      }
    } finally {
      if (ACTIVE_INGRESS_LOCKS.get(resolvedPath) === this.lockToken) {
        ACTIVE_INGRESS_LOCKS.delete(resolvedPath);
      }
      this.lockToken = null;
      this._releaseWriterClaim();
    }
  }

  _persistState() {
    if (!this.statePath) return;
    const records = [...this.records.values()].map((record) => ({
      eventId: record.eventId,
      fingerprint: record.fingerprint || null,
      status: record.status,
      code: record.code || null,
      message: record.message || null,
      source: record.source ? deepClone(record.source) : null,
      seq: Number.isSafeInteger(record.seq) ? record.seq : null,
      contractVersion: record.contractVersion || null,
      sourceKey: record.sourceKey || null,
      recipientIds: [...(record.recipientIds || [])],
      deliveredHandlerIds: [...(record.deliveredHandlerIds || [])],
      failures: record.failures ? deepClone(record.failures) : [],
      acceptedAt: record.acceptedAt || null,
      rejectedAt: record.rejectedAt || null,
      envelope: record._envelope ? deepClone(record._envelope) : null,
    }));
    const payload = {
      schemaVersion: STORE_SCHEMA_VERSION,
      domain: this.domain,
      records,
      lastSequence: [...this.lastSequence.entries()],
      processedCursor: [...this.processedCursor.entries()],
      counters: { ...this.counters },
    };
    const saved = { ...payload, checksumSha256: hashObject(payload) };
    syncWriteAtomic(this.statePath, canonicalJSON(saved), this.fs);
  }
}

function snapshotRecord(record) {
  return {
    eventId: record.eventId,
    fingerprint: record.fingerprint,
    status: record.status,
    code: record.code,
    message: record.message,
    source: record.source,
    seq: record.seq,
    contractVersion: record.contractVersion,
    failures: record.failures ? deepClone(record.failures) : [],
  };
}

function extractId(message) {
  return message && message.event && typeof message.event.eventId === 'string' ? message.event.eventId : null;
}

function invalid(code, message, eventId) {
  return { ok: false, code, message, eventId };
}

function boundedInt(value, fallback, min, max) {
  return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function validCursor(value) {
  return value && Number.isSafeInteger(value.seq) && value.seq > 0 &&
    Number.isSafeInteger(value.tick) && value.tick >= 0 &&
    Number.isFinite(value.simTimeMs) && value.simTimeMs >= 0;
}

function ingressError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

module.exports = { SubsystemIngress, CONTRACT_VERSION, INGRESS_STATES: STATES, EVENT_STATES };
