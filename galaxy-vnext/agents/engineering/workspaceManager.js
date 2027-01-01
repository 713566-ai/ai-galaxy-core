'use strict';

// Controlled copy workspaces are used when Git worktrees cannot safely carry
// the current untracked vNext tree. No worker process is started here.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROC_FD = '/proc/self/fd';
const MAX_FILES = 4096;
const MAX_BYTES = 128 * 1024 * 1024;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SCOPE = /^[A-Za-z0-9._/-]{1,512}$/;

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function json(value) { return JSON.stringify(value); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createWorkspaceManager(sourceRoot, workspaceRoot, options = {}) {
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot) ||
      typeof workspaceRoot !== 'string' || !path.isAbsolute(workspaceRoot)) {
    throw new TypeError('sourceRoot and workspaceRoot must be absolute paths');
  }
  const fsApi = options.fs || fs;
  const canonicalSource = fsApi.realpathSync(sourceRoot);
  const sourceStat = fsApi.statSync(canonicalSource);
  if (!sourceStat.isDirectory()) throw new Error('sourceRoot must be a directory');
  const root = path.resolve(workspaceRoot);
  if (root === canonicalSource || root.startsWith(`${canonicalSource}${path.sep}`)) {
    throw new Error('workspaceRoot must be outside sourceRoot');
  }
  if (!fsApi.constants.O_NOFOLLOW || !fsApi.constants.O_DIRECTORY || !fsApi.existsSync(PROC_FD)) {
    throw new Error('descriptor-relative workspace access is unavailable');
  }
  fsApi.mkdirSync(root, { recursive: true, mode: 0o700 });
  const lockPath = path.join(root, '.manager.lock');
  const registryPath = path.join(root, 'registry.json');
  const managerToken = crypto.randomBytes(16).toString('hex');
  let managerFd;
  let closed = false;
  for (let lockAttempt = 0; lockAttempt < 2; lockAttempt += 1) {
    try {
      managerFd = fsApi.openSync(lockPath, 'wx', 0o600);
      fsApi.writeFileSync(managerFd, json({ pid: process.pid, token: managerToken }));
      fsApi.fsyncSync(managerFd);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing;
      try { existing = JSON.parse(fsApi.readFileSync(lockPath, 'utf8')); }
      catch (_) { throw new Error('workspace manager lock is malformed; manual recovery required'); }
      if (!existing || !Number.isSafeInteger(existing.pid) || existing.pid <= 0 ||
          typeof existing.token !== 'string') throw new Error('workspace manager lock is malformed; manual recovery required');
      let alive = true;
      try { process.kill(existing.pid, 0); }
      catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
      if (alive) throw new Error('workspace manager already has an active owner');
      const stat = fsApi.lstatSync(lockPath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('workspace manager lock is not a regular file');
      fsApi.unlinkSync(lockPath);
    }
  }
  if (managerFd === undefined) throw new Error('unable to acquire workspace manager lock');
  const maxFiles = options.maxFiles || MAX_FILES;
  const maxBytes = options.maxBytes || MAX_BYTES;
  const records = new Map();

  function normalizeScope(value) {
    if (typeof value !== 'string' || !SCOPE.test(value) || value.startsWith('/') ||
        value.includes('\\') || value.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new TypeError('file scope must be a confined relative path');
    }
    return value;
  }
  function validateScopes(scopes) {
    if (!Array.isArray(scopes) || !scopes.length || scopes.length > 128) throw new TypeError('allowed scopes must be a non-empty bounded array');
    const result = scopes.map(normalizeScope);
    if (new Set(result).size !== result.length) throw new TypeError('duplicate file scope');
    for (let i = 0; i < result.length; i += 1) for (let j = i + 1; j < result.length; j += 1) {
      if (result[i].startsWith(`${result[j]}/`) || result[j].startsWith(`${result[i]}/`)) {
        throw new TypeError('overlapping scopes in one workspace are not allowed');
      }
    }
    return result.sort();
  }
  function overlaps(left, right) {
    return left.some((a) => right.some((b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)));
  }
  function sourceDirectoryFd() {
    const fd = fsApi.openSync(canonicalSource, fsApi.constants.O_RDONLY |
      fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
    const stat = fsApi.fstatSync(fd);
    if (stat.dev !== sourceStat.dev || stat.ino !== sourceStat.ino) {
      fsApi.closeSync(fd);
      throw new Error('source root identity changed');
    }
    return fd;
  }
  function openChildDirectory(parentFd, name) {
    return fsApi.openSync(`${PROC_FD}/${parentFd}/${name}`,
      fsApi.constants.O_RDONLY | fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
  }
  function readFileAt(parentFd, name) {
    const fd = fsApi.openSync(`${PROC_FD}/${parentFd}/${name}`,
      fsApi.constants.O_RDONLY | fsApi.constants.O_NOFOLLOW | fsApi.constants.O_NONBLOCK);
    try {
      const stat = fsApi.fstatSync(fd);
      if (!stat.isFile()) throw new Error('workspace source contains a non-regular file');
      if (stat.size > maxBytes) throw new RangeError('workspace source file exceeds byte limit');
      const bytes = Buffer.allocUnsafe(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const count = fsApi.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) throw new Error('workspace source changed during read');
        offset += count;
      }
      const extra = Buffer.alloc(1);
      if (fsApi.readSync(fd, extra, 0, 1, offset) !== 0) throw new Error('workspace source changed during read');
      return bytes;
    } finally { fsApi.closeSync(fd); }
  }
  function copyTree(parentFd, name, relative, destination, manifest, budget) {
    const stat = fsApi.lstatSync(`${PROC_FD}/${parentFd}/${name}`);
    if (stat.isSymbolicLink()) throw new Error(`symlink in allowed scope: ${relative}`);
    if (stat.isDirectory()) {
      const fd = openChildDirectory(parentFd, name);
      try {
        fsApi.mkdirSync(destination, { recursive: true, mode: 0o700 });
        for (const child of fsApi.readdirSync(`${PROC_FD}/${fd}`).sort()) {
          copyTree(fd, child, `${relative}/${child}`, path.join(destination, child), manifest, budget);
        }
      } finally { fsApi.closeSync(fd); }
      return;
    }
    const bytes = readFileAt(parentFd, name);
    budget.files += 1; budget.bytes += bytes.length;
    if (budget.files > maxFiles || budget.bytes > maxBytes) throw new RangeError('workspace snapshot limit exceeded');
    fsApi.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    fsApi.writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
    manifest[relative] = sha(bytes);
  }
  function snapshotScopes(scopes, destination) {
    const baseDigests = {};
    const budget = { files: 0, bytes: 0 };
    const rootFd = sourceDirectoryFd();
    try {
      for (const scope of scopes) {
        const parts = scope.split('/');
        let parentFd = rootFd;
        let ownedFd = null;
        try {
          for (const part of parts.slice(0, -1)) {
            const nextFd = openChildDirectory(parentFd, part);
            if (ownedFd !== null) fsApi.closeSync(ownedFd);
            ownedFd = nextFd; parentFd = nextFd;
          }
          const scopeStat = fsApi.lstatSync(`${PROC_FD}/${parentFd}/${parts.at(-1)}`);
          if (scopeStat.isSymbolicLink()) throw new Error(`symlink scope rejected: ${scope}`);
          copyTree(parentFd, parts.at(-1), scope, path.join(destination, scope), baseDigests, budget);
        } finally { if (ownedFd !== null) fsApi.closeSync(ownedFd); }
      }
    } finally { fsApi.closeSync(rootFd); }
    return baseDigests;
  }
  function readSourceDigests(scopes) {
    const result = {};
    const rootFd = sourceDirectoryFd();
    try {
      for (const scope of scopes) {
        const parts = scope.split('/');
        let parentFd = rootFd;
        let ownedFd = null;
        try {
          for (const part of parts.slice(0, -1)) {
            const nextFd = openChildDirectory(parentFd, part);
            if (ownedFd !== null) fsApi.closeSync(ownedFd);
            ownedFd = nextFd; parentFd = nextFd;
          }
          const name = parts.at(-1);
          const stat = fsApi.lstatSync(`${PROC_FD}/${parentFd}/${name}`);
          if (stat.isSymbolicLink()) throw new Error(`symlink scope rejected: ${scope}`);
          if (stat.isDirectory()) {
            const scopeFd = openChildDirectory(parentFd, name);
            try {
              const walk = (fd, relative) => {
                for (const child of fsApi.readdirSync(`${PROC_FD}/${fd}`).sort()) {
                  const childPath = `${relative}/${child}`;
                  const childStat = fsApi.lstatSync(`${PROC_FD}/${fd}/${child}`);
                  if (childStat.isSymbolicLink()) throw new Error(`symlink scope rejected: ${childPath}`);
                  if (childStat.isDirectory()) {
                    const childFd = openChildDirectory(fd, child);
                    try { walk(childFd, childPath); } finally { fsApi.closeSync(childFd); }
                  } else result[childPath] = sha(readFileAt(fd, child));
                }
              };
              walk(scopeFd, scope);
            } finally { fsApi.closeSync(scopeFd); }
          } else result[scope] = sha(readFileAt(parentFd, name));
        } finally { if (ownedFd !== null) fsApi.closeSync(ownedFd); }
      }
    } finally { fsApi.closeSync(rootFd); }
    return result;
  }
  function writeRegistry() {
    const body = {
      version: 1,
      workspaces: Array.from(records.values()).sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0),
    };
    const serialized = json({ ...body, checksum: sha(json(body)) });
    const temp = `${registryPath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, serialized);
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd); fd = undefined;
      fsApi.renameSync(temp, registryPath);
      const dirFd = fsApi.openSync(root, 'r');
      try { fsApi.fsyncSync(dirFd); } finally { fsApi.closeSync(dirFd); }
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }
  function loadRegistry() {
    let raw;
    try { raw = fsApi.readFileSync(registryPath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    let value;
    try { value = JSON.parse(raw); } catch (_) { throw new Error('workspace registry JSON is corrupt'); }
    const { checksum, ...body } = value || {};
    if (!value || body.version !== 1 || !Array.isArray(body.workspaces) || checksum !== sha(json(body))) {
      throw new Error('workspace registry schema/checksum invalid');
    }
    for (const item of body.workspaces) {
      if (!item || !TASK_ID.test(item.taskId) || !Array.isArray(item.scopes) ||
          !['PAUSED', 'RELEASED', 'ACTIVE'].includes(item.state)) throw new Error('workspace registry entry invalid');
      const record = clone(item);
      if (!record.controlFiles) record.controlFiles = {};
      if (record.state === 'ACTIVE') {
        record.state = 'PAUSED';
        record.recoveredAfterRestart = true;
      }
      records.set(record.taskId, record);
    }
    if (Array.from(records.values()).some((record) => record.recoveredAfterRestart)) writeRegistry();
  }
  function checkOpen() { if (closed) throw new Error('workspace manager is closed'); }
  function assertNoUnscopedFiles(record) {
    if (!record) throw new Error('unknown workspace');
    const repo = path.join(root, record.taskId, 'repo');
    const allowed = new Set(Object.keys(record.baseDigests));
    const observed = new Set();
    const digests = new Map();
    const budget = { files: 0, bytes: 0 };
    const repoFd = fsApi.openSync(repo, fsApi.constants.O_RDONLY |
      fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
    function visit(fd, relative = '') {
      for (const name of fsApi.readdirSync(`${PROC_FD}/${fd}`).sort()) {
        const childRelative = relative ? `${relative}/${name}` : name;
        const descriptorPath = `${PROC_FD}/${fd}/${name}`;
        const stat = fsApi.lstatSync(descriptorPath);
        if (stat.isSymbolicLink()) throw new Error(`workspace symlink rejected: ${childRelative}`);
        if (stat.isDirectory()) {
          const childFd = openChildDirectory(fd, name);
          try { visit(childFd, childRelative); } finally { fsApi.closeSync(childFd); }
        }
        else if (stat.isFile()) {
          // OpenCode's tightly-scoped per-workspace policy is system-owned
          // control data, not task output. The adapter separately verifies it.
          if (childRelative === '.opencode/opencode.json') {
            const expected = record.controlFiles && record.controlFiles[childRelative];
            if (!expected || sha(readFileAt(fd, name)) !== expected) {
              throw new Error('workspace OpenCode control config is not registered or was modified');
            }
            continue;
          }
          if (!record.scopes.some((scope) => childRelative === scope || childRelative.startsWith(`${scope}/`))) {
            throw new Error(`workspace changed outside allowed scope: ${childRelative}`);
          }
          const bytes = readFileAt(fd, name);
          budget.files += 1; budget.bytes += bytes.length;
          if (budget.files > maxFiles || budget.bytes > maxBytes) throw new RangeError('workspace scan limit exceeded');
          digests.set(childRelative, sha(bytes));
          observed.add(childRelative);
        } else throw new Error(`workspace contains unsupported file type: ${childRelative}`);
      }
    }
    try { visit(repoFd); } finally { fsApi.closeSync(repoFd); }
    for (const filePath of observed) {
      if (!record.scopes.some((scope) => filePath === scope || filePath.startsWith(`${scope}/`))) {
        throw new Error(`workspace changed outside allowed scope: ${filePath}`);
      }
    }
    const changes = [];
    for (const filePath of allowed) {
      if (!observed.has(filePath)) changes.push({ path: filePath, beforeDigest: record.baseDigests[filePath], afterDigest: null, kind: 'deleted' });
      else if (digests.get(filePath) !== record.baseDigests[filePath]) {
        changes.push({ path: filePath, beforeDigest: record.baseDigests[filePath], afterDigest: digests.get(filePath), kind: 'modified' });
      }
    }
    for (const filePath of observed) if (!allowed.has(filePath)) {
      changes.push({ path: filePath, beforeDigest: null, afterDigest: digests.get(filePath), kind: 'added' });
    }
    return changes.sort((a, b) => a.path.localeCompare(b.path));
  }

  loadRegistry();
  return Object.freeze({
    create(taskId, scopes, ownerId) {
      checkOpen();
      if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw new TypeError('taskId is invalid');
      if (typeof ownerId !== 'string' || !ownerId.trim() || ownerId.length > 128) throw new TypeError('ownerId is invalid');
      if (records.has(taskId)) throw new Error(`workspace already exists for task ${taskId}`);
      const normalized = validateScopes(scopes);
      for (const current of records.values()) {
        if (current.state === 'ACTIVE' && overlaps(normalized, current.scopes)) {
          throw new Error(`active workspace scope conflict with task ${current.taskId}`);
        }
      }
      const taskDirectory = path.join(root, taskId);
      const repoDirectory = path.join(taskDirectory, 'repo');
      fsApi.mkdirSync(repoDirectory, { recursive: true, mode: 0o700 });
      try {
        const baseDigests = snapshotScopes(normalized, repoDirectory);
        const record = {
          taskId, ownerId, scopes: normalized, state: 'ACTIVE',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          baseDigests, controlFiles: {}, recoveredAfterRestart: false,
        };
        records.set(taskId, record);
        writeRegistry();
        return { workspacePath: repoDirectory, manifest: clone(record) };
      } catch (error) {
        // Only the freshly created task directory is in scope for cleanup.
        fsApi.rmSync(taskDirectory, { recursive: true, force: true });
        throw error;
      }
    },
    list() { checkOpen(); return Array.from(records.values()).map(clone); },
    get(taskId) { checkOpen(); const record = records.get(taskId); return record ? clone(record) : null; },
    workspacePath(taskId) {
      checkOpen();
      if (!records.has(taskId)) throw new Error(`unknown workspace: ${taskId}`);
      return path.join(root, taskId, 'repo');
    },
    registerControlFile(taskId, relativePath, expectedDigest) {
      checkOpen();
      const record = records.get(taskId);
      if (!record || record.state !== 'ACTIVE') throw new Error('active workspace is required');
      if (relativePath !== '.opencode/opencode.json' ||
          typeof expectedDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedDigest)) {
        throw new TypeError('unsupported workspace control file');
      }
      const controlDir = fsApi.openSync(path.join(root, taskId, 'repo', '.opencode'),
        fsApi.constants.O_RDONLY | fsApi.constants.O_DIRECTORY | fsApi.constants.O_NOFOLLOW);
      let bytes;
      try { bytes = readFileAt(controlDir, 'opencode.json'); }
      finally { fsApi.closeSync(controlDir); }
      if (sha(bytes) !== expectedDigest.toLowerCase()) throw new Error('workspace control file digest does not match registration');
      if (record.controlFiles[relativePath] && record.controlFiles[relativePath] !== expectedDigest.toLowerCase()) {
        throw new Error('workspace control file registration conflict');
      }
      record.controlFiles[relativePath] = expectedDigest.toLowerCase();
      record.updatedAt = new Date().toISOString();
      writeRegistry();
      return clone(record.controlFiles);
    },
    changes(taskId) {
      checkOpen();
      const record = records.get(taskId);
      if (!record) throw new Error(`unknown workspace: ${taskId}`);
      return assertNoUnscopedFiles(record);
    },
    fileState(taskId) {
      checkOpen();
      const record = records.get(taskId);
      if (!record) throw new Error(`unknown workspace: ${taskId}`);
      const changes = assertNoUnscopedFiles(record);
      const current = new Map(Object.entries(record.baseDigests));
      for (const change of changes) {
        if (change.kind === 'deleted') current.delete(change.path);
        else current.set(change.path, change.afterDigest);
      }
      return Array.from(current, ([filePath, digest]) => ({ path: filePath, digest }))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    },
    release(taskId) {
      checkOpen();
      const record = records.get(taskId);
      if (!record) throw new Error(`unknown workspace: ${taskId}`);
      if (record.state === 'RELEASED') return clone(record);
      record.state = 'RELEASED';
      record.updatedAt = new Date().toISOString();
      writeRegistry();
      return clone(record);
    },
    pause(taskId) {
      checkOpen();
      const record = records.get(taskId);
      if (!record) throw new Error(`unknown workspace: ${taskId}`);
      if (record.state === 'PAUSED') return clone(record);
      if (record.state !== 'ACTIVE') throw new Error(`workspace cannot pause from state ${record.state}`);
      assertNoUnscopedFiles(record);
      record.state = 'PAUSED';
      record.updatedAt = new Date().toISOString();
      writeRegistry();
      return clone(record);
    },
    resume(taskId, verifySource = true) {
      checkOpen();
      const record = records.get(taskId);
      if (!record) throw new Error(`unknown workspace: ${taskId}`);
      if (record.state !== 'PAUSED') throw new Error(`workspace is not paused: ${taskId}`);
      for (const current of records.values()) {
        if (current.taskId !== taskId && current.state === 'ACTIVE' && overlaps(record.scopes, current.scopes)) {
          throw new Error(`active workspace scope conflict with task ${current.taskId}`);
        }
      }
      if (verifySource) {
        assertNoUnscopedFiles(record);
        const observed = readSourceDigests(record.scopes);
        for (const [filePath, digest] of Object.entries(record.baseDigests)) {
          if (observed[filePath] !== digest) throw new Error(`workspace base changed; resume requires rebase: ${filePath}`);
        }
        if (Object.keys(observed).length !== Object.keys(record.baseDigests).length) {
          throw new Error('workspace base scope file set changed; resume requires rebase');
        }
      }
      record.state = 'ACTIVE';
      record.recoveredAfterRestart = false;
      record.updatedAt = new Date().toISOString();
      writeRegistry();
      return clone(record);
    },
    conflicts(taskId, candidateChanges) {
      checkOpen();
      const changes = assertNoUnscopedFiles(records.get(taskId));
      if (!Array.isArray(candidateChanges)) throw new TypeError('candidateChanges must be an array');
      const paths = new Set(changes.map((entry) => entry.path));
      return candidateChanges.filter((entry) => entry && paths.has(entry.path)).map((entry) => entry.path);
    },
    close() {
      if (closed) return;
      for (const record of records.values()) if (record.state === 'ACTIVE') {
        record.state = 'PAUSED';
        record.updatedAt = new Date().toISOString();
      }
      writeRegistry();
      closed = true;
      try { fsApi.closeSync(managerFd); } catch (_) {}
      try {
        const lock = JSON.parse(fsApi.readFileSync(lockPath, 'utf8'));
        if (lock.token === managerToken) fsApi.unlinkSync(lockPath);
      } catch (_) {}
    },
  });
}

module.exports = { createWorkspaceManager, MAX_FILES, MAX_BYTES };
