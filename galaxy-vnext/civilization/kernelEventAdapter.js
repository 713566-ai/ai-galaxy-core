'use strict';

const { canonicalJSON } = require('../kernel/canonical');
const { validateEventShape } = require('../kernel/recovery');

class KernelEventAdapter {
  #originToken;

  constructor(kernel, eventBus, originToken) {
    if (!kernel || !kernel.eventBus || typeof kernel.eventBus.subscribe !== 'function') {
      throw new TypeError('kernel must expose its existing eventBus.subscribe()');
    }
    if (!eventBus || typeof eventBus.publish !== 'function') {
      throw new TypeError('civilization event bus is required');
    }
    this.kernel = kernel;
    this.eventBus = eventBus;
    this.#originToken = originToken;
    this.unsubscribeKernel = null;
    this.lastError = null;
    this.forwarded = 0;
    this.rejected = 0;
    this._forwardChain = Promise.resolve();
  }

  start() {
    if (this.unsubscribeKernel) return false;
    this.unsubscribeKernel = this.kernel.eventBus.subscribe((event) => {
      this._serializeForward(() => this.forwardCommitted(event)).catch(() => {});
    });
    return true;
  }

  async forwardCommitted(event, options = {}) {
    try {
      validateEventShape(event);
      if (!this._matchesCommittedJournal(event)) {
        throw adapterError('event.not_committed', 'event does not match the committed kernel journal');
      }
      const result = await this.eventBus.publishFromKernel(event, this.#originToken, {
        replay: options.replay === true,
      });
      if (result.status === 'accepted') this.forwarded += 1;
      return result;
    } catch (error) {
      this._recordFailure(error);
      throw error;
    }
  }

  async replayRetained(options = {}) {
    return this._serializeForward(() => this._replayRetained(options));
  }

  async _replayRetained(options = {}) {
    if (typeof this.kernel.getStorageMeta !== 'function' || typeof this.kernel.getEvents !== 'function') {
      throw adapterError('event.replay_unavailable', 'kernel does not expose retained journal reads');
    }
    const meta = this.kernel.getStorageMeta();
    const firstRetainedSeq = Number.isSafeInteger(meta?.baseSeq) ? meta.baseSeq : 1;
    const lastCommittedSeq = Number.isSafeInteger(meta?.lastCommittedEventSeq) ? meta.lastCommittedEventSeq : 0;
    const requestedAfterSeq = Number.isSafeInteger(options.afterSeq) && options.afterSeq >= 0
      ? options.afterSeq
      : 0;
    const result = {
      status: 'replayed',
      firstRetainedSeq,
      lastCommittedSeq,
      requestedAfterSeq,
      retainedEvents: 0,
      forwarded: 0,
      rejected: 0,
      gapBeforeRetainedWindow: firstRetainedSeq > requestedAfterSeq + 1,
    };
    if (result.gapBeforeRetainedWindow) {
      result.status = 'incomplete';
      result.gapAfterSeq = requestedAfterSeq;
      return result;
    }
    let afterSeq = Math.max(firstRetainedSeq - 1, requestedAfterSeq);
    while (afterSeq < lastCommittedSeq) {
      const batch = this.kernel.getEvents(afterSeq, 1000);
      if (!Array.isArray(batch) || batch.length === 0) {
        result.status = 'incomplete';
        result.gapAfterSeq = afterSeq;
        break;
      }
      for (const event of batch) {
        if (event.seq !== afterSeq + 1 || event.seq > lastCommittedSeq) {
          result.status = 'incomplete';
          result.gapAfterSeq = afterSeq;
          return result;
        }
        result.retainedEvents += 1;
        try {
          const forwarded = await this.forwardCommitted(event, { replay: true });
          if (forwarded.status === 'accepted') result.forwarded += 1;
        } catch (_) {
          result.rejected += 1;
          // A later event may advance an ingress's durable cursor beyond this
          // event. Stop at the first uncertain handoff so replay cannot turn a
          // transient rejection into a silently permanent retention gap.
          result.status = 'incomplete';
          result.gapAfterSeq = afterSeq;
          break;
        }
        afterSeq = event.seq;
      }
      if (result.status === 'incomplete') break;
    }
    return result;
  }

  _serializeForward(operation) {
    const pending = this._forwardChain.then(operation);
    this._forwardChain = pending.catch(() => {});
    return pending;
  }

  _matchesCommittedJournal(event) {
    if (typeof this.kernel.getEvents !== 'function' || !Number.isSafeInteger(event.seq)) return false;
    const committed = this.kernel.getEvents(event.seq - 1, 2)
      .find((candidate) => candidate.seq === event.seq);
    return Boolean(committed && canonicalJSON(committed) === canonicalJSON(event));
  }

  _recordFailure(error) {
    this.rejected += 1;
    this.lastError = { code: error.code || 'event.forward_failed', message: error.message };
  }

  async drain() {
    await this._forwardChain;
    return this.eventBus.drain();
  }

  stop() {
    if (!this.unsubscribeKernel) return false;
    this.unsubscribeKernel();
    this.unsubscribeKernel = null;
    return true;
  }

  health() {
    return { active: Boolean(this.unsubscribeKernel), forwarded: this.forwarded, rejected: this.rejected, lastError: this.lastError };
  }
}

function adapterError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

module.exports = { KernelEventAdapter };
