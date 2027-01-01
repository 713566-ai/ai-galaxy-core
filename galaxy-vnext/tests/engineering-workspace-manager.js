'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-eng-workspaces-'));
const source = path.join(root, 'source');
const workspaces = path.join(root, 'workspace-data');
fs.mkdirSync(path.join(source, 'src'), { recursive: true });
fs.writeFileSync(path.join(source, 'src', 'a.txt'), 'a-original');
fs.writeFileSync(path.join(source, 'src', 'b.txt'), 'b-original');

try {
  let manager = createWorkspaceManager(source, workspaces);
  const first = manager.create('task-a', ['src/a.txt'], 'worker-a');
  assert.equal(fs.readFileSync(path.join(first.workspacePath, 'src/a.txt'), 'utf8'), 'a-original');
  assert.throws(() => manager.create('task-collision', ['src/a.txt'], 'worker-c'), /scope conflict/);
  const second = manager.create('task-b', ['src/b.txt'], 'worker-b');
  fs.writeFileSync(path.join(first.workspacePath, 'src/a.txt'), 'a-changed');
  assert.deepEqual(manager.changes('task-a').map((item) => [item.path, item.kind]), [['src/a.txt', 'modified']]);
  assert.deepEqual(manager.conflicts('task-a', [{ path: 'src/a.txt' }, { path: 'src/b.txt' }]), ['src/a.txt']);
  fs.writeFileSync(path.join(first.workspacePath, 'outside.txt'), 'scope escape');
  assert.throws(() => manager.changes('task-a'), /outside allowed scope/);
  fs.unlinkSync(path.join(first.workspacePath, 'outside.txt'));
  fs.symlinkSync(path.join(source, 'src', 'b.txt'), path.join(first.workspacePath, 'src-link'));
  assert.throws(() => manager.changes('task-a'), /symlink rejected/);
  fs.unlinkSync(path.join(first.workspacePath, 'src-link'));
  assert.throws(() => createWorkspaceManager(source, workspaces), /active owner/);
  manager.close();

  manager = createWorkspaceManager(source, workspaces);
  assert.equal(manager.get('task-a').state, 'PAUSED');
  fs.writeFileSync(path.join(source, 'src', 'a.txt'), 'source-changed');
  assert.throws(() => manager.resume('task-a'), /base changed/);
  fs.writeFileSync(path.join(source, 'src', 'a.txt'), 'a-original');
  manager.resume('task-a');
  assert.equal(manager.get('task-a').state, 'ACTIVE');
  assert.equal(manager.get('task-b').state, 'PAUSED');
  assert.equal(fs.existsSync(path.join(second.workspacePath, 'src/b.txt')), true);
  manager.close();
  console.log('engineering workspace manager: ok');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
