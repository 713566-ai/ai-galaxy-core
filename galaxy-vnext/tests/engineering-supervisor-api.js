'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Supervisor } = require('../runtime');
const { createEngineeringExecutionService } = require('../agents/engineering/engineeringExecutionService');

function get(url) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    http.get({ hostname: target.hostname, port: target.port, path: '/health' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    }).on('error', reject);
  });
}

function post(url, token, route) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request({
      hostname: target.hostname, port: target.port, path: route, method: 'POST',
      headers: { 'x-galaxy-engineering-token': token },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-supervisor-api-'));
  let factories = 0;
  let controllerStops = 0;
  let controllerSteps = 0;
  let recoveryResumeCalls = 0;
  const token = 'supervisor-engineering-token-'.padEnd(40, 'x');
  const controller = {
    status: () => ({ status: 'STOPPED' }),
    start: () => ({ status: 'RUNNING' }),
    pause: () => ({ status: 'PAUSED' }),
    resume: () => ({ status: 'RUNNING' }),
    step: async () => { controllerSteps += 1; return { status: 'IDLE' }; },
    stop: () => { controllerStops += 1; return { status: 'STOPPED' }; },
    addTask: () => { throw new Error('not used by lifecycle test'); },
    listTasks: () => [],
    getTask: () => null,
    getTaskResult: () => null,
    assignTask: () => { throw new Error('not used by lifecycle test'); },
    cancelTask: () => { throw new Error('not used by lifecycle test'); },
    getCheckpoint: () => null,
    providerStatus: () => [],
    workerStatus: () => ({ configuredAgents: [] }),
    executionHistory: () => [],
  };
  const supervisor = new Supervisor({
    dataDir, serveHttp: false, backupOnStart: false, backupOnStop: false,
    handleSignals: false, engineeringApiToken: token,
    engineeringApiPort: 0,
    engineeringControllerFactory(context) {
      factories += 1;
      assert.equal(context.dataDir, dataDir);
      assert.ok(context.kernel);
      const executionService = createEngineeringExecutionService(controller, {
        statePath: path.join(dataDir, 'engineering-service.json'),
        maxSteps: 2,
      });
      return {
        controller,
        autoStart: true,
        executionService: {
          ...executionService,
          resumeRecovered() {
            recoveryResumeCalls += 1;
            return executionService.resumeRecovered();
          },
        },
      };
    },
  });
  try {
    const started = await supervisor.start();
    assert.equal(started.engineeringControl.enabled, true);
    assert.equal(started.engineeringControl.host, '127.0.0.1');
    assert.ok(started.engineeringControl.port > 0);
    await supervisor.engineeringExecutionService.waitForIdle();
    assert.equal(supervisor.engineeringExecutionService.status().status, 'PAUSED');
    assert.equal(recoveryResumeCalls, 1, 'Supervisor asks the service to resume persisted eligible work');
    assert.equal(controllerSteps, 1, 'fresh Runtime startup autonomously begins its engineering loop');
    assert.equal(await get(`http://127.0.0.1:${started.engineeringControl.port}`), 200);
    const launch = await post(`http://127.0.0.1:${started.engineeringControl.port}`, token, '/start');
    assert.equal(launch.status, 200);
    await supervisor.engineeringExecutionService.waitForIdle();
    assert.equal(controllerSteps, 2);
    assert.equal(factories, 1);
    const stopped = await supervisor.stop();
    assert.equal(stopped.engineeringControl.enabled, false);
    assert.equal(controllerStops, 1);
    console.log('engineering supervisor API: ok (opt-in lifecycle start/stop)');
  } finally {
    try { await supervisor.stop(); } catch (_) {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
