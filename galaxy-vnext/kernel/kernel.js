'use strict';

const path = require('path');
const { Persistence } = require('../persistence/persistence');
const { recover } = require('./recovery');
const { createInitialWorldState, emptyStorageMeta, computeDomainStateHash, computeStorageMetaHash, computeCommitHash, validateWorldStateShape, ensureRelation, restoreRngFromState, setRngState, deepClone } = require('../domain/worldState');
const { buildEvent, EventBus } = require('../events/eventBus');
const { normalizeAndAuthorize } = require('../commands/registry');
const { ensureSchedulerState, selectNextWDRR } = require('../commands/commandQueue');
const { canonicalJSON } = require('./canonical');
const { err } = require('./errors');
const limits = require('./limits');
// Phase 4: additive agent command dispatch; kernel remains sole owner of WorldState.
const { createAgentCommandDispatcher } = require('../agents/dispatcher');

// One shared process exit handler for all live kernels (avoids listener leaks in tests / long runs).
const LIVE_KERNELS = new Set();
let EXIT_HANDLER_INSTALLED = false;
if (!EXIT_HANDLER_INSTALLED) {
  EXIT_HANDLER_INSTALLED = true;
  process.once('exit', () => {
    for (const kernel of [...LIVE_KERNELS]) {
      try { kernel.close(); } catch (_) {}
    }
  });
}

class SimulationKernel {
  constructor(options = {}) {
    this.dataDir = options.dataDir || path.join(__dirname, '..', 'data');
    this.persistence = options.persistence || new Persistence(this.dataDir, { fsAdapter: options.fsAdapter });
    this.eventBus = new EventBus();
    this.state = null;
    this.storageMeta = null;
    this.hooks = options.hooks || null; // optional crash injection hooks for tests
    this.agentCommands = createAgentCommandDispatcher({
      validateDomainCommand: (command, state, meta) => this._validateBusiness(command, state, meta),
      applyDomainCommand: (command, state, emit) => this._applyDomainCommand(state, command, emit),
    });
    this._lockToken = null;
    this._activeOwner = null;
  }

  init({ seed = 'galaxy-default-seed', worldId = 'world-1', tickStepMs = 1000 } = {}) {
    try {
      const lock = this.persistence.acquireLock();
      this._lockToken = lock.token;
      this._activeOwner = lock.record;
      Persistence.fenceOwner(this.dataDir, this._lockToken);
      LIVE_KERNELS.add(this);
      recover(this.persistence);
      if (this.persistence.hasSnapshot()) {
        this._loadSnapshot();
        return this;
      }
      const state = createInitialWorldState({ worldId, seed, tickStepMs });
      const storageMeta = emptyStorageMeta();
      ensureSchedulerState(storageMeta);
      const snapshotObj = this.persistence.buildSnapshotObject(state, storageMeta, Date.now());
      this.persistence.saveSnapshot(snapshotObj);
      this._loadSnapshot();
      return this;
    } catch (e) {
      this.close();
      throw e;
    }
  }

  close() {
    if (this._lockToken) {
      this.persistence.releaseLock(this._lockToken);
      this._lockToken = null;
    }
    if (this._activeOwner) this._activeOwner.active = false;
    this._activeOwner = null;
    LIVE_KERNELS.delete(this);
  }

  // Convenience: enqueue + drain (single-process, deterministic order by kernel queue rules).
  submitCommand(envelope, authContext) {
    this._assertState();
    if (!authContext || typeof authContext !== 'object') throw err('auth.unauthorized', 'explicit authContext required');
    const normalized = normalizeAndAuthorize(envelope, authContext);
    const existingTerminal = this._findIdempotency(normalized.commandId);
    if (existingTerminal) {
      if (existingTerminal.requestCanonicalHash !== normalized.requestCanonicalHash) {
        throw err('idempotency.key_conflict', 'commandId reused with different request');
      }
      return {
        enqueue: { status: 'duplicate', duplicateOf: 'terminal', commandId: normalized.commandId, result: deepClone(existingTerminal) },
        applied: deepClone(existingTerminal),
      };
    }

    // Fast path: when queue is empty and no pending queued commands exist,
    // atomically enqueue + apply in a single TX-APPLY transaction while preserving
    // WDRR state updates, idempotency, event chain, and S0..S8 durability.
    if (this.storageMeta.commandQueue.length === 0) {
      const fast = this._trySubmitAtomic(normalized);
      if (fast) return fast;
    }

    const enqueue = this.proposeCommand(envelope, authContext);
    let applied = null;
    if (enqueue.status === 'queued' || (enqueue.status === 'duplicate' && enqueue.duplicateOf === 'queued')) {
      for (let i = 0; i < 256; i++) {
        const r = this.applyNext();
        if (!r || r.status === 'idle') break;
        if (r.commandId === envelope.commandId) { applied = r; break; }
      }
    } else if (enqueue.status === 'duplicate' && enqueue.duplicateOf === 'terminal') {
      applied = enqueue.result;
    }
    return { enqueue, applied };
  }

