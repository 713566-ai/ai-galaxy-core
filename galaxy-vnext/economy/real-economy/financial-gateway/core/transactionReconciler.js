'use strict';

class TransactionReconciler {
  constructor(store) {
    this.store = store;
  }

  reconcile(externalEvents = []) {
    const ops = this.store.listOperations();
    const byExternalId = new Map();
    for (const op of ops) {
      if (op.externalTxId) byExternalId.set(`${op.providerId}:${op.externalTxId}`, op);
    }

    const matched = [];
    const discrepancies = [];

    for (const evt of externalEvents) {
      const key = `${evt.providerId}:${evt.externalTxId}`;
      const op = evt.externalTxId ? byExternalId.get(key) : null;
      if (!op) {
        discrepancies.push({ kind: 'unmatched_external_event', eventId: evt.eventId, amountMinor: evt.amountMinor, currency: evt.currency });
        continue;
      }
      if (op.amountMinor !== Math.abs(evt.amountMinor) || op.currency !== evt.currency) {
        discrepancies.push({ kind: 'amount_or_currency_mismatch', operationId: op.operationId, eventId: evt.eventId });
      } else {
        op.reconciliationResult = 'matched';
        op.status = 'reconciled';
        this.store.upsertOperation(op);
        matched.push({ operationId: op.operationId, eventId: evt.eventId });
      }
    }

    const record = {
      reconciliationId: `gwrec_${Date.now()}`,
      matchedCount: matched.length,
      discrepancyCount: discrepancies.length,
      matched,
      discrepancies,
    };
    this.store.appendReconciliation(record);
    return record;
  }
}

module.exports = { TransactionReconciler };
