'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { createEngineeringServer, HOST } = require('../api/engineeringServer');

function request(url, { method = 'GET', token, body } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      hostname: target.hostname, port: target.port, path: target.pathname,
      method,
      headers: {
        ...(token ? { 'x-galaxy-engineering-token': token } : {}),
        ...(payload === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function main() {
  const token = 'local-engineering-test-token-'.padEnd(40, 'x');
  const calls = [];
  const tasks = new Map();
  let serviceStatus = 'PAUSED';
  const serviceCalls = [];
  const executionService = {
    status: () => ({ status: serviceStatus }),
    start() { serviceCalls.push('start'); serviceStatus = 'RUNNING'; return { status: serviceStatus }; },
    resume() { return this.start(); },
    pause() { serviceStatus = 'PAUSED'; return { status: serviceStatus }; },
    stop() { serviceStatus = 'STOPPED'; return { status: serviceStatus }; },
    async step() { return { status: 'IDLE' }; },
  };
  const controller = {
    status: () => ({ status: 'STOPPED' }),
    start: () => { calls.push('start'); return { status: 'RUNNING' }; },
    pause: (reason) => { calls.push(`pause:${reason}`); return { status: 'PAUSED' }; },
    resume: () => { calls.push('resume'); return { status: 'RUNNING' }; },
    stop: () => { calls.push('stop'); return { status: 'STOPPED' }; },
    step: async () => { calls.push('step'); return { status: 'IDLE' }; },
    addTask: (task) => {
      calls.push('addTask');
      const result = { ...task, status: 'READY', failureInfo: { message: 'token=never-return-this' } };
      tasks.set(task.taskId, result);
      return result;
    },
    listTasks: () => Array.from(tasks.values()),
    getTask: (taskId) => tasks.get(taskId) || null,
    getTaskResult: (taskId) => tasks.has(taskId)
      ? { taskId, status: tasks.get(taskId).status, changedFiles: [], executionHistory: [] } : null,
    assignTask: (taskId, assignment) => {
      calls.push(`assign:${taskId}:${assignment.agentId}`);
      return { ...tasks.get(taskId), ...assignment, status: 'ASSIGNED' };
    },
    cancelTask: (taskId) => { calls.push(`cancel:${taskId}`); return { ...tasks.get(taskId), status: 'CANCELLED' }; },
    getCheckpoint: () => ({ stage: 'worker_started', errors: ['api_key=never-return-this'] }),
    providerStatus: () => [{ providerId: 'local-ollama', health: 'unknown' }],
    workerStatus: () => ({ configuredAgents: ['opencode-local'] }),
    executionHistory: () => [{ action: 'created' }],
  };
  const accountRef = 'acctref_0123456789abcdef0123456789abcdef';
  const account = {
    accountRef, providerId: 'openai', serviceProfileId: 'ocp_0123456789abcdef01234567',
    authStatus: 'pending', serviceStatus: 'available', availableModels: [],
    quotaStatus: null, lastVerifiedAt: null, lastError: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const accountCalls = [];
  const accountManager = {
    discoverProviders() { return [{ providerId: 'openai', modelCount: 1 }]; },
    async refresh() { accountCalls.push('refresh'); return [account]; },
    async createProfile(input) { accountCalls.push(`create:${input.providerId}`); return account; },
    startAuthentication(ref, method) {
      accountCalls.push(`auth:${ref}:${method}`);
      return { started: true, accountRef: ref, serviceProfileId: account.serviceProfileId };
    },
  };
  const internetModelDiscovery = {
    snapshot: () => ({
      refreshedAt: '2026-12-31T00:00:00.000Z',
      sources: [{ sourceId: 'public-catalog', status: 'available' }],
      providers: [],
      models: [{ id: 'catalog/model', authRequired: true, inferenceVerified: false }],
    }),
  };
  const internetSourceResearcher = {
    snapshot: () => ({
      researchedAt: '2026-12-31T00:00:00.000Z',
      sources: [{ origin: 'https://example.invalid', status: 'researched' }],
    }),
  };
  const api = createEngineeringServer(controller, {
    token, executionService, accountManager, internetModelDiscovery, internetSourceResearcher,
  });
  const address = await api.listen();
  try {
    assert.equal(address.host, HOST);
    assert.match(address.url, /^http:\/\/127\.0\.0\.1:/);
    assert.equal((await request(`${address.url}/health`)).status, 200);
    assert.equal((await request(`${address.url}/status`)).status, 401);
    assert.equal((await request(`${address.url}/status`, { token })).body.status.status, 'STOPPED');
    assert.equal((await request(`${address.url}/catalog`)).status, 401);
    const catalog = await request(`${address.url}/catalog`, { token });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.body.totalModels, 1);
    assert.equal(catalog.body.models[0].inferenceVerified, false);
    const taskInput = {
      taskId: 'api-task', title: 'bounded task', description: '',
      allowedFileScope: ['src/example.js'], prohibitedOperations: ['shell', 'network'],
      acceptanceCriteria: ['reviewed result'], requiredTests: [],
      canonicalFeatureIds: ['F-CORE-002'],
      canonicalSubsystemIds: ['GAL-CORE'],
      canonicalMilestoneIds: ['GAL-CORE-01'],
    };
    assert.equal((await request(`${address.url}/tasks`, {
      method: 'POST', body: taskInput,
    })).status, 401);
    assert.equal(calls.includes('addTask'), false, 'unauthenticated task admission must not reach controller');
    const created = await request(`${address.url}/tasks`, { method: 'POST', token, body: taskInput });
    assert.equal(created.status, 202);
    assert.equal(created.body.taskId, 'api-task');
    assert.equal(created.body.execution.status, 'RUNNING');
    assert.deepEqual(serviceCalls, ['start']);
    assert.deepEqual(created.body.task.canonicalFeatureIds, ['F-CORE-002']);
    assert.equal(created.body.task.failureInfo.message, 'token=[REDACTED]');
    assert.equal((await request(`${address.url}/tasks`, { token })).body.tasks.length, 1);
    assert.equal((await request(`${address.url}/tasks/api-task`, { token })).body.task.taskId, 'api-task');
    assert.equal((await request(`${address.url}/tasks/api-task/result`, { token })).body.result.taskId, 'api-task');
    assert.equal((await request(`${address.url}/tasks/api-task/result`)).status, 401);
    const unsupported = await request(`${address.url}/tasks`, {
      method: 'POST', token, body: { ...taskInput, status: 'COMPLETED' },
    });
    assert.equal(unsupported.status, 400);
    assert.equal((await request(`${address.url}/tasks/api-task/assign`, {
      method: 'POST', token, body: { agentId: 'opencode-local', providerId: 'local-ollama' },
    })).body.task.status, 'ASSIGNED');
    assert.equal((await request(`${address.url}/tasks/api-task/checkpoint`, { token })).body.checkpoint.errors[0], 'api_key=[REDACTED]');
    assert.equal((await request(`${address.url}/providers`, { token })).body.providers[0].providerId, 'local-ollama');
    assert.equal((await request(`${address.url}/workers`, { token })).body.workers.configuredAgents[0], 'opencode-local');
    assert.equal((await request(`${address.url}/history`, { token })).body.history[0].action, 'created');
    assert.equal((await request(`${address.url}/accounts`, { token })).body.accounts[0].accountRef, accountRef);
    assert.equal((await request(`${address.url}/accounts/providers`, { token })).body.providers[0].providerId, 'openai');
    const createdAccount = await request(`${address.url}/accounts`, {
      method: 'POST', token, body: { providerId: 'openai' },
    });
    assert.equal(createdAccount.status, 201);
    assert.equal(createdAccount.body.account.serviceProfileId, account.serviceProfileId);
    const authStarted = await request(`${address.url}/accounts/${accountRef}/auth`, {
      method: 'POST', token, body: { method: 'oauth' },
    });
    assert.equal(authStarted.status, 202);
    assert.deepEqual(accountCalls, ['refresh', 'create:openai', `auth:${accountRef}:oauth`]);
    assert.equal((await request(`${address.url}/tasks/api-task/cancel`, { method: 'POST', token })).body.task.status, 'CANCELLED');
    assert.equal((await request(`${address.url}/start`, { method: 'POST' })).status, 401);
    assert.equal((await request(`${address.url}/start`, {
      method: 'POST', token, body: { task: { title: 'must-not-be-submitted' } },
    })).status, 400);
    assert.equal((await request(`${address.url}/start`, { method: 'POST', token })).body.status.status, 'RUNNING');
    assert.equal((await request(`${address.url}/pause`, {
      method: 'POST', token, body: { reason: 'operator request' },
    })).body.status.status, 'PAUSED');
    assert.equal((await request(`${address.url}/step`, {
      method: 'POST', token, body: { taskId: 'must-not-be-forwarded' },
    })).status, 400);
    assert.equal((await request(`${address.url}/step`, { method: 'POST', token })).body.result.status, 'IDLE');
    assert.equal((await request(`${address.url}/resume`, { method: 'POST', token })).status, 200);
    assert.equal((await request(`${address.url}/stop`, { method: 'POST', token })).status, 200);
    assert.deepEqual(calls, ['addTask', 'assign:api-task:opencode-local', 'cancel:api-task']);
    assert.deepEqual(serviceCalls, ['start', 'start', 'start']);
    assert.throws(() => createEngineeringServer(controller, { token: 'short' }), /32–256/);
    const noServiceApi = createEngineeringServer(controller, { token });
    const noServiceAddress = await noServiceApi.listen();
    try {
      const addCallsBefore = calls.filter((call) => call === 'addTask').length;
      const unavailable = await request(`${noServiceAddress.url}/tasks`, {
        method: 'POST', token, body: { ...taskInput, taskId: 'without-service' },
      });
      assert.equal(unavailable.status, 503);
      assert.equal(calls.filter((call) => call === 'addTask').length, addCallsBefore,
        'admission must fail closed when no execution service is wired');
    } finally {
      await noServiceApi.close();
    }
    console.log('engineering local API: ok (loopback, token gate, bounded operations)');
  } finally {
    await api.close();
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
