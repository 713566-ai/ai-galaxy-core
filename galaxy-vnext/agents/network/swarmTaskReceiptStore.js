'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ZERO_HASH = '0'.repeat(64);
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_TASK_RECEIPTS = 2048;
const MAX_JOURNAL_ENTRIES = MAX_TASK_RECEIPTS * 3;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_RESULT_BYTES = 65_536;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function canonical(value) { return JSON.stringify(value); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function receiptKey(senderNodeId, taskId) { return senderNodeId + ':' + taskId; }

class SwarmTaskReceiptStore {
  constructor(options = {}) {
    if (typeof options.filePath !== 'string' || !options.filePath.trim()) {
      throw new TypeError('filePath is required for durable Swarm task receipts');
    }
    this.filePath = path.resolve(options.filePath);
    this.entries = [];
    this.receipts = new Map();
    this.headHash = ZERO_HASH;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    this._load();
    this._interruptRecoveredTasks();
  }

  _apply(entry) {
    const data = entry.data;
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        typeof data.senderNodeId !== 'string' || !/^[a-f0-9]{64}$/.test(data.senderNodeId) ||
        typeof data.taskId !== 'string' || !TASK_ID.test(data.taskId) ||
        typeof data.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(data.fingerprint)) {
      throw new Error('Swarm task receipt journal entry schema is invalid');
    }
    const key = receiptKey(data.senderNodeId, data.taskId);
    const current = this.receipts.get(key);
    if (entry.type === 'task.accepted') {
      if (current || !Number.isFinite(data.acceptedAt)) {
        throw new Error('Swarm task receipt acceptance is duplicate or invalid');
      }
      this.receipts.set(key, {
        senderNodeId: data.senderNodeId,
        taskId: data.taskId,
        fingerprint: data.fingerprint,
        status: 'running',
        acceptedAt: data.acceptedAt,
        completedAt: null,
        result: null,
        interruptionReason: null,
      });
      return;
    }
    if (!current || current.fingerprint !== data.fingerprint || current.status !== 'running') {
      throw new Error('Swarm task receipt transition has no matching running task');
    }
    if (entry.type === 'task.completed' || entry.type === 'task.failed') {
      if (!Number.isFinite(data.completedAt) ||
          Buffer.byteLength(JSON.stringify(data.result === undefined ? null : data.result), 'utf8') > MAX_RESULT_BYTES) {
        throw new Error('Swarm task receipt result is invalid or exceeds 64 KiB');
      }
      current.status = entry.type === 'task.completed' ? 'completed' : 'failed';
      current.completedAt = data.completedAt;
      current.result = data.result === undefined ? null : clone(data.result);
      return;
    }
    if (entry.type === 'task.interrupted') {
      if (typeof data.reason !== 'string' || !data.reason || data.reason.length > 256) {
        throw new Error('Swarm task interruption record is invalid');
      }
      current.status = 'interrupted';
      current.interruptionReason = data.reason;
      current.completedAt = Number.isFinite(data.interruptedAt) ? data.interruptedAt : entry.at;
      return;
    }
    throw new Error('unknown Swarm task receipt journal event');
  }

  _append(type, data) {
    if (this.entries.length >= MAX_JOURNAL_ENTRIES) {
      throw Object.assign(new Error('Swarm task receipt journal entry limit reached'), {
        code: 'galaxy_net.task_receipt_capacity',
      });
    }
    const body = {
      sequence: this.entries.length + 1,
      type,
      at: Date.now(),
      data: clone(data),
      previousHash: this.headHash,
    };
    const entry = { ...body, entryHash: digest(this.headHash + canonical(body)) };
    const next = [...this.entries, entry];
    const document = JSON.stringify({
      version: 1,
      sequence: entry.sequence,
      headHash: entry.entryHash,
      entries: next,
    }, null, 2);
    if (Buffer.byteLength(document, 'utf8') > MAX_FILE_BYTES) {
      throw Object.assign(new Error('Swarm task receipt journal size limit reached'), {
        code: 'galaxy_net.task_receipt_capacity',
      });
    }
    const temporary = this.filePath + '.' + process.pid + '.' +
      crypto.randomBytes(6).toString('hex') + '.tmp';
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, document, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(temporary, this.filePath);
      try {
        const directoryFd = fs.openSync(path.dirname(this.filePath), 'r');
        try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
      } catch (_) {}
    } catch (error) {
      try { fs.unlinkSync(temporary); } catch (_) {}
      throw error;
    }
    try { fs.chmodSync(this.filePath, 0o600); } catch (_) {}
    this._apply(entry);
    this.entries = next;
    this.headHash = entry.entryHash;
    return clone(entry);
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;
    const stat = fs.lstatSync(this.filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) {
      throw new Error('Swarm task receipt journal must be a bounded regular file');
    }
    const document = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (!document || document.version !== 1 || !Array.isArray(document.entries) ||
        document.entries.length > MAX_JOURNAL_ENTRIES) {
      throw new Error('Swarm task receipt journal document is invalid');
    }
    let previousHash = ZERO_HASH;
    for (let index = 0; index < document.entries.length; index += 1) {
      const entry = document.entries[index];
      if (!entry || entry.sequence !== index + 1 || entry.previousHash !== previousHash ||
          !Number.isFinite(entry.at) || typeof entry.type !== 'string') {
        throw new Error('Swarm task receipt journal sequence/link mismatch');
      }
      const { entryHash, ...body } = entry;
      if (entryHash !== digest(previousHash + canonical(body))) {
        throw new Error('Swarm task receipt journal hash mismatch');
      }
      this._apply(entry);
      previousHash = entryHash;
    }
    if (document.sequence !== document.entries.length || document.headHash !== previousHash) {
      throw new Error('Swarm task receipt journal head mismatch');
    }
    this.entries = document.entries;
    this.headHash = previousHash;
  }

  _interruptRecoveredTasks() {
    const running = [...this.receipts.values()].filter((receipt) => receipt.status === 'running');
    for (const receipt of running) {
      this._append('task.interrupted', {
        senderNodeId: receipt.senderNodeId,
        taskId: receipt.taskId,
        fingerprint: receipt.fingerprint,
        interruptedAt: Date.now(),
        reason: 'receiver_process_restarted_before_result_was_durably_committed',
      });
    }
  }

  begin(input = {}) {
    const { senderNodeId, taskId, fingerprint } = input;
    if (typeof senderNodeId !== 'string' || !/^[a-f0-9]{64}$/.test(senderNodeId) ||
        typeof taskId !== 'string' || !TASK_ID.test(taskId) ||
        typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      throw new TypeError('valid senderNodeId, taskId and SHA-256 fingerprint are required');
    }
    const key = receiptKey(senderNodeId, taskId);
    const existing = this.receipts.get(key);
    if (existing) {
      return {
        accepted: false,
        duplicate: true,
        conflict: existing.fingerprint !== fingerprint,
        receipt: clone(existing),
      };
    }
    if (this.receipts.size >= MAX_TASK_RECEIPTS) {
      throw Object.assign(new Error('Swarm task receipt capacity reached'), {
        code: 'galaxy_net.task_receipt_capacity',
      });
    }
    this._append('task.accepted', {
      senderNodeId, taskId, fingerprint, acceptedAt: Date.now(),
    });
    return { accepted: true, duplicate: false, conflict: false, receipt: this.get(senderNodeId, taskId) };
  }

  complete(senderNodeId, taskId, fingerprint, result) {
    return this._finish('task.completed', senderNodeId, taskId, fingerprint, result);
  }

  fail(senderNodeId, taskId, fingerprint, result) {
    return this._finish('task.failed', senderNodeId, taskId, fingerprint, result);
  }

  _finish(type, senderNodeId, taskId, fingerprint, result) {
    const current = this.get(senderNodeId, taskId);
    if (!current || current.status !== 'running' || current.fingerprint !== fingerprint) {
      throw new Error('Swarm task receipt is not running with the supplied fingerprint');
    }
    const encoded = JSON.stringify(result === undefined ? null : result);
    if (Buffer.byteLength(encoded, 'utf8') > MAX_RESULT_BYTES) {
      throw new RangeError('Swarm task receipt result exceeds 64 KiB');
    }
    this._append(type, {
      senderNodeId, taskId, fingerprint, completedAt: Date.now(),
      result: JSON.parse(encoded),
    });
    return this.get(senderNodeId, taskId);
  }

  get(senderNodeId, taskId) {
    const receipt = this.receipts.get(receiptKey(senderNodeId, taskId));
    return receipt ? clone(receipt) : null;
  }

  health() {
    const counts = { running: 0, completed: 0, failed: 0, interrupted: 0 };
    for (const receipt of this.receipts.values()) counts[receipt.status] += 1;
    return {
      entries: this.entries.length,
      receipts: this.receipts.size,
      ...counts,
      headHash: this.headHash,
      maxReceipts: MAX_TASK_RECEIPTS,
    };
  }

  close() {}
}

module.exports = { SwarmTaskReceiptStore };
