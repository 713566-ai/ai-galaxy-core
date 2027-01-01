'use strict';

const { err } = require('../../../../kernel/errors');
const { GOAL_CATEGORIES, GOAL_STATUSES } = require('../contracts/businessGoalSchema');

class BusinessGoalManager {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  createBusinessGoal(input = {}, options = {}) {
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'goal input must be an object');
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 140) : '';
    if (!title) throw err('validation.invalid', 'goal title is required');
    if (!GOAL_CATEGORIES.includes(input.category)) {
      throw err('validation.invalid', `invalid goal category: ${input.category}`);
    }
    const targetMetric = typeof input.targetMetric === 'string' ? input.targetMetric.trim().slice(0, 64) : '';
    if (!targetMetric) throw err('validation.invalid', 'targetMetric is required');

    const targetValue = Number(input.targetValue);
    const currentValue = input.currentValue !== undefined ? Number(input.currentValue) : 0;
    if (!Number.isFinite(targetValue) || !Number.isFinite(currentValue)) {
      throw err('validation.invalid', 'targetValue and currentValue must be finite numbers');
    }

    const id = typeof input.id === 'string' && input.id.trim()
      ? input.id.trim().slice(0, 64)
      : `goal_${input.category}_${this.store.listGoals().length + 1}`;
    if (this.store.getGoal(id)) {
      throw err('validation.conflict', `business goal already exists: ${id}`);
    }

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const goal = {
      id,
      title,
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 400) : '',
      category: input.category,
      priority: Math.max(1, Math.min(10, Math.floor(Number(input.priority) || 5))),
      status: GOAL_STATUSES.includes(input.status) ? input.status : 'proposed',
      targetMetric,
      targetValue,
      currentValue,
      deadline: typeof input.deadline === 'string' ? input.deadline : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      evidence: Array.isArray(input.evidence) ? [...input.evidence] : [],
      history: [{ at: nowIso, action: 'created', status: 'proposed' }],
    };

    this.store.setGoal(goal);
    this.store.saveAll();
    return this.store.getGoal(id);
  }

  updateBusinessGoal(id, patch = {}, options = {}) {
    const existing = this.store.getGoal(id);
    if (!existing) throw err('not_found', `business goal not found: ${id}`);
    if (!patch || typeof patch !== 'object') throw err('validation.invalid', 'patch must be an object');

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const updated = { ...existing };

    if (typeof patch.title === 'string' && patch.title.trim()) updated.title = patch.title.trim().slice(0, 140);
    if (typeof patch.description === 'string') updated.description = patch.description.trim().slice(0, 400);
    if (patch.priority !== undefined) updated.priority = Math.max(1, Math.min(10, Math.floor(Number(patch.priority) || existing.priority)));
    if (patch.currentValue !== undefined && Number.isFinite(Number(patch.currentValue))) {
      updated.currentValue = Number(patch.currentValue);
    }
    if (patch.status !== undefined) {
      if (!GOAL_STATUSES.includes(patch.status)) throw err('validation.invalid', `invalid goal status: ${patch.status}`);
      updated.status = patch.status;
    }
    if (Array.isArray(patch.evidence)) {
      updated.evidence = [...existing.evidence, ...patch.evidence].slice(-20);
    }

    updated.updatedAt = nowIso;
    updated.history = [
      ...(existing.history || []),
      { at: nowIso, action: patch.action || 'updated', status: updated.status },
    ].slice(-30);

    this.store.setGoal(updated);
    this.store.saveAll();
    return this.store.getGoal(id);
  }

  getBusinessGoals(options = {}) {
    let list = this.store.listGoals();
    if (options.category) list = list.filter(g => g.category === options.category);
    if (options.status) list = list.filter(g => g.status === options.status);
    return list.sort((a, b) => (b.priority - a.priority) || a.id.localeCompare(b.id));
  }

  proposeAutonomousGoal(context = {}, options = {}) {
    const existing = this.store.listGoals();
    const hasResearch = existing.some(g => g.category === 'market_research' && g.status !== 'archived');
    if (!hasResearch) {
      return this.createBusinessGoal({
        id: 'goal_auto_market_research',
        title: 'Validate demand for local developer & AI automation tools',
        category: 'market_research',
        priority: 8,
        status: 'active',
        targetMetric: 'validated_opportunities_count',
        targetValue: 3,
        currentValue: context.opportunitiesCount || 0,
        evidence: ['no_active_market_research_goal'],
      }, options);
    }
    return null;
  }
}

module.exports = { BusinessGoalManager };
