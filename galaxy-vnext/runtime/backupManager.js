'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hashObject } = require('../kernel/canonical');
const {
  computeDomainStateHash,
  computeStorageMetaHash,
  computeCommitHash,
} = require('../domain/worldState');
const { validateEventWindow, validateJournal } = require('../kernel/recovery');

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function fsyncFileSafe(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function fsyncDirSafe(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (_) { /* best effort on some platforms */ }
}

function copyIfExists(src, dst) {
  if (!fs.existsSync(src)) return false;
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  fsyncFileSafe(dst);
  return true;
}

function copyAtomic(src, dst) {
  ensureDir(path.dirname(dst));
  const tmp = dst + '.restore.tmp';
  try {
    fs.copyFileSync(src, tmp);
    fsyncFileSafe(tmp);
    fs.renameSync(tmp, dst);
    fsyncDirSafe(path.dirname(dst));
  } catch (error) {
    try { if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true }); } catch (_) {}
    throw error;
  }
}

function restoreFencePath(dataDir) {
  return path.join(path.resolve(dataDir), 'galaxy.restore.lock');
}

function captureGatePath(dataDir) {
  return path.join(path.resolve(dataDir), 'galaxy.backup.capture.lock');
}

function assertNoCaptureGate(dataDir) {
  const resolved = path.resolve(dataDir);
  const candidates = [
    path.join(resolved, 'galaxy.backup.capture.lock'),
    path.join(path.dirname(resolved), 'galaxy.backup.capture.lock'),
  ];
  if (candidates.some((filePath) => fs.existsSync(filePath))) {
    const error = new Error('operation is fenced for quiescent backup capture');
    error.code = 'backup.capture_in_progress';
    throw error;
  }
}

function assertNoRestoreFenceForCapture(dataDir) {
  const resolved = path.resolve(dataDir);
  const candidates = [
    path.join(resolved, 'galaxy.restore.lock'),
    path.join(path.dirname(resolved), 'galaxy.restore.lock'),
  ];
  if (candidates.some((filePath) => fs.existsSync(filePath))) {
    const error = new Error('quiescent backup refused while restore fence exists');
    error.code = 'backup.restore_in_progress';
    throw error;
  }
}

function acquireCaptureGate(dataDir) {
  ensureDir(dataDir);
  const filePath = captureGatePath(dataDir);
  const token = `${process.pid}:${Date.now()}:${crypto.randomBytes(12).toString('hex')}`;
  let fd;
  let identity;
  try {
    fd = fs.openSync(filePath, 'wx', 0o600);
    identity = fs.fstatSync(fd);
    fs.writeFileSync(fd, JSON.stringify({ schemaVersion: 1, pid: process.pid, token }), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fsyncDirSafe(path.dirname(filePath));
    return { filePath, token, identity };
  } catch (error) {
    if (fd !== undefined) {
      if (!identity) {
        try { identity = fs.fstatSync(fd); } catch (_) {
          // Without descriptor identity, leave the gate fail-closed.
        }
      }
      try { fs.closeSync(fd); } catch (_) {}
    }
    if (identity) {
      try {
        const current = fs.lstatSync(filePath);
        if (current.dev === identity.dev && current.ino === identity.ino) fs.unlinkSync(filePath);
      } catch (_) {}
    }
    const err = new Error(`cannot acquire backup capture gate: ${error.message}`);
    err.code = error.code === 'EEXIST' ? 'backup.capture_in_progress' : 'backup.capture_gate_failed';
    throw err;
  }
}

function releaseCaptureGate(gate) {
  if (!gate) return;
  try {
    const current = fs.lstatSync(gate.filePath);
    const metadata = JSON.parse(fs.readFileSync(gate.filePath, 'utf8'));
    if (metadata.token === gate.token && current.dev === gate.identity.dev &&
        current.ino === gate.identity.ino) {
      fs.unlinkSync(gate.filePath);
      fsyncDirSafe(path.dirname(gate.filePath));
    }
  } catch (_) { /* never remove a gate whose ownership cannot be verified */ }
}

function acquireRestoreFence(dataDir) {
  ensureDir(dataDir);
  const filePath = restoreFencePath(dataDir);
  const token = `${process.pid}:${Date.now()}:${crypto.randomBytes(12).toString('hex')}`;
  let fd;
  try {
    fd = fs.openSync(filePath, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify({ schemaVersion: 1, pid: process.pid, token }), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fsyncDirSafe(path.dirname(filePath));
    return { filePath, token };
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(filePath); } catch (_) {}
    }
    const err = new Error(`cannot acquire restore fence: ${error.message}`);
    err.code = error.code === 'EEXIST' ? 'backup.restore_in_progress' : 'backup.restore_fence_failed';
    throw err;
  }
}

