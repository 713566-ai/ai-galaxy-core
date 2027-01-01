'use strict';

const { createKnowledgeBaseConfig, TRUSTED_SOURCES, DEFAULT_KB_CONFIG } = require('./knowledgeConfig');
const { LicenseRegistry, KNOWN_LICENSES, LEGAL_DISCLAIMER } = require('./licenseRegistry');
const { VersionManager, compareVersionStrings } = require('./versionManager');
const { DependencyRegistry, DEPENDENCY_EDGE_TYPES } = require('./dependencyRegistry');
const { KnowledgeRelations, KNOWLEDGE_RELATION_TYPES } = require('./knowledgeRelations');
const { KnowledgeEnricher } = require('./knowledgeEnricher');
const { KnowledgeSearch } = require('./knowledgeSearch');
const { KnowledgeManager } = require('./knowledgeManager');
const securityGuard = require('./securityGuard');

function createKnowledgeBase({ config = {}, knowledgeStore, knowledgeIndex, knowledgeEngine, discoveryStore = null }) {
  return new KnowledgeManager({
    config,
    knowledgeStore,
    knowledgeIndex,
    knowledgeEngine,
    discoveryStore,
  });
}

module.exports = {
  createKnowledgeBase,
  createKnowledgeBaseConfig,
  TRUSTED_SOURCES,
  DEFAULT_KB_CONFIG,
  LicenseRegistry,
  KNOWN_LICENSES,
  LEGAL_DISCLAIMER,
  VersionManager,
  compareVersionStrings,
  DependencyRegistry,
  DEPENDENCY_EDGE_TYPES,
  KnowledgeRelations,
  KNOWLEDGE_RELATION_TYPES,
  KnowledgeEnricher,
  KnowledgeSearch,
  KnowledgeManager,
  ...securityGuard,
};
