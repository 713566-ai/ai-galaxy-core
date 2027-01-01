'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class InternalEconomicCoordinator {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  coordinateInternalTransfer(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'coordination.internal_transfer', options);
    const fromDept = this.store.getDepartment(input.fromDepartmentId);
    const toDept = this.store.getDepartment(input.toDepartmentId);
    if (!fromDept || !toDept) throw err('not_found', 'source or target department not found');
    if (fromDept.departmentId === toDept.departmentId) throw err('validation.invalid', 'cannot transfer to same department');

    const evt = {
      coordinationId: `coord_${crypto.createHash('sha256').update(`${fromDept.departmentId}:${toDept.departmentId}:${Date.now()}`).digest('hex').slice(0, 10)}`,
      kind: input.kind || 'internal_service_or_resource_transfer',
      fromDepartmentId: fromDept.departmentId,
      toDepartmentId: toDept.departmentId,
      resourceType: input.resourceType || 'engineering_hours',
      amount: Number(input.amount) || 1,
      countsAsExternalRevenue: false, // Internal transfers NEVER create fake external revenue
      at: options.nowIso || new Date().toISOString(),
    };
    this.store.appendCoordinationEvent(evt);
    this.store.appendAuditEvent({ kind: 'internal_coordination_recorded', details: evt });
    return evt;
  }
}

class BusinessOperationsCoordinator {
  constructor({
    config,
    store,
    ventureFactory,
    productFactory = null,
    sales = null,
    financialAutonomy = null,
    businessBrain = null,
  }) {
    this.config = config;
    this.store = store;
    this.ventureFactory = ventureFactory;
    this.productFactory = productFactory;
    this.sales = sales;
    this.financialAutonomy = financialAutonomy;
    this.businessBrain = businessBrain;
  }

  async executeBusinessCycleForVenture(ventureId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'operations.run_cycle', options);
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `venture not found: ${ventureId}`);

    const idempotencyKey = options.idempotencyKey ? String(options.idempotencyKey) : null;
    if (idempotencyKey) {
      const existing = this.store.listOperatingProcesses().find(p => p.idempotencyKey === idempotencyKey);
      if (existing) return { process: existing, deduplicated: true };
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const processId = `oproc_${crypto.createHash('sha256').update(`${ventureId}:${idempotencyKey || nowIso}:${this.store.listOperatingProcesses().length}`).digest('hex').slice(0, 10)}`;

    const proc = {
      processId,
      ventureId,
      idempotencyKey,
      status: 'in_progress',
      completedStages: ['opportunity', 'venture', 'department'],
      blockedReason: null,
      updatedAt: nowIso,
    };

    // Check Stage 6.4 budget
    if (!this.financialAutonomy) {
      proc.status = 'adapter_unavailable';
      proc.blockedReason = 'stage_6_4_financial_autonomy_unavailable';
      this.store.upsertOperatingProcess(proc);
      return { process: proc, deduplicated: false };
    }
    if (!v.budgetId) {
      proc.status = 'waiting_for_approval';
      proc.blockedReason = 'venture_requires_approved_budget';
      this.store.upsertOperatingProcess(proc);
      return { process: proc, deduplicated: false };
    }
    const bud = this.financialAutonomy.getBudget(v.budgetId);
    if (!bud || bud.status !== 'active') {
      proc.status = 'waiting_for_approval';
      proc.blockedReason = 'budget_not_active';
      this.store.upsertOperatingProcess(proc);
      return { process: proc, deduplicated: false };
    }
    proc.completedStages.push('budget');

    // Check/Build Stage 6.2 Product
    if (!this.productFactory) {
      proc.status = 'adapter_unavailable';
      proc.blockedReason = 'stage_6_2_product_factory_unavailable';
      this.store.upsertOperatingProcess(proc);
      return { process: proc, deduplicated: false };
    }
    if (!v.productId) {
      const sel = this.productFactory.selectProduct({
        candidates: [{
          name: v.name,
          description: v.productDescription,
          customerProblem: v.valueProposition,
          evidenceConfidence: 0.85,
        }],
      });
      v.productId = sel.product.productId;
      this.store.upsertVenture(v);
    }
    let prod = this.productFactory.getProduct(v.productId);
    if (prod && prod.status !== 'ready_for_release') {
      if (prod.status === 'proposed') {
        this.productFactory.createProductSpecification(v.productId, {});
        this.productFactory.planProductArchitecture(v.productId);
        this.productFactory.decomposeProductTasks(v.productId);
      }
      const bRes = await this.productFactory.startBuild(v.productId, { idempotencyKey: `ss_${v.ventureId}_build` });
      if (bRes.build.status === 'blocked' || bRes.build.status === 'failed') {
        proc.status = bRes.build.error === 'adapter_unavailable' ? 'adapter_unavailable' : 'blocked';
        proc.blockedReason = bRes.build.error || 'product_build_blocked';
        this.store.upsertOperatingProcess(proc);
        return { process: proc, deduplicated: false };
      }
      const qr = this.productFactory.runQualityChecks(v.productId);
      if (!qr.passed) {
        proc.status = 'blocked';
        proc.blockedReason = 'product_quality_checks_failed';
        this.store.upsertOperatingProcess(proc);
        return { process: proc, deduplicated: false };
      }
      this.productFactory.validateProductRelease(v.productId);
      prod = this.productFactory.getProduct(v.productId);
    }
    proc.completedStages.push('product');

    // Register in Stage 6.3 Sales Catalog if available
    if (!this.sales) {
      proc.status = 'adapter_unavailable';
      proc.blockedReason = 'stage_6_3_sales_unavailable';
      this.store.upsertOperatingProcess(proc);
      return { process: proc, deduplicated: false };
    }
    if (!v.catalogItemId) {
      const reg = this.sales.registerCatalogProduct(v.productId);
      if (reg.ok) {
        v.catalogItemId = reg.item.catalogItemId;
        this.store.upsertVenture(v);
      }
    }
    proc.completedStages.push('catalog');

    // Sync confirmed orders from Stage 6.3 for this product (never fabricate orders)
    const productOrders = this.sales.listOrders().filter(o => o.productId === v.productId);
    const confirmedOrders = productOrders.filter(o => o.status === 'confirmed' || o.status === 'fulfillment' || o.status === 'fulfilled');
    v.actualMetrics.confirmedOrdersCount = confirmedOrders.length;
    v.actualMetrics.confirmedRevenueMinor = confirmedOrders
      .filter(o => o.status === 'fulfilled')
      .reduce((acc, o) => acc + (o.amount ? o.amount.amountMinor : 0), 0);
    v.actualMetrics.openObligationsCount = productOrders.filter(o => o.status === 'confirmed' || o.status === 'fulfillment').length;
    this.store.upsertVenture(v);

    proc.status = 'completed';
    proc.updatedAt = new Date().toISOString();
    this.store.upsertOperatingProcess(proc);
    this.store.appendAuditEvent({ kind: 'business_cycle_completed', details: { ventureId, processId } });
    return { process: proc, deduplicated: false, venture: v };
  }
}

module.exports = { InternalEconomicCoordinator, BusinessOperationsCoordinator };
