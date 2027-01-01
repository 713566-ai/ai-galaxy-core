'use strict';

const fs = require('fs');
const path = require('path');
const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { computeDomainStateHash } = require('../domain/worldState');
const { createRealEconomy } = require('../economy/real-economy');
const { createBusinessBrain } = require('../economy/real-economy/business-brain');
const { createProductFactory, createLocalFileBuildAdapter } = require('../economy/real-economy/product-factory');
const {
  createAutonomousSales,
  createFixtureDiscoveryAdapter,
} = require('../economy/real-economy/sales');

async function buildReadyProduct(pf) {
  const sel = pf.selectProduct({
    candidates: [{
      name: 'SchemaGuard Utility',
      description: 'Deterministic local schema validator for automation pipelines',
      customerProblem: 'automation pipelines break on malformed JSON configs',
      productType: 'automation_tool',
      evidenceConfidence: 0.9,
      commercialPotential: 0.8,
    }],
  });
  const pid = sel.product.productId;
  pf.createProductSpecification(pid, {});
  pf.planProductArchitecture(pid);
  pf.decomposeProductTasks(pid);
  await pf.startBuild(pid, { idempotencyKey: `build_${pid}` });
  const qr = pf.runQualityChecks(pid);
  assert.strictEqual(qr.passed, true);
  const rel = pf.validateProductRelease(pid);
  assert.strictEqual(rel.status, 'ready_for_release');
  return pf.getProduct(pid);
}