  _trySubmitAtomic(normalized) {
    if (this.storageMeta.commandQueue.length >= limits.MAX_QUEUE_ITEMS) throw err('queue.full', 'command queue full');
    if (normalized.class === 'critical' && normalized.type !== 'system.advance_tick' &&
        this.storageMeta.durableIdempotency.length >= limits.IDEMPOTENCY_DURABLE_MAX) {
      throw err('idempotency.store_full', 'durable idempotency store full');
    }
    if (normalized.type === 'system.advance_tick' && normalized.expectedTick !== this.state.meta.tick) {
      throw err('conflict.stale_tick', `expectedTick ${normalized.expectedTick} != current ${this.state.meta.tick}`);
    }

    const queueItem = {
      ...normalized,
      receivedSeq: this.storageMeta.nextReceivedSeq,
      enqueuedTick: this.state.meta.tick,
    };
    const itemBytes = Buffer.byteLength(canonicalJSON(queueItem), 'utf8');
    if (itemBytes > limits.MAX_QUEUE_ITEM_BYTES) throw err('command.too_large', 'queue item exceeds 4096 bytes');

    // Pre-compaction before applying if over high-water (matches applyNext).
    if (this.storageMeta.retainedEventCount > limits.COMPACTION_HIGH_WATER) {
      this._ensureCompactionIfNeeded();
    }

    const draft = deepClone(this.state);
    const draftMeta = deepClone(this.storageMeta);
    ensureSchedulerState(draftMeta);
    draftMeta.nextReceivedSeq += 1;
    draftMeta.commandQueue.push(queueItem);
    if (this._queueBytes(draftMeta.commandQueue) > limits.MAX_QUEUE_BYTES) {
      throw err('queue.bytes_limit', 'queue bytes limit exceeded');
    }

    const selected = selectNextWDRR(draftMeta);
    if (!selected || selected.commandId !== queueItem.commandId) return null;

    const prevHashes = this.persistence.computeSnapshotHashes(this.state, this.storageMeta);
    const txId = `tx_apply_${selected.commandId}_${this.storageMeta.lastCommittedEventSeq}`;
    const result = this._applyCommandToDraft(draft, draftMeta, selected, txId, prevHashes.domainStateHash);

    // If any pre-commit hard limit requires fallback/rejection handling, defer to standard path.
    if (draftMeta.retainedEventCount > limits.MAX_RETAINED_EVENTS_COMMITTED_HARD) return null;
    if (result.events.length > limits.MAX_EVENTS_PER_TX) return null;
    const eventsBytes = Buffer.byteLength(result.events.map(e => canonicalJSON(e)).join('\n') + (result.events.length ? '\n' : ''), 'utf8');
    if (eventsBytes > limits.MAX_EVENT_LOG_BYTES_HARD) return null;
    if (eventsBytes > 0 && this._eventLogBytes() + eventsBytes > limits.MAX_EVENT_LOG_BYTES_HARD) return null;
    if (eventsBytes > limits.MAX_TX_EVENTS_BYTES) throw err('tx.events_limit', 'tx events bytes exceeded');
    for (const e of result.events) {
      if (Buffer.byteLength(canonicalJSON(e), 'utf8') > limits.MAX_EVENT_BYTES) throw err('tx.events_limit', 'single event too large');
    }

    const nextMeta = draftMeta;
    nextMeta.lastTxId = txId;
    const journalBase = {
      kind: 'TX-APPLY',
      txId,
      commandId: selected.commandId,
      requestCanonicalHash: selected.requestCanonicalHash,
      prevDomainStateHash: prevHashes.domainStateHash,
      prevStorageMetaHash: prevHashes.storageMetaHash,
      prevBaseSeq: this.storageMeta.baseSeq,
      prevLastCommittedEventSeq: this.storageMeta.lastCommittedEventSeq,
    };
    let proj;
    try { proj = this._assertProjectionFits(draft, nextMeta, result.events, journalBase); }
    catch (e) {
      if (e.code === 'limit.snapshot_hard' || e.code === 'limit.journal_hard') return null;
      throw e;
    }

    const commit = this.persistence.commitTx({
      nextState: draft,
      nextStorageMeta: nextMeta,
      events: result.events,
      journalBase,
      hooks: this.hooks,
      prepared: proj.prepared,
    });
    this._adoptCommittedSnapshot(commit.snapshotObj);
    if (this._compactionNeeded()) this._ensureCompactionIfNeeded();
    for (const ev of result.events) this.eventBus.publish(ev);

    return {
      enqueue: { status: 'queued', commandId: queueItem.commandId, receivedSeq: queueItem.receivedSeq, queueLength: 1 },
      applied: {
        status: result.status,
        commandId: selected.commandId,
        type: selected.type,
        events: result.events.length,
        code: result.code || 'ok',
        hash: commit.snapshotObj.domainStateHash,
      },
    };
  }

  tick(authContext = { role: 'system', sourceKind: 'system', sourceId: 'local-tick', tokenId: 'system', scopes: ['system:tick'] }) {
    this._assertState();
    const commandId = `cmd_tick_${this.state.meta.tick + 1}_${this.state.meta.worldId}`;
    return this.submitCommand({
      commandId,
      type: 'system.advance_tick',
      expectedTick: this.state.meta.tick,
      payload: {},
      meta: { traceId: commandId },
    }, authContext);
  }

  _adoptCommittedSnapshot(snapshotObj) {
    if (!snapshotObj || !snapshotObj.domainState || !snapshotObj.storageMeta) {
      return this._loadSnapshot();
    }
    const shapeErr = validateWorldStateShape(snapshotObj.domainState);
    if (shapeErr) throw err('recovery.hash_mismatch', `invalid state: ${shapeErr}`);
    // snapshotObj.domainState and snapshotObj.storageMeta are already isolated deepClones
    // produced in S0 and verified by commitTx before durable S7+S8 completion.
    this.state = snapshotObj.domainState;
    this.storageMeta = snapshotObj.storageMeta;
  }

