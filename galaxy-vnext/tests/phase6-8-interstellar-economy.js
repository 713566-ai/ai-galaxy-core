'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { createInterstellarEconomy } = require('../economy/real-economy/interstellar');

async function run() {
  const results = [];

  results.push(await test('Interstellar: regions, jump gate routes, throughput limits, contracts & kernel economy.trade', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 'is-1', worldId: 'w-is' });
      const op = opAuth();
      k.submitCommand({ commandId: 'is_civ_001', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'Civ' } }, op);
      k.submitCommand({ commandId: 'is_emp_001', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'c1' } }, op);
      k.submitCommand({ commandId: 'is_emp_002', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'c1' } }, op);

      const isEcon = createInterstellarEconomy({ dataDir: path.join(dir, 'is') }, { kernel: k, kernelOpAuth: op });
      isEcon.createEconomicRegion({ regionId: 'core', name: 'Core Sector' });
      isEcon.registerStarSystem({ systemId: 'sol', name: 'Sol', regionId: 'core', empireId: 'emp1', isTradeHub: true, supplyIndex: 1.4, demandIndex: 0.9 });
      isEcon.registerStarSystem({ systemId: 'alpha', name: 'Alpha Centauri', regionId: 'core', empireId: 'emp2', isProductionCenter: true, supplyIndex: 0.8, demandIndex: 1.2 });
      isEcon.registerJumpGate({ fromSystemId: 'sol', toSystemId: 'alpha', distanceLy: 4, maxThroughput: 20, transitTicks: 2 });

      const regEval = isEcon.evaluateRegionalMarket('core');
      assert.strictEqual(regEval.systemsCount, 2);
      assert.strictEqual(regEval.crisisActive, false);

      // Route & throughput cap
      assert.throws(() => isEcon.createTradeContract({ fromSystemId: 'sol', toSystemId: 'alpha', commodity: 'ore', volume: 25 }), /capacity/);

      const cRes = isEcon.createTradeContract({
        fromSystemId: 'sol', toSystemId: 'alpha', fromEmpireId: 'emp1', toEmpireId: 'emp2',
        commodity: 'ore', volume: 10, amountCredits: 15, idempotencyKey: 'is_trd_1',
      });
      assert.strictEqual(cRes.deduplicated, false);
      assert.strictEqual(cRes.contract.transportCost, 8);

      const exec1 = isEcon.executeTradeContract(cRes.contract.contractId);
      assert.strictEqual(exec1.deduplicated, false);
      assert.strictEqual(exec1.contract.status, 'fulfilled');
      // Replay protection
      const exec2 = isEcon.executeTradeContract(cRes.contract.contractId);
      assert.strictEqual(exec2.deduplicated, true);

      // Verify kernel economy.trade updated empires
      assert.strictEqual(k.getState().empires.emp1.treasury, 85);
      assert.strictEqual(k.getState().empires.emp2.treasury, 115);

      // Corporations & Colonies
      const corp = isEcon.createCorporation({ name: 'Core Trade Federation', kind: 'trade_federation', memberEmpireIds: ['emp1', 'emp2'], systemIds: ['sol', 'alpha'] });
      assert.strictEqual(corp.status, 'active');
      const col = isEcon.planAndEstablishColony({ systemId: 'alpha', name: 'Alpha Outpost', investmentMinor: 5000, expectedAnnualYieldMinor: 2500 });
      assert.strictEqual(col.status, 'established');
      assert.throws(() => isEcon.planAndEstablishColony({ systemId: 'unknown_sys', name: 'Bad' }), /not found/);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Interstellar Economy Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });
