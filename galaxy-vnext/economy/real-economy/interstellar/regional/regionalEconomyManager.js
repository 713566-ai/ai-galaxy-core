'use strict';

const { err } = require('../../../../kernel/errors');

class RegionalEconomyManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  registerStarSystem(input = {}) {
    if (!input.systemId || !input.name) throw err('validation.invalid', 'systemId and name are required');
    const sys = {
      systemId: String(input.systemId),
      name: String(input.name),
      regionId: input.regionId || 'core_sector',
      empireId: input.empireId || null,
      specialization: input.specialization || 'mixed',
      isTradeHub: Boolean(input.isTradeHub),
      isProductionCenter: Boolean(input.isProductionCenter),
      resources: input.resources || { ore: 100, energy: 100, techComponents: 20 },
      supplyIndex: Number.isFinite(Number(input.supplyIndex)) ? Number(input.supplyIndex) : 1.0,
      demandIndex: Number.isFinite(Number(input.demandIndex)) ? Number(input.demandIndex) : 1.0,
      crisisStatus: 'none',
    };
    this.store.upsertSystem(sys);
    return sys;
  }

  createEconomicRegion(input = {}) {
    if (!input.regionId || !input.name) throw err('validation.invalid', 'regionId and name are required');
    const reg = {
      regionId: String(input.regionId),
      name: String(input.name),
      systemIds: Array.isArray(input.systemIds) ? [...input.systemIds] : [],
      tariffRateBps: Number.isInteger(input.tariffRateBps) ? input.tariffRateBps : 250, // 2.50%
      crisisActive: false,
      crisisReason: null,
    };
    this.store.upsertRegion(reg);
    return reg;
  }

  evaluateRegionalMarket(regionId) {
    const reg = this.store.getRegion(regionId);
    if (!reg) throw err('not_found', `region not found: ${regionId}`);
    const systems = this.store.listSystems().filter(s => s.regionId === regionId);
    const avgSupply = systems.length ? systems.reduce((a, s) => a + s.supplyIndex, 0) / systems.length : 0;
    const avgDemand = systems.length ? systems.reduce((a, s) => a + s.demandIndex, 0) / systems.length : 0;
    const deficitRatio = avgSupply > 0 ? Math.round((avgDemand / avgSupply) * 1000) / 1000 : 0;
    const crisis = systems.some(s => s.crisisStatus !== 'none') || deficitRatio > 1.8;
    reg.crisisActive = crisis;
    reg.crisisReason = crisis ? 'supply_demand_imbalance_or_system_crisis' : null;
    this.store.upsertRegion(reg);
    return {
      regionId,
      systemsCount: systems.length,
      avgSupply: Math.round(avgSupply * 1000) / 1000,
      avgDemand: Math.round(avgDemand * 1000) / 1000,
      deficitRatio,
      crisisActive: crisis,
    };
  }
}

module.exports = { RegionalEconomyManager };
