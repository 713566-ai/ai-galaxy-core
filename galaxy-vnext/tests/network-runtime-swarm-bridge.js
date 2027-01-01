'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

async function startRuntime(env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'run-runtime.js')], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const startup = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('runtime startup timed out; stdout=' + stdout + '; stderr=' + stderr)); }, 15000);
    const onData = (chunk) => {
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed && parsed.event === 'runtime.started') {
            clearTimeout(timer);
            child.stdout.off('data', onData);
            resolve(parsed);
            return;
          }
        } catch (_) {
          // Supervisor log lines precede the machine-readable startup record.
        }
      }
    };
    child.stdout.on('data', onData);
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code) => {
      clearTimeout(timer);
      reject(new Error('runtime exited before startup: ' + code + '; stderr=' + stderr));
    });
  });
  return {
    child, startup,
    async stop() {
      if (child.exitCode !== null) return child.exitCode;
      child.kill('SIGTERM');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('runtime did not stop after SIGTERM; stderr=' + stderr)), 15000);
        child.once('close', (code, signal) => {
          clearTimeout(timer);
          if (signal) reject(new Error('runtime was terminated by ' + signal + ' instead of graceful shutdown; stderr=' + stderr));
          else resolve(code);
        });
      });
    },
    output() { return { stdout, stderr }; },
  };
}

async function runNetworkRuntimeSwarmBridgeTests() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-runtime-swarm-bridge-'));
  try {
    const missingOwner = spawnSync(process.execPath, [path.join(__dirname, '..', 'run-runtime.js')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GALAXY_SWARM_BRIDGE_ENABLED: '1',
        GALAXY_DATA_DIR: path.join(root, 'missing-owner'),
        GALAXY_SERVE_HTTP: '0',
      },
    });
    assert.equal(missingOwner.status, 1);
    assert.match(missingOwner.stderr, /requires GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE/,
      'runtime must not activate remote task distribution without an owner trust root');

    const owner = crypto.generateKeyPairSync('ed25519');
    const ownerPublicKeyFile = path.join(root, 'owner-public.pem');
    fs.writeFileSync(ownerPublicKeyFile,
      owner.publicKey.export({ type: 'spki', format: 'pem' }).toString(), { mode: 0o600 });
    const runtime = await startRuntime({
      GALAXY_SWARM_BRIDGE_ENABLED: '1',
      GALAXY_SWARM_OWNER_PUBLIC_KEY_FILE: ownerPublicKeyFile,
      GALAXY_DATA_DIR: path.join(root, 'enabled'),
      GALAXY_SERVE_HTTP: '0',
      GALAXY_AUTO_TICK: '0',
      GALAXY_BACKUP_ON_START: '0',
      GALAXY_BACKUP_ON_STOP: '0',
      GALAXY_HEALTH_INTERVAL_MS: '5000',
      GALAXY_SWARM_TASK_RETRY_MS: '100',
      GALAXY_SWARM_TASK_MAX_ATTEMPTS: '3',
    });
    try {
      assert.equal(runtime.startup.event, 'runtime.started');
      assert.equal(runtime.startup.rootHealth.checks.galaxyNetwork.detail.state, 'started',
        'enabling the Swarm bridge also starts the independent Galaxy Network');
      assert.equal(runtime.startup.rootHealth.checks.swarmNodeBridge.detail.started, true,
        'the composition root starts the Swarm bridge after Galaxy Network');
      assert.equal(runtime.startup.rootHealth.checks.swarmNodeBridge.detail.taskRetryIntervalMs, 100);
      assert.equal(runtime.startup.rootHealth.checks.swarmNodeBridge.detail.taskMaxAttempts, 3);
      assert.equal(runtime.startup.rootHealth.checks.swarmNodeBridge.detail.revocationLedger.revokedNodes, 0);
      assert.equal(runtime.startup.rootHealth.checks.swarmNodeBridge.detail.taskReceipts.receipts, 0);
    } finally {
      const code = await runtime.stop();
      assert.equal(code, 0, 'runtime exits cleanly after stopping the bridge before the network');
    }
    process.stdout.write('PASS Domain 11 runtime opt-in owner-rooted Agent Factory/Swarm bridge startup and shutdown\\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

if (require.main === module) runNetworkRuntimeSwarmBridgeTests().catch((error) => {
  process.stderr.write((error.stack || String(error)) + '\\n');
  process.exitCode = 1;
});
module.exports = { runNetworkRuntimeSwarmBridgeTests };
