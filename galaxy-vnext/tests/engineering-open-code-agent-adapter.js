'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const {
  createOpenCodeAgentAdapter,
  CONTROL_CONFIG,
  classifyCliFailure,
  resolveOpenCodeService,
} = require('../agents/engineering/openCodeAgentAdapter');
const sessionFor = (taskId, attempt = 1) =>
  `ses_eng-${crypto.createHash('sha256').update(taskId).digest('hex').slice(0, 24)}-${attempt}`;
const terminalFetch = async (url, init = {}) => url.endsWith('/api/session') && init.method === 'POST'
  ? { ok: true, status: 200, json: async () => {
    const body = JSON.parse(init.body);
    return { data: { id: body.id } };
  } }
  : url.includes('/api/session/') && init.method === 'GET'
  ? { ok: true, status: 200, json: async () => {
    const id = decodeURIComponent(url.split('/api/session/')[1].split('?')[0]);
    return { data: { id } };
  } }
  : url.includes('/interrupt?resume=false')
  ? { ok: true, json: async () => ({ data: { interrupted: true } }) }
  : url.endsWith('/api/session/active')
    ? { ok: true, json: async () => ({ data: {} }) }
    : { ok: true, json: async () => ({ data: [{ type: 'idle', outcome: 'succeeded' }] }) };

