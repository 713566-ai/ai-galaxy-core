'use strict';

const { createSalesConfig, SALES_MODE } = require('./config');
const { CUSTOMER_SEGMENTS } = require('./contracts/customerSchema');
const { CATALOG_STATUSES } = require('./contracts/catalogSchema');
const { LEAD_STAGES } = require('./contracts/leadSchema');
const { ORDER_STATUSES } = require('./contracts/orderSchema');
const { assertSalesOperationAllowed } = require('./safety/salesPolicy');
const { SalesRateLimiter } = require('./safety/rateLimiter');
const { SalesStore } = require('./storage/salesStore');
const { CustomerIntelligence } = require('./customers/customerIntelligence');
const { createFixtureDiscoveryAdapter, SalesDiscoveryService } = require('./discovery/discoveryAdapter');
const { ProductCatalog } = require('./catalog/productCatalog');
const { SalesStrategyEngine } = require('./strategy/salesStrategyEngine');
const { LeadPipeline } = require('./pipeline/leadPipeline');
const { ProposalGenerator } = require('./communication/proposalGenerator');
const { CommunicationPlanner } = require('./communication/communicationPlanner');
const { OrderManager } = require('./orders/orderManager');
const { FulfillmentManager } = require('./fulfillment/fulfillmentManager');
const { SalesAnalyticsEngine } = require('./analytics/salesAnalyticsEngine');
const { FinanceIntegration } = require('./integration/financeIntegration');
const { BusinessBrainFeedback } = require('./integration/businessBrainFeedback');

function createAutonomousSales(configOverrides = {}, deps = {}) {
  const config = createSalesConfig(configOverrides);
  const store = deps.store || new SalesStore(config, { fsAdapter: deps.fsAdapter });
  const rateLimiter = new SalesRateLimiter(config);

  const customerIntelligence = new CustomerIntelligence({ config, store });
  const discoveryService = new SalesDiscoveryService({
    config,
    store,
    customerIntelligence,
    adapters: deps.discoveryAdapters || {},
  });
  const catalog = new ProductCatalog({
    config,
    store,
    productFactory: deps.productFactory || null,
  });
  const strategyEngine = new SalesStrategyEngine({ config, store });
  const leadPipeline = new LeadPipeline({ config, store, customerIntelligence, rateLimiter });
  const proposalGenerator = new ProposalGenerator({ config, store });
  const communicationPlanner = new CommunicationPlanner({
    config,
    store,
    rateLimiter,
    channelAdapters: deps.channelAdapters || {},
  });
  const orderManager = new OrderManager({ config, store });
  const fulfillmentManager = new FulfillmentManager({
    config,
    store,
    productFactory: deps.productFactory || null,
    orderManager,
  });
  const analyticsEngine = new SalesAnalyticsEngine({
    config,
    store,
    realEconomy: deps.realEconomy || null,
  });
  const financeIntegration = new FinanceIntegration({
    config,
    store,
    realEconomy: deps.realEconomy || null,
    paymentEvidenceAdapter: deps.paymentEvidenceAdapter || null,
  });
  const brainFeedback = new BusinessBrainFeedback({
    config,
    store,
    businessBrain: deps.businessBrain || null,
  });

  function getSalesStatus() {
    assertSalesOperationAllowed('sales.status', config);
    return {
      mode: config.mode,
      communicationMode: config.communicationMode,
      externalDiscoveryEnabled: config.externalDiscoveryEnabled,
      externalSendAllowed: config.externalSendAllowed,
      externalPublishAllowed: false,
      realPaymentsAllowed: false,
      emergencyStopExternal: config.emergencyStopExternal,
      counts: store.stats(),
    };
  }

  return {
    mode: config.mode,
    config,
    // Customer Intelligence & Discovery
    upsertCustomer: (input, options) => {
      assertSalesOperationAllowed('sales.customer_upsert', config, options);
      return customerIntelligence.upsertCustomer(input, options);
    },
    scoreProductFit: (cust, catItem) => customerIntelligence.scoreProductFit(cust, catItem),
    registerDiscoveryAdapter: (ad) => discoveryService.registerAdapter(ad),
    discoverDemand: (query, options) => discoveryService.discoverDemand(query, options),
    getCustomer: (id) => store.getCustomer(id),
    listCustomers: () => store.listCustomers(),
    // Catalog
    registerCatalogProduct: (productId, options) => catalog.registerFromProductFactory(productId, options),
    publishCatalogItem: (catalogItemId, options) => catalog.publishCatalogItem(catalogItemId, options),
    listCatalog: () => store.listCatalog(),
    // Strategy & Pipeline
    createSalesStrategy: (input, options) => strategyEngine.createStrategy(input, options),
    listStrategies: () => store.listStrategies(),
    createOrQualifyLead: (customerId, catalogItemId, options) => leadPipeline.createOrQualifyLead(customerId, catalogItemId, options),
    transitionLead: (leadId, toStage, options) => leadPipeline.transitionLead(leadId, toStage, options),
    getLead: (id) => store.getLead(id),
    listLeads: () => store.listLeads(),
    // Proposals & Communication
    generateProposal: (leadId, options) => proposalGenerator.generateProposal(leadId, options),
    getProposal: (id) => store.getProposal(id),
    draftCommunication: (leadId, options) => communicationPlanner.draftCommunication(leadId, options),
    sendCommunication: (commId, options) => communicationPlanner.sendCommunication(commId, options),
    getCommunication: (id) => store.getCommunication(id),
    // Orders & Fulfillment
    createOrder: (input, options) => orderManager.createOrder(input, options),
    transitionOrder: (orderId, toStatus, options) => orderManager.transitionOrder(orderId, toStatus, options),
    getOrder: (id) => store.getOrder(id),
    listOrders: () => store.listOrders(),
    createFulfillmentTask: (orderId, options) => fulfillmentManager.createFulfillmentTask(orderId, options),
    completeFulfillment: (fulfillmentId, proof, options) => fulfillmentManager.completeFulfillment(fulfillmentId, proof, options),
    getFulfillment: (id) => store.getFulfillment(id),
    // Analytics & Integrations
    computeSalesAnalytics: (options) => analyticsEngine.computeAnalytics(options),
    recordManualOrderEvidence: (orderId, projectId, options) => financeIntegration.recordManualOrderEvidence(orderId, projectId, options),
    getPaymentEvidencePortStatus: () => financeIntegration.getPaymentEvidencePortStatus(),
    reportSalesOutcomeToBrain: (input, options) => brainFeedback.reportSalesOutcome(input, options),
    getSalesStatus,
  };
}

module.exports = {
  createAutonomousSales,
  createFixtureDiscoveryAdapter,
  SALES_MODE,
  CUSTOMER_SEGMENTS,
  CATALOG_STATUSES,
  LEAD_STAGES,
  ORDER_STATUSES,
};
