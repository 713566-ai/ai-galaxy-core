'use strict';

class Watchdog {
  constructor(options = {}) {
    this.logger = options.logger || null;
    this.intervalMs = Math.max(250, Number(options.intervalMs || 5000));
    this.stallMs = Math.max(this.intervalMs, Number(options.stallMs || 15000));
    this.getKernel = options.getKernel;
    this.onStall = options.onStall || (async () => {});
    this.timer = null;
    this.lastProgress = { tick: null, seq: null, at: Date.now() };
    this.lastHeartbeatAt = Date.now();
    this.inFlightTick = null; // { startedAt, commandId }
    this.running = false;
    this.stalls = 0;
    this.loopErrors = 0;
    this.lastLoopError = null;
    this.lastStall = null;
    this._unhandledRejectionHandler = null;
  }

  noteProgress(tick, seq) {
    this.lastProgress = { tick, seq, at: Date.now() };
    this.lastHeartbeatAt = Date.now();
  }

  heartbeat() {
    this.lastHeartbeatAt = Date.now();
  }

  beginTick(info = {}) {
    this.inFlightTick = { startedAt: Date.now(), ...info };
    this.lastHeartbeatAt = Date.now();
  }

  endTick(info = {}) {
    this.inFlightTick = null;
    this.lastHeartbeatAt = Date.now();
    if (info.tick !== undefined && info.seq !== undefined) this.noteProgress(info.tick, info.seq);
  }

  reportLoopError(err, source = 'event-loop') {
    this.loopErrors += 1;
    this.lastLoopError = { source, message: err && err.message ? err.message : String(err), code: err && err.code, at: new Date().toISOString() };
    if (this.logger) this.logger.error('watchdog', `event loop error (${source})`, { message: this.lastLoopError.message, code: this.lastLoopError.code || null });
  }

  start() {
    if (this.timer) return;
    this.running = true;
    // Optional event-loop error observation (does not replace process-level policy; used for diagnostics).
    if (!this._unhandledRejectionHandler) {
      this._unhandledRejectionHandler = (reason) => this.reportLoopError(reason instanceof Error ? reason : new Error(String(reason)), 'unhandledRejection');
      process.on('unhandledRejection', this._unhandledRejectionHandler);
    }
    this.timer = setInterval(() => {
      this._tick().catch((e) => {
        this.reportLoopError(e, 'watchdog');
      });
    }, this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this._unhandledRejectionHandler) {
      process.removeListener('unhandledRejection', this._unhandledRejectionHandler);
      this._unhandledRejectionHandler = null;
    }
  }

  async _reportStall(details) {
    this.stalls += 1;
    this.lastStall = { ...details, at: new Date().toISOString(), stalls: this.stalls };
    if (this.logger) this.logger.warn('watchdog', 'stall detected', this.lastStall);
    // Detection is separated from recovery. Recovery callback must not start a second writer.
    await this.onStall(this.lastStall);
  }

  async _tick() {
    if (!this.running) return;
    const kernel = this.getKernel();
    if (!kernel || !kernel.state) return;

    // In-flight tick timeout detection.
    if (this.inFlightTick) {
      const inFlightFor = Date.now() - this.inFlightTick.startedAt;
      if (inFlightFor >= this.stallMs) {
        await this._reportStall({ kind: 'inflight-tick', inFlightForMs: inFlightFor, ...this.inFlightTick });
        // Reset timer to avoid tight loop; do not mutate kernel state.
        this.inFlightTick = { ...this.inFlightTick, startedAt: Date.now() };
      }
      return;
    }

    const tick = kernel.state.meta.tick;
    const seq = kernel.storageMeta.lastCommittedEventSeq;
    if (this.lastProgress.tick === null) {
      this.noteProgress(tick, seq);
      return;
    }
    if (tick !== this.lastProgress.tick || seq !== this.lastProgress.seq) {
      this.noteProgress(tick, seq);
      return;
    }

    // Heartbeat/progress stall (useful for auto-tick runtimes).
    const idleFor = Date.now() - Math.max(this.lastProgress.at, this.lastHeartbeatAt);
    if (idleFor >= this.stallMs) {
      await this._reportStall({ kind: 'no-progress', idleForMs: idleFor, tick, seq });
      this.noteProgress(tick, seq);
    }
  }

  snapshot() {
    return {
      running: this.running,
      stalls: this.stalls,
      loopErrors: this.loopErrors,
      lastLoopError: this.lastLoopError,
      lastStall: this.lastStall ? { ...this.lastStall } : null,
      lastProgress: { ...this.lastProgress },
      lastHeartbeatAt: this.lastHeartbeatAt,
      inFlightTick: this.inFlightTick ? { ...this.inFlightTick } : null,
      intervalMs: this.intervalMs,
      stallMs: this.stallMs,
    };
  }
}

module.exports = { Watchdog };