  _loadSnapshot() {
    const snap = this.persistence.loadSnapshot();
    if (!snap) throw err('recovery.snapshot_missing', 'snapshot missing');
    const shapeErr = validateWorldStateShape(snap.domainState);
    if (shapeErr) throw err('recovery.hash_mismatch', `invalid state: ${shapeErr}`);
    const domainStateHash = computeDomainStateHash(snap.domainState);
    const storageMetaHash = computeStorageMetaHash(snap.storageMeta);
    const commitHash = computeCommitHash(domainStateHash, storageMetaHash);
    if (domainStateHash !== snap.domainStateHash || storageMetaHash !== snap.storageMetaHash || commitHash !== snap.commitHash) {
      throw err('recovery.hash_mismatch', 'snapshot hash mismatch');
    }
    this.state = deepClone(snap.domainState);
    this.storageMeta = deepClone(snap.storageMeta);
  }

  getState() { return deepClone(this.state); }
  getStorageMeta() { return deepClone(this.storageMeta); }
  getEvents(afterSeq = 0, limit = 100) {
    const { events } = this.persistence.loadEvents();
    return events.filter(e => e.seq > afterSeq).slice(0, Math.max(0, Math.min(limit, 1000)));
  }
  getAgents() { return deepClone(Object.values(this.state.agents)); }
  getEmpires() { return deepClone(Object.values(this.state.empires)); }
  getAgentStatus(agentId) {
    const rec = this.state && this.state.agentCivilization && this.state.agentCivilization.agents && this.state.agentCivilization.agents[agentId];
    return rec ? deepClone(rec.status) : null;
  }

  _assertState() {
    if (this._activeOwner && !this._activeOwner.active) throw err('kernel.fenced', 'kernel instance fenced by a newer writer');
    if (!this.state || !this.storageMeta) throw err('kernel.not_initialized', 'kernel not initialized');
  }

  _queueBytes(queue) { return Buffer.byteLength(canonicalJSON(queue), 'utf8'); }
  _snapshotProjectedBytes(nextState, nextStorageMeta) {
    const snap = this.persistence.buildSnapshotObject(nextState, nextStorageMeta, 0);
    return Buffer.byteLength(canonicalJSON(snap), 'utf8');
  }
  _journalProjectedBytes(nextState, nextStorageMeta, events = []) {
    const snap = this.persistence.buildSnapshotObject(nextState, nextStorageMeta, 0);
    const journal = { ...snap, kind: 'TX-APPLY', txId: 'est', commandId: null, requestCanonicalHash: null,
      prevDomainStateHash: '', prevStorageMetaHash: '', prevBaseSeq: 0, prevLastCommittedEventSeq: 0,
      nextBaseSeq: nextStorageMeta.baseSeq, nextLastCommittedEventSeq: nextStorageMeta.lastCommittedEventSeq,
      events, checksumSha256: '' };
    return Buffer.byteLength(canonicalJSON(journal), 'utf8');
  }
  _assertProjectionFits(nextState, nextStorageMeta, events = [], journalBase = null) {
    if (journalBase) {
      const prepared = this.persistence.prepareTx({ nextState, nextStorageMeta, events, journalBase });
      if (prepared.snapshotBytes > limits.MAX_SNAPSHOT_BYTES) throw err('limit.snapshot_hard', 'snapshot projected over Android-safe limit');
      if (prepared.journalBytes > limits.MAX_JOURNAL_BYTES) throw err('limit.journal_hard', 'journal projected over Android-safe limit');
      return { snapBytes: prepared.snapshotBytes, journalBytes: prepared.journalBytes, prepared };
    }
    const snapBytes = this._snapshotProjectedBytes(nextState, nextStorageMeta);
    if (snapBytes > limits.MAX_SNAPSHOT_BYTES) throw err('limit.snapshot_hard', 'snapshot projected over Android-safe limit');
    const journalBytes = this._journalProjectedBytes(nextState, nextStorageMeta, events);
    if (journalBytes > limits.MAX_JOURNAL_BYTES) throw err('limit.journal_hard', 'journal projected over Android-safe limit');
    return { snapBytes, journalBytes, prepared: null };
  }
  _eventLogBytes() {
    const f = this.persistence.fs;
    const p = this.persistence.eventsPath;
    if (!f.existsSync(p)) return 0;
    return f.statSync(p).size;
  }
  _compactionNeeded() {
    return this.storageMeta.retainedEventCount > limits.COMPACTION_HIGH_WATER ||
      this._eventLogBytes() > limits.COMPACTION_LOG_BYTES_HIGH;
  }

  _findQueueItem(commandId) {
    return this.storageMeta.commandQueue.find(c => c.commandId === commandId) || null;
  }
  _findIdempotency(commandId) {
    return this.storageMeta.durableIdempotency.find(r => r.commandId === commandId)
      || this.storageMeta.idempotencyRing.find(r => r.commandId === commandId)
      || null;
  }

