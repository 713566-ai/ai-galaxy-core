'use strict';

class StageLearningBridge {
  constructor({
    businessBrain = null,
    productFactory = null,
    sales = null,
    financialAutonomy = null,
    selfSustaining = null,
    memory,
  }) {
    this.businessBrain = businessBrain;
    this.productFactory = productFactory;
    this.sales = sales;
    this.financialAutonomy = financialAutonomy;
    this.selfSustaining = selfSustaining;
    this.memory = memory;
  }

  ingestFromConnectedStages(options = {}) {
    let ingested = 0;
    const sources = [];

    if (this.sales && typeof this.sales.listOrders === 'function') {
      sources.push('stage_6_3_sales');
      for (const ord of this.sales.listOrders()) {
        if (ord.status === 'fulfilled' || ord.status === 'refunded') {
          const res = this.memory.recordExperience({
            category: 'sales',
            strategyName: `product_${ord.productId}`,
            productId: ord.productId,
            decisionSummary: `Order ${ord.orderId} (${ord.status})`,
            expectedOutcomeMinor: ord.amount ? ord.amount.amountMinor : 0,
            actualOutcomeMinor: ord.status === 'fulfilled' ? (ord.amount ? ord.amount.amountMinor : 0) : -(ord.amount ? ord.amount.amountMinor : 0),
            costMinor: 0,
            currency: (ord.amount && ord.amount.currency) || 'USD',
            success: ord.status === 'fulfilled',
            idempotencyKey: `ingest_ord_${ord.orderId}_${ord.status}`,
          }, options);
          if (!res.deduplicated) ingested += 1;
        }
      }
    }

    if (this.selfSustaining && typeof this.selfSustaining.listVentures === 'function') {
      sources.push('stage_6_5_self_sustaining');
      for (const v of this.selfSustaining.listVentures()) {
        if (v.actualMetrics && (v.actualMetrics.confirmedOrdersCount > 0 || v.actualMetrics.confirmedExpenseMinor > 0)) {
          const rev = v.actualMetrics.confirmedRevenueMinor || 0;
          const exp = v.actualMetrics.confirmedExpenseMinor || 0;
          const res = this.memory.recordExperience({
            category: 'project_lifecycle',
            strategyName: v.businessModel,
            departmentId: v.departmentId,
            ventureId: v.ventureId,
            productId: v.productId,
            decisionSummary: `Venture ${v.name} (${v.stage})`,
            expectedOutcomeMinor: v.estimatedCostMinor || 0,
            actualOutcomeMinor: rev - exp,
            costMinor: exp,
            currency: v.currency || 'USD',
            success: (rev - exp) > 0,
            idempotencyKey: `ingest_vent_${v.ventureId}_${v.stage}_${rev}_${exp}`,
          }, options);
          if (!res.deduplicated) ingested += 1;
        }
      }
    }

    if (this.businessBrain) sources.push('stage_6_1_business_brain');
    if (this.productFactory) sources.push('stage_6_2_product_factory');
    if (this.financialAutonomy) sources.push('stage_6_4_financial_autonomy');

    return { ingested, connectedSources: sources };
  }
}

module.exports = { StageLearningBridge };
