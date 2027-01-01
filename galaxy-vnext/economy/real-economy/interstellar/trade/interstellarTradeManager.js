'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class InterstellarTradeManager {
  constructor({ config, store, kernel = null, kernelOpAuth = null }) {
    this.config = config;
    this.store = store;
    this.kernel = kernel;
    this.kernelOpAuth = kernelOpAuth;
  }

  registerJumpGate(input = {}) {
    if (!input.fromSystemId || !input.toSystemId) {
      throw err('validation.invalid', 'fromSystemId and toSystemId are required');
    }
    const fromSys = this.store.getSystem(input.fromSystemId);
    const toSys = this.store.getSystem(input.toSystemId);
    if (!fromSys || !toSys) {
      throw err('not_found', 'both star systems must exist before creating a jump gate');
    }
    const gateId = input.gateId || `jg_${[input.fromSystemId, input.toSystemId].sort().join('_')}`;
    const gate = {
      gateId,
      fromSystemId: input.fromSystemId,
      toSystemId: input.toSystemId,
      distanceLy: Math.max(1, Number(input.distanceLy) || 5),
      maxThroughput: Math.max(1, Number(input.maxThroughput) || 100),
      usedThroughput: 0,
      transitTicks: Math.max(1, Number(input.transitTicks) || 2),
      lossRiskBps: Math.max(0, Math.min(5000, Number(input.lossRiskBps) || 50)),
      active: input.active !== false,
    };
    this.store.upsertJumpGate(gate);
    return gate;
  }

  findRoute(fromSystemId, toSystemId) {
    if (!this.store.getSystem(fromSystemId) || !this.store.getSystem(toSystemId)) {
      throw err('not_found', 'unknown source or destination star system');
    }
    if (fromSystemId === toSystemId) {
      return { reachable: true, hops: [], totalDistanceLy: 0, totalTransitTicks: 0, maxCapacity: Infinity };
    }

    const gates = this.store.listJumpGates().filter(g => g.active);
    const adj = new Map();
    for (const g of gates) {
      if (!adj.has(g.fromSystemId)) adj.set(g.fromSystemId, []);
      if (!adj.has(g.toSystemId)) adj.set(g.toSystemId, []);
      adj.get(g.fromSystemId).push({ to: g.toSystemId, gate: g });
      adj.get(g.toSystemId).push({ to: g.fromSystemId, gate: g });
    }

    const visited = new Set([fromSystemId]);
    const queue = [{ sys: fromSystemId, hops: [], dist: 0, ticks: 0, minCap: Infinity }];
    while (queue.length > 0) {
      const cur = queue.shift();
      const edges = (adj.get(cur.sys) || []).sort((a, b) => a.to.localeCompare(b.to));
      for (const edge of edges) {
        if (visited.has(edge.to)) continue;
        visited.add(edge.to);
        const remCap = Math.max(0, edge.gate.maxThroughput - edge.gate.usedThroughput);
        const next = {
          sys: edge.to,
          hops: [...cur.hops, edge.gate.gateId],
          dist: cur.dist + edge.gate.distanceLy,
          ticks: cur.ticks + edge.gate.transitTicks,
          minCap: Math.min(cur.minCap, remCap),
        };
        if (edge.to === toSystemId) {
          return {
            reachable: true,
            hops: next.hops,
            totalDistanceLy: next.dist,
            totalTransitTicks: next.ticks,
            availableCapacity: next.minCap,
          };
        }
        queue.push(next);
      }
    }
    return { reachable: false, hops: [], reason: 'no_active_jump_gate_path' };
  }

  createTradeContract(input = {}) {
    if (!input.fromSystemId || !input.toSystemId || !input.commodity) {
      throw err('validation.invalid', 'fromSystemId, toSystemId, and commodity are required');
    }
    const idemp = input.idempotencyKey ? String(input.idempotencyKey) : null;
    if (idemp) {
      const existing = this.store.listContracts().find(c => c.idempotencyKey === idemp);
      if (existing) return { contract: existing, deduplicated: true };
    }

    const route = this.findRoute(input.fromSystemId, input.toSystemId);
    if (!route.reachable) {
      throw err('conflict.no_route', `no active jump gate route from ${input.fromSystemId} to ${input.toSystemId}`);
    }

    const volume = Math.max(1, Math.floor(Number(input.volume) || 10));
    if (volume > route.availableCapacity) {
      throw err('limit.exceeded', `trade volume (${volume}) exceeds route jump gate capacity (${route.availableCapacity})`);
    }

    const baseAmount = Math.max(1, Math.floor(Number(input.amountCredits) || volume * 5));
    const transportCost = route.totalDistanceLy * 2;
    const tariffBps = Number.isInteger(input.tariffBps) ? input.tariffBps : 250;
    const tariffFee = Math.round((baseAmount * tariffBps) / 10000);

    const contractId = `itrd_${crypto.createHash('sha256').update(`${input.fromSystemId}:${input.toSystemId}:${idemp || Date.now()}`).digest('hex').slice(0, 10)}`;
    const contract = {
      contractId,
      idempotencyKey: idemp,
      fromSystemId: input.fromSystemId,
      toSystemId: input.toSystemId,
      fromEmpireId: input.fromEmpireId || null,
      toEmpireId: input.toEmpireId || null,
      commodity: String(input.commodity),
      volume,
      amountCredits: baseAmount,
      transportCost,
      tariffFee,
      routeHops: route.hops,
      transitTicks: route.totalTransitTicks,
      status: 'active',
      executedCount: 0,
      createdAt: new Date().toISOString(),
    };

    // Reserve throughput on jump gates
    for (const gid of route.hops) {
      const g = this.store.listJumpGates().find(x => x.gateId === gid);
      if (g) {
        g.usedThroughput += volume;
        this.store.upsertJumpGate(g);
      }
    }

    this.store.upsertContract(contract);
    this.store.appendEvent({ kind: 'interstellar_contract_created', contractId, routeHops: route.hops });
    return { contract, deduplicated: false };
  }

  executeTradeContract(contractId, options = {}) {
    const c = this.store.getContract(contractId);
    if (!c) throw err('not_found', `trade contract not found: ${contractId}`);
    if (c.status === 'fulfilled') {
      return { contract: c, deduplicated: true, kernelCommand: null };
    }
    if (c.status !== 'active') throw err('conflict.invalid_state', `contract ${contractId} is not active`);

    let kernelResult = null;
    if (this.kernel && c.fromEmpireId && c.toEmpireId && this.kernelOpAuth) {
      const cmdId = `cmd_is_${c.contractId}_exec`;
      kernelResult = this.kernel.submitCommand({
        commandId: cmdId,
        type: 'economy.trade',
        payload: {
          fromEmpireId: c.fromEmpireId,
          toEmpireId: c.toEmpireId,
          amount: c.amountCredits,
        },
      }, this.kernelOpAuth);
      if (!kernelResult || !kernelResult.applied || kernelResult.applied.status !== 'applied') {
        throw err('kernel.trade_rejected', `kernel economy.trade failed: ${kernelResult && kernelResult.applied ? kernelResult.applied.code : 'unknown'}`);
      }
    }

    c.status = 'fulfilled';
    c.executedCount += 1;
    c.fulfilledAt = new Date().toISOString();
    this.store.upsertContract(c);
    this.store.appendEvent({ kind: 'interstellar_contract_fulfilled', contractId, kernelCommitted: Boolean(kernelResult) });
    return { contract: c, deduplicated: false, kernelResult };
  }
}

module.exports = { InterstellarTradeManager };
