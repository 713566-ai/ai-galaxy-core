'use strict';

const path = require('path');
const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createInterstellarEconomy } = require('../economy/real-economy/interstellar');
const { createUnifiedFinancialGateway, createMockBankAdapter } = require('../economy/real-economy/financial-gateway');

async function run() {
  const results = [];

  results.push(await test('Stage 6.8 Integration: Kernel isolation, command-only mutation & replay determinism', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 's68-int', worldId: 'w-68' });
      const op = opAuth();
      k.submitCommand({ commandId: 's68_civ_01', type: 'civilization.create', payload: { civilizationId: 'c1', name: 'Civ' } }, op);
      k.submitCommand({ commandId: 's68_emp_01', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'c1' } }, op);
      k.submitCommand({ commandId: 's68_emp_02', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'c1' } }, op);

      const isEcon = createInterstellarEconomy({ dataDir: path.join(dir, 'is') }, { kernel: k, kernelOpAuth: op });
      const gw = createUnifiedFinancialGateway(
        { dataDir: path.join(dir, 'gw') },
        { kernel: k, kernelOpAuth: op, interstellar: isEcon, providers: [createMockBankAdapter()] }
      );

      // Direct WorldState mutation strictly forbidden
      assert.throws(() => gw.recordEconomyEventToKernel({ directWorldStateMutation: true }), /forbidden/);

      // External events enter kernel strictly via kernel command queue
      const cmdRes = gw.recordEconomyEventToKernel({ commandId: 'cmd_s68_gw_1', fromEmpireId: 'emp1', toEmpireId: 'emp2', amount: 20 });
      assert.strictEqual(cmdRes.ok, true);
      assert.strictEqual(k.getState().empires.emp1.treasury, 80);
      assert.strictEqual(k.getState().empires.emp2.treasury, 120);

      // Determinism check after restart
      const hashBeforeClose = computeDomainStateHash(k.getState());
      k.close();
      const kReload = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init();
      assert.strictEqual(computeDomainStateHash(kReload.getState()), hashBeforeClose);
      kReload.close();
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.8 Integration Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

run().catch(e => { console.error(e); process.exit(1); });
