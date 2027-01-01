'use strict';

const path = require('path');

const DISCOVERY_STATUSES = Object.freeze([
  'discovered',
  'indexed',
  'evaluated',
  'approved',
  'rejected',
  'integrated',
]);

const DEFAULT_CONFIG = Object.freeze({
  networkEnabled: true,
  maxRequestsPerCycle: 3,
  maxResultsPerQuery: 10,
  maxResponseBytes: 512 * 1024, // 512 KB (Android/Termux safe)
  requestTimeoutMs: 6000,
  maxStoreEntries: 200,
  minRequestIntervalMs: 250,
  maxRetries: 1,
  retryAfterCapMs: 2000,
  allowedHosts: Object.freeze(['api.github.com']),
  userAgent: 'Galaxy-Technology-Intelligence/5.0',
  storePath: path.join(__dirname, '..', 'data', 'technology-intelligence', 'discovery.json'),
  knowledgeStorePath: path.join(__dirname, '..', 'data', 'technology-intelligence', 'knowledge.json'),
  maxKnowledgeEntries: 500,
  maxKnowledgeHistory: 20,
  sandboxStorePath: path.join(__dirname, '..', 'data', 'technology-intelligence', 'sandbox', 'proposals.json'),
  maxSandboxProposals: 200,
  maxSandboxHistory: 30,
  devAgentStorePath: path.join(__dirname, '..', 'data', 'technology-intelligence', 'devagent', 'integration.json'),
  maxEngineeringTasks: 200,
  maxChangeProposals: 200,
  maxDevAgentHistory: 30,
  adoptionStorePath: path.join(__dirname, '..', 'data', 'technology-intelligence', 'adoption', 'adoptions.json'),
  adoptionBackupDir: path.join(__dirname, '..', 'data', 'technology-intelligence', 'adoption', 'backups'),
  workspaceRoot: path.join(__dirname, '..'),
  maxAdoptions: 200,
  maxCanaryFiles: 3,
  maxAdoptionChangeBytes: 64 * 1024,
});

