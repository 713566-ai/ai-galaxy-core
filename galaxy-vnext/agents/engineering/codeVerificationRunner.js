'use strict';

// Experimental, opt-in code verifier. This module is intentionally not wired
// into the runtime verification pipeline or the approved-suite registry.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const MAX_CHANGES = 32;
const MAX_WORKSPACE_FILES = 256;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_HEAP_MB = 64;
const MAX_STACK_KB = 1024;
const PROC_FD = '/proc/self/fd';

function sha(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 &&
    !path.isAbsolute(value) && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..');
}

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function canonicalChanges(changes) {
  return changes.map(({ path: filePath, beforeDigest, afterDigest, kind }) => ({
    path: filePath, beforeDigest, afterDigest, kind,
  })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

function createCodeVerificationRunner(options = {}) {
  const workspaceManager = options.workspaceManager;
  const fsApi = options.fs || fs;
  const spawn = options.spawnSync || spawnSync;
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  const tempRoot = options.tempRoot || os.tmpdir();
  if (!workspaceManager || typeof workspaceManager.get !== 'function' ||
      typeof workspaceManager.changes !== 'function' ||
      typeof workspaceManager.workspacePath !== 'function') {
    throw new TypeError('workspaceManager is required');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
    throw new TypeError('timeoutMs is invalid');
  }

  function fail(code, digest = null, checks = []) {
    return Object.freeze({
      version: 1, runner: 'isolated-js-code-v1', passed: false,
      failureCode: code, changeDigest: digest, checks,
    });
  }

  function run(taskId, task, requestedTests = []) {
    let temp = null;
    let initialSnapshot;
    let digest = null;
    const checks = [];
    const commands = [];
    try {
      if (!task || task.taskId !== taskId || !Array.isArray(task.allowedFileScope) ||
          !Array.isArray(requestedTests) || requestedTests.length > MAX_CHANGES) {
        return fail('code_verification.invalid_contract');
      }
      const workspace = workspaceManager.get(taskId);
      if (!workspace || workspace.state !== 'ACTIVE' ||
          JSON.stringify(workspace.scopes.slice().sort()) !== JSON.stringify(task.allowedFileScope.slice().sort())) {
        return fail('code_verification.workspace_or_scope_mismatch');
      }
      const workspacePath = fsApi.realpathSync(workspaceManager.workspacePath(taskId));
      const rootStat = fsApi.lstatSync(workspacePath);
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return fail('code_verification.invalid_workspace');
      if (!fsApi.constants.O_NOFOLLOW || !fsApi.constants.O_DIRECTORY ||
          !fsApi.existsSync(PROC_FD)) return fail('code_verification.isolation_unavailable');

      let changes;
      try { changes = workspaceManager.changes(taskId); }
      catch (error) {
        const message = String(error && error.message || '');
        if (error && error.code === 'code_verification.file_count_limit') return fail(error.code);
        if (/outside allowed scope/.test(message)) return fail('code_verification.outside_scope');
        if (/symlink/.test(message)) return fail('code_verification.symlink');
        if (/limit/.test(message)) return fail('code_verification.size_limit');
        return fail('code_verification.workspace_scan_failed');
      }
      if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) {
        return fail('code_verification.change_count');
      }
      const normalized = canonicalChanges(changes);
      digest = sha(Buffer.from(JSON.stringify(normalized)));
      const scopeAllows = (p) => task.allowedFileScope.some((scope) =>
        p === scope || p.startsWith(`${scope}/`));
      const changeByPath = new Map();
      let total = 0;

      // Walk without following links; rejects all out-of-scope files, links,
      // special files, and oversized content before any child process starts.
      const observed = [];
      function walk(fd, relative = '') {
        for (const name of fsApi.readdirSync(`${PROC_FD}/${fd}`).sort()) {
          const rel = relative ? `${relative}/${name}` : name;
          const full = `${PROC_FD}/${fd}/${name}`;
          const stat = fsApi.lstatSync(full);
          if (stat.isSymbolicLink()) throw Object.assign(new Error('symlink'), { code: 'code_verification.symlink' });
          if (stat.isDirectory()) {
            const childFd = fsApi.openSync(full, fsApi.constants.O_RDONLY |
              fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
            try {
              const opened = fsApi.fstatSync(childFd);
              if (opened.dev !== stat.dev || opened.ino !== stat.ino) {
                throw Object.assign(new Error('directory changed'), { code: 'code_verification.path_race' });
              }
              walk(childFd, rel);
            } finally { fsApi.closeSync(childFd); }
            continue;
          }
          if (!stat.isFile()) throw Object.assign(new Error('special file'), { code: 'code_verification.non_regular_file' });
          if (!safeRelative(rel) || !scopeAllows(rel)) throw Object.assign(new Error('outside scope'), { code: 'code_verification.outside_scope' });
          if (stat.size > MAX_FILE_BYTES || total + stat.size > MAX_TOTAL_BYTES) {
            throw Object.assign(new Error('size limit'), { code: 'code_verification.size_limit' });
          }
          let fileFd;
          try {
            fileFd = fsApi.openSync(full, fsApi.constants.O_RDONLY |
              fsApi.constants.O_NOFOLLOW | fsApi.constants.O_NONBLOCK);
          } catch (error) {
            if (error && error.code === 'ELOOP') {
              throw Object.assign(new Error('path changed to symlink'), { code: 'code_verification.path_race' });
            }
            throw error;
          }
          let bytes;
          try {
            const opened = fsApi.fstatSync(fileFd);
            if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) {
              throw Object.assign(new Error('file changed'), { code: 'code_verification.path_race' });
            }
            const chunks = [];
            let readBytes = 0;
            while (readBytes <= MAX_FILE_BYTES) {
              const chunk = Buffer.allocUnsafe(Math.min(32768, MAX_FILE_BYTES + 1 - readBytes));
              const count = fsApi.readSync(fileFd, chunk, 0, chunk.length, null);
              if (count === 0) break;
              chunks.push(chunk.subarray(0, count));
              readBytes += count;
            }
            if (readBytes > MAX_FILE_BYTES) {
              throw Object.assign(new Error('file grew past size limit'), { code: 'code_verification.size_limit' });
            }
            bytes = Buffer.concat(chunks, readBytes);
            const after = fsApi.fstatSync(fileFd);
            if (after.dev !== opened.dev || after.ino !== opened.ino || bytes.length !== after.size) {
              throw Object.assign(new Error('file changed while reading'), { code: 'code_verification.path_race' });
            }
          } finally { fsApi.closeSync(fileFd); }
          if (total + bytes.length > MAX_TOTAL_BYTES) {
            throw Object.assign(new Error('workspace grew past total size limit'), { code: 'code_verification.size_limit' });
          }
          total += bytes.length;
          observed.push({ path: rel, digest: sha(bytes), bytes });
          if (observed.length > MAX_WORKSPACE_FILES) {
            throw Object.assign(new Error('file count limit'), { code: 'code_verification.file_count_limit' });
          }
        }
      }
      const workspaceFd = fsApi.openSync(workspacePath, fsApi.constants.O_RDONLY |
        fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
      try {
        const openedRoot = fsApi.fstatSync(workspaceFd);
        if (openedRoot.dev !== rootStat.dev || openedRoot.ino !== rootStat.ino) {
          return fail('code_verification.path_race');
        }
        walk(workspaceFd);
      } finally { fsApi.closeSync(workspaceFd); }
      initialSnapshot = observed.map(({ path: p, digest: d }) => `${p}\0${d}`).sort().join('\n');

      for (const change of normalized) {
        if (!safeRelative(change.path) || !scopeAllows(change.path)) return fail('code_verification.outside_scope', digest);
        if (!['added', 'modified', 'deleted'].includes(change.kind) || changeByPath.has(change.path)) {
          return fail('code_verification.invalid_change', digest);
        }
        changeByPath.set(change.path, change);
        const found = observed.find((item) => item.path === change.path);
        if (change.kind === 'deleted') {
          if (found || change.afterDigest !== null || workspace.baseDigests[change.path] !== change.beforeDigest) {
            return fail('code_verification.change_mismatch', digest);
          }
        } else if (!found || found.digest !== change.afterDigest ||
            (change.kind === 'added' && (change.beforeDigest !== null || workspace.baseDigests[change.path] !== undefined)) ||
            (change.kind === 'modified' && workspace.baseDigests[change.path] !== change.beforeDigest)) {
          return fail('code_verification.change_mismatch', digest);
        }
      }
      for (const item of observed) {
        if (!changeByPath.has(item.path) && workspace.baseDigests[item.path] !== item.digest) {
          return fail('code_verification.unreported_change', digest);
        }
      }
      const testSet = new Set();
      for (const testPath of requestedTests) {
        if (!safeRelative(testPath) || !scopeAllows(testPath) || !testPath.endsWith('.js') ||
            testSet.has(testPath) || !changeByPath.has(testPath) ||
            changeByPath.get(testPath).kind === 'deleted') {
          return fail('code_verification.invalid_focused_test', digest);
        }
        testSet.add(testPath);
      }
      if (!normalized.some((item) => item.kind !== 'deleted' && item.path.endsWith('.js'))) {
        return fail('code_verification.no_javascript_changes', digest);
      }

      // Re-check every path component and containment before copying; symlink
      // directories are rejected by the preceding walk.
      temp = fsApi.mkdtempSync(path.join(tempRoot, 'galaxy-code-verify-'));
      const sandbox = path.join(temp, 'repo');
      fsApi.mkdirSync(sandbox, { mode: 0o700 });
      for (const item of observed) {
        if (changeByPath.has(item.path) && changeByPath.get(item.path).kind === 'deleted') continue;
        const target = path.resolve(sandbox, item.path);
        if (!inside(sandbox, target)) return fail('code_verification.path_escape', digest);
        fsApi.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        fsApi.writeFileSync(target, item.bytes, { flag: 'wx', mode: 0o600 });
      }
      const sandboxReal = fsApi.realpathSync(sandbox);
      if (!inside(fsApi.realpathSync(temp), sandboxReal)) return fail('code_verification.sandbox_path_invalid', digest);
      const sandboxSnapshot = snapshotTree(sandboxReal);
      const permissionArgs = [
        '--permission', `--allow-fs-read=${sandboxReal}`, `--allow-fs-write=${sandboxReal}`,
        `--max-old-space-size=${MAX_HEAP_MB}`, `--stack-size=${MAX_STACK_KB}`,
      ];
      for (const change of normalized) {
        if (change.kind === 'deleted' || !change.path.endsWith('.js')) continue;
        const file = path.resolve(sandboxReal, change.path);
        const args = [...permissionArgs, '--check', file];
        const result = spawn(process.execPath, args, {
          cwd: sandbox, shell: false, encoding: 'utf8', timeout: timeoutMs,
          maxBuffer: 64 * 1024, env: { PATH: process.env.PATH || '', NODE_NO_WARNINGS: '1' },
        });
        const exitCode = Number.isInteger(result.status) ? result.status : null;
        const passed = exitCode === 0 && !result.error;
        const stableArgs = [...permissionArgs.map((arg) => arg.replace(sandboxReal, '<sandbox>')), '--check', `<sandbox>/${change.path}`];
        const record = { kind: 'syntax', path: change.path, argv: ['node', ...stableArgs], exitCode, passed,
          error: result.error ? String(result.error.code || 'spawn_error') : null };
        commands.push(record);
        checks.push({ kind: 'syntax', path: change.path, passed, exitCode });
        if (!passed) return finish(false, 'code_verification.syntax_failed');
      }
      if (testSet.size) {
        let allPassed = true;
        for (const testPath of Array.from(testSet).sort()) {
          const args = [...permissionArgs, path.resolve(sandboxReal, testPath)];
          const result = spawn(process.execPath, args, {
            cwd: sandbox, shell: false, encoding: 'utf8', timeout: timeoutMs,
            maxBuffer: 256 * 1024, env: { PATH: process.env.PATH || '', NODE_NO_WARNINGS: '1' },
          });
          const exitCode = Number.isInteger(result.status) ? result.status : null;
          const passed = exitCode === 0 && !result.error;
          allPassed = allPassed && passed;
          const stableArgs = [...permissionArgs.map((arg) => arg.replace(sandboxReal, '<sandbox>')), `<sandbox>/${testPath}`];
          commands.push({ kind: 'focused-test', path: testPath, argv: ['node', ...stableArgs], exitCode, passed,
            error: result.error ? String(result.error.code || 'spawn_error') : null });
          checks.push({ kind: 'focused-test', path: testPath, passed, exitCode });
        }
        if (!allPassed) return finish(false, 'code_verification.focused_tests_failed');
      } else {
        checks.push({ kind: 'focused-tests', passed: true, skipped: true, reason: 'none_requested' });
      }
      return finish(true, null);

      function finish(passed, failureCode) {
        try {
          if (snapshotTree(workspacePath) !== initialSnapshot) {
            return Object.freeze({
              version: 1, runner: 'isolated-js-code-v1', passed: false,
              failureCode: 'code_verification.workspace_changed_during_run',
              changeDigest: digest, checks, commands,
            });
          }
          if (sandboxSnapshot !== snapshotTree(sandbox)) {
            return Object.freeze({
              version: 1, runner: 'isolated-js-code-v1', passed: false,
              failureCode: 'code_verification.sandbox_changed_during_run',
              changeDigest: digest, checks, commands,
            });
          }
        } catch (_) {
          return fail('code_verification.workspace_recheck_failed', digest, checks);
        }
        return Object.freeze({
          version: 1, runner: 'isolated-js-code-v1', passed, failureCode,
          changeDigest: digest, checks, commands,
          limits: { maxChanges: MAX_CHANGES, maxWorkspaceFiles: MAX_WORKSPACE_FILES,
            maxFileBytes: MAX_FILE_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, timeoutMs },
          isolation: 'temporary copy; separate Node process with filesystem permission mode; no runtime wiring',
        });
      }
    } catch (error) {
      return fail(error && /^code_verification\./.test(error.code || '') ? error.code : 'code_verification.internal_error', digest, checks);
    } finally {
      // Cleanup is limited to this runner's private temp directory. A cleanup
      // failure invalidates even an otherwise successful verification.
      if (temp) {
        try { fsApi.rmSync(temp, { recursive: true, force: true }); }
        catch (_) { return fail('code_verification.sandbox_cleanup_failed', digest, checks); }
      }
    }
  }

  function snapshotTree(root) {
    const entries = [];
    let bytesSeen = 0;
    function walk(dir, relative = '') {
      for (const name of fsApi.readdirSync(dir).sort()) {
        const rel = relative ? `${relative}/${name}` : name;
        const full = path.join(dir, name);
        const stat = fsApi.lstatSync(full);
        if (stat.isSymbolicLink()) throw new Error('symlink in snapshot');
        if (stat.isDirectory()) walk(full, rel);
        else if (stat.isFile()) {
          if (entries.length >= MAX_WORKSPACE_FILES) throw new Error('snapshot file count limit');
          if (stat.size > MAX_FILE_BYTES || bytesSeen + stat.size > MAX_TOTAL_BYTES) {
            throw new Error('snapshot size limit');
          }
          const fd = fsApi.openSync(full, fsApi.constants.O_RDONLY |
            fsApi.constants.O_NOFOLLOW | fsApi.constants.O_NONBLOCK);
          let bytes;
          try {
            const opened = fsApi.fstatSync(fd);
            if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) throw new Error('snapshot race');
            const chunks = [];
            let readBytes = 0;
            while (readBytes <= MAX_FILE_BYTES) {
              const chunk = Buffer.allocUnsafe(Math.min(32768, MAX_FILE_BYTES + 1 - readBytes));
              const count = fsApi.readSync(fd, chunk, 0, chunk.length, null);
              if (!count) break;
              chunks.push(chunk.subarray(0, count));
              readBytes += count;
            }
            if (readBytes > MAX_FILE_BYTES) throw new Error('snapshot size limit');
            bytes = Buffer.concat(chunks, readBytes);
            if (bytes.length !== fsApi.fstatSync(fd).size) throw new Error('snapshot changed');
          } finally { fsApi.closeSync(fd); }
          bytesSeen += bytes.length;
          if (bytesSeen > MAX_TOTAL_BYTES) throw new Error('snapshot size limit');
          entries.push(`${rel}\0${sha(bytes)}`);
        }
        else throw new Error('special file in snapshot');
      }
    }
    walk(root);
    return entries.sort().join('\n');
  }
  return Object.freeze({ run });
}

module.exports = {
  createCodeVerificationRunner, MAX_CHANGES, MAX_FILE_BYTES, MAX_TOTAL_BYTES,
  MAX_WORKSPACE_FILES, DEFAULT_TIMEOUT_MS, MAX_HEAP_MB, MAX_STACK_KB, safeRelative,
};
