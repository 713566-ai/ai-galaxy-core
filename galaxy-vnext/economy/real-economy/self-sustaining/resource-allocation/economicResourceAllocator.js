'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class EconomicResourceAllocator {
  constructor({ config, store, financialAutonomy = null }) {
    this.config = config;
    this.store = store;
    this.financialAutonomy = financialAutonomy;
  }

  allocateResource(input = {}, options = {}) {
    assertSelfSustainingAllowed(this.config, 'resource.allocate', options);
    const dept = this.store.getDepartment(input.departmentId);
    if (!dept || dept.status !== 'active') {
      throw err('not_found', `active department not found: ${input.departmentId}`);
    }
    const resourceType = String(input.resourceType || 'compute_units');
    const resourceId = input.resourceId ? String(input.resourceId) : null;
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw err('validation.invalid', 'allocation amount must be > 0');
    }

    // Prevent double-allocation of an exclusive named resourceId
    if (resourceId) {
      const existingExclusive = this.store.listResourceAllocations().find(
        a => a.resourceId === resourceId && a.status === 'active'
      );
      if (existingExclusive) {
        throw err('conflict.double_allocation', `resource ${resourceId} is already actively allocated to ${existingExclusive.departmentId}`);
      }
    }

    // Financial capital allocations MUST pass Stage 6.4 FinancialPermissionManager & budget rules
    let permissionStatus = 'not_required_non_financial';
    if (resourceType === 'financial_capital') {
      if (!this.financialAutonomy || typeof this.financialAutonomy.checkAuthorization !== 'function') {
        return { ok: false, status: 'adapter_unavailable', reason: 'stage_6_4_financial_autonomy_unavailable' };
      }
      const auth = this.financialAutonomy.checkAuthorization({
        requiredLevel: 'APPROVE_LOCAL',
        scope: 'allocation',
        amountMinor: amount,
        currency: input.currency || this.config.defaultCurrency,
        grantId: options.grantId,
      });
      if (!auth.allowed) {
        throw err('auth.forbidden', `financial allocation denied by Stage 6.4: ${auth.reason}`);
      }
      permissionStatus = `approved:${auth.grantId}`;
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const allocationId = `ralloc_${crypto.createHash('sha256').update(`${dept.departmentId}:${resourceType}:${resourceId || amount}:${nowIso}:${this.store.listResourceAllocations().length}`).digest('hex').slice(0, 10)}`;

    const allocation = {
      allocationId,
      departmentId: dept.departmentId,
      resourceType,
      resourceId,
      amount,
      currency: resourceType === 'financial_capital' ? (input.currency || this.config.defaultCurrency) : null,
      rationale: String(input.rationale || 'Operational resource request'),
      expectedOutcome: String(input.expectedOutcome || 'Support department goals'),
      constraints: Array.isArray(input.constraints) ? input.constraints : ['within_reserve_and_budget_limits'],
      permissionStatus,
      status: 'active',
      createdAt: nowIso,
    };

    dept.allocatedResources[resourceType] = (dept.allocatedResources[resourceType] || 0) + amount;
    dept.updatedAt = nowIso;
    this.store.upsertDepartment(dept);
    this.store.upsertResourceAllocation(allocation);
    this.store.appendAuditEvent({ kind: 'resource_allocated', details: { allocationId, departmentId: dept.departmentId, resourceType, amount } });

    return { ok: true, allocation };
  }
}

module.exports = { EconomicResourceAllocator };
