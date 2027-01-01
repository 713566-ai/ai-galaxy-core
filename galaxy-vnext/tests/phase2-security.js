'use strict';

const { assert, mkTmp, rmrf, test } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { startServer, createServer, authorizeCommandRequest } = require('../api/server');

async function fetchJson(url, path, options = {}) {
  const res = await fetch(url + path, options);
  return { status: res.status, body: await res.json() };
}
function postCmd(url, body, headers = {}) {
  return fetchJson(url, '/api/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function securityTests() {
  const results = [];

  results.push(await test('API security: startServer refuses write mode without GALAXY_API_TOKEN', async () => {
    const dir = mkTmp();
    try {
      let threw = null;
      try {
        await startServer({ dataDir: dir, host: '127.0.0.1', port: 0, apiToken: '', readOnly: false });
      } catch (e) { threw = e; }
      assert.ok(threw, 'expected startup failure');
      assert.equal(threw.code, 'auth.token_required');
    } finally { rmrf(dir); }
  }));

  results.push(await test('API security: read-only mode without token allows GET, denies POST', async () => {
    const dir = mkTmp();
    let server;
    try {
      const s = await startServer({ dataDir: dir, host: '127.0.0.1', port: 0, apiToken: '', readOnly: true });
      server = s.server;
      let r = await fetchJson(s.url, '/api/health');
      assert.equal(r.status, 200);
      assert.equal(r.body.writeEnabled, false);
      r = await fetchJson(s.url, '/api/state');
      assert.equal(r.status, 200);
      r = await postCmd(s.url, { commandId: 'cmd_readonly_1', type: 'sim.noop', payload: {} }, { 'x-galaxy-token': 'anything' });
      assert.equal(r.status, 403);
      assert.equal(r.body.error.code, 'auth.write_disabled');
    } finally {
      if (server) await new Promise(res => server.close(res));
      rmrf(dir);
    }
  }));

  results.push(await test('API security: missing and wrong token rejected without state change', async () => {
    const dir = mkTmp();
    let server;
    try {
      const s = await startServer({ dataDir: dir, host: '127.0.0.1', port: 0, apiToken: 'correct-horse', readOnly: false });
      server = s.server;
      const cmd = { commandId: 'cmd_auth_1', type: 'civilization.create', payload: { civilizationId: 'civA', name: 'Civ A' } };
      let r = await postCmd(s.url, cmd);
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'auth.unauthorized');
      r = await postCmd(s.url, cmd, { 'x-galaxy-token': 'wrong-token' });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'auth.unauthorized');
      assert.deepEqual(s.kernel.getState().civilizations, {});
      r = await postCmd(s.url, cmd, { 'x-galaxy-token': 'correct-horse' });
      assert.equal(r.status, 200);
      assert.equal(r.body.applied.status, 'applied');
    } finally {
      if (server) await new Promise(res => server.close(res));
      rmrf(dir);
    }
  }));

  results.push(await test('API security: client role/source/scopes/class headers cannot escalate privileges', async () => {
    const dir = mkTmp();
    let server;
    try {
      const s = await startServer({
        dataDir: dir, host: '127.0.0.1', port: 0,
        apiToken: 'op-token', adminToken: 'admin-token', systemToken: 'system-token',
        readOnly: false,
      });
      server = s.server;
      const escalate = {
        'x-galaxy-token': 'op-token',
        'x-galaxy-role': 'system',
        'x-galaxy-source': 'system',
        'x-galaxy-source-id': 'evil',
        'x-galaxy-scopes': 'system:tick',
      };
      let r = await postCmd(s.url, { commandId: 'cmd_esc_tick', type: 'system.advance_tick', expectedTick: 0, payload: {} }, escalate);
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'auth.forbidden');
      r = await postCmd(s.url, { commandId: 'cmd_esc_admin', type: 'world.create', payload: {} }, escalate);
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'auth.forbidden');
      // Client-supplied class/priorityClass in envelope must be ignored by server-side normalization.
      const principal = authorizeCommandRequest({ headers: { 'x-galaxy-token': 'op-token', 'x-galaxy-role': 'system' } }, {
        apiToken: 'op-token', adminToken: 'admin-token', systemToken: 'system-token', readOnly: false,
      });
      assert.equal(principal.role, 'operator');
      assert.equal(principal.sourceKind, 'api');
      assert.deepEqual(principal.scopes, []);
      const kDir = mkTmp();
      const k = new SimulationKernel({ dataDir: kDir }).init();
      const enq = k.proposeCommand({
        commandId: 'cmd_ignore_class', type: 'sim.noop', payload: {},
        class: 'critical', priorityClass: 'system', actor: { role: 'system' },
      }, principal);
      assert.equal(enq.status, 'queued');
      const item = k.getStorageMeta().commandQueue[0];
      assert.equal(item.priorityClass, 'operator');
      assert.equal(item.class, 'normal');
      assert.equal(item.actor.role, 'operator');
      k.close();
      rmrf(kDir);
    } finally {
      if (server) await new Promise(res => server.close(res));
      rmrf(dir);
    }
  }));

  results.push(await test('API security: role-scoped tokens enforce system:tick and admin boundaries, secrets not logged', async () => {
    const dir = mkTmp();
    let server;
    const logs = [];
    const origLog = console.log, origErr = console.error;
    console.log = (...a) => logs.push(a.join(' '));
    console.error = (...a) => logs.push(a.join(' '));
    try {
      const s = await startServer({
        dataDir: dir, host: '127.0.0.1', port: 0,
        apiToken: 'op-token-2', adminToken: 'admin-token-2', systemToken: 'system-token-2',
        readOnly: false,
      });
      server = s.server;
      let r = await postCmd(s.url, { commandId: 'cmd_sec_adm_tick', type: 'system.advance_tick', expectedTick: 0, payload: {} }, { 'x-galaxy-token': 'admin-token-2' });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'auth.forbidden');
      r = await postCmd(s.url, { commandId: 'cmd_sec_op_noop', type: 'sim.noop', payload: {} }, { 'x-galaxy-token': 'op-token-2' });
      assert.equal(r.status, 200);
      r = await postCmd(s.url, { commandId: 'cmd_sec_tick', type: 'system.advance_tick', expectedTick: 0, payload: {} }, { 'x-galaxy-token': 'system-token-2' });
      assert.equal(r.status, 200);
      assert.equal(r.body.applied.status, 'applied');
      assert.equal(s.kernel.getState().meta.tick, 1);
      // admin token allowed for normal operator-level commands
      r = await postCmd(s.url, { commandId: 'cmd_sec_adm_civ', type: 'civilization.create', payload: { civilizationId: 'civA', name: 'Civ A' } }, { 'x-galaxy-token': 'admin-token-2' });
      assert.equal(r.status, 200);
      assert.equal(r.body.applied.status, 'applied');
    } finally {
      console.log = origLog; console.error = origErr;
      if (server) await new Promise(res => server.close(res));
      rmrf(dir);
    }
    for (const line of logs) {
      assert.ok(!line.includes('system-token-2') && !line.includes('op-token-2') && !line.includes('admin-token-2'), 'token leaked in log');
    }
  }));

  results.push(await test('API security: kernel itself never grants implicit operator role', async () => {
    const dir = mkTmp();
    const k = new SimulationKernel({ dataDir: dir }).init();
    try {
      let err = null;
      try { k.proposeCommand({ commandId: 'cmd_implicit_1', type: 'sim.noop', payload: {} }); } catch (e) { err = e; }
      assert.ok(err);
      assert.equal(err.code, 'auth.unauthorized');
      let err2 = null;
      try { k.submitCommand({ commandId: 'cmd_implicit_2', type: 'sim.noop', payload: {} }, {}); } catch (e) { err2 = e; }
      assert.ok(err2);
      assert.equal(err2.code, 'auth.unauthorized');
      assert.equal(k.getStorageMeta().commandQueue.length, 0);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('API security: createServer without token defaults to read-only (no auto operator)', async () => {
    const dir = mkTmp();
    const kernel = new SimulationKernel({ dataDir: dir }).init();
    const srv = createServer(kernel, { apiToken: '', readOnly: false });
    await new Promise(res => srv.listen(0, '127.0.0.1', res));
    try {
      const url = `http://127.0.0.1:${srv.address().port}`;
      let r = await fetchJson(url, '/api/health');
      assert.equal(r.body.writeEnabled, false);
      r = await postCmd(url, { commandId: 'cmd_no_auto_op', type: 'sim.noop', payload: {} });
      assert.equal(r.status, 403);
      assert.equal(r.body.error.code, 'auth.write_disabled');
    } finally {
      await new Promise(res => srv.close(res));
      kernel.close();
      rmrf(dir);
    }
  }));

  return results;
}

module.exports = { securityTests };
