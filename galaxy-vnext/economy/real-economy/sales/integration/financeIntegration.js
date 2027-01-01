'use strict';

const { err } = require('../../../../kernel/errors');
const { assertSalesOperationAllowed } = require('../safety/salesPolicy');

class FinanceIntegration {
  constructor({ config, store, realEconomy = null, paymentEvidenceAdapter = null }) {
    this.config = config;
    this.store = store;
    this.realEconomy = realEconomy;
    this.paymentEvidenceAdapter = paymentEvidenceAdapter;
  }

  getProjectFinancialContext(projectId) {
    if (!this.realEconomy) return { ok: false, reason: 'adapter_unavailable' };
    const project = this.realEconomy.getBusinessProject(projectId);
    const budget = this.realEconomy.getBudgetStatus(projectId);
    const profit = this.realEconomy.calculateProjectProfit(projectId);
    return { ok: true, project, budget, profit };
  }

  recordManualOrderEvidence(orderId, projectId, options = {}) {
    assertSalesOperationAllowed('sales.finance_sync', this.config, options);
    if (!this.realEconomy || typeof this.realEconomy.recordRevenue !== 'function') {
      return { ok: false, reason: 'adapter_unavailable' };
    }
    const order = this.store.getOrder(orderId);
    if (!order) throw err('not_found', `order not found: ${orderId}`);
    if (order.status !== 'confirmed' && order.status !== 'fulfillment' && order.status !== 'fulfilled') {
      throw err('policy.forbidden', 'cannot record financial evidence for unconfirmed order');
    }

    // Stage 6.3 NEVER sets externally_verified or accepts real payments; only manually_recorded is allowed
    const evidenceStatus = options.evidenceStatus === 'externally_verified'
      ? (() => { throw err('policy.forbidden', 'Stage 6.3 cannot set externally_verified payment status'); })()
      : 'manually_recorded';

    const entry = this.realEconomy.recordRevenue({
      projectId,
      operationId: `sales_ord_${order.orderId}`,
      idempotencyKey: `sales_rev_${order.orderId}`,
      amountMinor: order.amount.amountMinor,
      currency: order.amount.currency,
      evidenceStatus,
      note: `Order ${order.orderId} (${order.confirmation.source})`,
    }, {
      actorId: options.actorId || 'sales_finance_bridge',
      evidenceStatus,
    });

    this.store.appendEvent({
      kind: 'finance_manual_evidence_recorded',
      details: { orderId: order.orderId, projectId, ledgerEntryId: entry.id, evidenceStatus },
    });
    return { ok: true, entry };
  }

  getPaymentEvidencePortStatus() {
    return {
      adapterConnected: Boolean(this.paymentEvidenceAdapter),
      realPaymentsEnabled: false,
      mode: 'CONTRACT_ONLY_STAGE_6_4',
    };
  }
}

module.exports = { FinanceIntegration };