function releaseRestoreFence(fence) {
  if (!fence) return;
  try {
    const current = JSON.parse(fs.readFileSync(fence.filePath, 'utf8'));
    if (current.token === fence.token) {
      fs.unlinkSync(fence.filePath);
      fsyncDirSafe(path.dirname(fence.filePath));
    }
  } catch (_) { /* a leftover fence is fail-closed and requires operator recovery */ }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function isIngressLedgerName(name) {
  return /^ingress\/[a-z0-9-]+-ingress\.json$/.test(name);
}

function isSupportedBackupName(name) {
  return ['snapshot.json', 'events.jsonl', 'tx-journal.json'].includes(name) ||
    /^kernel\/(?:snapshot\.json|events\.jsonl|tx-journal\.json)$/.test(name) ||
    isIngressLedgerName(name);
}

function inspectIngressLedger(filePath) {
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    const err = new Error(`invalid ingress ledger in backup source: ${error.message}`);
    err.code = 'backup.ingress_invalid';
    throw err;
  }
  const payload = ledger && {
    schemaVersion: ledger.schemaVersion,
    domain: ledger.domain,
    records: ledger.records,
    lastSequence: ledger.lastSequence,
    processedCursor: ledger.processedCursor,
    counters: ledger.counters,
  };
  if (!ledger || ledger.schemaVersion !== 1 || !Array.isArray(ledger.records) ||
      !Array.isArray(ledger.lastSequence) || !Array.isArray(ledger.processedCursor) ||
      !ledger.counters || ledger.checksumSha256 !== hashObject(payload)) {
    const err = new Error('ingress ledger checksum or schema invalid during backup');
    err.code = 'backup.ingress_invalid';
    throw err;
  }
  const maxSequence = (entries) => entries.reduce((max, entry) => {
    const seq = Array.isArray(entry) && entry[1] && Number.isSafeInteger(entry[1].seq)
      ? entry[1].seq
      : 0;
    return Math.max(max, seq);
  }, 0);
  return {
    domain: ledger.domain,
    observedSeq: maxSequence(ledger.lastSequence),
    processedSeq: maxSequence(ledger.processedCursor),
  };
}

