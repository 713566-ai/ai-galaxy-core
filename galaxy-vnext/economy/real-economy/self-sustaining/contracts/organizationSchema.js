'use strict';

const { err } = require('../../../../kernel/errors');

const DEPARTMENT_SPECIALIZATIONS = Object.freeze([
  'research_intelligence',
  'product_development',
  'engineering',
  'marketing',
  'sales',
  'customer_operations',
  'finance',
  'infrastructure',
  'business_development',
]);

const DEPARTMENT_STATUSES = Object.freeze(['active', 'merged', 'suspended', 'closed']);

function validateDepartment(dept) {
  if (!dept || typeof dept !== 'object') throw err('schema.invalid', 'department must be an object');
  for (const f of ['departmentId', 'name', 'specialization']) {
    if (typeof dept[f] !== 'string' || !dept[f].trim()) throw err('schema.invalid', `department.${f} is required`);
  }
  if (!DEPARTMENT_STATUSES.includes(dept.status)) throw err('schema.invalid', `invalid department status: ${dept.status}`);
  if (!Array.isArray(dept.members)) throw err('schema.invalid', 'department.members must be an array');
  return dept;
}

module.exports = {
  DEPARTMENT_SPECIALIZATIONS,
  DEPARTMENT_STATUSES,
  validateDepartment,
};