  _recordIdempotency(nextStorageMeta, record) {
    // system.advance_tick is strictly monotonic and gated by expectedTick === state.meta.tick,
    // so bounded ring retention is safe and prevents durableIdempotency exhaustion.
    if (record.class === 'critical' && record.type !== 'system.advance_tick') {
      if (nextStorageMeta.durableIdempotency.some(r => r.commandId === record.commandId)) return;
      if (nextStorageMeta.durableIdempotency.length >= limits.IDEMPOTENCY_DURABLE_MAX) {
        if (record.status === 'rejected') {
          if (!nextStorageMeta.idempotencyRing.some(r => r.commandId === record.commandId)) {
            nextStorageMeta.idempotencyRing.push(record);
            while (nextStorageMeta.idempotencyRing.length > limits.IDEMPOTENCY_RING_MAX) nextStorageMeta.idempotencyRing.shift();
          }
          return;
        }
        throw err('idempotency.store_full', 'durable idempotency store full');
      }
      nextStorageMeta.durableIdempotency.push(record);
    } else {
      if (nextStorageMeta.idempotencyRing.some(r => r.commandId === record.commandId)) return;
      nextStorageMeta.idempotencyRing.push(record);
      while (nextStorageMeta.idempotencyRing.length > limits.IDEMPOTENCY_RING_MAX) nextStorageMeta.idempotencyRing.shift();
    }
  }

  proposeCommand(envelope, authContext) {
    this._assertState();
    // No implicit operator role: role/source/class/scopes come only from server-assigned authContext.
    if (!authContext || typeof authContext !== 'object') throw err('auth.unauthorized', 'explicit authContext required');
    const normalized = normalizeAndAuthorize(envelope, authContext);
    const existingTerminal = this._findIdempotency(normalized.commandId);
    if (existingTerminal) {
      if (existingTerminal.requestCanonicalHash !== normalized.requestCanonicalHash) {
        throw err('idempotency.key_conflict', 'commandId reused with different request');
      }
      return { status: 'duplicate', duplicateOf: 'terminal', commandId: normalized.commandId, result: deepClone(existingTerminal) };
    }
    const existingQueued = this._findQueueItem(normalized.commandId);
    if (existingQueued) {
      if (existingQueued.requestCanonicalHash !== normalized.requestCanonicalHash) {
        throw err('idempotency.key_conflict', 'commandId reused with different request while queued');
      }
      return { status: 'duplicate', duplicateOf: 'queued', commandId: normalized.commandId, queueItem: deepClone(existingQueued) };
    }
    if (this.storageMeta.commandQueue.length >= limits.MAX_QUEUE_ITEMS) throw err('queue.full', 'command queue full');
    if (normalized.class === 'critical' && normalized.type !== 'system.advance_tick' &&
        this.storageMeta.durableIdempotency.length >= limits.IDEMPOTENCY_DURABLE_MAX) {
      throw err('idempotency.store_full', 'durable idempotency store full');
    }

    // Special constraints
    if (normalized.type === 'system.advance_tick') {
      const hasTick = this.storageMeta.commandQueue.some(c => c.type === 'system.advance_tick');
      if (hasTick) throw err('tick.already_queued', 'advance_tick already queued');
      if (normalized.expectedTick !== this.state.meta.tick) {
        throw err('conflict.stale_tick', `expectedTick ${normalized.expectedTick} != current ${this.state.meta.tick}`);
      }
    }

    const queueItem = {
      ...normalized,
      receivedSeq: this.storageMeta.nextReceivedSeq,
      enqueuedTick: this.state.meta.tick,
    };
    const itemBytes = Buffer.byteLength(canonicalJSON(queueItem), 'utf8');
    if (itemBytes > limits.MAX_QUEUE_ITEM_BYTES) throw err('command.too_large', 'queue item exceeds 4096 bytes');

    const nextState = deepClone(this.state);
    const nextStorageMeta = deepClone(this.storageMeta);
    ensureSchedulerState(nextStorageMeta);
    nextStorageMeta.nextReceivedSeq += 1;
    nextStorageMeta.commandQueue.push(queueItem);
    const qBytes = this._queueBytes(nextStorageMeta.commandQueue);
    if (qBytes > limits.MAX_QUEUE_BYTES) throw err('queue.bytes_limit', 'queue bytes limit exceeded');

    const prevHashes = this.persistence.computeSnapshotHashes(this.state, this.storageMeta);
    nextStorageMeta.lastTxId = `tx_enqueue_${queueItem.commandId}`;
    const journalBase = {
      kind: 'TX-ENQUEUE',
      txId: nextStorageMeta.lastTxId,
      commandId: queueItem.commandId,
      requestCanonicalHash: queueItem.requestCanonicalHash,
      prevDomainStateHash: prevHashes.domainStateHash,
      prevStorageMetaHash: prevHashes.storageMetaHash,
      prevBaseSeq: this.storageMeta.baseSeq,
      prevLastCommittedEventSeq: this.storageMeta.lastCommittedEventSeq,
    };
    const { prepared } = this._assertProjectionFits(nextState, nextStorageMeta, [], journalBase);
    const commit = this.persistence.commitTx({
      nextState,
      nextStorageMeta,
      events: [],
      journalBase,
      hooks: this.hooks,
      prepared,
    });
    this._adoptCommittedSnapshot(commit.snapshotObj);
    return { status: 'queued', commandId: queueItem.commandId, receivedSeq: queueItem.receivedSeq, queueLength: this.storageMeta.commandQueue.length };
  }

