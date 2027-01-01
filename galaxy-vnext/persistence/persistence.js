'use strict';

const fs = require('fs');
const path = require('path');
const { canonicalJSON, hashObject, deepClone } = require('../kernel/canonical');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');
const { err } = require('../kernel/errors');

// Tracks live lock owners inside this process so a second SimulationKernel on the same
// dataDir cannot write concurrently. A new owner fences the previous instance.
const ACTIVE_LOCK_OWNERS = new Map();

class CrashInjectionError extends Error {
  constructor(stage) {
    super(`Crash injected at ${stage}`);
    this.name = 'CrashInjectionError';
    this.stage = stage;
  }
}

function ensureDir(dir, fsAdapter = fs) { fsAdapter.mkdirSync(dir, { recursive: true }); }

function fsyncDirBestEffort(dir, fsAdapter = fs) {
  try {
    const dfd = fsAdapter.openSync(dir, 'r');
    try { fsAdapter.fsyncSync(dfd); } finally { fsAdapter.closeSync(dfd); }
  } catch (_) { /* Android/Termux may not support fsync on dir */ }
}

function syncWriteAtomic(filePath, content, fsAdapter = fs) {
  const dir = path.dirname(filePath);
  ensureDir(dir, fsAdapter);
  const tmp = filePath + '.tmp';
  const fd = fsAdapter.openSync(tmp, 'w');
  try {
    fsAdapter.writeFileSync(fd, content, 'utf8');
    fsAdapter.fsyncSync(fd);
  } finally {
    fsAdapter.closeSync(fd);
  }
  fsAdapter.renameSync(tmp, filePath);
  fsyncDirBestEffort(dir, fsAdapter);
}

function readJSONIfExists(filePath, fsAdapter = fs) {
  if (!fsAdapter.existsSync(filePath)) return null;
  return JSON.parse(fsAdapter.readFileSync(filePath, 'utf8'));
}

function appendLinesAtomicSafe(filePath, lines, fsAdapter = fs) {
  if (!lines.length) return;
  ensureDir(path.dirname(filePath), fsAdapter);
  const fd = fsAdapter.openSync(filePath, 'a');
  try {
    fsAdapter.writeFileSync(fd, lines.join('\n') + '\n', 'utf8');
    fsAdapter.fsyncSync(fd);
  } finally {
    fsAdapter.closeSync(fd);
  }
}

function readJSONL(filePath, fsAdapter = fs) {
  if (!fsAdapter.existsSync(filePath)) return { events: [], truncatedTail: false };
  const raw = fsAdapter.readFileSync(filePath, 'utf8');
  if (raw.length === 0) return { events: [], truncatedTail: false };
  const lines = raw.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const events = [];
  let truncatedTail = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    try {
      events.push(JSON.parse(line));
    } catch (e) {
      // Only the last non-empty line may be a partial/corrupt tail from a crash.
      if (i === lines.length - 1) { truncatedTail = true; break; }
      throw new Error(`corrupt event log line ${i + 1}`);
    }
  }
  return { events, truncatedTail };
}

function rewriteJSONLAtomic(filePath, events, fsAdapter = fs) {
  const content = events.map(e => canonicalJSON(e)).join('\n') + (events.length ? '\n' : '');
  syncWriteAtomic(filePath, content, fsAdapter);
}

