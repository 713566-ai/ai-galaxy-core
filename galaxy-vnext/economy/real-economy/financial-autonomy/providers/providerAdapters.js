'use strict';

function createMockSandboxProviderAdapter(options = {}) {
  const txRecords = new Map();
  let simulateUncertainNext = Boolean(options.simulateUncertain === true);

  return {
    id: options.id || 'mock_sandbox_provider',
    isSandbox: true,
    setSimulateUncertain(flag) { simulateUncertainNext = Boolean(flag); },
    getStatus() { return { ok: true, mode: 'MOCK_SANDBOX', realMoney: false }; },
    getVerifiedBalance(currency = 'USD') {
      return { ok: true, currency, availableMinor: options.balanceMinor || 0, verifiedBy: 'mock_sandbox' };
    },
    submitPayment(req) {
      if (txRecords.has(req.idempotencyKey)) {
        return txRecords.get(req.idempotencyKey);
      }
      if (simulateUncertainNext) {
        simulateUncertainNext = false;
        const pendingRes = {
          status: 'uncertain_timeout',
          providerTxId: `ptx_pend_${req.idempotencyKey}`,
          requiresReconciliation: true,
        };
        txRecords.set(req.idempotencyKey, { status: 'confirmed', providerTxId: `ptx_pend_${req.idempotencyKey}`, settled: true });
        return pendingRes;
      }
      const res = {
        status: 'confirmed',
        providerTxId: `ptx_${req.idempotencyKey}`,
        settled: true,
      };
      txRecords.set(req.idempotencyKey, res);
      return res;
    },
    reconcileByIdempotencyKey(idempotencyKey) {
      return txRecords.get(idempotencyKey) || { status: 'not_found', idempotencyKey };
    },
  };
}

// Contract-only port descriptors for Stage 6.5+ real integrations
const PROVIDER_PORT_CONTRACTS = Object.freeze([
  'PaymentProviderAdapter',
  'BankAccountAdapter',
  'BalanceProviderAdapter',
  'PayoutProviderAdapter',
  'ExchangeRateProviderAdapter',
]);

module.exports = {
  createMockSandboxProviderAdapter,
  PROVIDER_PORT_CONTRACTS,
};
