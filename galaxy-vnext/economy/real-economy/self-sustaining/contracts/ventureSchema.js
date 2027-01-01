'use strict';

const { err } = require('../../../../kernel/errors');

const VENTURE_STAGES = Object.freeze([
  'idea',
  'evaluation',
  'proposed',
  'approved',
  'launching',
  'operating',
  'scaling',
  'restructuring',
  'suspended',
  'closed',
]);

const VENTURE_TRANSITIONS = Object.freeze({
  idea: ['evaluation', 'closed'],
  evaluation: ['proposed', 'suspended', 'closed'],
  proposed: ['approved', 'suspended', 'closed'],
  approved: ['launching', 'suspended', 'closed'],
  launching: ['operating', 'restructuring', 'suspended', 'closed'],
  operating: ['scaling', 'restructuring', 'suspended', 'closed'],
  scaling: ['operating', 'restructuring', 'suspended', 'closed'],
  restructuring: ['operating', 'suspended', 'closed'],
  suspended: ['evaluation', 'launching', 'restructuring', 'closed'],
  closed: [],
});

function validateVenture(v) {
  if (!v || typeof v !== 'object') throw err('schema.invalid', 'venture must be an object');
  for (const f of ['ventureId', 'name', 'businessModel', 'departmentId']) {
    if (typeof v[f] !== 'string' || !v[f].trim()) throw err('schema.invalid', `venture.${f} is required`);
  }
  if (!VENTURE_STAGES.includes(v.stage)) throw err('schema.invalid', `invalid venture stage: ${v.stage}`);
  return v;
}

module.exports = {
  VENTURE_STAGES,
  VENTURE_TRANSITIONS,
  validateVenture,
};
