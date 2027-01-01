'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOpenCodeAccountManager } = require('../agents/engineering/openCodeAccountManager');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-opencode-accounts-'));
  let manager;
  try {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'accounts.json'), JSON.stringify({ version: 1, accounts: [] }));
    manager = createOpenCodeAccountManager({
      root,
      executable: process.env.OPENCODE_EXECUTABLE || 'opencode',
      portBase: Number(process.env.GALAXY_TEST_OPENCODE_PORT || 48120),
    });
    const providers = manager.discoverProviders();
    assert.equal(providers.some((provider) => provider.providerId === 'opencode'), true,
      'OpenCode’s isolated CLI catalog is available without inference');
    const created = await manager.createProfile({ providerId: 'openai' });
    assert.match(created.accountRef, /^acctref_[a-f0-9]{32}$/);
    assert.match(created.serviceProfileId, /^ocp_[a-f0-9]{24}$/);
    assert.equal(created.serviceStatus, 'available');
    assert.equal(created.authStatus, 'pending');
    assert.equal(created.quotaStatus, null);
    assert.equal(created.inferenceStatus, 'unverified');
    const dbPath = path.join(root, created.serviceProfileId, 'opencode.db');
    assert.equal(fs.statSync(dbPath).isFile(), true, 'OpenCode initialized this profile’s independent database');
    const profileCache = path.join(root, created.serviceProfileId, 'cache');
    assert.equal(fs.statSync(profileCache).isDirectory(), true,
      'profile cache has an explicit profile-owned XDG_CACHE_HOME');
    assert.equal(fs.statSync(profileCache).mode & 0o777, 0o700,
      'profile cache permissions are owner-only');
    assert.equal(manager.binding(created.accountRef, 'gpt-6-luna'), null);
    assert.equal(manager.recordExecution({
      providerId: 'openai', modelId: 'gpt-6-luna',
      accountRef: created.accountRef, serviceProfileId: created.serviceProfileId,
    }, 'succeeded'), false, 'inference evidence cannot be recorded for an unauthenticated profile');
    assert.equal(manager.serviceForBinding({
      providerId: 'openai', modelId: 'gpt-6-luna',
      accountRef: created.accountRef, serviceProfileId: created.serviceProfileId,
    }), null, 'unauthenticated profile cannot produce an execution binding');
    assert.equal(JSON.stringify(manager.list()).includes('token'), false);

    const auth = manager.startAuthentication(created.accountRef);
    assert.deepEqual(auth, {
      started: false, reason: 'interactive_terminal_required', accountRef: created.accountRef,
    });
    await manager.close();
    manager = null;

    manager = createOpenCodeAccountManager({
      root,
      executable: process.env.OPENCODE_EXECUTABLE || 'opencode',
      portBase: Number(process.env.GALAXY_TEST_OPENCODE_PORT || 48120),
    });
    const recovered = await manager.startAll();
    assert.deepEqual(recovered, [{ accountRef: created.accountRef, serviceStatus: 'available' }]);
    assert.equal(manager.get(created.accountRef).serviceProfileId, created.serviceProfileId);
    assert.equal(fs.statSync(dbPath).isFile(), true);
    await manager.close();
    manager = null;

    const unavailableManager = createOpenCodeAccountManager({
      root: path.join(root, 'unavailable'),
      executable: path.join(root, 'does-not-exist'),
      portBase: Number(process.env.GALAXY_TEST_OPENCODE_PORT || 48120) + 1,
      lifecycleOptions: { startupTimeoutMs: 1000 },
    });
    try {
      const unavailable = await unavailableManager.createProfile({ providerId: 'openai' });
      assert.equal(unavailable.serviceStatus, 'unavailable');
      assert.equal(unavailable.availableModels.length, 0);
      assert.equal(unavailableManager.serviceForBinding({
        providerId: 'openai', modelId: 'gpt-6-luna',
        accountRef: unavailable.accountRef,
        serviceProfileId: unavailable.serviceProfileId,
      }), null);
    } finally {
      await unavailableManager.close();
    }
    console.log('OpenCode account manager: isolated real service/DB and restart recovery ok; OAuth handoff awaits interactive terminal');
  } finally {
    if (manager) await manager.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