  _selectNextCommand() {
    // WDRR mutates scheduler state in storageMeta; caller must commit the resulting storageMeta.
    return selectNextWDRR(this.storageMeta);
  }

  _ensureCompactionIfNeeded() {
    this._assertState();
    if (!this._compactionNeeded()) return { compacted: false };
    const nextState = deepClone(this.state);
    const nextStorageMeta = deepClone(this.storageMeta);
    const last = nextStorageMeta.lastCommittedEventSeq;
    const nextBaseSeq = Math.max(1, last - limits.RETENTION_TARGET + 1);
    nextStorageMeta.baseSeq = nextBaseSeq;
    nextStorageMeta.retainedEventCount = last >= nextBaseSeq ? (last - nextBaseSeq + 1) : 0;
    nextStorageMeta.lastTxId = `tx_compact_${last}_${nextStorageMeta.compactionCounter + 1}`;
    nextStorageMeta.compactionCounter += 1;
    const prevHashes = this.persistence.computeSnapshotHashes(this.state, this.storageMeta);
    const journalBase = {
      kind: 'TX-COMPACTION',
      txId: nextStorageMeta.lastTxId,
      commandId: null,
      requestCanonicalHash: null,
      prevDomainStateHash: prevHashes.domainStateHash,
      prevStorageMetaHash: prevHashes.storageMetaHash,
      prevBaseSeq: this.storageMeta.baseSeq,
      prevLastCommittedEventSeq: this.storageMeta.lastCommittedEventSeq,
    };
    const { prepared } = this._assertProjectionFits(nextState, nextStorageMeta, [], journalBase);
    const commit = this.persistence.commitTx({
      nextState,
      nextStorageMeta,
      events: [],
      journalBase,
      hooks: this.hooks,
      prepared,
      onAfterS7: () => {
        // Materialize compacted event log while journal is still present -> crash here is recoverable.
        const { events } = this.persistence.loadEvents();
        const kept = events.filter(e => e.seq >= nextBaseSeq && e.seq <= last);
        this.persistence.rewriteEvents(kept);
      },
    });
    this._adoptCommittedSnapshot(commit.snapshotObj);
    return { compacted: true, baseSeq: nextBaseSeq };
  }

  _projectCompactionNeeded(additionalEventsCount) {
    const after = this.storageMeta.retainedEventCount + additionalEventsCount;
    return after > limits.MAX_RETAINED_EVENTS_COMMITTED_HARD;
  }

  applyNext() {
    this._assertState();
    // pre-compaction if over high-water
    if (this.storageMeta.retainedEventCount > limits.COMPACTION_HIGH_WATER) {
      this._ensureCompactionIfNeeded();
    }
    const draft = deepClone(this.state);
    const draftMeta = deepClone(this.storageMeta);
    const selected = selectNextWDRR(draftMeta);
    if (!selected) return { status: 'idle' };

    // Peek-apply on draft to know event count for projection
    const prevHashes = this.persistence.computeSnapshotHashes(this.state, this.storageMeta);
    const txId = `tx_apply_${selected.commandId}_${this.storageMeta.lastCommittedEventSeq}`;
    const result = this._applyCommandToDraft(draft, draftMeta, selected, txId, prevHashes.domainStateHash);

    // Projection checks
    const projectedRetained = draftMeta.retainedEventCount;
    if (projectedRetained > limits.MAX_RETAINED_EVENTS_COMMITTED_HARD) {
      // must compact first; if already compacted but still too much, reject
      if (this.storageMeta.retainedEventCount > limits.RETENTION_TARGET) {
        this._ensureCompactionIfNeeded();
        return this.applyNext(); // retry once after compaction
      }
      return { status: 'rejected_before_commit', code: 'limit.eventlog_hard', message: 'event log hard limit would be exceeded' };
    }
    if (result.events.length > limits.MAX_EVENTS_PER_TX) {
      return { status: 'rejected_before_commit', code: 'tx.events_limit', message: 'tx events count exceeded' };
    }
    const eventsBytes = Buffer.byteLength(result.events.map(e => canonicalJSON(e)).join('\n') + (result.events.length ? '\n' : ''), 'utf8');
    if (eventsBytes > limits.MAX_EVENT_LOG_BYTES_HARD) {
      return { status: 'rejected_before_commit', code: 'limit.eventlog_bytes_hard', message: 'tx events exceed event log hard byte limit' };
    }
    if (eventsBytes > 0 && this._eventLogBytes() + eventsBytes > limits.MAX_EVENT_LOG_BYTES_HARD) {
      if (this.storageMeta.retainedEventCount > limits.RETENTION_TARGET) {
        this._ensureCompactionIfNeeded();
        return this.applyNext(); // retry once after compaction
      }
      return { status: 'rejected_before_commit', code: 'limit.eventlog_bytes_hard', message: 'event log bytes hard limit would be exceeded' };
    }
    if (eventsBytes > limits.MAX_TX_EVENTS_BYTES) throw err('tx.events_limit', 'tx events bytes exceeded');
    for (const e of result.events) {
      if (Buffer.byteLength(canonicalJSON(e), 'utf8') > limits.MAX_EVENT_BYTES) throw err('tx.events_limit', 'single event too large');
    }
    const nextMeta = draftMeta;
    nextMeta.lastTxId = txId;
    const journalBase = {
      kind: 'TX-APPLY',
      txId,
      commandId: selected.commandId,
      requestCanonicalHash: selected.requestCanonicalHash,
      prevDomainStateHash: prevHashes.domainStateHash,
      prevStorageMetaHash: prevHashes.storageMetaHash,
      prevBaseSeq: this.storageMeta.baseSeq,
      prevLastCommittedEventSeq: this.storageMeta.lastCommittedEventSeq,
    };
    let proj;
    try { proj = this._assertProjectionFits(draft, nextMeta, result.events, journalBase); }
    catch (e) {
      if (e.code === 'limit.snapshot_hard' || e.code === 'limit.journal_hard') {
        return { status: 'rejected_before_commit', code: e.code, message: e.message };
      }
      throw e;
    }

    // commit
    const commit = this.persistence.commitTx({
      nextState: draft,
      nextStorageMeta: nextMeta,
      events: result.events,
      journalBase,
      hooks: this.hooks,
      prepared: proj.prepared,
    });
    // post-commit adoption
    this._adoptCommittedSnapshot(commit.snapshotObj);
    if (this._compactionNeeded()) this._ensureCompactionIfNeeded();
    for (const ev of result.events) this.eventBus.publish(ev);
    return { status: result.status, commandId: selected.commandId, type: selected.type, events: result.events.length, code: result.code || 'ok', hash: commit.snapshotObj.domainStateHash };
  }

