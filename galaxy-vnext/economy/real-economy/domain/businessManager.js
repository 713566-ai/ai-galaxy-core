'use strict';

const { err } = require('../../../kernel/errors');
const { assertValidCurrency, createMoney } = require('../contracts/moneySchema');
const { canTransitionBusinessStatus } = require('../contracts/businessSchema');
const { assertOperationAllowed } = require('../policies/operationGuard');

class BusinessManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createBusinessProject(input = {}, options = {}) {
    assertOperationAllowed('project.create', options);
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'project input must be an object');

    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 64)
      : `biz_${Date.now()}_${this.store.listProjects().length + 1}`;

    if (this.store.getProject(id)) {
      throw err('validation.conflict', `business project already exists: ${id}`);
    }

    const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) : '';
    if (!name) throw err('validation.invalid', 'project name is required');

    const businessType = typeof input.businessType === 'string' ? input.businessType.trim().slice(0, 64) : '';
    if (!businessType) throw err('validation.invalid', 'businessType is required');

    const currency = assertValidCurrency(input.currency || 'USD', this.config.supportedCurrencies);
    const initialBudgetMinor = input.initialBudgetMinor !== undefined
      ? createMoney(input.initialBudgetMinor, currency, { maxAmountMinor: this.config.maxAmountMinor }).amountMinor
      : 0;

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const project = {
      id,
      name,
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '',
      businessType,
      status: 'proposed', // Never auto-approved or auto-activated
      currency,
      owner: typeof input.owner === 'string' && input.owner.trim() ? input.owner.trim().slice(0, 64) : 'operator',
      responsibleAgents: Array.isArray(input.responsibleAgents) ? input.responsibleAgents.map(a => String(a).slice(0, 64)).slice(0, 16) : [],
      createdAt: nowIso,
      updatedAt: nowIso,
      initialBudget: createMoney(initialBudgetMinor, currency, { maxAmountMinor: this.config.maxAmountMinor }),
      currentBudget: createMoney(initialBudgetMinor, currency, { maxAmountMinor: this.config.maxAmountMinor }),
      revenueTotal: createMoney(0, currency, { maxAmountMinor: this.config.maxAmountMinor }),
      expenseTotal: createMoney(0, currency, { maxAmountMinor: this.config.maxAmountMinor }),
      netProfit: createMoney(0, currency, { maxAmountMinor: this.config.maxAmountMinor }),
      metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
      history: [{ at: nowIso, action: 'created', status: 'proposed', note: 'Project proposed' }],
    };

    this.store.setProject(project);
    this.store.saveAll();
    return this.store.getProject(id);
  }

  getBusinessProject(id) {
    assertOperationAllowed('project.read');
    return this.store.getProject(id);
  }

  listBusinessProjects(options = {}) {
    assertOperationAllowed('project.read');
    let list = this.store.listProjects();
    if (options.status) list = list.filter(p => p.status === options.status);
    if (options.currency) list = list.filter(p => p.currency === options.currency);
    return list;
  }

  updateBusinessProject(id, patch = {}, options = {}) {
    assertOperationAllowed('project.update', options);
    const existing = this.store.getProject(id);
    if (!existing) throw err('not_found', `business project not found: ${id}`);
    if (!patch || typeof patch !== 'object') throw err('validation.invalid', 'patch must be an object');

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const updated = { ...existing };
    const changed = [];

    if (typeof patch.name === 'string' && patch.name.trim()) {
      updated.name = patch.name.trim().slice(0, 120);
      changed.push('name');
    }
    if (typeof patch.description === 'string') {
      updated.description = patch.description.trim().slice(0, 500);
      changed.push('description');
    }
    if (Array.isArray(patch.responsibleAgents)) {
      updated.responsibleAgents = patch.responsibleAgents.map(a => String(a).slice(0, 64)).slice(0, 16);
      changed.push('responsibleAgents');
    }
    if (patch.metadata && typeof patch.metadata === 'object') {
      updated.metadata = { ...existing.metadata, ...patch.metadata };
      changed.push('metadata');
    }

    updated.updatedAt = nowIso;
    updated.history = [
      ...(existing.history || []),
      { at: nowIso, action: 'updated', fields: changed },
    ].slice(-this.config.maxHistoryPerEntity);

    this.store.setProject(updated);
    this.store.saveAll();
    return this.store.getProject(id);
  }

  transitionBusinessProject(id, toStatus, options = {}) {
    assertOperationAllowed('project.transition', options);
    const existing = this.store.getProject(id);
    if (!existing) throw err('not_found', `business project not found: ${id}`);

    if (!canTransitionBusinessStatus(existing.status, toStatus)) {
      throw err('validation.invalid', `invalid business project transition: ${existing.status} -> ${toStatus}`);
    }

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const updated = {
      ...existing,
      status: toStatus,
      updatedAt: nowIso,
      history: [
        ...(existing.history || []),
        { at: nowIso, action: 'status_transition', from: existing.status, to: toStatus, note: options.note || null },
      ].slice(-this.config.maxHistoryPerEntity),
    };

    this.store.setProject(updated);
    this.store.saveAll();
    return this.store.getProject(id);
  }
}

module.exports = { BusinessManager };