function controlledSpawn(handler, calls) {
  return (executable, args, options) => {
    calls.push({ executable, args, options });
    const child = new EventEmitter();
    child.pid = 43210;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = (signal) => {
      child.killedWith = signal;
      if (handler.onKill) handler.onKill(child, signal);
      return true;
    };
    queueMicrotask(() => handler.run(child, options));
    return child;
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-adapter-'));
  const serviceStatePath = path.join(root, 'service.json');
  fs.writeFileSync(serviceStatePath, JSON.stringify({
    url: 'http://127.0.0.1:49374', password: 'test-service-password',
  }));
  const service = resolveOpenCodeService({
    serviceStatePath,
    env: {},
  });
  assert.equal(service.apiBaseUrl, 'http://127.0.0.1:49374');
  assert.equal(service.authenticated, true);
  assert.equal(service.authorization,
    `Basic ${Buffer.from('opencode:test-service-password').toString('base64')}`);
  assert.equal(resolveOpenCodeService({
    serviceStatePath,
    env: { OPENCODE_PASSWORD: 'environment-password' },
  }).authorization, `Basic ${Buffer.from('opencode:environment-password').toString('base64')}`);
  const source = path.join(root, 'source');
  const workspaceRoot = path.join(root, 'workspaces');
  fs.mkdirSync(path.join(source, 'src'), { recursive: true });
  fs.writeFileSync(path.join(source, 'src', 'result.txt'), 'before');
  const manager = createWorkspaceManager(source, workspaceRoot);
  const workspace = manager.create('adapter-task', ['src'], 'worker-1');
  const calls = [];
  let createdSessionModel = null;
  try {
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: manager,
      timeoutMs: 1000,
      fetch: async (url, init = {}) => {
        if (url.endsWith('/api/session') && init.method === 'POST') {
          createdSessionModel = JSON.parse(init.body).model;
        }
        return terminalFetch(url, init);
      },
      spawn: controlledSpawn({
        run(child, options) {
          fs.writeFileSync(path.join(options.cwd, 'src', 'result.txt'), 'after');
          child.stdout.emit('data', Buffer.from('{"type":"text","text":"done"}\n'));
          child.emit('close', 0, null);
        },
      }, calls),
    });
    const lifecycle = [];
    const result = await adapter.run({
      taskId: 'adapter-task',
      task: {
        taskId: 'adapter-task', attemptCount: 1, title: 'Change one scoped file',
        description: 'test task', acceptanceCriteria: ['content is changed'],
        allowedFileScope: ['src'], prohibitedOperations: ['commit', 'push'],
      },
      model: 'openrouter/openai/gpt-6-luna',
      resumeContext: '',
      onAttemptStart: (evidence) => lifecycle.push(['start', evidence.sessionId]),
      onProcessStart: (evidence) => lifecycle.push(['process', evidence.processId]),
      onAttemptTerminal: (evidence) => lifecycle.push(['terminal', evidence.sessionId, evidence.terminalOutcome]),
    });
    assert.equal(result.status, 'SUCCEEDED');
    assert.equal(result.sessionId, sessionFor('adapter-task'));
    assert.equal(result.childCloseObserved, true);
    assert.equal(result.terminalObserved, true);
    assert.equal(result.terminalOutcome, 'succeeded');
    assert.deepEqual(lifecycle, [
      ['start', sessionFor('adapter-task')],
      ['process', 43210],
      ['terminal', sessionFor('adapter-task'), 'succeeded'],
    ]);
    assert.deepEqual(result.changedFiles.map((file) => [file.path, file.kind]), [['src/result.txt', 'modified']]);
    assert.equal(calls[0].executable, 'opencode');
    assert.equal(calls[0].options.cwd, workspace.workspacePath);
    assert.equal(calls[0].options.shell, false);
    assert.equal(calls[0].args.includes('--auto'), false);
    assert.equal(calls[0].args[calls[0].args.indexOf('--session') + 1], result.sessionId);
    assert.equal(calls[0].args[calls[0].args.indexOf('--model') + 1],
      'openrouter/openai/gpt-6-luna');
    assert.deepEqual(createdSessionModel, {
      id: 'openai/gpt-6-luna',
      providerID: 'openrouter',
    }, 'session API must retain the full model ID after the provider prefix');
    const configPath = path.join(workspace.workspacePath, CONTROL_CONFIG);
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const rules = config.agents['galaxy-engineering'].permissions;
    assert.ok(rules.some((rule) => rule.action === 'shell' && rule.effect === 'deny'));
    assert.ok(rules.some((rule) => rule.action === 'edit' && rule.resource === 'src/*' && rule.effect === 'allow'));
    assert.ok(rules.some((rule) => rule.action === 'read' && rule.resource === '*.env' && rule.effect === 'deny'));
    assert.deepEqual(config.agents['galaxy-engineering'].tools, { read: true, edit: true, glob: true });
    assert.equal(classifyCliFailure('{"error":"quota exhausted"}', ''), 'quota_exhausted');
    assert.equal(classifyCliFailure('', 'HTTP 429 rate limit'), 'rate_limited');

    const mismatch = createOpenCodeAgentAdapter({
      workspaceManager: manager,
      fetch: terminalFetch,
      spawn: () => { throw new Error('must not launch'); },
    });
    await assert.rejects(() => mismatch.run({
      taskId: 'adapter-task',
      task: {
        taskId: 'adapter-task', title: 'wrong scope',
        acceptanceCriteria: ['x'], allowedFileScope: ['.'],
      },
      model: 'ollama/qwen3:4b',
    }), /does not match/);
    await assert.rejects(() => mismatch.run({
      taskId: 'adapter-task',
      task: {
        taskId: 'adapter-task', attemptCount: 1, title: 'wrong session',
        acceptanceCriteria: ['x'], allowedFileScope: ['src'],
      },
      model: 'ollama/qwen3:4b',
      sessionId: 'ses_caller_reused_session',
    }), /not bound to this task and attempt/);

    const failedAdapter = createOpenCodeAgentAdapter({
      workspaceManager: manager,
      fetch: terminalFetch,
      spawn: controlledSpawn({
        run(child) {
          child.stderr.emit('data', Buffer.from('provider request failed: quota exhausted'));
          child.emit('close', 1, null);
        },
      }, []),
    });
    await assert.rejects(() => failedAdapter.run({
      taskId: 'adapter-task',
      task: {
        taskId: 'adapter-task', attemptCount: 1, title: 'failed provider',
        acceptanceCriteria: ['x'], allowedFileScope: ['src'],
      },
      model: 'ollama/qwen3:4b',
    }), (error) => error.code === 'provider.quota_exhausted' &&
      error.details.changedFiles.length === 1 &&
      error.details.childCloseObserved === true &&
      error.details.terminalObserved === true &&
      error.details.backendCancellationConfirmed === false &&
      error.details.terminalOutcome === 'succeeded' &&
      !Object.prototype.hasOwnProperty.call(error.details, 'stderr'));
  } finally {
    manager.close();
    fs.rmSync(root, { recursive: true, force: true });
  }

  const timeoutRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-timeout-'));
  const timeoutSource = path.join(timeoutRoot, 'source');
  fs.mkdirSync(timeoutSource);
  fs.writeFileSync(path.join(timeoutSource, 'file.js'), 'base');
  const timeoutManager = createWorkspaceManager(timeoutSource, path.join(timeoutRoot, 'workspaces'));
  timeoutManager.create('timeout-task', ['file.js'], 'worker');
  try {
    const requests = [];
    const killSignals = [];
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: timeoutManager,
      apiBaseUrl: 'http://127.0.0.1:4096',
      timeoutMs: 100,
      cancellationTimeoutMs: 300,
      fetch: async (url, init = {}) => {
        requests.push({ url, init });
        if (url.endsWith('/api/session') && init.method === 'POST') {
          const body = JSON.parse(init.body);
          return { ok: true, status: 200, json: async () => ({ data: { id: body.id } }) };
        }
        if (url.includes('/api/session/') && init.method === 'GET') {
          const id = decodeURIComponent(url.split('/api/session/')[1].split('?')[0]);
          return { ok: true, status: 200, json: async () => ({ data: { id } }) };
        }
        if (url.includes('/interrupt?resume=false')) return { ok: true, json: async () => ({ data: { interrupted: true } }) };
        if (url.endsWith('/api/session/active')) return { ok: true, json: async () => ({ data: {} }) };
        return { ok: true, json: async () => ({ data: [{ type: 'idle', outcome: 'interrupted' }] }) };
      },
      spawn: controlledSpawn({
        run() {},
        onKill(child, signal) {
          killSignals.push(signal);
          if (signal === 'SIGTERM') child.emit('close', null, signal);
        },
      }, []),
    });
    await assert.rejects(() => adapter.run({
      taskId: 'timeout-task',
      task: {
        taskId: 'timeout-task', attemptCount: 1, title: 'timeout',
        acceptanceCriteria: ['return'], allowedFileScope: ['file.js'],
      },
      model: 'ollama/qwen3:4b',
    }), (error) => error.code === 'provider.timeout' &&
      error.details.cancellation.terminalOutcome === 'interrupted');
    const interruptRequest = requests.find((request) => request.url.includes('/interrupt?resume=false'));
    assert.equal(interruptRequest.url, `http://127.0.0.1:4096/api/session/${sessionFor('timeout-task')}/interrupt?resume=false`);
    assert.equal(interruptRequest.init.method, 'POST');
    assert.ok(requests.every((request) => request.init.signal instanceof AbortSignal));
    assert.equal(requests.filter((request) => request.url.includes('/interrupt?resume=false')).length, 1);
    assert.deepEqual(killSignals, ['SIGTERM']);
  } finally {
    timeoutManager.close();
    fs.rmSync(timeoutRoot, { recursive: true, force: true });
  }

  const unconfirmedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-unconfirmed-'));
  const unconfirmedSource = path.join(unconfirmedRoot, 'source');
  fs.mkdirSync(unconfirmedSource);
  fs.writeFileSync(path.join(unconfirmedSource, 'file.js'), 'base');
  const unconfirmedManager = createWorkspaceManager(unconfirmedSource, path.join(unconfirmedRoot, 'workspaces'));
  unconfirmedManager.create('unconfirmed-task', ['file.js'], 'worker');
  try {
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: unconfirmedManager,
      timeoutMs: 100,
      cancellationTimeoutMs: 100,
      fetch: async (url, init = {}) => {
        if (url.endsWith('/api/session') && init.method === 'POST') {
          const body = JSON.parse(init.body);
          return { ok: true, status: 200, json: async () => ({ data: { id: body.id } }) };
        }
        if (url.includes('/api/session/') && init.method === 'GET') {
          const id = decodeURIComponent(url.split('/api/session/')[1].split('?')[0]);
          return { ok: true, status: 200, json: async () => ({ data: { id } }) };
        }
        throw new Error('OpenCode API unavailable');
      },
      spawn: controlledSpawn({
        run() {},
        onKill(child, signal) { if (signal === 'SIGTERM') child.emit('close', null, signal); },
      }, []),
    });
    await assert.rejects(() => adapter.run({
      taskId: 'unconfirmed-task',
       task: { taskId: 'unconfirmed-task', attemptCount: 1, title: 'cancel', acceptanceCriteria: ['return'], allowedFileScope: ['file.js'] },
       model: 'ollama/qwen3:4b',
       sessionId: sessionFor('unconfirmed-task'),
     }), (error) => error.code === 'worker.cancellation_unconfirmed' &&
      error.details.sessionId === sessionFor('unconfirmed-task') &&
      error.details.childCloseObserved === true);
  } finally {
    unconfirmedManager.close();
    fs.rmSync(unconfirmedRoot, { recursive: true, force: true });
  }

  const requestRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-request-timeout-'));
  const requestSource = path.join(requestRoot, 'source');
  fs.mkdirSync(requestSource);
  fs.writeFileSync(path.join(requestSource, 'file.js'), 'base');
  const requestManager = createWorkspaceManager(requestSource, path.join(requestRoot, 'workspaces'));
  requestManager.create('request-timeout-task', ['file.js'], 'worker');
  try {
    let apiSignal;
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: requestManager,
      timeoutMs: 100,
      cancellationTimeoutMs: 300,
      cancellationRequestTimeoutMs: 50,
      fetch: (url, init = {}) => {
        if (url.includes('/interrupt?resume=false')) {
          apiSignal = init.signal;
          return new Promise(() => {});
        }
        return terminalFetch(url, init);
      },
      spawn: controlledSpawn({
        run() {},
        onKill(child, signal) { if (signal === 'SIGTERM') child.emit('close', null, signal); },
      }, []),
    });
    await assert.rejects(() => adapter.run({
      taskId: 'request-timeout-task',
      task: { taskId: 'request-timeout-task', attemptCount: 1, title: 'request timeout', acceptanceCriteria: ['return'], allowedFileScope: ['file.js'] },
      model: 'ollama/qwen3:4b',
    }), (error) => error.code === 'worker.cancellation_unconfirmed' &&
      error.details.childCloseObserved === true);
    assert.ok(apiSignal instanceof AbortSignal);
    assert.equal(apiSignal.aborted, true);
  } finally {
    requestManager.close();
    fs.rmSync(requestRoot, { recursive: true, force: true });
  }

  const liveRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-live-child-'));
  const liveSource = path.join(liveRoot, 'source');
  fs.mkdirSync(liveSource);
  fs.writeFileSync(path.join(liveSource, 'file.js'), 'base');
  const liveManager = createWorkspaceManager(liveSource, path.join(liveRoot, 'workspaces'));
  liveManager.create('live-child-task', ['file.js'], 'worker');
  try {
    let liveChild;
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: liveManager,
      timeoutMs: 100,
      cancellationTimeoutMs: 100,
      fetch: async (url, init = {}) => url.endsWith('/api/session') && init.method === 'POST'
        ? (() => { const body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ data: { id: body.id } }) }; })()
        : url.includes('/api/session/') && init.method === 'GET'
          ? (() => { const id = decodeURIComponent(url.split('/api/session/')[1].split('?')[0]); return { ok: true, status: 200, json: async () => ({ data: { id } }) }; })()
        : url.endsWith('/api/session/active')
          ? { ok: true, json: async () => ({ data: {} }) }
          : { ok: true, json: async () => ({ data: [{ type: 'idle', outcome: 'interrupted' }] }) },
      spawn: controlledSpawn({
        run(child) { liveChild = child; },
        onKill() { /* simulate a child that ignores both signals */ },
      }, []),
    });
    let settled = false;
    const running = adapter.run({
      taskId: 'live-child-task',
      task: { taskId: 'live-child-task', attemptCount: 1, title: 'live child', acceptanceCriteria: ['return'], allowedFileScope: ['file.js'] },
      model: 'ollama/qwen3:4b',
    }).finally(() => { settled = true; });
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    assert.equal(settled, false, 'adapter must not settle while the spawned child has not closed');
    assert.ok(liveChild);
    liveChild.emit('close', null, 'SIGKILL');
    await assert.rejects(() => running, (error) =>
      error.code === 'provider.timeout' && error.details.cancellation.childCloseObserved === true);
  } finally {
    liveManager.close();
    fs.rmSync(liveRoot, { recursive: true, force: true });
  }

  const abortRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-abort-'));
  const abortSource = path.join(abortRoot, 'source');
  fs.mkdirSync(abortSource);
  fs.writeFileSync(path.join(abortSource, 'file.js'), 'base');
  const abortManager = createWorkspaceManager(abortSource, path.join(abortRoot, 'workspaces'));
  abortManager.create('abort-task', ['file.js'], 'worker');
  try {
    const abortController = new AbortController();
    const signals = [];
    const adapter = createOpenCodeAgentAdapter({
      workspaceManager: abortManager,
      timeoutMs: 10000,
      cancellationTimeoutMs: 300,
      fetch: async (url, init = {}) => {
        if (url.endsWith('/api/session') && init.method === 'POST') {
          const body = JSON.parse(init.body);
          return { ok: true, status: 200, json: async () => ({ data: { id: body.id } }) };
        }
        if (url.includes('/api/session/') && init.method === 'GET') {
          const id = decodeURIComponent(url.split('/api/session/')[1].split('?')[0]);
          return { ok: true, status: 200, json: async () => ({ data: { id } }) };
        }
        if (url.includes('/interrupt?resume=false')) {
          return { ok: true, json: async () => ({ data: { interrupted: true } }) };
        }
        if (url.endsWith('/api/session/active')) return { ok: true, json: async () => ({ data: {} }) };
        return { ok: true, json: async () => ({ data: [{ type: 'idle', outcome: 'interrupted' }] }) };
      },
      spawn: controlledSpawn({
        run() {},
        onKill(child, signal) {
          signals.push(signal);
          if (signal === 'SIGTERM') child.emit('close', null, signal);
        },
      }, []),
    });
    const running = adapter.run({
      taskId: 'abort-task',
         task: { taskId: 'abort-task', attemptCount: 1, title: 'abort', acceptanceCriteria: ['return'], allowedFileScope: ['file.js'] },
       model: 'ollama/qwen3:4b',
       sessionId: sessionFor('abort-task'),
      signal: abortController.signal,
    });
    abortController.abort();
    await assert.rejects(() => running, (error) => error.code === 'worker.cancelled' &&
      error.details.cancellation.terminalOutcome === 'interrupted');
    assert.deepEqual(signals, ['SIGTERM']);
  } finally {
    abortManager.close();
    fs.rmSync(abortRoot, { recursive: true, force: true });
  }
  console.log('OpenCode agent adapter: ok (process mocked; no agent session launched)');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