async function phase63AutonomousSalesTests() {
  const results = [];

  results.push(await test('1-5. Customer Intelligence: provenance, unverified rejection, deduplication, segmentation & fixture discovery', async () => {
    const dir = mkTmp();
    try {
      const fixtureAd = createFixtureDiscoveryAdapter([
        {
          id: 'fix_1',
          name: 'Alex Dev',
          segment: 'automation_operator',
          needs: ['automation pipelines', 'schema validation'],
          contactHandle: 'alex_fixture_1',
          confidence: 0.8,
        },
      ]);
      const sales = createAutonomousSales(
        { dataDir: path.join(dir, 'sales') },
        { discoveryAdapters: { fixture_discovery: fixtureAd } }
      );

      // 2. Reject unverified customer without evidence
      assert.throws(() => sales.upsertCustomer({
        name: 'Fake Person',
        needs: ['anything'],
        source: { adapterId: 'fixture_discovery' },
        evidence: [],
      }), /unverified customer/);

      // 1 & 5. Local discovery through fixtures
      const disc = sales.discoverDemand({ limit: 5 });
      assert.strictEqual(disc.ok, true);
      assert.strictEqual(disc.discoveredCount, 1);
      const cust = disc.customers[0];
      assert.strictEqual(cust.source.adapterId, 'fixture_discovery');
      assert.strictEqual(cust.segment, 'automation_operator');

      // 3. Duplicate detection and merging
      const dup = sales.upsertCustomer({
        name: 'Alex Dev',
        needs: ['audit logs'],
        contactHandle: 'alex_fixture_1',
        source: { adapterId: 'fixture_discovery', externalRef: 'fix_1_dup' },
        evidence: [{ kind: 'manual_note', quality: 'observed_signal', ref: 'note_2' }],
      });
      assert.strictEqual(dup.mergedDuplicate, true);
      assert.ok(dup.customer.needs.includes('audit logs'));
      assert.strictEqual(sales.listCustomers().length, 1);
    } finally { rmrf(dir); }
  }));

  results.push(await test('6-10. Product Catalog (ready_for_release != published) & Sales Strategy separation', async () => {
    const dir = mkTmp();
    try {
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const sales = createAutonomousSales({ dataDir: path.join(dir, 'sales') }, { productFactory: pf });

      // 7. Block product not in ready_for_release
      const draftSel = pf.selectProduct({
        candidates: [{ name: 'Draft Only', description: 'Unbuilt', customerProblem: 'Need test', evidenceConfidence: 0.8 }],
      });
      assert.throws(() => sales.registerCatalogProduct(draftSel.product.productId), /ready_for_release/);

      // 6 & 8. Verified ready_for_release enters catalog, distinct from published
      const readyProd = await buildReadyProduct(pf);
      const reg = sales.registerCatalogProduct(readyProd.productId);
      assert.strictEqual(reg.ok, true);
      assert.strictEqual(reg.item.status, 'ready_for_release');
      assert.strictEqual(reg.item.isPublished, false);
      assert.throws(() => sales.publishCatalogItem(reg.item.catalogItemId), /forbidden/);

      // 9 & 10. Sales strategy separates observed, verified, assumptions, forecasts
      const strat = sales.createSalesStrategy({ catalogItemId: reg.item.catalogItemId });
      assert.ok(strat.observedData && strat.verifiedData && strat.assumptions && strat.forecasts);
      assert.strictEqual(strat.verifiedData.verifiedRevenueRecordedAsReal, false);
      assert.strictEqual(strat.pricingHypotheses[0].status, 'hypothesis_unvalidated');
    } finally { rmrf(dir); }
  }));

  results.push(await test('11-16. Lead Pipeline, transitions, opt-out, Proposal & DRAFT_ONLY Communication', async () => {
    const dir = mkTmp();
    try {
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const readyProd = await buildReadyProduct(pf);
      const sales = createAutonomousSales({ dataDir: path.join(dir, 'sales') }, { productFactory: pf });
      const cat = sales.registerCatalogProduct(readyProd.productId).item;

      const c1 = sales.upsertCustomer({
        name: 'Team Alpha',
        segment: 'automation_operator',
        needs: ['automation pipelines broken on JSON configs'],
        source: { adapterId: 'fixture_discovery', externalRef: 'c_alpha' },
        evidence: [{ kind: 'request_signal', quality: 'observed_signal', ref: 'sig_alpha' }],
      }).customer;

      // 11. Lead creation & qualification
      const leadRes = sales.createOrQualifyLead(c1.customerId, cat.catalogItemId, { idempotencyKey: 'lead_alpha_1' });
      assert.strictEqual(leadRes.lead.stage, 'qualified');

      // 12 & 15 & 16. Draft communication does NOT mark contacted; external send blocked
      const draft = sales.draftCommunication(leadRes.lead.leadId);
      assert.strictEqual(draft.status, 'draft');
      assert.strictEqual(draft.delivered, false);
      assert.strictEqual(sales.getLead(leadRes.lead.leadId).stage, 'qualified');
      await assert.rejects(() => sales.sendCommunication(draft.communicationId, { ownerConfirmed: true, adapterId: 'none' }), /DRAFT_ONLY|forbidden/);
      assert.throws(() => sales.transitionLead(leadRes.lead.leadId, 'contacted'), /confirmed adapter delivery receipt/);

      // 14. Generate personalized proposal
      const prop = sales.generateProposal(leadRes.lead.leadId);
      assert.strictEqual(prop.status, 'draft');
      assert.strictEqual(prop.clientAccepted, false);

      // 13. Opt-out stops further proposals & communications
      const c2 = sales.upsertCustomer({
        name: 'OptOut User',
        needs: ['automation pipelines'],
        source: { adapterId: 'fixture_discovery', externalRef: 'c_opt' },
        evidence: [{ kind: 'request_signal', quality: 'fixture', ref: 'sig_opt' }],
      }).customer;
      const l2 = sales.createOrQualifyLead(c2.customerId, cat.catalogItemId).lead;
      sales.transitionLead(l2.leadId, 'opted_out');
      assert.throws(() => sales.draftCommunication(l2.leadId), /opted out/);
      assert.throws(() => sales.generateProposal(l2.leadId), /opted-out/);
    } finally { rmrf(dir); }
  }));

  results.push(await test('17-23. Orders (confirmation required, idempotency), Fulfillment proof & Financial Integration', async () => {
    const dir = mkTmp();
    try {
      const eco = createRealEconomy({ dataDir: path.join(dir, 'eco') });
      const bp = eco.createBusinessProject({ name: 'SchemaGuard Sales', businessType: 'automation_tool', description: 'Local sales', currency: 'USD' }, { actorId: 'owner' });
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter(), realEconomy: eco });
      const readyProd = await buildReadyProduct(pf);
      const sales = createAutonomousSales({ dataDir: path.join(dir, 'sales') }, { productFactory: pf, realEconomy: eco });

      const cat = sales.registerCatalogProduct(readyProd.productId).item;
      const cust = sales.upsertCustomer({
        name: 'Buyer One',
        segment: 'automation_operator',
        needs: ['automation pipelines'],
        source: { adapterId: 'fixture_discovery', externalRef: 'buyer_1' },
        evidence: [{ kind: 'explicit_inquiry', quality: 'user_submitted', ref: 'inq_1' }],
      }).customer;
      const lead = sales.createOrQualifyLead(cust.customerId, cat.catalogItemId).lead;
      const prop = sales.generateProposal(lead.leadId, { priceMinor: 4900 });

      // 18. Order rejected without explicit client acceptance
      assert.throws(() => sales.createOrder({ proposalId: prop.proposalId }), /explicit client acceptance/);

      // 17 & 19. Order created on confirmation + idempotency
      const o1 = sales.createOrder({
        proposalId: prop.proposalId,
        idempotencyKey: 'ord_key_1',
        confirmation: { explicitClientAcceptance: true, source: 'client_signed_quote_fixture' },
      });
      assert.strictEqual(o1.deduplicated, false);
      assert.strictEqual(o1.order.status, 'confirmed');
      const oDup = sales.createOrder({
        proposalId: prop.proposalId,
        idempotencyKey: 'ord_key_1',
        confirmation: { explicitClientAcceptance: true, source: 'client_signed_quote_fixture' },
      });
      assert.strictEqual(oDup.deduplicated, true);
      assert.strictEqual(oDup.order.orderId, o1.order.orderId);

      // 20 & 21. Fulfillment task created, cannot mark fulfilled without proof
      const ful = sales.createFulfillmentTask(o1.order.orderId);
      assert.strictEqual(ful.artifactIntegrityVerified, true);
      assert.throws(() => sales.transitionOrder(o1.order.orderId, 'fulfilled'), /verified fulfillment delivery proof/);
      assert.throws(() => sales.completeFulfillment(ful.fulfillmentId, { delivered: false }), /verified delivery evidenceRef/);

      const doneFul = sales.completeFulfillment(ful.fulfillmentId, { delivered: true, evidenceRef: 'local_handoff_checksum_ok' });
      assert.strictEqual(doneFul.verifiedDelivered, true);
      assert.strictEqual(sales.getOrder(o1.order.orderId).status, 'fulfilled');

      // 22 & 23. Finance integration: manually_recorded allowed, externally_verified & fake revenue blocked
      assert.throws(() => sales.recordManualOrderEvidence(o1.order.orderId, bp.id, { evidenceStatus: 'externally_verified' }), /forbidden/);
      const fin = sales.recordManualOrderEvidence(o1.order.orderId, bp.id);
      assert.strictEqual(fin.ok, true);
      assert.strictEqual(fin.entry.evidenceStatus, 'manually_recorded');
      assert.strictEqual(sales.getPaymentEvidencePortStatus().realPaymentsEnabled, false);
    } finally { rmrf(dir); }
  }));

  results.push(await test('24-30. Analytics, Business Brain Feedback, adapter_unavailable, Persistence, Policy & Kernel Isolation', async () => {
    const dir = mkTmp();
    try {
      const k = new SimulationKernel({ dataDir: path.join(dir, 'kernel') }).init({ seed: 'sales-iso', worldId: 'w-sales' });
      const hashBefore = computeDomainStateHash(k.getState());

      const bb = createBusinessBrain({ dataDir: path.join(dir, 'bb') });
      const pf = createProductFactory({ dataDir: path.join(dir, 'pf') }, { devAgentAdapter: createLocalFileBuildAdapter() });
      const readyProd = await buildReadyProduct(pf);

      // 27. adapter_unavailable handled honestly when BusinessBrain missing
      const salesNoBrain = createAutonomousSales({ dataDir: path.join(dir, 's_nb') });
      const fbMissing = salesNoBrain.reportSalesOutcomeToBrain({ strategyName: 'test' });
      assert.strictEqual(fbMissing.ok, false);
      assert.strictEqual(fbMissing.reason, 'adapter_unavailable');

      // 24 & 25 & 26. Analytics + Business Brain Feedback
      const sales = createAutonomousSales(
        { dataDir: path.join(dir, 'sales') },
        { productFactory: pf, businessBrain: bb }
      );
      const cat = sales.registerCatalogProduct(readyProd.productId).item;
      sales.createSalesStrategy({ catalogItemId: cat.catalogItemId });
      const analytics = sales.computeSalesAnalytics();
      assert.strictEqual(analytics.observedMetrics.customerSatisfaction, 'insufficient_data');
      assert.strictEqual(analytics.forecasts[0].isRealRevenue, false);

      const fb = sales.reportSalesOutcomeToBrain({
        strategyName: 'schema_guard_local',
        isSimulated: false,
        lessonsLearned: ['Draft proposals require opt-in confirmation'],
      });
      assert.strictEqual(fb.ok, true);
      assert.strictEqual(fb.experience.outcomeType, 'observed_outcome');

      // 28. Persistence & reload
      const salesReloaded = createAutonomousSales({ dataDir: path.join(dir, 'sales') });
      assert.strictEqual(salesReloaded.listCatalog().length, 1);
      assert.strictEqual(salesReloaded.listStrategies().length, 1);

      // 29. Autonomy policy & emergency stop
      const stopped = createAutonomousSales({ dataDir: path.join(dir, 's_stop'), emergencyStopExternal: true, externalSendAllowed: true, communicationMode: 'ALLOWLISTED_ADAPTER' });
      await assert.rejects(() => stopped.sendCommunication('x', { ownerConfirmed: true, adapterId: 'a' }), /emergencyStopExternal/);

      // 30. SimulationKernel & WorldState isolation
      assert.strictEqual(computeDomainStateHash(k.getState()), hashBefore);
    } finally { rmrf(dir); }
  }));

  const passed = results.filter(r => r && r.ok).length;
  console.log(`\nPhase 6.3 Autonomous Sales Tests: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exit(1);
}

phase63AutonomousSalesTests().catch(err => {
  console.error(err);
  process.exit(1);
});