  _removeFromQueue(meta, commandId) {
    const idx = meta.commandQueue.findIndex(c => c.commandId === commandId);
    if (idx >= 0) meta.commandQueue.splice(idx, 1);
  }

  _applyCommandToDraft(state, meta, command, txId, prevDomainStateHash) {
    const events = [];
    const ctx = { state, meta, command, txId, prevDomainStateHash };
    const reject = (code, message) => {
      this._removeFromQueue(meta, command.commandId);
      const nextHash = computeDomainStateHash(state);
      // no seq increment, no domain change
      this._recordIdempotency(meta, {
        commandId: command.commandId,
        requestCanonicalHash: command.requestCanonicalHash,
        type: command.type,
        class: command.class,
        status: 'rejected',
        code,
        tick: state.meta.tick,
        lastCommittedEventSeq: meta.lastCommittedEventSeq,
        domainStateHashAfter: nextHash,
        txId,
      });
      return { status: 'rejected', code, message, events };
    };

    // expectedTick check at apply
    if (command.expectedTick !== null && command.expectedTick !== undefined && command.expectedTick !== state.meta.tick) {
      if (command.type === 'system.advance_tick') {
        return reject('conflict.stale_tick', `expectedTick ${command.expectedTick} != ${state.meta.tick}`);
      }
      return reject('conflict.stale_tick', `expectedTick ${command.expectedTick} != ${state.meta.tick}`);
    }

    // duplicate terminal safety
    const existing = (meta.durableIdempotency.find(r => r.commandId === command.commandId) || meta.idempotencyRing.find(r => r.commandId === command.commandId));
    if (existing) {
      this._removeFromQueue(meta, command.commandId);
      return { status: 'duplicate', code: 'duplicate.command', message: 'already terminal', events };
    }

    try {
      this._validateBusiness(command, state, meta);
    } catch (e) {
      return reject(e.code || 'schema.invalid', e.message);
    }

    const applyEvent = (type, payload, nextHashOverride = null) => {
      const seq = meta.lastCommittedEventSeq + 1;
      const nextHash = nextHashOverride || computeDomainStateHash(state);
      const event = buildEvent({
        seq, txId, type,
        tick: state.meta.tick,
        simTimeMs: state.meta.simTimeMs,
        source: { kind: 'kernel', name: 'core' },
        causationId: command.commandId,
        correlationId: command.meta?.traceId || null,
        payload,
        prevDomainStateHash: events.length ? events[events.length - 1].nextDomainStateHash : prevDomainStateHash,
        nextDomainStateHash: nextHash,
      });
      events.push(event);
      meta.lastCommittedEventSeq = seq;
      meta.nextEventSeq = seq + 1;
      if (meta.baseSeq === 0) meta.baseSeq = seq;
      meta.retainedEventCount = meta.lastCommittedEventSeq - meta.baseSeq + 1;
      return event;
    };

    try {
      if (command.type === 'system.advance_tick') {
        this._applyTick(state, command, applyEvent);
      } else {
        this._applyDomainCommand(state, command, applyEvent);
      }
    } catch (e) {
      // Any failure during apply = no commit; record a structured rejection instead of
      // leaving the queue/idempotency ring inconsistent.
      return reject(e.code || 'schema.invalid', e.message);
    }

    // mark applied
    this._removeFromQueue(meta, command.commandId);
    const finalHash = computeDomainStateHash(state);
    this._recordIdempotency(meta, {
      commandId: command.commandId,
      requestCanonicalHash: command.requestCanonicalHash,
      type: command.type,
      class: command.class,
      status: 'applied',
      code: 'ok',
      tick: state.meta.tick,
      lastCommittedEventSeq: meta.lastCommittedEventSeq,
      domainStateHashAfter: finalHash,
      txId,
    });
    return { status: 'applied', code: 'ok', events };
  }

