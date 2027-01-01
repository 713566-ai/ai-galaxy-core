'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const http = require('http');
const { Supervisor } = require('../runtime/supervisor');
const { createCivilizationCompositionRoot } = require('../civilization/compositionRoot');

const tempRoot = path.join(__dirname, '.phase7-4-tmp');
function dir(name) {
  const value = path.join(tempRoot, name);
  fs.mkdirSync(value, { recursive: true });
  return value;
}
async function test(name, fn) {
  await fn();
  console.log(`PASS ${name}`);
}
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    }).on('error', reject);
  });
}

async function main() {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  try {
    await test('default Supervisor does not construct or expose a Composition Root', async () => {
      const supervisor = new Supervisor({
        dataDir: dir('default'), serveHttp: false, backupOnStart: false,
        handleSignals: false, compositionRootFactory() { throw new Error('unexpected root'); },
      });
      // Explicit factory opts in; prove the normal path independently.
      const normal = new Supervisor({ dataDir: dir('normal'), serveHttp: false, backupOnStart: false, handleSignals: false });
      await normal.start();
      assert.strictEqual(normal.compositionRoot, null);
      assert.ok(normal.kernel);
      assert.strictEqual(Object.hasOwn(normal.status(), 'rootHealth'), false);
      await normal.stop();
      assert.strictEqual(supervisor.compositionRoot, null);
    });

    await test('opt-in uses Root kernel once and serves read-only Root health', async () => {
      let root;
      const supervisor = new Supervisor({
        dataDir: dir('opt-in'), host: '127.0.0.1', port: 0, serveHttp: true,
        readOnly: true, backupOnStart: false, backupOnStop: false, handleSignals: false,
        compositionRootFactory: (options) => {
          root = createCivilizationCompositionRoot(options);
          return root;
        },
      });
      const status = await supervisor.start();
      assert.strictEqual(supervisor.kernel, root.services.kernel);
      assert.strictEqual(root.services.kernel, supervisor.kernel);
      assert.strictEqual(status.rootHealth.state, 'started');
      const response = await get(`${supervisor.url}/api/civilization/health`);
      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.ok, true);
      assert.strictEqual(response.body.health.state, 'started');
      await supervisor.stop();
      assert.strictEqual(root.state, 'stopped');
      assert.strictEqual(supervisor.kernel, null);
    });

    await test('failed HTTP validation stops Root and does not separately own its Kernel', async () => {
      let root;
      const supervisor = new Supervisor({
        dataDir: dir('startup-failure'), serveHttp: true, port: 0, host: '127.0.0.1',
        backupOnStart: false, handleSignals: false,
        compositionRootFactory: (options) => (root = createCivilizationCompositionRoot(options)),
      });
      await assert.rejects(supervisor.start(), /GALAXY_API_TOKEN is required/);
      assert.strictEqual(root.state, 'stopped');
      assert.strictEqual(supervisor.kernel, null);
      assert.strictEqual(supervisor.running, false);
    });
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
