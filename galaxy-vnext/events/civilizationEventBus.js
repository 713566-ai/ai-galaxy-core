'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { deepClone, hashObject } = require('../kernel/canonical');
const { validateCivilizationEvent } = require('./civilizationEventContracts');

const DEFAULTS = Object.freeze({ maxQueueSize: 256, maxSeenEventIds: 4096, shutdownTimeoutMs: 5000 });
const STATES = Object.freeze({ CREATED: 'created', RUNNING: 'running', CLOSING: 'closing', CLOSED: 'closed' });

class CivilizationEventBus {
  #kernelPublisherToken;

  constructor(options = {}) {
    this.maxQueueSize = boundedInt(options.maxQueueSize, DEFAULTS.maxQueueSize, 1, 10000);
    this.maxSeenEventIds = boundedInt(options.maxSeenEventIds, DEFAULTS.maxSeenEventIds, 1, 100000);
    this.shutdownTimeoutMs = boundedInt(options.shutdownTimeoutMs, DEFAULTS.shutdownTimeoutMs, 1, 120000);
    this.subscribers = new Map();
    this.queue = [];
    this.failed = [];
    this.outstanding = 0;
    this.seen = new Map();
    this.processing = false;
    this.activeHandlers = 0;
    this.state = STATES.CREATED;
    this.subscriberContext = new AsyncLocalStorage();
    this.sequence = 0;
    this._pumpPromise = null;
    this.counters = { accepted: 0, delivered: 0, rejected: 0, duplicate: 0, errors: 0 };
    this.counters.processed = 0;
    this.#kernelPublisherToken = options.kernelPublisherToken || null;
  }

  start() {
    if (this.state === STATES.RUNNING) return this.stats();
    if (this.state !== STATES.CREATED) throw busError('event.bus_not_startable', `cannot start bus from ${this.state}`);
    this.state = STATES.RUNNING;
    return this.stats();
  }

  bindKernelPublisher(token) {
    if (!token || (this.#kernelPublisherToken && this.#kernelPublisherToken !== token)) {
      throw busError('event.kernel_origin_already_bound', 'kernel publisher capability cannot be replaced');
    }
    this.#kernelPublisherToken = token;
    return true;
  }

  subscribe(types, handler, options = {}) {
    if (this.state === STATES.CLOSING || this.state === STATES.CLOSED) {
      throw busError('event.bus_closing', 'cannot subscribe while bus is closing or closed');
    }
    if (typeof handler !== 'function') throw new TypeError('subscriber handler must be a function');
    const normalizedTypes = normalizeTypes(types);
    const id = options.id || `subscriber_${++this.sequence}`;
    if (this.subscribers.has(id)) throw new Error(`subscriber already registered: ${id}`);
    const subscriber = { id, token: ++this.sequence, types: normalizedTypes, handler };
    this.subscribers.set(id, subscriber);
    let active = true;
    return () => {
      if (!active) return false;
      active = false;
      // An old disposer cannot remove a later registration that reused the ID.
      if (this.subscribers.get(id)?.token !== subscriber.token) return false;
      return this.subscribers.delete(id);
    };
  }

  unsubscribe(id) {
    return this.subscribers.delete(id);
  }

  publish(event) {
    return this._publish(event, { origin: 'external', replay: false });
  }

  publishFromKernel(event, token, options = {}) {
    if (!this.#kernelPublisherToken || token !== this.#kernelPublisherToken) {
      this.counters.rejected += 1;
      return Promise.reject(busError('event.kernel_origin_forbidden', 'kernel origin capability required'));
    }
    return this._publish(event, { origin: 'kernel', replay: options.replay === true });
  }

  _publish(event, { origin, replay }) {
    if (this.state === STATES.CLOSING || this.state === STATES.CLOSED) {
      this.counters.rejected += 1;
      return Promise.reject(busError('event.bus_closed', `civilization event bus is ${this.state}`));
    }
    if (this.subscriberContext.getStore() === this) {
      this.counters.rejected += 1;
      return Promise.reject(busError('event.reentrant_publish_forbidden', 'subscribers cannot publish recursively'));
    }
    try {
      validateCivilizationEvent(event);
    } catch (error) {
      this.counters.rejected += 1;
      return Promise.reject(busError('event.invalid', error.message));
    }

    const fingerprint = hashObject(event);
    const prior = replay ? null : this.seen.get(event.eventId);
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        this.counters.rejected += 1;
        return Promise.reject(busError('event.id_conflict', 'eventId reused with different content'));
      }
      this.counters.duplicate += 1;
      return Promise.resolve({ status: 'duplicate', eventId: event.eventId });
    }
    if (this.outstanding >= this.maxQueueSize) {
      this.counters.rejected += 1;
      return Promise.reject(busError('event.backpressure', 'civilization event queue is full'));
    }