  _validateBusiness(command, state, meta) {
    if (command.class === 'critical' && command.type !== 'system.advance_tick' &&
        meta && Array.isArray(meta.durableIdempotency) &&
        meta.durableIdempotency.length >= limits.IDEMPOTENCY_DURABLE_MAX) {
      throw err('idempotency.store_full', 'durable idempotency store full');
    }
    const p = command.payload || {};
    switch (command.type) {
      case 'world.create':
        throw err('command.not_supported', 'world already created');
      case 'system.advance_tick':
        if (command.expectedTick !== state.meta.tick) throw err('conflict.stale_tick', 'stale tick');
        return;
      case 'empire.create': {
        if (!p.empireId || !p.name) throw err('schema.invalid', 'empireId and name required');
        if (state.empires[p.empireId]) throw err('conflict.exists', 'empire exists');
        if (Object.keys(state.empires).length >= limits.EMPIRES_MAX) throw err('limit.exceeded', 'empires limit');
        return;
      }
      case 'civilization.create': {
        if (!p.civilizationId || !p.name) throw err('schema.invalid', 'civilizationId and name required');
        if (state.civilizations[p.civilizationId]) throw err('conflict.exists', 'civilization exists');
        if (Object.keys(state.civilizations).length >= limits.CIVILIZATIONS_MAX) throw err('limit.exceeded', 'civilizations limit');
        return;
      }
      case 'agent.create': {
        if (!p.agentId || !p.name || !p.empireId) throw err('schema.invalid', 'agentId,name,empireId required');
        if (!state.empires[p.empireId]) throw err('schema.invalid', 'empire not found');
        if (state.agents[p.agentId]) throw err('conflict.exists', 'agent exists');
        if (Object.keys(state.agents).length >= limits.TOTAL_AGENTS_MAX) throw err('limit.exceeded', 'agents limit');
        return;
      }
      case 'agent.set_goal': {
        if (!p.agentId || typeof p.goal !== 'string') throw err('schema.invalid', 'agentId and goal required');
        if (!state.agents[p.agentId]) throw err('schema.invalid', 'agent not found');
        return;
      }
      case 'empire.set_policy': {
        if (!p.empireId || typeof p.policy !== 'string') throw err('schema.invalid', 'empireId and policy required');
        if (!state.empires[p.empireId]) throw err('schema.invalid', 'empire not found');
        return;
      }
      case 'relation.set': {
        if (!p.empireA || !p.empireB) throw err('schema.invalid', 'empireA and empireB required');
        if (!state.empires[p.empireA] || !state.empires[p.empireB]) throw err('schema.invalid', 'empire not found');
        if (p.empireA === p.empireB) throw err('schema.invalid', 'self relation not allowed');
        return;
      }
      case 'economy.trade': {
        if (!p.fromEmpireId || !p.toEmpireId || !Number.isFinite(p.amount) || p.amount <= 0) throw err('schema.invalid', 'fromEmpireId,toEmpireId,amount required');
        if (!state.empires[p.fromEmpireId] || !state.empires[p.toEmpireId]) throw err('schema.invalid', 'empire not found');
        if (state.empires[p.fromEmpireId].treasury < p.amount) throw err('limit.exceeded', 'insufficient treasury');
        return;
      }
      case 'tech.research': {
        if (!p.empireId || !p.techId) throw err('schema.invalid', 'empireId and techId required');
        if (!state.empires[p.empireId]) throw err('schema.invalid', 'empire not found');
        return;
      }
      case 'sim.noop':
        return;
      case 'agent.command':
      case 'dev.command':
        return this.agentCommands.validate(command, state, meta);
      default:
        throw err('command.unknown', `Unhandled command ${command.type}`);
    }
  }

