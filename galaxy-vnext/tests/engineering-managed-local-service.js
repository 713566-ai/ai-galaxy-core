'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createManagedLocalService } = require('../agents/engineering/managedLocalService');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-managed-service-'));
  try {
    let spawns = 0;
    let healthy = true;
    const foreign = createManagedLocalService({
      id: 'ollama', executable: 'ollama', args: ['serve'],
      healthUrl: 'http://127.0.0.1:11434/api/tags',
      statePath: path.join(root, 'foreign.json'),
      fetch: async () => ({ ok: healthy }),
      spawn() { spawns += 1; throw new Error('healthy foreign process must not be spawned over'); },
    });
    assert.equal((await foreign.ensureAvailable()).health, 'available');
    assert.equal(foreign.status().owned, false);
    assert.equal(spawns, 0);
    await foreign.close();

    healthy = false;
    let nextPid = 50000;
    const alive = new Set();
    const killed = [];
    const managed = createManagedLocalService({
      id: 'ollama', executable: 'ollama', args: ['serve'],
      healthUrl: 'http://127.0.0.1:11434/api/tags',
      statePath: path.join(root, 'managed.json'),
      healthTimeoutMs: 100, startupTimeoutMs: 1000, restartBaseMs: 10,
      fetch: async () => ({ ok: healthy }),
      processIdentity: (pid) => `fake-start:${pid}`,
      kill(pid, signal) {
        if (signal === 0) {
          if (pid === process.pid) return;
          if (!alive.has(pid)) throw Object.assign(new Error('not running'), { code: 'ESRCH' });
          return;
        }
        killed.push([pid, signal]);
        alive.delete(pid);
      },
      spawn(command, args, options) {
        assert.equal(command, 'ollama');
        assert.deepEqual(args, ['serve']);
        assert.equal(options.shell, false);
        spawns += 1;
        const proc = new EventEmitter();
        proc.pid = nextPid++;
        proc.exitCode = null;
        alive.add(proc.pid);
        healthy = true;
        return proc;
      },
    });
    const first = await managed.ensureAvailable();
    assert.equal(first.health, 'available');
    assert.equal(first.owned, true);
    assert.equal(spawns, 1);
    assert.ok(fs.existsSync(`${path.join(root, 'managed.json')}.lock`));
    const duplicate = createManagedLocalService({
      id: 'ollama', executable: 'ollama', args: ['serve'],
      healthUrl: 'http://127.0.0.1:11434/api/tags',
      statePath: path.join(root, 'managed.json'),
      fetch: async () => ({ ok: healthy }),
      processIdentity: (pid) => `fake-start:${pid}`,
      kill(pid, signal) {
        if (signal === 0) {
          if (pid === process.pid || alive.has(pid)) return;
          throw Object.assign(new Error('not running'), { code: 'ESRCH' });
        }
        killed.push([pid, signal]);
        alive.delete(pid);
      },
      spawn() { spawns += 1; throw new Error('duplicate launch'); },
    });
    assert.equal((await duplicate.ensureAvailable()).health, 'available');
    assert.equal(spawns, 1, 'a second Galaxy manager does not launch a duplicate');
    await duplicate.close();

    healthy = false;
    const recovered = await managed.ensureAvailable();
    assert.equal(recovered.health, 'available');
    assert.equal(recovered.recovered, true);
    assert.equal(spawns, 2, 'an unhealthy owned process is restarted once');
    assert.ok(killed.some(([, signal]) => signal === 'SIGTERM'));

    await managed.close();
    assert.equal(managed.status().health, 'stopped');
    assert.equal(fs.existsSync(`${path.join(root, 'managed.json')}.lock`), false);

    const recoveredPath = path.join(root, 'recovered.json');
    const orphanPid = 51000;
    alive.add(orphanPid);
    fs.writeFileSync(`${recoveredPath}.lock`, JSON.stringify({
      version: 1, id: 'ollama', pid: orphanPid, identity: `fake-start:${orphanPid}`,
      guardianPid: 52000, guardianIdentity: 'dead-galaxy-instance', token: 'prior-owner-token',
    }), { mode: 0o600 });
    healthy = false;
    const recoveredOwner = createManagedLocalService({
      id: 'ollama', executable: 'ollama', args: ['serve'],
      healthUrl: 'http://127.0.0.1:11434/api/tags',
      statePath: recoveredPath,
      healthTimeoutMs: 100, startupTimeoutMs: 1000, restartBaseMs: 10,
      fetch: async () => ({ ok: healthy }),
      processIdentity: (pid) => `fake-start:${pid}`,
      kill(pid, signal) {
        if (signal === 0) {
          if (pid === process.pid || alive.has(pid)) return;
          throw Object.assign(new Error('not running'), { code: 'ESRCH' });
        }
        killed.push([pid, signal]);
        alive.delete(pid);
      },
      spawn(_command, _args, spawnOptions) {
        assert.equal(spawnOptions.shell, false);
        spawns += 1;
        const proc = new EventEmitter();
        proc.pid = nextPid++;
        proc.exitCode = null;
        alive.add(proc.pid);
        healthy = true;
        return proc;
      },
    });
    const recoveredPriorOwner = await recoveredOwner.ensureAvailable();
    assert.equal(recoveredPriorOwner.health, 'available');
    assert.equal(recoveredPriorOwner.owned, true);
    assert.ok(killed.some(([pid]) => pid === orphanPid),
      'a dead Galaxy guardian allows safe recovery of its identity-bound service process');
    await recoveredOwner.close();

    const validOpenApi = {
      openapi: '3.1.0',
      info: { title: 'opencode HttpApi', version: '0.0.1' },
      paths: {
        '/api/session': { get: { responses: { '200': { description: 'Sessions' } } } },
        '/api/session/{sessionID}': { get: { responses: { '200': { description: 'Session' } } } },
        '/api/session/{sessionID}/message': { get: { responses: { '200': { description: 'Messages' } } } },
      },
    };
    let observedHealthHeaders = null;
    const openCodeHealth = createManagedLocalService({
      id: 'opencode', executable: 'opencode', args: ['serve'],
      healthUrl: 'http://127.0.0.1:4096/openapi.json',
      statePath: path.join(root, 'opencode-health.json'),
      healthHeaders: { authorization: 'Bearer test-only' },
      fetch: async (_url, options) => {
        observedHealthHeaders = options.headers;
        return { ok: true, json: async () => validOpenApi };
      },
      processIdentity: () => null,
      spawn() { throw new Error('healthy OpenCode fixture must not spawn a process'); },
    });
    assert.equal((await openCodeHealth.ensureAvailable()).health, 'available',
      'OpenCode v2 API schema is a valid authenticated service health response');
    assert.deepEqual(observedHealthHeaders, { authorization: 'Bearer test-only' },
      'the health probe forwards configured authentication headers');
    assert.equal(openCodeHealth.status().owned, false);
    await openCodeHealth.close();

    for (const [label, mutate] of [
      ['unrelated title', (schema) => { schema.info.title = 'unrelated API'; }],
      ['malformed version', (schema) => { schema.info.version = 'not-a-version'; }],

      ['missing session GET', (schema) => { delete schema.paths['/api/session'].get; }],
      ['missing message route', (schema) => { delete schema.paths['/api/session/{sessionID}/message']; }],
      ['missing response documentation', (schema) => { schema.paths['/api/session'].get.responses = {}; }],
      ['missing successful response', (schema) => {
        schema.paths['/api/session/{sessionID}'].get.responses = { '400': { description: 'Bad request' } };
      }],
      ['unrelated /api route only', (schema) => {
        schema.paths = { '/api/health': { get: {} } };
      }],
      ['non-OpenAPI payload', (schema) => { schema.openapi = '2.0'; }],
    ]) {
      const schema = structuredClone(validOpenApi);
      mutate(schema);
      const invalidHealth = createManagedLocalService({
        id: 'opencode', executable: 'opencode', args: ['serve'],
        healthUrl: 'http://127.0.0.1:4096/openapi.json',
        statePath: path.join(root, `opencode-invalid-${label.replaceAll(' ', '-')}.json`),
        fetch: async () => ({ ok: true, json: async () => schema }),
        processIdentity: () => null,
        spawn() { throw new Error(`invalid ${label} fixture must not spawn`); },
      });
      assert.equal((await invalidHealth.ensureAvailable()).health, 'unavailable',
        `an OpenAPI document with ${label} is not an OpenCode v2 health response`);
      await invalidHealth.close();
    }

    const htmlFallback = createManagedLocalService({
      id: 'opencode', executable: 'opencode', args: ['serve'],
      healthUrl: 'http://127.0.0.1:4096/openapi.json',
      statePath: path.join(root, 'opencode-html.json'),
      fetch: async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token <'); } }),
      processIdentity: () => null,
      spawn() { throw new Error('HTML fallback must not spawn'); },
    });
    assert.equal((await htmlFallback.ensureAvailable()).health, 'unavailable',
      'HTTP-success HTML fallback is not a healthy OpenCode API');
    await htmlFallback.close();

    const missingJson = createManagedLocalService({
      id: 'opencode', executable: 'opencode', args: ['serve'],
      healthUrl: 'http://127.0.0.1:4096/openapi.json',
      statePath: path.join(root, 'opencode-missing-json.json'),
      fetch: async () => ({ ok: true }),
      processIdentity: () => null,
      spawn() { throw new Error('malformed response must not spawn'); },
    });
    assert.equal((await missingJson.ensureAvailable()).health, 'unavailable',
      'HTTP-success response without a JSON parser is not a healthy OpenCode API');
    await missingJson.close();

    console.log('engineering managed local service: ok (foreign observation, owned startup, health restart, shutdown, OpenCode schema validation)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
