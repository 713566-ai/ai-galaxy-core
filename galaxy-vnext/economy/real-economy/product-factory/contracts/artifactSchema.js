'use strict';

const { err } = require('../../../../kernel/errors');

const ARTIFACT_TYPES = Object.freeze([
  'source_code',
  'config',
  'test',
  'readme',
  'architecture_doc',
  'changelog',
  'specification',
  'quality_report',
  'production_report',
]);

function validateArtifact(art) {
  if (!art || typeof art !== 'object') throw err('schema.invalid', 'artifact must be an object');
  for (const f of ['artifactId', 'productId', 'path', 'version', 'hash']) {
    if (typeof art[f] !== 'string' || !art[f].trim()) {
      throw err('schema.invalid', `artifact.${f} is required`);
    }
  }
  if (!ARTIFACT_TYPES.includes(art.type)) {
    throw err('schema.invalid', `invalid artifact.type: ${art.type}`);
  }
  if (!Number.isInteger(art.size) || art.size < 0) {
    throw err('schema.invalid', 'artifact.size must be a non-negative integer');
  }
  return art;
}

module.exports = {
  ARTIFACT_TYPES,
  validateArtifact,
};