  _applyDomainCommand(state, command, emit) {
    const p = command.payload || {};
    switch (command.type) {
      case 'empire.create': {
        state.empires[p.empireId] = {
          id: p.empireId, name: p.name, civilizationId: p.civilizationId || null,
          treasury: 100, resources: 100, stability: 0.7, techLevel: 0, policy: 'neutral', lastUpdatedTick: state.meta.tick,
        };
        if (p.civilizationId && state.civilizations[p.civilizationId]) {
          const civ = state.civilizations[p.civilizationId];
          if (!civ.memberEmpireIds.includes(p.empireId)) civ.memberEmpireIds.push(p.empireId);
        }
        emit('empire.created', { empireId: p.empireId, name: p.name });
        return;
      }
      case 'civilization.create': {
        state.civilizations[p.civilizationId] = {
          id: p.civilizationId, name: p.name, cultureTag: p.cultureTag || 'default',
          memberEmpireIds: [], status: 'active', foundedTick: state.meta.tick,
          history: [{ tick: state.meta.tick, type: 'founded', summary: `Founded ${p.name}` }],
        };
        emit('civilization.created', { civilizationId: p.civilizationId, name: p.name });
        return;
      }
      case 'agent.create': {
        state.agents[p.agentId] = {
          id: p.agentId, name: p.name, empireId: p.empireId,
          civilizationId: state.empires[p.empireId].civilizationId || null,
          role: p.role || 'scout', goals: [], status: 'active', createdTick: state.meta.tick, lastTickActed: null,
        };
        emit('agent.created', { agentId: p.agentId, empireId: p.empireId, name: p.name });
        return;
      }
      case 'agent.set_goal': {
        const a = state.agents[p.agentId];
        a.goals = [{ id: `goal_${p.agentId}_${state.meta.tick}`, type: p.goal, priority: 1, status: 'active' }].concat(a.goals || []).slice(0, 10);
        emit('agent.goal_set', { agentId: p.agentId, goal: p.goal });
        return;
      }
      case 'empire.set_policy': {
        state.empires[p.empireId].policy = p.policy;
        state.empires[p.empireId].lastUpdatedTick = state.meta.tick;
        emit('empire.policy_set', { empireId: p.empireId, policy: p.policy });
        return;
      }
      case 'relation.set': {
        const rel = ensureRelation(state, p.empireA, p.empireB);
        if (typeof p.trust === 'number') rel.trust = Math.max(0, Math.min(1, p.trust));
        if (typeof p.hostility === 'number') rel.hostility = Math.max(0, Math.min(1, p.hostility));
        if (p.treaty !== undefined) rel.treaty = p.treaty;
        rel.lastUpdatedTick = state.meta.tick;
        emit('relation.updated', { empireA: rel.a, empireB: rel.b, trust: rel.trust, hostility: rel.hostility, treaty: rel.treaty });
        return;
      }
      case 'economy.trade': {
        const from = state.empires[p.fromEmpireId];
        const to = state.empires[p.toEmpireId];
        from.treasury -= p.amount;
        to.treasury += p.amount;
        from.resources = (from.resources || 0) + p.amount * 0.1;
        to.resources = Math.max(0, (to.resources || 0) - p.amount * 0.05);
        const rel = ensureRelation(state, from.id, to.id);
        rel.trade += p.amount;
        rel.trust = Math.min(1, rel.trust + 0.01);
        rel.lastUpdatedTick = state.meta.tick;
        state.eventsSummary.trades += 1;
        emit('economy.trade', { fromEmpireId: from.id, toEmpireId: to.id, amount: p.amount });
        return;
      }
      case 'tech.research': {
        const e = state.empires[p.empireId];
        const cost = 10;
        if (e.treasury < cost) throw err('limit.exceeded', 'insufficient treasury for research');
        e.treasury -= cost;
        e.techLevel = (e.techLevel || 0) + 1;
        state.world.techLevel = Math.max(state.world.techLevel || 0, e.techLevel);
        state.technologies[`${p.empireId}:${p.techId}`] = { empireId: p.empireId, techId: p.techId, unlockedTick: state.meta.tick, level: e.techLevel };
        state.eventsSummary.discoveries += 1;
        emit('tech.researched', { empireId: p.empireId, techId: p.techId, techLevel: e.techLevel });
        return;
      }
      case 'sim.noop':
        emit('sim.noop', { ok: true });
        return;
      case 'agent.command':
      case 'dev.command':
        return this.agentCommands.apply(command, state, emit);
      default:
        throw err('command.unknown', `Unhandled ${command.type}`);
    }
  }

  _applyTick(state, command, emit) {
    const previousTick = state.meta.tick;
    const newTick = previousTick + 1;
    const newSimTimeMs = newTick * state.meta.tickStepMs;
    // Update state to new tick before emitting tick events (all tick events belong to newTick)
    state.meta.tick = newTick;
    state.meta.simTimeMs = newSimTimeMs;
    emit('tick.started', { previousTick, newTick });

    const rng = restoreRngFromState(state);
    // Phase T4 world/economy drift
    const entropyDelta = (rng.nextFloat('world') - 0.5) * 0.02;
    state.world.entropy = Math.max(0, Math.min(1, (state.world.entropy || 0.2) + entropyDelta));
    // Phase T5 economy/production
    for (const empire of Object.values(state.empires)) {
      const prod = 1 + Math.floor(rng.nextFloat('economy') * 5);
      empire.treasury = (empire.treasury || 0) + prod;
      empire.resources = (empire.resources || 0) + Math.floor(prod / 2);
      empire.stability = Math.max(0, Math.min(1, (empire.stability || 0.7) + (rng.nextFloat('economy') - 0.5) * 0.01));
      empire.lastUpdatedTick = newTick;
    }
    // Phase T6 diplomacy/conflict
    const empireIds = Object.keys(state.empires).sort();
    for (let i = 0; i < empireIds.length; i++) {
      for (let j = i + 1; j < empireIds.length; j++) {
        const a = empireIds[i], b = empireIds[j];
        const rel = ensureRelation(state, a, b);
        const roll = rng.nextFloat('diplomacy');
        if (roll < 0.05) {
          rel.hostility = Math.min(1, rel.hostility + 0.05);
          rel.trust = Math.max(0, rel.trust - 0.02);
          state.eventsSummary.wars += 0; // conflict pressure event, not full war count
          emit('relation.tension', { empireA: a, empireB: b, hostility: rel.hostility });
        } else if (roll > 0.95) {
          rel.trust = Math.min(1, rel.trust + 0.03);
          rel.hostility = Math.max(0, rel.hostility - 0.01);
          emit('relation.rapport', { empireA: a, empireB: b, trust: rel.trust });
        }
        rel.lastUpdatedTick = newTick;
      }
    }
    // Phase T8 agent maintenance
    for (const agent of Object.values(state.agents)) {
      const act = rng.nextFloat('agents');
      if (act > 0.7) {
        agent.lastTickActed = newTick;
      }
    }

    setRngState(state, rng);
    emit('tick.completed', { previousTick, newTick, simTimeMs: newSimTimeMs });
  }
}

module.exports = { SimulationKernel };