function createConfig(overrides = {}) {
  const envNet = process.env.GALAXY_TI_NETWORK;
  const networkEnabled = overrides.networkEnabled !== undefined
    ? Boolean(overrides.networkEnabled)
    : (envNet === '0' || envNet === 'false' ? false : DEFAULT_CONFIG.networkEnabled);

  const clampInt = (val, def, min, max) => {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  };

  return Object.freeze({
    networkEnabled,
    maxRequestsPerCycle: clampInt(overrides.maxRequestsPerCycle, DEFAULT_CONFIG.maxRequestsPerCycle, 1, 10),
    maxResultsPerQuery: clampInt(overrides.maxResultsPerQuery, DEFAULT_CONFIG.maxResultsPerQuery, 1, 30),
    maxResponseBytes: clampInt(overrides.maxResponseBytes, DEFAULT_CONFIG.maxResponseBytes, 4096, 2 * 1024 * 1024),
    requestTimeoutMs: clampInt(overrides.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 100, 30000),
    maxStoreEntries: clampInt(overrides.maxStoreEntries, DEFAULT_CONFIG.maxStoreEntries, 1, 2000),
    minRequestIntervalMs: clampInt(overrides.minRequestIntervalMs, DEFAULT_CONFIG.minRequestIntervalMs, 0, 10000),
    maxRetries: clampInt(overrides.maxRetries, DEFAULT_CONFIG.maxRetries, 0, 3),
    retryAfterCapMs: clampInt(overrides.retryAfterCapMs, DEFAULT_CONFIG.retryAfterCapMs, 0, 10000),
    allowedHosts: Object.freeze(
      Array.isArray(overrides.allowedHosts) && overrides.allowedHosts.length > 0
        ? overrides.allowedHosts.map(h => String(h).toLowerCase())
        : [...DEFAULT_CONFIG.allowedHosts]
    ),
    userAgent: typeof overrides.userAgent === 'string' && overrides.userAgent.trim()
      ? overrides.userAgent.slice(0, 120)
      : DEFAULT_CONFIG.userAgent,
    storePath: typeof overrides.storePath === 'string' && overrides.storePath.trim()
      ? overrides.storePath
      : DEFAULT_CONFIG.storePath,
    knowledgeStorePath: typeof overrides.knowledgeStorePath === 'string' && overrides.knowledgeStorePath.trim()
      ? overrides.knowledgeStorePath
      : DEFAULT_CONFIG.knowledgeStorePath,
    maxKnowledgeEntries: clampInt(overrides.maxKnowledgeEntries, DEFAULT_CONFIG.maxKnowledgeEntries, 1, 5000),
    maxKnowledgeHistory: clampInt(overrides.maxKnowledgeHistory, DEFAULT_CONFIG.maxKnowledgeHistory, 1, 100),
    maxDocumentBytes: overrides.maxDocumentBytes !== undefined ? clampInt(overrides.maxDocumentBytes, 256 * 1024, 1024, 1024 * 1024) : undefined,
    evaluationStorePath: typeof overrides.evaluationStorePath === 'string' && overrides.evaluationStorePath.trim()
      ? overrides.evaluationStorePath
      : undefined,
    maxBatchSize: overrides.maxBatchSize !== undefined ? clampInt(overrides.maxBatchSize, 50, 1, 200) : undefined,
    sandboxStorePath: typeof overrides.sandboxStorePath === 'string' && overrides.sandboxStorePath.trim()
      ? overrides.sandboxStorePath
      : DEFAULT_CONFIG.sandboxStorePath,
    maxSandboxProposals: clampInt(overrides.maxSandboxProposals, DEFAULT_CONFIG.maxSandboxProposals, 1, 2000),
    maxSandboxHistory: clampInt(overrides.maxSandboxHistory, DEFAULT_CONFIG.maxSandboxHistory, 1, 100),
    devAgentStorePath: typeof overrides.devAgentStorePath === 'string' && overrides.devAgentStorePath.trim()
      ? overrides.devAgentStorePath
      : DEFAULT_CONFIG.devAgentStorePath,
    maxEngineeringTasks: clampInt(overrides.maxEngineeringTasks, DEFAULT_CONFIG.maxEngineeringTasks, 1, 2000),
    maxChangeProposals: clampInt(overrides.maxChangeProposals, DEFAULT_CONFIG.maxChangeProposals, 1, 2000),
    maxDevAgentHistory: clampInt(overrides.maxDevAgentHistory, DEFAULT_CONFIG.maxDevAgentHistory, 1, 100),
    adoptionStorePath: typeof overrides.adoptionStorePath === 'string' && overrides.adoptionStorePath.trim()
      ? overrides.adoptionStorePath
      : DEFAULT_CONFIG.adoptionStorePath,
    adoptionBackupDir: typeof overrides.adoptionBackupDir === 'string' && overrides.adoptionBackupDir.trim()
      ? overrides.adoptionBackupDir
      : DEFAULT_CONFIG.adoptionBackupDir,
    workspaceRoot: typeof overrides.workspaceRoot === 'string' && overrides.workspaceRoot.trim()
      ? path.resolve(overrides.workspaceRoot)
      : DEFAULT_CONFIG.workspaceRoot,
    maxAdoptions: clampInt(overrides.maxAdoptions, DEFAULT_CONFIG.maxAdoptions, 1, 2000),
    maxCanaryFiles: clampInt(overrides.maxCanaryFiles, DEFAULT_CONFIG.maxCanaryFiles, 1, 20),
    maxAdoptionChangeBytes: clampInt(overrides.maxAdoptionChangeBytes, DEFAULT_CONFIG.maxAdoptionChangeBytes, 1024, 1024 * 1024),
  });
}

// Token is resolved on-demand and NEVER stored in config, results, logs, or state.
function resolveAuthToken(options = {}) {
  const raw = (options && typeof options.token === 'string' && options.token)
    || process.env.GALAXY_GITHUB_TOKEN
    || process.env.GITHUB_TOKEN
    || '';
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

module.exports = {
  DISCOVERY_STATUSES,
  DEFAULT_CONFIG,
  createConfig,
  resolveAuthToken,
};
