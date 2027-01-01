'use strict';

const { TransportAbstraction } = require('./transportAbstraction');

class UdpTransportAdapter extends TransportAbstraction {
  constructor(network, options = {}) {
    if (!network || typeof network.sendSecure !== 'function' ||
        typeof network.discoverPeers !== 'function' || typeof network.on !== 'function' ||
        typeof network.off !== 'function') {
      throw new TypeError('a running-compatible GalaxyNetwork instance is required');
    }
    super({
      id: options.id || 'galaxy-net-ip-udp',
      kind: 'ip-udp',
      cost: Number.isFinite(options.cost) ? options.cost : 1,
      speed: Number.isFinite(options.speed) ? options.speed : 8,
      reliability: Number.isFinite(options.reliability) ? options.reliability : 0.85,
    });
    this.network = network;
    this.maxQueue = Number.isInteger(options.maxQueue)
      ? Math.max(1, Math.min(options.maxQueue, 65536)) : 1024;
    this.bufferIncoming = options.bufferIncoming !== false;
    this.droppedMessages = 0;
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.onMessage = (message) => this._enqueue(message);
    this.onBlocked = (event) => this._enqueue({
      type: 'peer-blocked', from: event && event.nodeId || null, value: event || null,
    });
    network.on('secure-message', this.onMessage);
    network.on('peer-blocked', this.onBlocked);
  }

  _enqueue(message) {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve(message);
    else if (!this.bufferIncoming) this.droppedMessages += 1;
    else if (this.queue.length < this.maxQueue) this.queue.push(message);
    else this.droppedMessages += 1;
  }

  async send(nodeId, data) {
    if (this.closed) throw new Error('UDP transport adapter is closed');
    return this.network.sendSecure(nodeId, data);
  }

  async receive(options = {}) {
    if (this.queue.length) return this.queue.shift();
    if (this.closed) return null;
    const timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(0, Math.min(options.timeoutMs, 300000)) : 0;
    return new Promise((resolve) => {
      const signal = options.signal;
      let timer = null;
      let settled = false;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
      };
      const waiter = {
        resolve: (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        },
      };
      const onAbort = () => waiter.resolve(null);
      if (signal && signal.aborted) {
        resolve(null);
        return;
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs) {
        timer = setTimeout(() => waiter.resolve(null), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }
      this.waiters.push(waiter);
    });
  }

  async discover() {
    if (this.closed) throw new Error('UDP transport adapter is closed');
    return this.network.discoverPeers();
  }

  capabilities() {
    const health = typeof this.network.health === 'function' ? this.network.health() : null;
    return {
      id: this.id,
      kind: this.kind,
      available: !this.closed && Boolean(health && health.state === 'started'),
      cost: this.metrics.cost,
      speed: this.metrics.speed,
      reliability: this.metrics.reliability,
      secure: true,
      network: 'IPv4/UDP',
      maxPayloadBytes: 65507,
      receiveQueueDepth: this.queue.length,
      receiveQueueLimit: this.maxQueue,
      receiveBuffering: this.bufferIncoming,
      droppedMessages: this.droppedMessages,
      nodeId: this.network.identity && this.network.identity.nodeId || null,
    };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.network.off('secure-message', this.onMessage);
    this.network.off('peer-blocked', this.onBlocked);
    for (const waiter of this.waiters.splice(0)) waiter.resolve(null);
    this.queue.length = 0;
  }
}

module.exports = { UdpTransportAdapter };
