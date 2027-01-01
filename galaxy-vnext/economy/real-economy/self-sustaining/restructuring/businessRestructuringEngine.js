'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertSelfSustainingAllowed } = require('../safety/selfSustainingPolicy');

class BusinessRestructuringEngine {
  constructor({ config, store, ventureFactory }) {
    this.config = config;
    this.store = store;
    this.ventureFactory = ventureFactory;
  }

  evaluateRestructuring(ventureId, options = {}) {
    assertSelfSustainingAllowed(this.config, 'restructuring.evaluate', options);
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `venture not found: ${ventureId}`);

    const rev = (v.actualMetrics && v.actualMetrics.confirmedRevenueMinor) || 0;
    const exp = (v.actualMetrics && v.actualMetrics.confirmedExpenseMinor) || 0;
    const profit = rev - exp;
    const maxLoss = (v.stopCriteria && v.stopCriteria.maxConsecutiveLossMinor) || 20000;

    const issues = [];
    if (profit < 0 && Math.abs(profit) >= maxLoss) issues.push('excessive_loss');
    if (exp > rev && v.actualMetrics.confirmedOrdersCount === 0 && exp > v.requiredCapitalMinor) {
      issues.push('no_confirmed_demand_with_high_spend');
    }

    const action = issues.includes('excessive_loss') ? 'close_or_suspend'
      : issues.length > 0 ? 'reduce_costs_and_pivot'
      : 'none';

    const nowIso = options.nowIso || new Date().toISOString();
    const record = {
      restructuringId: `restr_${crypto.createHash('sha256').update(`${ventureId}:${nowIso}`).digest('hex').slice(0, 10)}`,
      ventureId,
      issues,
      recommendedAction: action,
      openObligationsCount: (v.actualMetrics && v.actualMetrics.openObligationsCount) || 0,
      historyPreserved: true,
      createdAt: nowIso,
    };
    this.store.upsertRestructuring(record);
    return record;
  }

  safelyCloseVenture(ventureId, options = {}) {
    const v = this.store.getVenture(ventureId);
    if (!v) throw err('not_found', `venture not found: ${ventureId}`);
    if (v.actualMetrics && v.actualMetrics.openObligationsCount > 0 && options.obligationsHandled !== true) {
      throw err('policy.forbidden', `cannot close venture ${ventureId} with ${v.actualMetrics.openObligationsCount} open client obligations`);
    }
    const closed = this.ventureFactory.transitionVenture(ventureId, 'closed', {
      ...options,
      reason: options.reason || 'safe_business_closure_history_preserved',
    });
    return { closed: true, venture: closed, historyPreserved: true };
  }
}

module.exports = { BusinessRestructuringEngine };
