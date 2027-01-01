'use strict';

const { createGlobalPlatformConfig, GLOBAL_PLATFORM_MODE } = require('./config');
const { ACCOUNT_TYPES, CARD_TYPES, CARD_STATUSES, PAYMENT_RAILS, COMPLIANCE_STATUSES } = require('./contracts/platformSchema');
const { GlobalPlatformStore } = require('./storage/globalPlatformStore');
const { GlobalAccountManager } = require('./accounts/globalAccountManager');
const { ComplianceEngine } = require('./compliance/complianceEngine');
const {
  createWisePlatformAdapter,
  createPayoneerPlatformAdapter,
  createRevolutBusinessAdapter,
  createOpenBankingAggregatorAdapter,
  createMockInternationalBankAdapter,
} = require('./banking/internationalBankingAdapters');
const { CardInfrastructure, CARD_PROGRAM_PARTNERS } = require('./cards/cardInfrastructure');
const { PaymentRoutingEngine } = require('./routing/paymentRoutingEngine');
const { CryptoNetworkService, SUPPORTED_STABLECOINS } = require('./crypto/cryptoNetworkService');
const { GlobalFinancialAgentSuite } = require('./agents/globalFinancialAgents');
const { DeveloperPlatform } = require('./developer/developerPlatform');

function createGlobalFinancialPlatform(configOverrides = {}, deps = {}) {
  const config = createGlobalPlatformConfig(configOverrides);
  const store = deps.store || new GlobalPlatformStore(config, { fsAdapter: deps.fsAdapter });
  const accountManager = new GlobalAccountManager({ config, store });
  const complianceEngine = new ComplianceEngine({ config, store });
  const cardInfra = new CardInfrastructure({ config, store, complianceEngine });
  const routingEngine = new PaymentRoutingEngine({
    config,
    store,
    providers: deps.providers || [createMockInternationalBankAdapter()],
    complianceEngine,
  });
  const cryptoNetwork = new CryptoNetworkService(deps.cryptoOptions || {});
  const agentSuite = new GlobalFinancialAgentSuite({
    routingEngine,
    complianceEngine,
    financialAutonomy: deps.financialAutonomy || null,
  });
  const developerPlatform = new DeveloperPlatform({ config, store });

  return {
    mode: config.mode,
    config,
    // Accounts & FX
    createGlobalAccount: (inData) => accountManager.createAccount(inData),
    creditGlobalAccount: (id, cur, amt, src) => accountManager.creditAccount(id, cur, amt, src),
    addBeneficiary: (id, ben) => accountManager.addBeneficiary(id, ben),
    convertCurrency: (id, fromC, toC, amt, rateScaled, fee) => accountManager.convertCurrency(id, fromC, toC, amt, rateScaled, fee),
    getStatements: (id) => accountManager.getStatements(id),
    listGlobalAccounts: () => store.listAccounts(),
    // Compliance
    screenComplianceEntity: (inData) => complianceEngine.screenEntity(inData),
    // Cards
    issueCard: (inData) => cardInfra.issueCard(inData),
    setCardStatus: (id, st) => cardInfra.setCardStatus(id, st),
    processCardTransaction: (id, inData) => cardInfra.processCardTransaction(id, inData),
    listCards: (acctId) => store.listCards(acctId),
    // Payment Routing
    registerPaymentProvider: (p) => routingEngine.registerProvider(p),
    selectPaymentRoute: (req) => routingEngine.selectRoute(req),
    executePayment: (inData, opts) => routingEngine.executePayment(inData, opts),
    // Crypto Network
    getStablecoinBalance: (net, addr, sym) => cryptoNetwork.getStablecoinBalance(net, addr, sym),
    checkCryptoConfirmations: (net, hash) => cryptoNetwork.checkConfirmations(net, hash),
    prepareUnsignedCryptoTransfer: (inData, opts) => cryptoNetwork.prepareUnsignedTransfer(inData, opts),
    createOnRampOffRampPortContract: (pid) => cryptoNetwork.createOnRampOffRampPortContract(pid),
    // Financial AI Agents
    analyzeAndProposeTransfer: (req, opts) => agentSuite.analyzeAndProposeTransfer(req, opts),
    // Developer Platform
    registerDeveloperClient: (inData) => developerPlatform.registerClient(inData),
    authorizeDeveloperCall: (cid, key, scope) => developerPlatform.authorizeApiCall(cid, key, scope),
    getPlatformStatus: () => ({ mode: config.mode, apiVersion: config.apiVersion, counts: store.stats() }),
  };
}

module.exports = {
  createGlobalFinancialPlatform,
  GLOBAL_PLATFORM_MODE,
  ACCOUNT_TYPES,
  CARD_TYPES,
  CARD_STATUSES,
  PAYMENT_RAILS,
  COMPLIANCE_STATUSES,
  CARD_PROGRAM_PARTNERS,
  SUPPORTED_STABLECOINS,
  createWisePlatformAdapter,
  createPayoneerPlatformAdapter,
  createRevolutBusinessAdapter,
  createOpenBankingAggregatorAdapter,
  createMockInternationalBankAdapter,
};
