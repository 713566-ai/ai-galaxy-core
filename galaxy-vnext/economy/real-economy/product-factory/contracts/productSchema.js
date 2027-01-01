'use strict';

const { err } = require('../../../../kernel/errors');

const PRODUCT_TYPES = Object.freeze([
  'saas',
  'web_app',
  'api',
  'developer_tool',
  'automation_tool',
  'ai_service',
  'data_processing_tool',
  'digital_utility',
  'software_library',
]);

const PRODUCT_STATUSES = Object.freeze([
  'proposed',
  'needs_validation',
  'specified',
  'planned',
  'building',
  'testing',
  'quality_review',
  'ready_for_release',
  'blocked',
  'failed',
  'paused',
  'rejected',
  'archived',
]);

const PRODUCT_TRANSITIONS = Object.freeze({
  needs_validation: ['proposed', 'specified', 'rejected', 'archived'],
  proposed: ['specified', 'needs_validation', 'paused', 'rejected', 'archived'],
  specified: ['planned', 'paused', 'rejected', 'archived'],
  planned: ['building', 'paused', 'blocked', 'rejected', 'archived'],
  building: ['testing', 'blocked', 'failed', 'paused'],
  testing: ['quality_review', 'building', 'blocked', 'failed'],
  quality_review: ['ready_for_release', 'building', 'blocked', 'failed'],
  ready_for_release: ['archived', 'paused', 'building'],
  paused: ['proposed', 'specified', 'planned', 'building', 'archived'],
  blocked: ['planned', 'building', 'testing', 'failed', 'archived'],
  failed: ['building', 'archived'],
  rejected: ['archived'],
  archived: [],
});

function validateProduct(rec) {
  if (!rec || typeof rec !== 'object') throw err('schema.invalid', 'product must be an object');
  if (typeof rec.productId !== 'string' || !rec.productId.trim()) {
    throw err('schema.invalid', 'product.productId is required');
  }
  if (typeof rec.name !== 'string' || !rec.name.trim()) {
    throw err('schema.invalid', 'product.name is required');
  }
  if (!PRODUCT_TYPES.includes(rec.productType)) {
    throw err('schema.invalid', `invalid productType: ${rec.productType}`);
  }
  if (!PRODUCT_STATUSES.includes(rec.status)) {
    throw err('schema.invalid', `invalid product status: ${rec.status}`);
  }
  return rec;
}

module.exports = {
  PRODUCT_TYPES,
  PRODUCT_STATUSES,
  PRODUCT_TRANSITIONS,
  validateProduct,
};
