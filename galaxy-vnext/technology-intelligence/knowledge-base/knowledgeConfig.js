'use strict';

const path = require('path');

const TRUSTED_SOURCES = Object.freeze({
  github: 0.85,
  npm: 0.8,
  pypi: 0.8,
  manual: 0.7,
  discovery_import: 0.75,
  unknown: 0.3,
});

const DEFAULT_KB_CONFIG = Object.freeze({
  maxVersionsPerTech: 50,
  maxDependenciesPerTech: 64,
  maxGraphNodes: 5000,
  maxRelationsPerTech: 64,
  maxSearchResults: 100,
  maxDocumentBytes: 256 * 1024,
  archiveAgeDays: 180,
  allowCodeExecution: false,
  allowAutoAdoption: false,
});

function createKnowledgeBaseConfig(overrides = {}) {
  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  const baseDir = typeof overrides.knowledgeBaseDir === 'string' && overrides.knowledgeBaseDir.trim()
    ? path.resolve(overrides.knowledgeBaseDir)
    : (typeof overrides.knowledgeStorePath === 'string' && overrides.knowledgeStorePath.trim()
      ? path.join(path.dirname(path.resolve(overrides.knowledgeStorePath)), 'knowledge-base')
      : path.join(__dirname, '..', '..', 'data', 'technology-intelligence', 'knowledge-base'));

  return Object.freeze({
    knowledgeBaseDir: baseDir,
    versionsPath: path.join(baseDir, 'versions.json'),
    dependenciesPath: path.join(baseDir, 'dependencies.json'),
    relationsPath: path.join(baseDir, 'relations.json'),
    maxVersionsPerTech: clampInt(overrides.maxVersionsPerTech, DEFAULT_KB_CONFIG.maxVersionsPerTech, 5, 500),
    maxDependenciesPerTech: clampInt(overrides.maxDependenciesPerTech, DEFAULT_KB_CONFIG.maxDependenciesPerTech, 5, 500),
    maxGraphNodes: clampInt(overrides.maxGraphNodes, DEFAULT_KB_CONFIG.maxGraphNodes, 100, 50000),
    maxRelationsPerTech: clampInt(overrides.maxRelationsPerTech, DEFAULT_KB_CONFIG.maxRelationsPerTech, 5, 500),
    maxSearchResults: clampInt(overrides.maxSearchResults, DEFAULT_KB_CONFIG.maxSearchResults, 1, 500),
    maxDocumentBytes: clampInt(overrides.maxDocumentBytes, DEFAULT_KB_CONFIG.maxDocumentBytes, 1024, 1024 * 1024),
    archiveAgeDays: clampInt(overrides.archiveAgeDays, DEFAULT_KB_CONFIG.archiveAgeDays, 1, 3650),
    trustedSources: Object.freeze({ ...TRUSTED_SOURCES, ...(overrides.trustedSources || {}) }),
    allowCodeExecution: false, // Hardcoded safety invariant: Knowledge Base never executes code
    allowAutoAdoption: false,  // Hardcoded safety invariant: Knowledge Base never auto-adopts
  });
}

module.exports = {
  TRUSTED_SOURCES,
  DEFAULT_KB_CONFIG,
  createKnowledgeBaseConfig,
};
