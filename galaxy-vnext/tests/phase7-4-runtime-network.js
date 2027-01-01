'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Supervisor } = require('../runtime');
const { NodeIdentity } = require('../agents/network/nodeIdentity');

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-runtime-network-'));
  const supervisor = new Supervisor({
    dataDir,
    serveHttp: false,
    backupOnStart: false,
    backupOnStop: false,
    handleSignals: false,
    watchdogIntervalMs: 100000,
    compositionRootFactory: (options) => {
      const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');
      return createCivilizationCompositionRoot({
        ...options,
        startServices: ['galaxyNetwork'],
        network: { host: '127.0.0.1', port: 0, refreshIntervalMs: 60000 },
      });
    },
  });

  try {
    await supervisor.start();
    const services = supervisor.compositionRoot.getServices();
    assert.ok(services.agentFactory, 'Agent Factory is part of runtime composition');
    assert.ok(services.galaxyNetwork, 'Galaxy Network is part of runtime composition');
    assert.equal(services.galaxyNetwork.state, 'started');
    assert.ok(services.galaxyNetwork.port > 0, 'Galaxy Network has a bound UDP port');
    assert.equal(services.galaxyNetwork.health().registry.enabled, true,
      'runtime Galaxy Network owns the authenticated peer registry');
    assert.equal(services.galaxyNetwork.health().registry.persistent, true,
      'runtime peer registry is configured for persistent storage');
    assert.deepEqual(services.galaxyNetwork.identity.profile.roles, ['agent-host', 'galaxy-node'],
      'runtime identity advertises its configured roles');
    assert.equal(NodeIdentity.verifyAdvertisement(services.galaxyNetwork.advertisement()), true,
      'runtime identity signs its full capabilities and profile advertisement');
    assert.equal(supervisor.kernel, services.kernel, 'Supervisor uses the composition-root kernel');
    assert.equal(supervisor.status().rootHealth.state, 'started');
    await supervisor.stop({ reason: 'phase7-4-runtime-test' });
    assert.equal(services.galaxyNetwork.state, 'stopped');
    process.stdout.write('PASS runtime starts and stops integrated Agent Factory + Galaxy Network\n');
  } finally {
    if (supervisor.running || supervisor.kernel) {
      await supervisor.stop({ reason: 'test-cleanup' }).catch(() => {});
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write((error.stack || String(error)) + '\n');
  process.exitCode = 1;
});
