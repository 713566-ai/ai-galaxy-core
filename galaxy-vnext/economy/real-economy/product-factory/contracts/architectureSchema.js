'use strict';

const { err } = require('../../../../kernel/errors');

const ARCHITECTURE_STYLES = Object.freeze([
  'modular_monolith',
  'cli_tool',
  'http_service',
  'library_package',
  'worker_pipeline',
]);

function validateArchitecture(arch) {
  if (!arch || typeof arch !== 'object') throw err('schema.invalid', 'architecture must be an object');
  if (typeof arch.productId !== 'string' || !arch.productId.trim()) {
    throw err('schema.invalid', 'architecture.productId is required');
  }
  if (!ARCHITECTURE_STYLES.includes(arch.style)) {
    throw err('schema.invalid', `invalid architecture.style: ${arch.style}`);
  }
  for (const field of ['components', 'interfaces', 'dataFlows', 'dependencies', 'technicalRisks', 'implementationPlan']) {
    if (!Array.isArray(arch[field])) {
      throw err('schema.invalid', `architecture.${field} must be an array`);
    }
  }
  return arch;
}

module.exports = {
  ARCHITECTURE_STYLES,
  validateArchitecture,
};
