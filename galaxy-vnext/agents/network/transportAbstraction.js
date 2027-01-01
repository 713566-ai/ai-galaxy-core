'use strict';

class TransportAbstraction {
  constructor({ id, kind, cost = 1, speed = 1, reliability = 1 } = {}) {
    if (typeof id !== 'string' || !id.trim()) throw new TypeError('transport id is required');
    if (typeof kind !== 'string' || !kind.trim()) throw new TypeError('transport kind is required');
    this.id = id;
    this.kind = kind;
    this.metrics = { cost, speed, reliability };
  }

  async send() { throw new Error('transport adapter must implement send(nodeId, data)'); }
  async receive() { throw new Error('transport adapter must implement receive()'); }
  async discover() { throw new Error('transport adapter must implement discover()'); }

  capabilities() {
    return {
      id: this.id,
      kind: this.kind,
      available: false,
      cost: this.metrics.cost,
      speed: this.metrics.speed,
      reliability: this.metrics.reliability,
    };
  }

  static validate(adapter) {
    if (!adapter || typeof adapter !== 'object') throw new TypeError('transport adapter is required');
    for (const method of ['send', 'receive', 'discover', 'capabilities']) {
      if (typeof adapter[method] !== 'function') {
        throw new TypeError('transport adapter must implement ' + method + '()');
      }
    }
    const capabilities = adapter.capabilities();
    if (!capabilities || typeof capabilities !== 'object' ||
        typeof capabilities.id !== 'string' || typeof capabilities.kind !== 'string' ||
        typeof capabilities.available !== 'boolean') {
      throw new TypeError('transport capabilities must include id, kind and available');
    }
    return adapter;
  }
}

module.exports = { TransportAbstraction };