function removeIfExists(filePath, fsAdapter = fs) {
  if (fsAdapter.existsSync(filePath)) fsAdapter.unlinkSync(filePath);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function assertNoRestoreFence(dataDir, fsAdapter) {
  const resolved = path.resolve(dataDir);
  const candidates = [
    path.join(resolved, 'galaxy.restore.lock'),
    path.join(path.dirname(resolved), 'galaxy.restore.lock'),
  ];
  if (candidates.some((filePath) => fsAdapter.existsSync(filePath))) {
    throw err('kernel.restore_in_progress', 'kernel data is fenced for backup restore');
  }
}

function assertNoBackupCaptureGate(dataDir, fsAdapter) {
  const resolved = path.resolve(dataDir);
  const candidates = [
    path.join(resolved, 'galaxy.backup.capture.lock'),
    path.join(path.dirname(resolved), 'galaxy.backup.capture.lock'),
  ];
  if (candidates.some((filePath) => fsAdapter.existsSync(filePath))) {
    throw err('kernel.backup_capture_in_progress', 'kernel data is fenced for quiescent backup capture');
  }
}

class Persistence {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir;
    this.fs = options.fsAdapter || fs;
    this.journalPath = path.join(dataDir, 'tx-journal.json');
    this.snapshotPath = path.join(dataDir, 'snapshot.json');
    this.eventsPath = path.join(dataDir, 'events.jsonl');
    this.lockPath = path.join(dataDir, 'kernel.lock');
    this.faults = new Map();
    ensureDir(dataDir, this.fs);
  }

  // Controlled failure injection for storage-safety tests.
  injectFault(operation, error) {
    this.faults.set(operation, error);
    return this;
  }
  clearFaults() { this.faults.clear(); }
  _fault(operation) {
    if (this.faults.has(operation)) {
      const f = this.faults.get(operation);
      throw typeof f === 'function' ? f() : f;
    }
  }

  hasSnapshot() { return this.fs.existsSync(this.snapshotPath); }
  loadSnapshot() { return readJSONIfExists(this.snapshotPath, this.fs); }
  loadJournal() { return readJSONIfExists(this.journalPath, this.fs); }
  loadEvents() { return readJSONL(this.eventsPath, this.fs); }

  saveSnapshot(snapshotObj) {
    syncWriteAtomic(this.snapshotPath, canonicalJSON(snapshotObj), this.fs);
  }

  saveJournal(journalObj) {
    syncWriteAtomic(this.journalPath, canonicalJSON(journalObj), this.fs);
  }

  clearJournal() {
    this._fault('journal.clear');
    removeIfExists(this.journalPath, this.fs);
  }

  appendEvents(events) {
    appendLinesAtomicSafe(this.eventsPath, events.map(e => canonicalJSON(e)), this.fs);
  }

  rewriteEvents(events) {
    this._fault('events.rewrite');
    rewriteJSONLAtomic(this.eventsPath, events, this.fs);
  }

  // --- Explicit WAL stages S0..S8 for crash-matrix testing ---

  _crash(hooks, stage) {
    if (hooks && hooks.crashAt === stage) throw new CrashInjectionError(stage);
    if (hooks && Array.isArray(hooks.crashAt) && hooks.crashAt.includes(stage)) throw new CrashInjectionError(stage);
  }

  // S1: write journal temp (no commit visibility yet)
  beginJournalWrite(journal, serialized = null) {
    this._fault('journal.write');
    const tmp = this.journalPath + '.tmp';
    const content = serialized !== null ? serialized : canonicalJSON(journal);
    const fd = this.fs.openSync(tmp, 'w');
    try { this.fs.writeFileSync(fd, content, 'utf8'); } finally { this.fs.closeSync(fd); }
    return tmp;
  }

  // S2: fsync journal temp
  fsyncJournalTemp(tmp) {
    this._fault('journal.fsync');
    const fd = this.fs.openSync(tmp, 'r');
    try { this.fs.fsyncSync(fd); } finally { this.fs.closeSync(fd); }
  }

  // S3: rename journal temp -> tx-journal.json (WAL becomes durable)
  commitJournalTemp(tmp) {
    this._fault('journal.rename');
    this.fs.renameSync(tmp, this.journalPath);
    fsyncDirBestEffort(this.dataDir, this.fs);
  }

  // S4: append event log lines (not yet fsynced)
  appendEventLinesUnsynced(lines) {
    if (!lines.length) return;
    this._fault('events.append');
    ensureDir(this.dataDir, this.fs);
    const fd = this.fs.openSync(this.eventsPath, 'a');
    try { this.fs.writeFileSync(fd, lines.join('\n') + '\n', 'utf8'); } finally { this.fs.closeSync(fd); }
  }

  // S5: fsync event log
  fsyncEventLog() {
    this._fault('events.fsync');
    if (!this.fs.existsSync(this.eventsPath)) return;
    const fd = this.fs.openSync(this.eventsPath, 'a');
    try { this.fs.fsyncSync(fd); } finally { this.fs.closeSync(fd); }
  }

  // S6: write + fsync snapshot temp
  beginSnapshotWrite(snapshotObj, serialized = null) {
    this._fault('snapshot.write');
    const tmp = this.snapshotPath + '.tmp';
    const content = serialized !== null ? serialized : canonicalJSON(snapshotObj);
    const fd = this.fs.openSync(tmp, 'w');
    try { this.fs.writeFileSync(fd, content, 'utf8'); } finally { this.fs.closeSync(fd); }
    this._fault('snapshot.fsync');
    const rfd = this.fs.openSync(tmp, 'r');
    try { this.fs.fsyncSync(rfd); } finally { this.fs.closeSync(rfd); }
    return tmp;
  }

  // S7: commit snapshot via atomic rename
  commitSnapshotTemp(tmp) {
    this._fault('snapshot.rename');
    this.fs.renameSync(tmp, this.snapshotPath);
    fsyncDirBestEffort(this.dataDir, this.fs);
  }

  cleanupStaleTmpFiles() {
    for (const p of [this.journalPath + '.tmp', this.snapshotPath + '.tmp', this.eventsPath + '.tmp']) {
      try { removeIfExists(p, this.fs); } catch (_) {}
    }
  }

  acquireLock(options = {}) {
    assertNoBackupCaptureGate(this.dataDir, this.fs);
    assertNoRestoreFence(this.dataDir, this.fs);
    const token = options.token || `${process.pid}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
    const resolvedDir = path.resolve(this.dataDir);
    if (this.fs.existsSync(this.lockPath)) {
      let existing = null;
      try { existing = readJSONIfExists(this.lockPath, this.fs); } catch (_) { existing = null; }
      const owner = ACTIVE_LOCK_OWNERS.get(resolvedDir);
      if (owner && owner.token !== token && owner.active) {
        // Same-process immediate restart/takeover: fence previous writer so only one writer remains.
        owner.active = false;
      }
      if (existing && existing.pid !== process.pid && isPidAlive(existing.pid)) {
        throw err('kernel.locked', `kernel.lock held by live pid ${existing.pid}`);
      }
      // Same-process stale lock or dead pid: safe takeover, fencing previous in-process instance.
      if (owner) owner.active = false;
    }
    syncWriteAtomic(this.lockPath, canonicalJSON({
      pid: process.pid,
      token,
      dataDir: resolvedDir,
      acquiredAtWallMs: Date.now(),
    }), this.fs);
    try {
      assertNoBackupCaptureGate(this.dataDir, this.fs);
      assertNoRestoreFence(this.dataDir, this.fs);
    } catch (error) {
      const current = readJSONIfExists(this.lockPath, this.fs);
      if (current && current.token === token) removeIfExists(this.lockPath, this.fs);
      throw error;
    }
    const record = { token, active: true, persistence: this };
    ACTIVE_LOCK_OWNERS.set(resolvedDir, record);
    return { token, record };
  }

  releaseLock(token) {
    const resolvedDir = path.resolve(this.dataDir);
    const owner = ACTIVE_LOCK_OWNERS.get(resolvedDir);
    if (owner && (!token || owner.token === token)) owner.active = false;
    if (this.fs.existsSync(this.lockPath)) {
      let cur = null;
      try { cur = readJSONIfExists(this.lockPath, this.fs); } catch (_) { cur = null; }
      if (!token || (cur && cur.token === token)) {
        try { removeIfExists(this.lockPath, this.fs); } catch (_) {}
      }
    }
  }

  static isActiveOwner(dataDir) {
    const owner = ACTIVE_LOCK_OWNERS.get(path.resolve(dataDir));
    return !!(owner && owner.active);
  }

  static fenceOwner(dataDir, exceptToken) {
    const owner = ACTIVE_LOCK_OWNERS.get(path.resolve(dataDir));
    if (owner && owner.token !== exceptToken) owner.active = false;
  }

  computeSnapshotHashes(state, storageMeta) {
    const domainStateHash = computeDomainStateHash(state);
    const storageMetaHash = computeStorageMetaHash(storageMeta);
    const commitHash = computeCommitHash(domainStateHash, storageMetaHash);
    return { domainStateHash, storageMetaHash, commitHash };
  }

  buildSnapshotObject(state, storageMeta, savedAtWallMs = Date.now()) {
    const hashes = this.computeSnapshotHashes(state, storageMeta);
    return {
      schemaVersion: 1,
      savedAtWallMs,
      domainState: deepClone(state),
      storageMeta: deepClone(storageMeta),
      ...hashes,
    };
  }

  /**
   * Prepare S0 snapshot + journal objects and their canonical JSON serializations once
   * so projection limit checks and commitTx reuse the exact same bytes and hashes.
   */
  prepareTx({ nextState, nextStorageMeta, events, journalBase, savedAtWallMs = Date.now() }) {
    const snapshotObj = this.buildSnapshotObject(nextState, nextStorageMeta, savedAtWallMs);
    const snapshotJson = canonicalJSON(snapshotObj);
    const snapshotBytes = Buffer.byteLength(snapshotJson, 'utf8');
    const journal = {
      schemaVersion: 1,
      kind: journalBase.kind,
      txId: journalBase.txId,
      commandId: journalBase.commandId || null,
      requestCanonicalHash: journalBase.requestCanonicalHash || null,
      prevDomainStateHash: journalBase.prevDomainStateHash,
      nextDomainStateHash: snapshotObj.domainStateHash,
      prevStorageMetaHash: journalBase.prevStorageMetaHash,
      nextStorageMetaHash: snapshotObj.storageMetaHash,
      prevBaseSeq: journalBase.prevBaseSeq,
      nextBaseSeq: nextStorageMeta.baseSeq,
      prevLastCommittedEventSeq: journalBase.prevLastCommittedEventSeq,
      nextLastCommittedEventSeq: nextStorageMeta.lastCommittedEventSeq,
      events: deepClone(events),
      nextState: snapshotObj.domainState,
      nextStorageMeta: snapshotObj.storageMeta,
      checksumSha256: null,
    };
    journal.checksumSha256 = hashObject({ ...journal, checksumSha256: null });
    const journalJson = canonicalJSON(journal);
    const journalBytes = Buffer.byteLength(journalJson, 'utf8');
    return { snapshotObj, snapshotJson, snapshotBytes, journal, journalJson, journalBytes };
  }

  /**
   * S0..S8 transactional commit with optional crash injection and compaction hook.
   * onAfterS7 is invoked while the journal is still present (used for TX-COMPACTION
   * event-log materialization), so a crash during log replacement remains recoverable.
   */
  commitTx({ nextState, nextStorageMeta, events, journalBase, hooks = null, onAfterS7 = null, prepared = null }) {
    // S0: construct draft journal + snapshot in memory (or reuse prepared S0 artifacts)
    const { snapshotObj, snapshotJson, journal, journalJson } = prepared || this.prepareTx({
      nextState, nextStorageMeta, events, journalBase, savedAtWallMs: Date.now(),
    });
    this._crash(hooks, 'S0');

    // S1/S2/S3: WAL journal
    const jTmp = this.beginJournalWrite(journal, journalJson);
    this._crash(hooks, 'S1');
    this.fsyncJournalTemp(jTmp);
    this._crash(hooks, 'S2');
    this.commitJournalTemp(jTmp);
    this._crash(hooks, 'S3');

    // S4/S5: event log
    if (events.length) {
      this.appendEventLinesUnsynced(events.map(e => canonicalJSON(e)));
      this._crash(hooks, 'S4');
      this.fsyncEventLog();
      this._crash(hooks, 'S5');
    } else {
      this._crash(hooks, 'S4');
      this._crash(hooks, 'S5');
    }

    // S6/S7: snapshot
    const sTmp = this.beginSnapshotWrite(snapshotObj, snapshotJson);
    this._crash(hooks, 'S6');
    this.commitSnapshotTemp(sTmp);
    this._crash(hooks, 'S7');

    if (onAfterS7) onAfterS7();
    this._crash(hooks, 'S7.5');

    // S8: remove journal
    this.clearJournal();
    this._crash(hooks, 'S8');
    return { snapshotObj, journal };
  }
}

module.exports = {
  Persistence, CrashInjectionError, syncWriteAtomic, readJSONIfExists,
  readJSONL, appendLinesAtomicSafe, rewriteJSONLAtomic, ACTIVE_LOCK_OWNERS,
};