function validateKernelSnapshotSets(backupDir, names) {
  const errors = [];
  const snapshots = names.filter((name) =>
    name === 'snapshot.json' || name === 'kernel/snapshot.json');
  for (const snapshotName of snapshots) {
    const prefix = snapshotName === 'snapshot.json' ? '' : 'kernel/';
    const readJson = (name) => JSON.parse(fs.readFileSync(path.join(backupDir, name), 'utf8'));
    let snapshot;
    try {
      snapshot = readJson(snapshotName);
      const state = snapshot && snapshot.domainState;
      const meta = snapshot && snapshot.storageMeta;
      if (!state || !meta || !Number.isSafeInteger(meta.baseSeq) ||
          !Number.isSafeInteger(meta.lastCommittedEventSeq) ||
          meta.baseSeq < 0 || meta.lastCommittedEventSeq < 0) {
        throw new Error('snapshot is not a complete Galaxy Kernel snapshot');
      }
      const domainHash = computeDomainStateHash(state);
      const storageHash = computeStorageMetaHash(meta);
      if (snapshot.domainStateHash !== domainHash ||
          snapshot.storageMetaHash !== storageHash ||
          snapshot.commitHash !== computeCommitHash(domainHash, storageHash)) {
        throw new Error('Kernel snapshot integrity hashes do not match');
      }
    } catch (error) {
      errors.push(`${snapshotName}: ${error.message}`);
      continue;
    }

    const eventName = `${prefix}events.jsonl`;
    const journalName = `${prefix}tx-journal.json`;
    if (names.includes(journalName)) {
      try {
        validateJournal(readJson(journalName));
        errors.push(`${journalName}: unresolved transaction journal requires Kernel recovery before backup`);
      } catch (error) {
        errors.push(`${journalName}: ${error.message}`);
      }
    }
    let events = [];
    if (names.includes(eventName)) {
      try {
        const raw = fs.readFileSync(path.join(backupDir, eventName), 'utf8');
        events = raw.split('\n').filter(Boolean).map((line) => JSON.parse(line));
      } catch (error) {
        errors.push(`${eventName}: ${error.message}`);
        continue;
      }
    } else if (snapshot.storageMeta.lastCommittedEventSeq > 0) {
      errors.push(`${eventName}: committed Kernel events are missing`);
      continue;
    }
    try {
      validateEventWindow(
        events,
        snapshot.storageMeta.baseSeq,
        snapshot.storageMeta.lastCommittedEventSeq,
        snapshot.domainStateHash
      );
    } catch (error) {
      errors.push(`${eventName}: ${error.message}`);
    }
  }
  if (!snapshots.length && names.some((name) =>
    name === 'events.jsonl' || name === 'kernel/events.jsonl' ||
    name === 'tx-journal.json' || name === 'kernel/tx-journal.json')) {
    errors.push('Kernel event/journal artifacts exist without a Kernel snapshot');
  }
  return errors;
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmp = filePath + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, JSON.stringify(obj, null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
  fsyncDirSafe(dir);
}

class BackupManager {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir;
    this.backupDir = options.backupDir || path.join(dataDir, 'backups');
    this.keep = Math.max(1, Number(options.keep || 5));
    this.logger = options.logger || null;
    this._faults = options.faults || null;
    this._faultHook = options.faultHook || null;
    ensureDir(this.backupDir);
  }

  setFault(stage, errOrFn) {
    if (!this._faults) this._faults = {};
    this._faults[stage] = errOrFn;
  }
  clearFaults() { this._faults = null; }

  list() {
    if (!fs.existsSync(this.backupDir)) return [];
    return fs.readdirSync(this.backupDir)
      .filter(n => /^backup-\d+$/.test(n))
      .sort();
  }

  _fileInfo(p) {
    const st = fs.statSync(p);
    return { size: st.size };
  }

  _injectFault(stage) {
    if (typeof this._faultHook === 'function') this._faultHook(stage);
    const f = this._faults && this._faults[stage];
    if (!f) return;
    if (typeof f === 'function') return f(stage);
    throw f;
  }

  cleanupIncomplete() {
    if (!fs.existsSync(this.backupDir)) return [];
    const removed = [];
    for (const name of fs.readdirSync(this.backupDir)) {
      if (/^backup-\d+\.tmp$/.test(name)) {
        fs.rmSync(path.join(this.backupDir, name), { recursive: true, force: true });
        removed.push(name);
      }
    }
    return removed;
  }

  create(label = 'auto') {
    return this._create(label, null);
  }

  createQuiescent(label = 'auto', options = {}) {
    if (!options || options.confirmAllWritersStopped !== true) {
      const error = new Error('quiescent backup requires confirmAllWritersStopped: true');
      error.code = 'backup.quiescence_confirmation_required';
      throw error;
    }
    const gate = acquireCaptureGate(this.dataDir);
    try {
      for (const candidate of [
        this.dataDir,
        path.join(this.dataDir, 'kernel'),
        path.join(this.dataDir, 'ingress'),
      ]) {
        assertNoRestoreFenceForCapture(candidate);
      }
      this._assertNoWriters();
      return this._create(label, {
        captureMode: 'operator-attested-quiescent',
        quiescenceAttestation: {
          allWritersStopped: true,
          assertedByOperator: true,
          attestedAt: new Date().toISOString(),
        },
      });
    } finally {
      releaseCaptureGate(gate);
    }
  }

  _assertNoWriters() {
    const candidates = [
      path.join(this.dataDir, 'kernel.lock'),
      path.join(this.dataDir, 'kernel', 'kernel.lock'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const error = new Error(`quiescent backup refused: writer lock exists at ${candidate}`);
        error.code = 'backup.writer_present';
        throw error;
      }
    }
    const ingressDir = path.join(this.dataDir, 'ingress');
    if (!fs.existsSync(ingressDir)) return;
    const writers = fs.readdirSync(ingressDir).filter((name) =>
      /^[a-z0-9-]+-ingress\.(?:lock|writer-.*\.claim)$/.test(name)
    );
    if (writers.length) {
      const error = new Error(`quiescent backup refused: ingress writer coordination file exists: ${writers[0]}`);
      error.code = 'backup.writer_present';
      throw error;
    }
  }

  _create(label = 'auto', quiescence = null) {
    this.cleanupIncomplete();
    const stamp = Date.now();
    const dir = path.join(this.backupDir, `backup-${stamp}`);
    const tmpDir = dir + '.tmp';
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    ensureDir(tmpDir);
    try {
      this._injectFault('backup.begin');
      const files = ['snapshot.json', 'events.jsonl', 'tx-journal.json'];
      const nestedKernelDir = path.join(this.dataDir, 'kernel');
      if (fs.existsSync(nestedKernelDir)) {
        for (const name of ['snapshot.json', 'events.jsonl', 'tx-journal.json']) {
          if (fs.existsSync(path.join(nestedKernelDir, name))) {
            files.push(path.posix.join('kernel', name));
          }
        }
      }
      const ingressDir = path.join(this.dataDir, 'ingress');
      if (fs.existsSync(ingressDir)) {
        for (const name of fs.readdirSync(ingressDir).sort()) {
          const source = path.join(ingressDir, name);
          if (/^[a-z0-9-]+-ingress\.json$/.test(name) && fs.lstatSync(source).isFile()) {
            files.push(path.posix.join('ingress', name));
          }
        }
      }
      const copied = [];
      for (const name of files) {
        this._injectFault(`backup.copy.${name}`);
        if (copyIfExists(path.join(this.dataDir, name), path.join(tmpDir, name))) copied.push(name);
        this._injectFault(`backup.after_copy.${name}`);
      }
      let kernelLastCommittedEventSeq = null;
      const snapshotPath = fs.existsSync(path.join(tmpDir, 'snapshot.json'))
        ? path.join(tmpDir, 'snapshot.json')
        : path.join(tmpDir, 'kernel', 'snapshot.json');
      if (fs.existsSync(snapshotPath)) {
        try {
          const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
          if (Number.isSafeInteger(snapshot.storageMeta?.lastCommittedEventSeq) &&
              snapshot.storageMeta.lastCommittedEventSeq >= 0) {
            kernelLastCommittedEventSeq = snapshot.storageMeta.lastCommittedEventSeq;
          }
        } catch (_) {
          // verifyBackup will reject an invalid snapshot; mark reconciliation as required here.
        }
      }
      const ingressLedgers = copied.filter(isIngressLedgerName).map((name) => ({
        name,
        ...inspectIngressLedger(path.join(tmpDir, name)),
      }));
      if (kernelLastCommittedEventSeq !== null) {
        const ahead = ingressLedgers.find((ledger) => ledger.observedSeq > kernelLastCommittedEventSeq);
        if (ahead) {
          const error = new Error(
            `ingress ${ahead.domain} seq ${ahead.observedSeq} is ahead of backed-up kernel seq ${kernelLastCommittedEventSeq}`
          );
          error.code = 'backup.ingress_ahead_of_kernel';
          throw error;
        }
        const sourceSnapshotPath = fs.existsSync(path.join(this.dataDir, 'snapshot.json'))
          ? path.join(this.dataDir, 'snapshot.json')
          : path.join(this.dataDir, 'kernel', 'snapshot.json');
        let currentKernelSeq = null;
        try {
          const currentSnapshot = JSON.parse(fs.readFileSync(sourceSnapshotPath, 'utf8'));
          if (Number.isSafeInteger(currentSnapshot.storageMeta?.lastCommittedEventSeq)) {
            currentKernelSeq = currentSnapshot.storageMeta.lastCommittedEventSeq;
          }
        } catch (_) {
          // The copied snapshot is still verified below; fail closed if source was replaced/corrupted.
        }
        if (currentKernelSeq !== kernelLastCommittedEventSeq) {
          const error = new Error(
            `kernel snapshot changed during backup capture (${kernelLastCommittedEventSeq} -> ${currentKernelSeq})`
          );
          error.code = 'backup.kernel_changed_during_capture';
          throw error;
        }
      }
      const manifest = {
        schemaVersion: 1,
        label,
        createdAt: new Date(stamp).toISOString(),
        sourceDataDir: this.dataDir,
        files: copied.map((name) => ({
          name,
          ...this._fileInfo(path.join(tmpDir, name)),
          sha256: sha256File(path.join(tmpDir, name)),
        })),
        ingressConsistency: {
          kernelLastCommittedEventSeq,
          captureMode: quiescence ? quiescence.captureMode : 'sequential-cursor-validated',
          ...(quiescence ? { quiescenceAttestation: quiescence.quiescenceAttestation } : {}),
          // Operator attestation and the cooperative fence do not prove absence
          // of every legacy process or establish a portable multi-file instant.
          pointInTimeCoordinated: false,
          replayReconciliationRequired: true,
          restoreBoundary: 'restore requires explicit allowReplayReconciliation; Kernel recovery and ingress replay must then complete without a gap',
          ledgers: ingressLedgers,
        },
      };
      this._injectFault('backup.before_manifest');
      atomicWriteJson(path.join(tmpDir, 'manifest.json'), manifest);
      const validation = this.verifyBackup(tmpDir);
      if (!validation.ok) {
        const error = new Error(`backup set is inconsistent: ${validation.errors.join('; ')}`);
        error.code = 'backup.inconsistent_capture';
        error.errors = validation.errors;
        throw error;
      }
      this._injectFault('backup.before_commit');
      // Atomic commit: temp dir becomes visible backup only after manifest is durable.
      fs.renameSync(tmpDir, dir);
      fsyncDirSafe(this.backupDir);
      this._injectFault('backup.after_commit');
      this._prune();
      if (this.logger) this.logger.info('backup', `created ${path.basename(dir)}`, { files: copied.length, label });
      return { dir, files: copied, stamp, manifest };
    } catch (e) {
      // Never leave a partially visible backup behind.
      try { if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      // If dir was already committed but post-commit step failed, keep it (it's complete) and surface error.
      if (fs.existsSync(dir)) {
        if (this.logger) this.logger.error('backup', 'post-commit backup step failed; backup kept', { dir: path.basename(dir), message: e.message });
      }
      throw e;
    }
  }

  _prune() {
    const dirs = this.list();
    const extra = dirs.length - this.keep;
    if (extra <= 0) return;
    for (const name of dirs.slice(0, extra)) {
      fs.rmSync(path.join(this.backupDir, name), { recursive: true, force: true });
    }
  }

  latest() {
    const dirs = this.list();
    if (!dirs.length) return null;
    return path.join(this.backupDir, dirs[dirs.length - 1]);
  }

  verifyBackup(dir) {
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) return { ok: false, errors: ['manifest.json missing'] };
    // Incomplete/partial manifest is treated as invalid (never restore by default).
    const tmpManifest = path.join(dir, 'manifest.json.tmp');
    if (fs.existsSync(tmpManifest)) return { ok: false, errors: ['manifest.json.tmp present (incomplete backup)'] };
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { return { ok: false, errors: ['manifest.json invalid JSON'] }; }
    const errors = [];
    if (manifest.schemaVersion !== 1) errors.push('unsupported manifest schemaVersion');
    if (!Array.isArray(manifest.files)) errors.push('manifest.files missing or invalid');
    const manifestFiles = Array.isArray(manifest.files) ? manifest.files : [];
    const listedNames = new Set();
    for (const f of manifestFiles) {
      if (!f || typeof f.name !== 'string' || !isSupportedBackupName(f.name)) {
        errors.push('unsupported or unsafe backup file name');
        continue;
      }
      if (listedNames.has(f.name)) {
        errors.push(`duplicate manifest file ${f.name}`);
        continue;
      }
      listedNames.add(f.name);
      const p = path.join(dir, f.name);
      if (!fs.existsSync(p)) { errors.push(`missing file ${f.name}`); continue; }
      const st = fs.statSync(p);
      if (!Number.isSafeInteger(f.size) || st.size !== f.size) errors.push(`size missing/mismatch for ${f.name}`);
      if (typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256)) {
        errors.push(`missing/invalid checksum for ${f.name}`);
      } else if (sha256File(p) !== f.sha256) errors.push(`checksum mismatch for ${f.name}`);
      if (f.name.endsWith('.json')) {
        try { JSON.parse(fs.readFileSync(p, 'utf8')); } catch { errors.push(`invalid JSON: ${f.name}`); }
      }
      if (path.posix.basename(f.name) === 'events.jsonl') {
        const raw = fs.readFileSync(p, 'utf8');
        if (raw.length > 0) {
          const lines = raw.split('\n');
          if (lines.length && lines[lines.length - 1] === '') lines.pop();
          for (let i = 0; i < lines.length; i++) {
            if (!lines[i].trim()) continue;
            try { JSON.parse(lines[i]); } catch { errors.push(`invalid JSONL line ${i + 1}`); }
          }
        }
      }
    }
    errors.push(...validateKernelSnapshotSets(dir, [...listedNames]));
    if (manifest.ingressConsistency) {
      const consistency = manifest.ingressConsistency;
      if (typeof consistency.pointInTimeCoordinated !== 'boolean' ||
          typeof consistency.replayReconciliationRequired !== 'boolean') {
        errors.push('invalid ingress consistency decision');
      }
      if (consistency.pointInTimeCoordinated === false &&
          consistency.replayReconciliationRequired !== true) {
        errors.push('uncoordinated backup does not require replay reconciliation');
      }
      const snapshots = ['snapshot.json', 'kernel/snapshot.json']
        .filter((name) => listedNames.has(name));
      if (snapshots.length && Number.isSafeInteger(consistency.kernelLastCommittedEventSeq)) {
        for (const snapshotName of snapshots) {
          try {
            const snapshot = JSON.parse(fs.readFileSync(path.join(dir, snapshotName), 'utf8'));
            if (snapshot.storageMeta?.lastCommittedEventSeq !==
                consistency.kernelLastCommittedEventSeq) {
              errors.push(`manifest Kernel sequence disagrees with ${snapshotName}`);
            }
          } catch (_) {
            errors.push(`cannot compare Kernel sequence in ${snapshotName}`);
          }
        }
      }
      if (!Array.isArray(consistency.ledgers)) {
        errors.push('ingressConsistency.ledgers missing');
      } else {
        for (const ledger of consistency.ledgers) {
          if (!ledger || !isIngressLedgerName(ledger.name) ||
              !Number.isSafeInteger(ledger.observedSeq) || ledger.observedSeq < 0 ||
              !Number.isSafeInteger(ledger.processedSeq) || ledger.processedSeq < 0) {
            errors.push('invalid ingress consistency metadata');
            continue;
          }
          if (Number.isSafeInteger(consistency.kernelLastCommittedEventSeq) &&
              ledger.observedSeq > consistency.kernelLastCommittedEventSeq) {
            errors.push(`ingress cursor ahead of kernel snapshot for ${ledger.name}`);
          }
        }
      }
    }
    return { ok: errors.length === 0, errors, manifest };
  }

  verifyLatest() {
    const latest = this.latest();
    if (!latest) return { ok: false, errors: ['no backup available'], latest: null };
    return { ...this.verifyBackup(latest), latest };
  }

  restoreLatest(targetDataDir = this.dataDir, options = {}) {
    const latest = this.latest();
    if (!latest) throw new Error('no backup available');
    return this.restoreFrom(latest, targetDataDir, options);
  }

  restoreFrom(backupDir, targetDataDir = this.dataDir, options = {}) {
    const check = this.verifyBackup(backupDir);
    if (!check.manifest || !Array.isArray(check.manifest.files)) {
      const err = new Error('backup manifest is structurally unusable');
      err.code = 'backup.invalid';
      err.errors = check.errors;
      throw err;
    }
    for (const file of check.manifest.files) {
      if (!file || typeof file.name !== 'string' || !isSupportedBackupName(file.name)) {
        const err = new Error('backup manifest contains an unsafe file entry');
        err.code = 'backup.invalid';
        throw err;
      }
      const sourcePath = path.join(backupDir, file.name);
      try {
        const stat = fs.lstatSync(sourcePath);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('not a regular file');
      } catch (error) {
        const err = new Error(`backup source file is unavailable: ${file.name}`);
        err.code = 'backup.invalid';
        err.cause = error;
        throw err;
      }
    }
    if (!check.ok && !options.force) {
      const err = new Error(`backup integrity check failed: ${check.errors.join('; ')}`);
      err.code = 'backup.invalid';
      err.errors = check.errors;
      throw err;
    }
    const ingressConsistency = check.manifest.ingressConsistency || null;
    // Older manifests without a point-in-time decision are unproven, not implicitly consistent.
    const replayReconciliationRequired = !ingressConsistency ||
      ingressConsistency.pointInTimeCoordinated !== true;
    if (replayReconciliationRequired && options.allowReplayReconciliation !== true) {
      const error = new Error(
        'backup is not a proven point-in-time set; explicit replay reconciliation is required before restore'
      );
      error.code = 'backup.replay_reconciliation_required';
      error.reconciliationRequired = true;
      throw error;
    }
    const restoreFence = acquireRestoreFence(targetDataDir);
    try {
    for (const candidate of [
      targetDataDir,
      path.join(targetDataDir, 'kernel'),
      path.join(targetDataDir, 'ingress'),
    ]) {
      assertNoCaptureGate(candidate);
    }
    this._injectFault('restore.after_fence');
    const kernelLockPaths = [
      path.join(targetDataDir, 'kernel.lock'),
      path.join(targetDataDir, 'kernel', 'kernel.lock'),
    ];
    for (const kernelLockPath of kernelLockPaths) {
      if (!fs.existsSync(kernelLockPath)) continue;
      let kernelLock;
      try {
        kernelLock = JSON.parse(fs.readFileSync(kernelLockPath, 'utf8'));
      } catch (error) {
        const err = new Error(`cannot verify target kernel lock: ${error.message}`);
        err.code = 'backup.target_locked';
        throw err;
      }
      if (!Number.isSafeInteger(kernelLock.pid) || kernelLock.pid <= 0) {
        const err = new Error('cannot restore over an unverifiable target kernel lock');
        err.code = 'backup.target_locked';
        throw err;
      }
      if (isPidAlive(kernelLock.pid)) {
        const err = new Error(`cannot restore while kernel writer pid ${kernelLock.pid} is active`);
        err.code = 'backup.target_locked';
        throw err;
      }
    }
    const ingressTargetDir = path.join(targetDataDir, 'ingress');
    if (fs.existsSync(ingressTargetDir)) {
      const ingressCoordination = fs.readdirSync(ingressTargetDir)
        .filter((name) => /^[a-z0-9-]+-ingress\.(?:lock|writer-.*\.claim)$/.test(name));
      if (ingressCoordination.some((name) => name.endsWith('.claim'))) {
        const err = new Error('cannot restore ingress state while an ingress writer claim exists');
        err.code = 'backup.target_locked';
        throw err;
      }
      const activeLocks = ingressCoordination
        .filter((name) => name.endsWith('.lock'))
        .map((name) => path.join(ingressTargetDir, name))
        .filter((lockPath) => {
          try {
            const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
            return Number.isSafeInteger(lock.pid) && isPidAlive(lock.pid);
          } catch (_) {
            return true;
          }
        });
      if (activeLocks.length) {
        const err = new Error('cannot restore ingress state while an ingress writer is active or its lock is unverifiable');
        err.code = 'backup.target_locked';
        throw err;
      }
      for (const name of fs.readdirSync(ingressTargetDir)) {
        if (/^[a-z0-9-]+-ingress\.lock$/.test(name)) {
          fs.rmSync(path.join(ingressTargetDir, name), { force: true });
        }
      }
    }
    ensureDir(targetDataDir);
    // Remove stale runtime files first for clean restore.
    for (const name of ['snapshot.json', 'events.jsonl', 'tx-journal.json', 'kernel.lock', 'snapshot.json.tmp', 'tx-journal.json.tmp', 'events.jsonl.tmp']) {
      const dst = path.join(targetDataDir, name);
      if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
    }
    const nestedKernelDir = path.join(targetDataDir, 'kernel');
    if (fs.existsSync(nestedKernelDir)) {
      for (const name of [
        'snapshot.json', 'events.jsonl', 'tx-journal.json', 'kernel.lock',
        'snapshot.json.tmp', 'tx-journal.json.tmp', 'events.jsonl.tmp',
      ]) {
        const dst = path.join(nestedKernelDir, name);
        if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
      }
    }
    const copied = [];
    for (const name of ['snapshot.json', 'events.jsonl', 'tx-journal.json']) {
      const src = path.join(backupDir, name);
      const dst = path.join(targetDataDir, name);
      if (fs.existsSync(src)) { copyAtomic(src, dst); copied.push(name); }
    }
    const nestedKernelFiles = (check.manifest.files || [])
      .map((file) => file.name)
      .filter((name) => /^kernel\/(?:snapshot\.json|events\.jsonl|tx-journal\.json)$/.test(name));
    for (const relative of nestedKernelFiles) {
      copyAtomic(path.join(backupDir, relative), path.join(targetDataDir, relative));
      copied.push(relative);
    }
    const backedUpIngress = new Set((check.manifest.files || [])
      .map((file) => file.name)
      .filter(isIngressLedgerName));
    if (fs.existsSync(ingressTargetDir)) {
      for (const name of fs.readdirSync(ingressTargetDir)) {
        const relative = path.posix.join('ingress', name);
        if (/^[a-z0-9-]+-ingress\.json$/.test(name) && !backedUpIngress.has(relative)) {
          fs.rmSync(path.join(ingressTargetDir, name), { force: true });
        }
      }
    }
    for (const relative of backedUpIngress) {
      const src = path.join(backupDir, relative);
      const dst = path.join(targetDataDir, relative);
      copyAtomic(src, dst);
      copied.push(relative);
    }
    if (this.logger) this.logger.warn('backup', `restored ${path.basename(backupDir)}`, { targetDataDir, files: copied.length });
    return {
      restoredFrom: backupDir,
      files: copied,
      manifest: check.manifest || null,
      replayReconciliationRequired,
    };
    } finally {
      releaseRestoreFence(restoreFence);
    }
  }
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

module.exports = { BackupManager };
