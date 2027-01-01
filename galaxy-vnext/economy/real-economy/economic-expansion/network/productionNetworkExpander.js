'use strict';

const crypto = require('crypto');

class ProductionNetworkExpander {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  analyzeAndExpandNetwork(networkInput = {}, options = {}) {
    const producers = Array.isArray(networkInput.producers) ? networkInput.producers : [];
    const consumers = Array.isArray(networkInput.consumers) ? networkInput.consumers : [];
    const existingLinks = this.store.listNetworkLinks();
    const nowIso = options.nowIso || new Date().toISOString();

    const newLinks = [];
    const bottlenecks = [];
    const gaps = [];
    const remainingCapacity = new Map();
    for (const producer of producers) {
      const activeAllocation = existingLinks
        .filter(link => link.status === 'active' && link.supplierId === producer.id)
        .reduce((total, link) => total + (Number(link.allocatedCapacity) || 0), 0);
      remainingCapacity.set(producer.id, Math.max(0, (Number(producer.availableCapacity) || 0) - activeAllocation));
    }

    for (const cons of consumers) {
      const matchingProducers = producers
        .filter(p => p.outputKind === cons.neededKind)
        .sort((a, b) => (remainingCapacity.get(b.id) || 0) - (remainingCapacity.get(a.id) || 0) || String(a.id).localeCompare(String(b.id)));

      if (matchingProducers.length === 0) {
        gaps.push({ consumerId: cons.id, missingKind: cons.neededKind, demandVolume: cons.demandVolume || 1 });
        continue;
      }

      const bestProd = matchingProducers[0];
      const demand = cons.demandVolume || 1;
      const capacity = remainingCapacity.get(bestProd.id) || 0;
      const linkId = `net_${crypto.createHash('sha256').update(`${bestProd.id}:${cons.id}:${cons.neededKind}`).digest('hex').slice(0, 10)}`;
      if (!existingLinks.some(l => l.linkId === linkId)) {
        const allocatedCapacity = Math.min(capacity, demand);
        if (allocatedCapacity > 0) {
          const link = {
            linkId,
            supplierId: bestProd.id,
            consumerId: cons.id,
            resourceKind: cons.neededKind,
            allocatedCapacity,
            status: 'active',
            createdAt: nowIso,
          };
          this.store.upsertNetworkLink(link);
          newLinks.push(link);
        }
        remainingCapacity.set(bestProd.id, remainingCapacity.get(bestProd.id) - allocatedCapacity);
        const shortfall = demand - allocatedCapacity;
        if (shortfall > 0) {
          bottlenecks.push({ producerId: bestProd.id, consumerId: cons.id, kind: cons.neededKind, shortfall });
          gaps.push({ consumerId: cons.id, missingKind: cons.neededKind, demandVolume: shortfall });
        }
      }
    }

    // Economic Network Intelligence: evaluate supplier dependency concentration
    const allLinks = this.store.listNetworkLinks();
    const supplierLoad = {};
    for (const l of allLinks) {
      supplierLoad[l.supplierId] = (supplierLoad[l.supplierId] || 0) + 1;
    }
    const criticalDependencies = Object.entries(supplierLoad)
      .filter(([, count]) => allLinks.length >= 2 && (count / allLinks.length) > this.config.maxSingleConcentrationShare)
      .map(([supplierId, count]) => ({ supplierId, share: Math.round((count / allLinks.length) * 1000) / 1000 }));

    return {
      newLinksCreated: newLinks.length,
      totalLinks: allLinks.length,
      productionGaps: gaps,
      bottlenecks,
      criticalDependencies,
      networkResilient: criticalDependencies.length === 0 && gaps.length === 0,
    };
  }
}

module.exports = { ProductionNetworkExpander };
