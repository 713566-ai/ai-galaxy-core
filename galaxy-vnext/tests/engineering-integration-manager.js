'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createIntegrationManager, changeDigest, REQUIRED_GATES } = require('../agents/engineering/integrationManager');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-integration-'));
const source = path.join(root, 'source');
fs.mkdirSync(path.join(source, 'src'), { recursive: true });
fs.writeFileSync(path.join(source, 'src', 'one.txt'), 'original-one');
fs.writeFileSync(path.join(source, 'src', 'two.txt'), 'original-two');
fs.writeFileSync(path.join(source, 'src', 'three.txt'), 'original-three');
const workspaceManager = createWorkspaceManager(source, path.join(root, 'workspaces'));
const first = workspaceManager.create('integrate-task', ['src/one.txt'], 'worker-a');
const second = workspaceManager.create('rollback-task', ['src/two.txt', 'src/three.txt'], 'worker-b');
const verification = {
  verified: true,
  gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])),
};

try {
  const backupAlias = path.join(root, 'backup-alias');
  fs.symlinkSync(source, backupAlias, 'dir');
  assert.throws(() => createIntegrationManager(source, backupAlias, { workspaceManager }), /outside sourceRoot/);

  fs.writeFileSync(path.join(first.workspacePath, 'src/one.txt'), 'integrated-one');
  const firstChanges = workspaceManager.changes('integrate-task');
  const manager = createIntegrationManager(source, path.join(root, 'backups'), { workspaceManager });
  assert.throws(() => manager.integrate({
    taskId: 'integrate-task', workerId: 'worker-a', allowedFileScope: ['src/one.txt'],
    verification: { verified: false, gates: {} },
    review: { decision: 'accept', reviewerId: 'reviewer-b', artifactDigest: changeDigest(firstChanges) },
  }), /all verification gates/);
  assert.throws(() => manager.integrate({
    taskId: 'integrate-task', workerId: 'worker-a', allowedFileScope: ['src/one.txt'],
    verification, review: { decision: 'accept', reviewerId: 'worker-a', artifactDigest: changeDigest(firstChanges) },
  }), /independent reviewer/);
  const applied = manager.integrate({
    taskId: 'integrate-task', workerId: 'worker-a', allowedFileScope: ['src/one.txt'],
    verification, review: { decision: 'accept', reviewerId: 'reviewer-b', artifactDigest: changeDigest(firstChanges) },
  });
  assert.equal(applied.state, 'APPLIED');
  assert.equal(fs.readFileSync(path.join(source, 'src/one.txt'), 'utf8'), 'integrated-one');
  assert.equal(manager.rollback('integrate-task').state, 'ROLLED_BACK');
  assert.equal(fs.readFileSync(path.join(source, 'src/one.txt'), 'utf8'), 'original-one');

  fs.writeFileSync(path.join(second.workspacePath, 'src/two.txt'), 'first-write-must-be-undone');
  fs.writeFileSync(path.join(second.workspacePath, 'src/three.txt'), 'second-write-must-not-survive');
  const secondChanges = workspaceManager.changes('rollback-task');
  const failureManager = createIntegrationManager(source, path.join(root, 'failure-backups'), {
    workspaceManager,
    beforeApply(_change, index) { if (index === 1) throw new Error('injected integration failure'); },
  });
  assert.throws(() => failureManager.integrate({
    taskId: 'rollback-task', workerId: 'worker-b', allowedFileScope: ['src/two.txt', 'src/three.txt'],
    verification, review: { decision: 'accept', reviewerId: 'reviewer-c', artifactDigest: changeDigest(secondChanges) },
  }), /injected integration failure/);
  assert.equal(fs.readFileSync(path.join(source, 'src/two.txt'), 'utf8'), 'original-two');
  assert.equal(fs.readFileSync(path.join(source, 'src/three.txt'), 'utf8'), 'original-three');
  assert.equal(failureManager.get('rollback-task').state, 'ROLLED_BACK');
  failureManager.close();
  manager.close();

  const crashSource = path.join(root, 'crash-source');
  fs.mkdirSync(path.join(crashSource, 'src'), { recursive: true });
  fs.writeFileSync(path.join(crashSource, 'src', 'a.txt'), 'crash-original-a');
  fs.writeFileSync(path.join(crashSource, 'src', 'b.txt'), 'crash-original-b');
  const workspaceModule = path.resolve(__dirname, '../agents/engineering/workspaceManager');
  const integrationModule = path.resolve(__dirname, '../agents/engineering/integrationManager');
  const childProgram = `
    const fs = require('node:fs');
    const path = require('node:path');
    const { createWorkspaceManager } = require(${JSON.stringify(workspaceModule)});
    const { createIntegrationManager, changeDigest, REQUIRED_GATES } = require(${JSON.stringify(integrationModule)});
    const root = ${JSON.stringify(root)};
    const source = path.join(root, 'crash-source');
    const wm = createWorkspaceManager(source, path.join(root, 'crash-workspaces'));
    const workspace = wm.create('crash-task', ['src'], 'crash-worker');
    fs.writeFileSync(path.join(workspace.workspacePath, 'src/a.txt'), 'crash-after-a');
    fs.writeFileSync(path.join(workspace.workspacePath, 'src/b.txt'), 'crash-after-b');
    const changes = wm.changes('crash-task');
    const verification = { verified: true, gates: Object.fromEntries(REQUIRED_GATES.map((gate) => [gate, 'passed'])) };
    const im = createIntegrationManager(source, path.join(root, 'crash-backups'), {
      workspaceManager: wm,
      beforeApply(_item, index) { if (index === 1) process.exit(77); },
    });
    im.integrate({
      taskId: 'crash-task', workerId: 'crash-worker', allowedFileScope: ['src'],
      verification,
      review: { reviewerId: 'independent-reviewer', decision: 'accept', artifactDigest: changeDigest(changes) },
    });
    process.exit(78);
  `;
  const crashed = spawnSync(process.execPath, ['-e', childProgram], { encoding: 'utf8', timeout: 15000 });
  assert.equal(crashed.status, 77, crashed.stderr);
  assert.equal(fs.readFileSync(path.join(crashSource, 'src/a.txt'), 'utf8'), 'crash-after-a');
  const crashWorkspaces = createWorkspaceManager(crashSource, path.join(root, 'crash-workspaces'));
  const recoveredIntegration = createIntegrationManager(
    crashSource, path.join(root, 'crash-backups'), { workspaceManager: crashWorkspaces },
  );
  assert.equal(recoveredIntegration.get('crash-task').state, 'ROLLED_BACK');
  assert.equal(fs.readFileSync(path.join(crashSource, 'src/a.txt'), 'utf8'), 'crash-original-a');
  assert.equal(fs.readFileSync(path.join(crashSource, 'src/b.txt'), 'utf8'), 'crash-original-b');
  recoveredIntegration.close();
  crashWorkspaces.close();
  console.log('engineering integration manager: ok (actual restoration verified)');
} finally {
  workspaceManager.close();
  fs.rmSync(root, { recursive: true, force: true });
}
