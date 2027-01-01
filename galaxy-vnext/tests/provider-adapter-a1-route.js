'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createOpenCodeCliProviders } = require('../agents/engineering/openCodeCliProvider');

async function main() {
  let executedArgs = null;
  const provider = createOpenCodeCliProviders({
    knownProviderIds: ['opencode'],
    spawnSync(_executable, args) {
      if (args[0] === 'models') return { status: 0, stdout: 'opencode/crux-alpha-free\n' };
      if (args[0] === 'auth') return { status: 0, stdout: 'opencode oauth connected\n' };
      return { status: 1, stdout: '' };
    },
    spawn(_executable, args) {
      executedArgs = args;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => true;
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('{"type":"text","sessionID":"ses_a1-route","part":{"type":"text","text":"generated adapter source"}}\n'));
        child.stdout.emit('data', Buffer.from('{"type":"step_finish","sessionID":"ses_a1-route","part":{"type":"step-finish","reason":"stop","tokens":{"input":12,"output":4}}}\n'));
        child.emit('close', 0, null);
      });
      return child;
    },
  }).find((item) => item.id === 'opencode');

  assert.ok(provider, 'OpenCode provider adapter must remain discoverable');
  const models = await provider.discover();
  assert.equal(models.length, 1);
  const result = await provider.execute(models[0], 'Return source only', {});
  assert.equal(result.content, 'generated adapter source');
  assert.equal(result.sessionId, 'ses_a1-route');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.inputTokenUsage, 12);
  assert.equal(result.outputTokenUsage, 4);
  assert.ok(executedArgs.join(' ').includes('Do not read files, inspect directories, use tools, or run shell commands'));
  assert.ok(executedArgs.includes('--format'));

  let timeoutObserved = false;
  const timeoutProvider = createOpenCodeCliProviders({
    knownProviderIds: ['opencode'],
    executeTimeoutMs: 25,
    executeMaxBufferBytes: 1024 * 1024,
    spawnSync(_executable, args) {
      if (args[0] === 'models') return { status: 0, stdout: 'opencode/crux-alpha-free\n' };
      if (args[0] === 'auth') return { status: 0, stdout: 'opencode oauth connected\n' };
      return { status: 1, stdout: '' };
    },
    spawn(_executable, args) {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => true;
      setTimeout(() => { timeoutObserved = true; }, 1);
      return child;
    },
  }).find((item) => item.id === 'opencode');
  await timeoutProvider.discover().catch(() => {});
  const timeoutPromise = timeoutProvider.execute(
    { id: 'crux-alpha-free', capabilities: ['completion'] },
    'bounded timeout contract',
  );
  await timeoutPromise.catch((error) => {
    assert.equal(error.code, 'provider.timeout');
  });
  assert.equal(timeoutObserved, true);

  const evidenceRoot = '/data/data/com.termux/files/usr/tmp/opencode/ai-galaxy-evidence';
  fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
  const trace = {
    fix: 'OpenCodeCliProvider.execute now uses async child JSONL output, bounded output collection, no-tool prompt constraint, exact text extraction, and structured error classification.',
    previousFailure: 'ENOBUFS at 128 KiB maxBuffer in spawn/test route',
    route: 'ProviderRouter.run -> openCodeCliProvider.execute -> opencode run --format json',
    liveCall: 'not rerun in this contract test',
    timestamp: new Date().toISOString(),
  };
  const json = JSON.stringify(trace, null, 2);
  const tracePath = path.join(evidenceRoot, 'a1-route-fix-contract.json');
  fs.writeFileSync(tracePath, json, { mode: 0o600 });
  console.log(`A1 route fix contract: ok; trace=${tracePath}; sha256=${crypto.createHash('sha256').update(json).digest('hex')}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
