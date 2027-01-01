'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { EXPERIENCE_CATEGORIES, validateExperienceRecord } = require('../contracts/learningSchema');

class EconomicExperienceMemory {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  recordExperience(input = {}, options = {}) {
    if (!input || typeof input !== 'object') throw err('validation.invalid', 'experience input must be an object');
    const category = input.category || 'business_decision';
    if (!EXPERIENCE_CATEGORIES.includes(category)) {
      throw err('validation.invalid', `invalid experience category: ${category}`);
    }

    const idemp = input.idempotencyKey ? String(input.idempotencyKey) : null;
    if (idemp) {
      const existing = this.store.listExperiences().find(e => e.idempotencyKey === idemp);
      if (existing) return { experience: existing, deduplicated: true };
    }

    const expectedOutcomeMinor = Number.isSafeInteger(input.expectedOutcomeMinor) ? input.expectedOutcomeMinor : 0;
    const actualOutcomeMinor = Number.isSafeInteger(input.actualOutcomeMinor) ? input.actualOutcomeMinor : 0;
    const costMinor = Number.isSafeInteger(input.costMinor) ? input.costMinor : 0;
    const varianceMinor = actualOutcomeMinor - expectedOutcomeMinor;
    const success = input.success !== undefined
      ? Boolean(input.success)
      : (actualOutcomeMinor >= expectedOutcomeMinor && actualOutcomeMinor > 0);

    const nowIso = options.nowIso || new Date().toISOString();
    const experienceId = input.experienceId ||
      `eexp_${crypto.createHash('sha256').update(`${category}:${input.strategyName || 'default'}:${idemp || nowIso}:${this.store.listExperiences().length}`).digest('hex').slice(0, 12)}`;

    const record = validateExperienceRecord({
      experienceId,
      category,
      strategyName: String(input.strategyName || 'default_strategy').trim(),
      departmentId: input.departmentId || null,
      ventureId: input.ventureId || null,
      productId: input.productId || null,
      decisionSummary: String(input.decisionSummary || 'Economic action executed').trim(),
      expectedOutcomeMinor,
      actualOutcomeMinor,
      costMinor,
      varianceMinor,
      currency: input.currency || this.config.defaultCurrency,
      success,
      rootCause: input.rootCause ? String(input.rootCause) : (success ? 'positive_outcome' : 'underperformance_or_loss'),
      resourceEfficiency: Number.isFinite(Number(input.resourceEfficiency))
        ? Math.max(0, Math.min(2, Number(input.resourceEfficiency)))
        : (costMinor > 0 ? Math.round(((actualOutcomeMinor + costMinor) / costMinor) * 100) / 100 : 1),
      idempotencyKey: idemp,
      createdAt: nowIso,
    });

    this.store.upsertExperience(record);
    this.store.appendAuditEvent({
      kind: 'economic_experience_recorded',
      details: { experienceId, category, strategyName: record.strategyName, success },
    });
    return { experience: record, deduplicated: false };
  }

  getExperiences(filter = {}) {
    let list = this.store.listExperiences();
    if (filter.category) list = list.filter(e => e.category === filter.category);
    if (filter.strategyName) list = list.filter(e => e.strategyName === filter.strategyName);
    if (filter.departmentId) list = list.filter(e => e.departmentId === filter.departmentId);
    return list;
  }
}

module.exports = { EconomicExperienceMemory };
