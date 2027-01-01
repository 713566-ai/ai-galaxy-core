'use strict';

const { err } = require('../../../../kernel/errors');

const CATALOG_STATUSES = Object.freeze([
  'draft',
  'needs_validation',
  'ready_for_release',
  'published',
  'archived',
]);

function validateCatalogItem(item) {
  if (!item || typeof item !== 'object') throw err('schema.invalid', 'catalog item must be an object');
  if (typeof item.catalogItemId !== 'string' || !item.catalogItemId.trim()) {
    throw err('schema.invalid', 'catalogItem.catalogItemId is required');
  }
  if (typeof item.productId !== 'string' || !item.productId.trim()) {
    throw err('schema.invalid', 'catalogItem.productId is required');
  }
  if (!CATALOG_STATUSES.includes(item.status)) {
    throw err('schema.invalid', `invalid catalog status: ${item.status}`);
  }
  return item;
}

module.exports = {
  CATALOG_STATUSES,
  validateCatalogItem,
};
