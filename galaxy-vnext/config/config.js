'use strict';
const path = require('path');

module.exports = {
  dataDir: process.env.GALAXY_DATA_DIR || path.join(__dirname, '..', 'data'),
  host: process.env.GALAXY_HOST || '127.0.0.1',
  port: Number(process.env.GALAXY_PORT || 8787),
  seed: process.env.GALAXY_SEED || 'galaxy-seed-v1',
  worldId: process.env.GALAXY_WORLD_ID || 'world-1',
  tickStepMs: Number(process.env.GALAXY_TICK_STEP_MS || 1000),
  // Server-side token -> principal mapping. Clients never supply role/source/scopes.
  apiToken: process.env.GALAXY_API_TOKEN || '',
  adminToken: process.env.GALAXY_ADMIN_TOKEN || '',
  systemToken: process.env.GALAXY_SYSTEM_TOKEN || '',
  readOnly: process.env.GALAXY_READ_ONLY === '1',
  // Phase 4: autonomous agent cycles in the supervisor (off by default for backward compatibility).
  agentAutoRun: process.env.GALAXY_AGENTS_AUTO_RUN === '1',
};
