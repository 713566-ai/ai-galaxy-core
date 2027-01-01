'use strict';

const fs = require('fs');
const path = require('path');
const { Persistence } = require('../persistence/persistence');
const { recover, validateEventWindow } = require('../kernel/recovery');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function readJsonSafe(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }

class RecoveryManager {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir;
    this.logger = options.logger || null;
    this.fs = options.fsAdapter || fs;
  }

  diagnose() {
    const p = new Persistence(this.dataDir, { fsAdapter: this.fs });
    const lock = readJsonSafe(p.lockPath);
    const journal = readJsonSafe(p.journalPath);
    const snapshot = readJsonSafe(p.snapshotPath);
    const eventsPath = p.eventsPath;
    const tmpFiles = [p.snapshotPath + '.tmp', p.journalPath + '.tmp', p.eventsPath + '.tmp'].filter(exists);
    let snapshotHashesOk = null;
    let eventWindowOk = null;
    let eventCount = null;
    if (snapshot && snapshot.domainState && snapshot.storageMeta) {
      try {
        const domainStateHash = computeDomainStateHash(snapshot.domainState);
        const storageMetaHash = computeStorageMetaHash(snapshot.storageMeta);
        const commitHash = computeCommitHash(domainStateHash, storageMetaHash);
        snapshotHashesOk = snapshot.domainStateHash === domainStateHash && snapshot.storageMetaHash === storageMetaHash && snapshot.commitHash === commitHash;
      } catch (e) {
        snapshotHashesOk = false;
      }
      try {
        const { events } = p.loadEvents();
        eventCount = events.length;
        validateEventWindow(events, snapshot.storageMeta.baseSeq, snapshot.storageMeta.lastCommittedEventSeq, computeDomainStateHash(snapshot.domainState));
        eventWindowOk = true;
      } catch (e) {
        eventWindowOk = false;
      }
    }
    return {
      dataDir: this.dataDir,
      hasSnapshot: !!snapshot,
      hasJournal: !!journal,
      hasLock: !!lock,
      lock,
      journalKind: journal ? journal.kind : null,
      journalTxId: journal ? journal.txId : null,
      tmpFiles: tmpFiles.map(f => path.basename(f)),
      snapshotHashesOk,
      eventWindowOk,
      eventCount,
      lastCommittedEventSeq: snapshot && snapshot.storageMeta ? snapshot.storageMeta.lastCommittedEventSeq : null,
      baseSeq: snapshot && snapshot.storageMeta ? snapshot.storageMeta.baseSeq : null,
      uncleanShutdownLikely: !!(journal || lock || tmpFiles.length),
    };
  }

  recoverAndVerify() {
    const before = this.diagnose();
    const p = new Persistence(this.dataDir, { fsAdapter: this.fs });
    const result = recover(p);
    const after = this.diagnose();
    // Verify post-recovery invariants.
    const verification = this.verify();
    const report = {
      before,
      recovery: result,
      after,
      verification,
      ok: verification.ok,
    };
    if (this.logger) {
      const level = report.ok ? 'info' : 'error';
      this.logger.log(level, 'recovery', report.ok ? `recovery complete (${result.action})` : 'recovery verification failed', {
        action: result.action,
        uncleanShutdownLikely: before.uncleanShutdownLikely,
        journalKind: before.journalKind,
      });
    }
    if (!verification.ok) {
      const err = new Error(`recovery verification failed: ${verification.errors.join('; ')}`);
      err.code = 'recovery.verification_failed';
      err.report = report;
      throw err;
    }
    return report;
  }

  verify() {
    const errors = [];
    const p = new Persistence(this.dataDir, { fsAdapter: this.fs });
    const snapshot = p.loadSnapshot();
    if (!snapshot) return { ok: true, errors, hasSnapshot: false };
    try {
      const domainStateHash = computeDomainStateHash(snapshot.domainState);
      const storageMetaHash = computeStorageMetaHash(snapshot.storageMeta);
      const commitHash = computeCommitHash(domainStateHash, storageMetaHash);
      if (snapshot.domainStateHash !== domainStateHash) errors.push('snapshot.domainStateHash mismatch');
      if (snapshot.storageMetaHash !== storageMetaHash) errors.push('snapshot.storageMetaHash mismatch');
      if (snapshot.commitHash !== commitHash) errors.push('snapshot.commitHash mismatch');
      const { events } = p.loadEvents();
      validateEventWindow(events, snapshot.storageMeta.baseSeq, snapshot.storageMeta.lastCommittedEventSeq, domainStateHash);
      if (p.loadJournal()) errors.push('journal still present after recovery');
      for (const name of ['snapshot.json.tmp', 'tx-journal.json.tmp', 'events.jsonl.tmp']) {
        if (exists(path.join(this.dataDir, name))) errors.push(`tmp file remains: ${name}`);
      }
      // Idempotency/queue sanity: no duplicate commandIds in queue.
      const seen = new Set();
      for (const item of (snapshot.storageMeta.commandQueue || [])) {
        if (seen.has(item.commandId)) errors.push(`duplicate queued commandId ${item.commandId}`);
        seen.add(item.commandId);
      }
      return { ok: errors.length === 0, errors, hasSnapshot: true, lastCommittedEventSeq: snapshot.storageMeta.lastCommittedEventSeq, tick: snapshot.domainState.meta.tick };
    } catch (e) {
      errors.push(e.message);
      return { ok: false, errors, hasSnapshot: true };
    }
  }
}

module.exports = { RecoveryManager };
