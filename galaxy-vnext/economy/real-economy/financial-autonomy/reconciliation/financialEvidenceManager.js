'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { FINANCIAL_EVIDENCE_CLASSIFICATIONS } = require('../contracts/evidenceSchema');
const { assertAutonomySafety } = require('../safety/autonomySafetyPolicy');

class FinancialEvidenceManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  recordEvidence(input = {}, options = {}) {
    assertAutonomySafety(this.config, 'evidence.record', options);
    const classification = input.classification || 'local_record';
    if (!FINANCIAL_EVIDENCE_CLASSIFICATIONS.includes(classification)) {
      throw err('schema.invalid', `invalid evidence classification: ${classification}`);
    }

    // Cannot self-assign externally_verified without a trusted verifier adapter signature/token
    if (classification === 'externally_verified' && (!options.trustedAdapterVerified || options.trustedAdapterVerified !== true)) {
      throw err('auth.forbidden', 'cannot self-assign externally_verified without trusted provider adapter verification');
    }

    const providerEventId = input.providerEventId ? String(input.providerEventId) : null;
    if (providerEventId) {
      const dup = this.store.listEvidence().find(e => e.providerEventId === providerEventId && e.source === input.source);
      if (dup) {
        return { evidence: dup, duplicateEvent: true };
      }
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const evidenceId = input.evidenceId || `fev_${crypto.createHash('sha256').update(`${input.source}:${providerEventId || nowIso}:${this.store.listEvidence().length}`).digest('hex').slice(0, 12)}`;

    const ev = {
      evidenceId,
      source: String(input.source || 'local_accounting'),
      providerEventId,
      operationId: input.operationId || null,
      amountMinor: input.amountMinor,
      currency: input.currency || this.config.defaultCurrency,
      classification,
      verificationStatus: classification === 'externally_verified' ? 'verified_by_adapter' : 'unverified_external',
      evidenceRef: input.evidenceRef || null,
      reconciliationResult: 'pending',
      timestamp: input.timestamp || nowIso,
    };

    this.store.upsertEvidence(ev);
    return { evidence: ev, duplicateEvent: false };
  }
}

module.exports = { FinancialEvidenceManager };
