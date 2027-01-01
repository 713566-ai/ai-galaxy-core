'use strict';

class StrategyManager {
  constructor({ store }) {
    this.store = store;
  }

  recordStrategyRevision(revision, options = {}) {
    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const entry = {
      at: nowIso,
      strategyId: revision.strategyId || 'default',
      action: revision.action || 'revised',
      reason: revision.reason || '',
      adjustments: Array.isArray(revision.adjustments) ? revision.adjustments : [],
    };
    this.store.appendStrategyHistory(entry);
    this.store.saveAll();
    return entry;
  }

  getStrategyHistory() {
    return this.store.listStrategyHistory();
  }
}

module.exports = { StrategyManager };
