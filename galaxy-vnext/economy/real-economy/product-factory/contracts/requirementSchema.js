'use strict';

const { err } = require('../../../../kernel/errors');
const { PRODUCT_TYPES, PRODUCT_STATUSES } = require('./productSchema');

function validateSpecification(spec) {
  if (!spec || typeof spec !== 'object') throw err('schema.invalid', 'specification must be an object');
  const requiredStr = [
    'productId', 'name', 'description', 'targetAudience',
    'customerProblem', 'valueProposition', 'version',
  ];
  for (const field of requiredStr) {
    if (typeof spec[field] !== 'string' || !spec[field].trim()) {
      throw err('schema.invalid', `specification.${field} is required`);
    }
  }
  if (!PRODUCT_TYPES.includes(spec.productType)) {
    throw err('schema.invalid', `invalid specification.productType: ${spec.productType}`);
  }
  if (!PRODUCT_STATUSES.includes(spec.status)) {
    throw err('schema.invalid', `invalid specification.status: ${spec.status}`);
  }
  const requiredArrays = [
    'functionalRequirements',
    'nonFunctionalRequirements',
    'technologyStack',
    'dependencies',
    'securityRequirements',
    'acceptanceCriteria',
  ];
  for (const field of requiredArrays) {
    if (!Array.isArray(spec[field])) {
      throw err('schema.invalid', `specification.${field} must be an array`);
    }
  }
  if (spec.functionalRequirements.length === 0) {
    throw err('schema.invalid', 'specification requires at least one functionalRequirement');
  }
  if (spec.acceptanceCriteria.length === 0) {
    throw err('schema.invalid', 'specification requires at least one acceptanceCriterion');
  }
  return spec;
}

module.exports = { validateSpecification };
