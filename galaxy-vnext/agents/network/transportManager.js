'use strict';

const { TransportAbstraction } = require('./transportAbstraction');

class TransportManager {
  constructor(options = {}) {
    this.transports = new Map();
    this.parallelTransports = options.parallelTransports === true;
    this.maxParallel = Number.isInteger(options.maxParallel)
      ? Math.max(1, Math.min(options.maxParallel, 8)) : 3;
    this.failureCooldownMs = Number.isInteger(options.failureCooldownMs)
      ? Math.max(0, Math.min(options.failureCooldownMs, 300000)) : 5000;
    this.failures = new Map();
    this.clock = typeof options.clock === 'function' ? options.clock : Date.now;
  }

  register(adapter) {
    TransportAbstraction.validate(adapter);
    if (this.transports.has(adapter.id)) throw new Error('transport already registered: ' + adapter.id);
    this.transports.set(adapter.id, adapter);
    return adapter.capabilities();
  }

  unregister(id, options = {}) {
    const adapter = this.transports.get(id);
    if (!adapter) return false;
    this.transports.delete(id);
    this.failures.delete(id);
    if (options.close === true && typeof adapter.close === 'function') adapter.close();
    return true;
  }

  listCapabilities() {
    return [...this.transports.values()].map((adapter) => adapter.capabilities());
  }

  _score(capability) {
    const cost = Number.isFinite(capability.cost) ? Math.max(0, capability.cost) : 1;
    const speed = Number.isFinite(capability.speed) ? Math.max(0, capability.speed) : 0;
    const reliability = Number.isFinite(capability.reliability)
      ? Math.max(0, Math.min(1, capability.reliability)) : 0;
    return reliability * 100 + Math.log1p(speed) * 10 - Math.log1p(cost) * 10;
  }

  selectTransports(options = {}) {
    const now = this.clock();
    const candidates = [];
    for (const adapter of this.transports.values()) {
      const capability = adapter.capabilities();
      if (!capability.available) continue;
      if (Array.isArray(options.requiredKinds) && !options.requiredKinds.includes(capability.kind)) continue;
      const failedAt = this.failures.get(adapter.id);
      if (!options.includeCoolingDown && failedAt !== undefined &&
          now - failedAt < this.failureCooldownMs) continue;
      candidates.push({ adapter, capability, score: this._score(capability) });
    }
    candidates.sort((a, b) => b.score - a.score || a.adapter.id.localeCompare(b.adapter.id));
    return candidates.map((item) => item.adapter);
  }

  async discover(options = {}) {
    const adapters = this.selectTransports(options);
    const results = await Promise.allSettled(adapters.map(async (adapter) => ({
      transportId: adapter.id, result: await adapter.discover(),
    })));
    return results.map((result, index) => result.status === 'fulfilled'
      ? { status: 'fulfilled', ...result.value }
      : { status: 'rejected', transportId: adapters[index].id, error: result.reason });
  }

  async send(nodeId, data, options = {}) {
    if (typeof nodeId !== 'string' || !nodeId) throw new TypeError('nodeId is required');
    const adapters = this.selectTransports(options);
    if (!adapters.length) throw Object.assign(new Error('no available transport'), {
      code: 'galaxy_net.no_available_transport',
    });
    const parallel = options.parallel === true ||
      (options.parallel === undefined && this.parallelTransports);
    if (parallel) {
      const selected = adapters.slice(0, Math.min(this.maxParallel,
        Number.isInteger(options.maxParallel) ? Math.max(1, options.maxParallel) : this.maxParallel));
      const results = await Promise.allSettled(selected.map((adapter) => adapter.send(nodeId, data)));
      const successful = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          this.failures.delete(selected[index].id);
          successful.push({ transportId: selected[index].id, result: result.value });
        } else this.failures.set(selected[index].id, this.clock());
      });
      if (!successful.length) throw Object.assign(new Error('all selected transports failed'), {
        code: 'galaxy_net.all_transports_failed',
        failures: results.map((result, index) => ({
          transportId: selected[index].id,
          message: String(result.reason && result.reason.message || result.reason),
        })),
      });
      return { mode: 'parallel', sent: successful.length, results: successful };
    }
    const failures = [];
    for (const adapter of adapters) {
      try {
        const result = await adapter.send(nodeId, data);
        this.failures.delete(adapter.id);
        return { mode: 'failover', transportId: adapter.id, result, previousFailures: failures };
      } catch (error) {
        this.failures.set(adapter.id, this.clock());
        failures.push({ transportId: adapter.id, message: String(error.message || error) });
      }
    }
    throw Object.assign(new Error('all available transports failed'), {
      code: 'galaxy_net.all_transports_failed', failures,
    });
  }

  async receive(options = {}) {
    const adapters = this.selectTransports(options);
    if (!adapters.length) return null;
    const timeoutMs = Number.isInteger(options.timeoutMs)
      ? Math.max(0, Math.min(options.timeoutMs, 300000)) : 30000;
    const controller = new AbortController();
    const externalSignal = options.signal;
    if (externalSignal && externalSignal.aborted) return null;
    const onAbort = () => controller.abort();
    if (externalSignal) externalSignal.addEventListener('abort', onAbort, { once: true });
    const receives = adapters.map(async (adapter) => {
      const message = await adapter.receive({ ...options, timeoutMs, signal: controller.signal });
      if (message === null || message === undefined) throw new Error('transport receive timed out');
      return { transportId: adapter.id, message };
    });
    try {
      return await Promise.any(receives);
    } catch (_) {
      return null;
    } finally {
      controller.abort();
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    }
  }

  health() {
    return {
      registered: this.transports.size,
      available: this.listCapabilities().filter((item) => item.available).length,
      transports: this.listCapabilities(),
      coolingDown: [...this.failures.keys()],
      parallelTransports: this.parallelTransports,
      maxParallel: this.maxParallel,
    };
  }
}

module.exports = { TransportManager };
