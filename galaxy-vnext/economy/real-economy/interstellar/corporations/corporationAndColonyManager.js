'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class CorporationAndColonyManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createCorporation(input = {}) {
    if (!input.name || !Array.isArray(input.memberEmpireIds) || input.memberEmpireIds.length === 0) {
      throw err('validation.invalid', 'corporation name and memberEmpireIds are required');
    }
    const kind = ['corporation', 'trade_federation', 'production_consortium', 'economic_union'].includes(input.kind)
      ? input.kind
      : 'corporation';
    const corporationId = input.corporationId ||
      `corp_${crypto.createHash('sha256').update(`${input.name}:${input.memberEmpireIds.join(',')}`).digest('hex').slice(0, 10)}`;

    const corp = {
      corporationId,
      name: String(input.name),
      kind,
      memberEmpireIds: [...input.memberEmpireIds],
      systemIds: Array.isArray(input.systemIds) ? [...input.systemIds] : [],
      profitSharePolicy: input.profitSharePolicy || 'equal',
      obligations: Array.isArray(input.obligations) ? [...input.obligations] : [],
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    this.store.upsertCorporation(corp);
    return corp;
  }

  planAndEstablishColony(input = {}) {
    if (!input.systemId || !input.name) throw err('validation.invalid', 'systemId and colony name are required');
    const sys = this.store.getSystem(input.systemId);
    if (!sys) throw err('not_found', `target star system not found: ${input.systemId}`);

    const investmentMinor = Number.isSafeInteger(input.investmentMinor) ? input.investmentMinor : 5000;
    const maxBudget = Number.isSafeInteger(input.maxBudgetMinor) ? input.maxBudgetMinor : 20000;
    if (investmentMinor > maxBudget) {
      throw err('limit.exceeded', `colony investment (${investmentMinor}) exceeds maxBudgetMinor (${maxBudget})`);
    }

    const expectedAnnualYieldMinor = Number.isSafeInteger(input.expectedAnnualYieldMinor) ? input.expectedAnnualYieldMinor : 2500;
    const paybackYears = expectedAnnualYieldMinor > 0 ? Math.round((investmentMinor / expectedAnnualYieldMinor) * 100) / 100 : Infinity;

    const colonyId = input.colonyId ||
      `col_${crypto.createHash('sha256').update(`${input.systemId}:${input.name}`).digest('hex').slice(0, 10)}`;
    const colony = {
      colonyId,
      systemId: input.systemId,
      name: String(input.name),
      empireId: input.empireId || sys.empireId || null,
      investmentMinor,
      paybackYears,
      infrastructurePlan: ['extraction_facility', 'logistics_hub'],
      status: paybackYears <= 5 ? 'established' : 'needs_validation',
      createdAt: new Date().toISOString(),
    };
    this.store.upsertColony(colony);
    this.store.appendEvent({ kind: 'colony_planned', colonyId, systemId: input.systemId, status: colony.status });
    return colony;
  }
}

module.exports = { CorporationAndColonyManager };
