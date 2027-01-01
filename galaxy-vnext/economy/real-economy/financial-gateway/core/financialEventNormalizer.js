'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { ASSET_CLASSES } = require('../contracts/financialSchema');

class FinancialEventNormalizer {
  normalize(raw = {}, meta = {}) {
    if (!raw || typeof raw !== 'object') throw err('schema.invalid', 'raw provider event must be an object');
    const providerId = String(meta.providerId || raw.providerId || '').trim();
    if (!providerId) throw err('schema.invalid', 'providerId is required for normalization');

    const currency = String(raw.currency || meta.currency || 'USD').toUpperCase();
    let amountMinor = raw.amountMinor;
    if (amountMinor === undefined && raw.amountString !== undefined) {
      // Exact decimal string parsing without floating point arithmetic
      const m = /^(-?\d+)(?:\.(\d{1,2}))?$/.exec(String(raw.amountString).trim());
      if (!m) throw err('money.invalid_amount', `invalid exact decimal amountString: ${raw.amountString}`);
      const whole = parseInt(m[1], 10);
      const frac = parseInt((m[2] || '').padEnd(2, '0'), 10);
      const negative = m[1].startsWith('-');
      amountMinor = negative ? -(Math.abs(whole) * 100 + frac) : (whole * 100 + frac);
    }
    if (!Number.isSafeInteger(amountMinor)) {
      throw err('money.invalid_amount', 'normalized event requires safe integer amountMinor');
    }

    const assetClass = ASSET_CLASSES.includes(meta.assetClass) ? meta.assetClass : 'EXTERNAL_SETTLEMENT';
    const externalTxId = raw.externalTxId || raw.txId || raw.id || null;
    const eventId = `norm_${crypto.createHash('sha256').update(`${providerId}:${externalTxId || raw.timestamp || Date.now()}:${amountMinor}:${currency}`).digest('hex').slice(0, 12)}`;

    return {
      eventId,
      providerId,
      externalTxId,
      assetClass,
      currency,
      amountMinor,
      direction: amountMinor >= 0 ? 'credit' : 'debit',
      status: raw.status || 'observed',
      source: meta.source || providerId,
      timestamp: raw.timestamp || new Date().toISOString(),
      rawVerified: Boolean(meta.signatureVerified),
    };
  }
}

module.exports = { FinancialEventNormalizer };
