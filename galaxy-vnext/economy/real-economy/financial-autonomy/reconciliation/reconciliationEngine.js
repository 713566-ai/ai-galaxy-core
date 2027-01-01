'use strict';

const crypto = require('crypto');

class ReconciliationEngine {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  reconcile(options = {}) {
    const txs = this.store.listTransactions();
    const evidence = this.store.listEvidence();
    const discrepancies = [];
    const matched = [];

    const txById = new Map(txs.map(t => [t.txId, t]));
    const matchedTxIds = new Set();

    // Detect duplicate webhook/provider events
    const seenProviderEvents = new Set();
    for (const ev of evidence) {
      if (ev.providerEventId) {
        const key = `${ev.source}:${ev.providerEventId}`;
        if (seenProviderEvents.has(key)) {
          discrepancies.push({ kind: 'duplicate_provider_event', evidenceId: ev.evidenceId, key });
          continue;
        }
        seenProviderEvents.add(key);
      }

      if (!ev.operationId || !txById.has(ev.operationId)) {
        if (ev.classification === 'provider_event' || ev.classification === 'externally_verified') {
          discrepancies.push({ kind: 'unknown_inflow_or_debit', evidenceId: ev.evidenceId, amountMinor: ev.amountMinor, currency: ev.currency });
        }
        continue;
      }

      const tx = txById.get(ev.operationId);
      matchedTxIds.add(tx.txId);
      if (tx.amountMinor !== ev.amountMinor || tx.currency !== ev.currency) {
        discrepancies.push({
          kind: 'amount_or_currency_mismatch',
          txId: tx.txId,
          evidenceId: ev.evidenceId,
          txAmountMinor: tx.amountMinor,
          evidenceAmountMinor: ev.amountMinor,
        });
      } else {
        matched.push({ txId: tx.txId, evidenceId: ev.evidenceId });
      }
    }

    for (const tx of txs) {
      if (tx.status === 'submitted' && !matchedTxIds.has(tx.txId)) {
        discrepancies.push({ kind: 'unconfirmed_transaction', txId: tx.txId, idempotencyKey: tx.idempotencyKey });
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const reconciliationId = `rec_${crypto.createHash('sha256').update(`${nowIso}:${txs.length}:${evidence.length}`).digest('hex').slice(0, 10)}`;
    const report = {
      reconciliationId,
      matchedCount: matched.length,
      discrepancyCount: discrepancies.length,
      matched,
      discrepancies,
      autoFixed: false, // Never auto-fix discrepancies without explicit authorization
      createdAt: nowIso,
    };
    this.store.upsertReconciliation(report);
    return report;
  }
}

module.exports = { ReconciliationEngine };