    this.state = STATES.RUNNING;
    const item = {
      event: deepClone(event),
      fingerprint,
      origin,
      status: 'queued',
      // Snapshot immutable registration records at acceptance. Unsubscribe affects
      // future events only; this event remains owed to this exact recipient set.
      recipients: [...this.subscribers.values()].filter(
        (subscriber) => subscriber.types.has('*') || subscriber.types.has(event.type)
      ),
      deliveredTokens: new Set(),
    };
    this.seen.set(event.eventId, { fingerprint, item });
    this._trimSeen();
    this.queue.push(item);
    this.outstanding += 1;
    this.counters.accepted += 1;
    if (this.failed.length === 0) this._pump();
    return Promise.resolve({ status: 'accepted', eventId: event.eventId });
  }

  async retryFailed() {
    if (this.state !== STATES.RUNNING && this.state !== STATES.CLOSING) {
      return { retried: 0, pending: this.failed.length, state: this.state };
    }
    if (this.processing) await this._pumpPromise;
    if (this.state !== STATES.RUNNING && this.state !== STATES.CLOSING) {
      return { retried: 0, pending: this.failed.length, state: this.state };
    }
    if (this.failed.length) this.queue.unshift(...this.failed.splice(0));
    const retrying = this.queue.length;
    const startErrors = this.counters.errors;
    await this._pump();
    return {
      retried: retrying,
      errors: this.counters.errors - startErrors,
      pending: this.failed.length + this.queue.length,
      state: this.state,
      pendingEventIds: this._pendingEventIds(),
    };
  }

  async drain() {
    if (this.processing) await this._pumpPromise;
    else if (this.queue.length && (this.state === STATES.RUNNING || this.state === STATES.CLOSING) &&
        this.failed.length === 0) await this._pump();
    return this.stats();
  }

  async stop(options = {}) {
    if (this.state === STATES.CLOSED) return this.stats();
    const timeoutMs = boundedInt(options.timeoutMs, this.shutdownTimeoutMs, 1, 120000);
    this.state = STATES.CLOSING;

    if (!this.processing && this.queue.length && this.failed.length === 0) this._pump();
    const work = this.processing ? this._pumpPromise : Promise.resolve();
    let timer;
    const completed = await Promise.race([
      work.then(() => true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
    if (timer) clearTimeout(timer);

    if (!completed) {
      return {
        ...this.stats(),
        timedOut: true,
        activeHandlers: this.activeHandlers,
        pendingEvents: this.queue.length + this.failed.length,
        pendingEventIds: this._pendingEventIds(),
        timeoutMs,
      };
    }

    if (this.queue.length === 0 && this.failed.length === 0) this._finalizeClosed();
    return {
      ...this.stats(),
      timedOut: false,
      closed: this.state === STATES.CLOSED,
      pendingEvents: this.queue.length + this.failed.length,
      pendingEventIds: this._pendingEventIds(),
    };
  }

  close(options = {}) {
    return this.stop(options);
  }

  shutdown(options = {}) {
    return this.stop(options);
  }

  stats() {
    return {
      ...this.counters,
      state: this.state,
      closed: this.state === STATES.CLOSED,
      queued: this.queue.length,
      failedPending: this.failed.length,
      outstanding: this.outstanding,
      activeHandlers: this.activeHandlers,
      subscribers: this.subscribers.size,
      maxQueueSize: this.maxQueueSize,
      pendingEvents: this.queue.length + this.failed.length,
      pendingEventIds: this._pendingEventIds(),
    };
  }

  _pendingEventIds() {
    return [...this.failed, ...this.queue]
      .map((item) => item.event.eventId);
  }

  _trimSeen() {
    while (this.seen.size > this.maxSeenEventIds) {
      const [oldestId, record] = this.seen.entries().next().value;
      if (record.item && this.outstanding > 0) break;
      this.seen.delete(oldestId);
    }
  }

  async _pump() {
    if (this.processing) return this._pumpPromise;
    if (this.failed.length > 0) return;
    if (!this.queue.length) {
      if (this.state === STATES.CLOSING) this._finalizeClosed();
      return;
    }
    this.processing = true;
    const pump = (async () => {
      try {
        while (this.queue.length) {
          const item = this.queue[0];
          try {
            item.status = 'processing';
            for (const subscriber of item.recipients) {
              if (item.deliveredTokens.has(subscriber.token)) continue;
              this.activeHandlers += 1;
              try {
                await this.subscriberContext.run(this, () => subscriber.handler(
                  deepClone(item.event),
                  Object.freeze({ origin: item.origin })
                ));
                item.deliveredTokens.add(subscriber.token);
                this.counters.delivered += 1;
              } finally {
                this.activeHandlers -= 1;
              }
            }
            this.queue.shift();
            this.outstanding -= 1;
            item.status = 'processed';
            this.counters.processed += 1;
            const seenRecord = this.seen.get(item.event.eventId);
            if (seenRecord && seenRecord.item === item) seenRecord.item = null;
          } catch (error) {
            this.counters.errors += 1;
            this.queue.shift();
            item.status = 'failed';
            this.failed.push(item);
            // Preserve order: later items stay queued until this event retries.
            break;
          }
        }
      } finally {
        this.processing = false;
        this._pumpPromise = null;
        if (this.state === STATES.CLOSING && this.queue.length === 0 && this.failed.length === 0) {
          this._finalizeClosed();
        }
      }
    })();
    this._pumpPromise = pump.catch((error) => {
      this.counters.errors += 1;
      const item = this.queue.shift();
      if (item) this.failed.push(item);
      if (this.state === STATES.CLOSING && this.queue.length === 0 && this.failed.length === 0) this._finalizeClosed();
      // Keep the internal pump promise observed so publish() can never create
      // an unhandled rejection on the kernel's synchronous notification path.
      return { internalError: error.message };
    });
    return this._pumpPromise;
  }

  _finalizeClosed() {
    this.state = STATES.CLOSED;
    this.subscribers.clear();
  }
}

function boundedInt(value, fallback, min, max) {
  return Number.isInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function normalizeTypes(types) {
  const list = typeof types === 'string' ? [types] : types;
  if (!Array.isArray(list) || !list.length ||
      list.some((type) => typeof type !== 'string' || (type !== '*' && !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(type)))) {
    throw new TypeError('subscriber event types must be a non-empty string or array of event types');
  }
  return new Set(list);
}

function busError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

module.exports = { CivilizationEventBus, DEFAULTS, STATES };
