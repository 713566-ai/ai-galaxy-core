'use strict';

const { createFinancialGatewayConfig, GATEWAY_MODE } = require('./config');
const { ASSET_CLASSES, GATEWAY_OP_STATUSES } = require('./contracts/financialSchema');
const { CredentialManager, redactSecrets } = require('./security/credentialManager');
const { PermissionGuard } = require('./security/permissionGuard');
const { AuditLogger } = require('./security/auditLogger');
const { GatewayRiskEngine } = require('./security/riskEngine');
const { GatewayStore } = require('./storage/gatewayStore');
const { ProviderRegistry } = require('./core/providerRegistry');
const { FinancialEventNormalizer } = require('./core/financialEventNormalizer');
const { TransactionReconciler } = require('./core/transactionReconciler');
const { FinancialGateway } = require('./core/financialGateway');
const {
  createMockBankAdapter,
  createMonobankAdapter,
  createPrivatBankAdapter,
  createStripeSandboxAdapter,
} = require('./banking/bankingProviderAdapter');
const {
  createBlockchainReadOnlyAdapter,
  createExchangeMarketDataAdapter,
  createExchangeAccountContractAdapter,
  createCryptoTxPreparationAdapter,
} = require('./crypto/cryptoAdapters');
const { FINANCIAL_AGENT_ROLES, FinancialAgentSuite } = require('./agents/financialAgents');
const { KernelIntegrationBridge } = require('./integration/kernelBridge');

function createUnifiedFinancialGateway(configOverrides = {}, deps = {}) {
  const config = createFinancialGatewayConfig(configOverrides);
  const store = deps.store || new GatewayStore(config, { fsAdapter: deps.fsAdapter });
  const credentials = deps.credentials || new CredentialManager();
  const permissionGuard = new PermissionGuard({ config, financialAutonomy: deps.financialAutonomy || null });
  const auditLogger = new AuditLogger(store);
  const riskEngine = new GatewayRiskEngine(config);
  const registry = new ProviderRegistry();
  const normalizer = new FinancialEventNormalizer();
  const reconciler = new TransactionReconciler(store);
  const gateway = new FinancialGateway({
    config,
    store,
    registry,
    normalizer,
    reconciler,
    permissionGuard,
    riskEngine,
    auditLogger,
  });
  const agentSuite = new FinancialAgentSuite({
    gateway,
    interstellar: deps.interstellar || null,
    financialAutonomy: deps.financialAutonomy || null,
  });
  const kernelBridge = new KernelIntegrationBridge({
    kernel: deps.kernel || null,
    opAuth: deps.kernelOpAuth || null,
  });

  if (Array.isArray(deps.providers)) {
    for (const p of deps.providers) registry.register(p);
  }

  return {
    mode: config.mode,
    config,
    credentials,
    registerProvider: (p) => registry.register(p),
    listProviders: () => registry.list(),
    getBalances: (providerId) => gateway.getBalances(providerId),
    getTransactions: (providerId, query) => gateway.getTransactions(providerId, query),
    prepareOperation: (inData, opts) => gateway.prepareOperation(inData, opts),
    verifyAndIngestWebhook: (pid, payload, sig, opts) => gateway.verifyAndIngestWebhook(pid, payload, sig, opts),
    recordExchangeRate: (b, q, rate, src, opts) => gateway.recordExchangeRate(b, q, rate, src, opts),
    getExchangeRate: (b, q) => gateway.getExchangeRate(b, q),
    reconcileExternalEvents: (evts) => reconciler.reconcile(evts),
    runFinancialAgent: (role, inData) => agentSuite.runAgentAnalysis(role, inData),
    recordEconomyEventToKernel: (cmd) => kernelBridge.recordNormalizedEconomyEventToKernel(cmd),
    listOperations: () => store.listOperations(),
    listEvents: () => store.listEvents(),
    listAudit: () => store.listAudit(),
    getGatewayStatus: () => ({ mode: config.mode, providers: registry.list(), counts: store.stats() }),
  };
}

module.exports = {
  createUnifiedFinancialGateway,
  GATEWAY_MODE,
  ASSET_CLASSES,
  GATEWAY_OP_STATUSES,
  FINANCIAL_AGENT_ROLES,
  redactSecrets,
  createMockBankAdapter,
  createMonobankAdapter,
  createPrivatBankAdapter,
  createStripeSandboxAdapter,
  createBlockchainReadOnlyAdapter,
  createExchangeMarketDataAdapter,
  createExchangeAccountContractAdapter,
  createCryptoTxPreparationAdapter,
};
