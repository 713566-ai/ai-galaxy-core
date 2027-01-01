'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceManager } = require('../agents/engineering/workspaceManager');
const { createCodeVerificationRunner } = require('../agents/engineering/codeVerificationRunner');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-code-runner-test-'));
  const source = path.join(root, 'source');
  fs.mkdirSync(path.join(source, 'src'), { recursive: true });
  fs.writeFileSync(path.join(source, 'src', 'module.js'), 'module.exports = 1;\n');
  const manager = createWorkspaceManager(source, path.join(root, 'workspaces'));
  const created = manager.create('code-task', ['src'], 'focused-test');
  return { root, source, manager, workspace: created.workspacePath };
}

function close(f) {
  try { f.manager.close(); } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
}

function task(requiredTests = []) {
  return { taskId: 'code-task', allowedFileScope: ['src'], requiredTests };
}
function runner(f) {
  return createCodeVerificationRunner({ workspaceManager: f.manager, tempRoot: f.root });
}
function assertNoSandbox(f) {
  assert.equal(fs.readdirSync(f.root).some((name) => name.startsWith('galaxy-code-verify-')), false);
}

try {
  {
    const f = fixture();
    try {
      const sourceBefore = fs.readFileSync(path.join(f.source, 'src/module.js'));
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'module.exports = 2;\n');
      fs.writeFileSync(path.join(f.workspace, 'src/module.test.js'),
        "const test = require('node:test'); const assert = require('node:assert/strict'); test('module value', () => assert.equal(require('./module'), 2));\n");
      const before = f.manager.changes('code-task');
      const report = runner(f).run('code-task', task(), ['src/module.test.js']);
      assert.equal(report.passed, true, JSON.stringify(report));
      assert.match(report.changeDigest, /^[a-f0-9]{64}$/);
      assert.equal(report.commands.length, 3);
      assert.equal(report.commands.every((command) => command.exitCode === 0), true);
      const repeat = runner(f).run('code-task', task(), ['src/module.test.js']);
      assert.equal(repeat.changeDigest, report.changeDigest);
      assert.deepEqual(repeat.commands, report.commands);
      assert.deepEqual(f.manager.changes('code-task'), before);
      assert.deepEqual(fs.readFileSync(path.join(f.source, 'src/module.js')), sourceBefore);
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'outside.js'), 'module.exports = 1;\n');
      const report = runner(f).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.outside_scope');
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'const = ;\n');
      const report = runner(f).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.syntax_failed');
      assert.equal(report.commands[0].exitCode, 1);
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.symlinkSync(f.source, path.join(f.workspace, 'src/escape'));
      const report = runner(f).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.symlink');
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      const outsideTargets = [
        path.join(f.source, 'src/module.js'),
        path.join(f.workspace, 'src/module.js'),
        path.join(f.root, 'outside-write.txt'),
      ];
      const testFile = path.join(f.workspace, 'src/security.test.js');
      fs.writeFileSync(testFile,
        `const test=require('node:test'); const assert=require('node:assert/strict'); const fs=require('node:fs'); test('outside writes denied',()=>{ for (const p of ${JSON.stringify(outsideTargets)}) assert.throws(()=>fs.writeFileSync(p,'bad'), {code:'ERR_ACCESS_DENIED'}); }); test('subprocess denied',()=>{ const cp=require('node:child_process'); assert.throws(()=>cp.spawnSync(process.execPath,['-e','process.exit(0)']), {code:'ERR_ACCESS_DENIED'}); });\n`);
      const report = runner(f).run('code-task', task(), ['src/security.test.js']);
      assert.equal(report.passed, true, JSON.stringify(report));
      assert.equal(fs.readFileSync(path.join(f.source, 'src/module.js'), 'utf8'), 'module.exports = 1;\n');
      assert.equal(fs.readFileSync(path.join(f.workspace, 'src/module.js'), 'utf8'), 'module.exports = 1;\n');
      assert.equal(fs.existsSync(outsideTargets[2]), false);
      assert.equal(report.commands.at(-1).argv.includes('--max-old-space-size=64'), true);
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'module.exports = 2;\n');
      const realFs = fs;
      let swapped = false;
      const wrappedFs = new Proxy(realFs, {
        get(target, property) {
          if (property === 'openSync') return (filename, flags, ...rest) => {
            if (!swapped && typeof filename === 'string' &&
                filename.startsWith('/proc/self/fd/') && filename.endsWith('/module.js')) {
              swapped = true;
              const leaf = path.join(f.workspace, 'src/module.js');
              fs.renameSync(leaf, `${leaf}.original`);
              fs.symlinkSync(path.join(f.source, 'src/module.js'), leaf);
            }
            return fs.openSync(filename, flags, ...rest);
          };
          const value = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const report = createCodeVerificationRunner({
        workspaceManager: f.manager, fs: wrappedFs, tempRoot: f.root,
      }).run('code-task', task());
      assert.equal(swapped, true, JSON.stringify(report));
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.path_race');
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'module.exports = 2;\n');
      const wrapper = new Proxy(fs, {
        get(target, property) {
          if (property === 'rmSync') return () => { throw new Error('cleanup denied'); };
          const value = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const report = createCodeVerificationRunner({
        workspaceManager: f.manager, fs: wrapper, tempRoot: f.root,
      }).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.sandbox_cleanup_failed');
      assert.equal(fs.readdirSync(f.root).some((name) => name.startsWith('galaxy-code-verify-')), true);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'module.exports = 2;\n');
      const report = createCodeVerificationRunner({
        workspaceManager: f.manager,
        spawnSync() { throw new Error('simulated spawn failure'); },
        tempRoot: f.root,
      }).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.internal_error');
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      const testFile = path.join(f.workspace, 'src/mutate.test.js');
      fs.writeFileSync(testFile,
        "const test=require('node:test'); const fs=require('node:fs'); test('mutates sandbox input',()=>fs.writeFileSync(__dirname+'/module.js','tampered'));\n");
      const report = runner(f).run('code-task', task(), ['src/mutate.test.js']);
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.sandbox_changed_during_run');
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/hang.test.js'),
        "const test=require('node:test'); test('hang',()=>{while(true){};});\n");
      const report = createCodeVerificationRunner({
        workspaceManager: f.manager, tempRoot: f.root, timeoutMs: 2000,
      }).run('code-task', task(), ['src/hang.test.js']);
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.focused_tests_failed', JSON.stringify(report));
      assert.equal(report.commands.at(-1).error, 'ETIMEDOUT');
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/noisy.test.js'),
        "const test=require('node:test'); test('output bound',()=>process.stdout.write('x'.repeat(1024*1024)));\n");
      const report = runner(f).run('code-task', task(), ['src/noisy.test.js']);
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.focused_tests_failed');
      assert.equal(report.commands.at(-1).error, 'ENOBUFS');
      assertNoSandbox(f);
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'module.exports = 2;\n');
      const report = runner(f).run(
        'code-task', task(), ['../outside.test.js']);
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.invalid_focused_test');
    } finally { close(f); }
  }
  {
    const f = fixture();
    try {
      fs.writeFileSync(path.join(f.workspace, 'src/module.js'), 'x'.repeat(256 * 1024 + 1));
      const report = runner(f).run('code-task', task());
      assert.equal(report.passed, false);
      assert.equal(report.failureCode, 'code_verification.size_limit');
    } finally { close(f); }
  }
  console.log('engineering code verification runner: ok');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
