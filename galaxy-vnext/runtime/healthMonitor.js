'use strict';

const fs = require('fs');
const { computeDomainStateHash } = require('../domain/worldState');

class HealthMonitor {
  constructor(options = {}) {
    this.logger = options.logger || null;
    this.getKernel = options.getKernel; // () => kernel | null
    this.dataDir = options.dataDir;
    this.status = {
      ok: false,
      startedAt: null,
      lastCheckAt: null,
      lastTick: null,
      lastDomainHash: null,
      lastQueueLength: null,
      lastEventSeq: null,
      lastBaseSeq: null,
      queueBytes: null,
      scheduler: null,
      wal: null,
      storage: null,
      checks: 0,
      failures: 0,
      lastError: null,
    };
  }

  markStarted() {
    this.status.startedAt = new Date().toISOString();
    this.status.ok = true;
  }

  check() {
    this.status.checks += 1;
    this.status.lastCheckAt = new Date().toISOString();
    try {
      const kernel = this.getKernel();
      if (!kernel || !kernel.state || !kernel.storageMeta) {
        throw new Error('kernel not initialized');
      }
      const state = kernel.getState();
      const meta = kernel.getStorageMeta();
      const domainHash = computeDomainStateHash(state);
      // Basic file presence check (runtime expects durable snapshot).
      const snapshotExists = fs.existsSync(kernel.persistence.snapshotPath);
      if (!snapshotExists) throw new Error('snapshot.json missing');

      const eventsExists = fs.existsSync(kernel.persistence.eventsPath);
      const journalExists = fs.existsSync(kernel.persistence.journalPath);
      const lockExists = fs.existsSync(kernel.persistence.lockPath);
      const snapshotBytes = snapshotExists ? fs.statSync(kernel.persistence.snapshotPath).size : 0;
      const eventsBytes = eventsExists ? fs.statSync(kernel.persistence.eventsPath).size : 0;
      const queueBytes = Buffer.byteLength(JSON.stringify(meta.commandQueue), 'utf8');

      this.status.ok = true;
      this.status.lastTick = state.meta.tick;
      this.status.lastDomainHash = domainHash;
      this.status.lastQueueLength = meta.commandQueue.length;
      this.status.lastEventSeq = meta.lastCommittedEventSeq;
      this.status.lastBaseSeq = meta.baseSeq;
      this.status.queueBytes = queueBytes;
      this.status.scheduler = meta.scheduler ? { cursor: meta.scheduler.cursor, rounds: meta.scheduler.rounds, served: meta.scheduler.served } : null;
      this.status.wal = { journalPresent: journalExists, snapshotPresent: snapshotExists, eventsPresent: eventsExists, lockPresent: lockExists };
      this.status.storage = { snapshotBytes, eventsBytes };
      this.status.lastError = null;
      return { ok: true, status: this.snapshot() };
    } catch (e) {
      this.status.ok = false;
      this.status.failures += 1;
      this.status.lastError = { message: e.message, code: e.code || null };
      if (this.logger) this.logger.error('health', 'health check failed', this.status.lastError);
      return { ok: false, status: this.snapshot(), error: e };
    }
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.status));
  }
}

module.exports = { HealthMonitor };
