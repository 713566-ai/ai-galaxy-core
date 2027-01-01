'use strict';

// Applies only verified and independently reviewed scoped workspace changes.
// Every original byte is persisted before the first source write; explicit and
// startup rollback restore file contents, not merely metadata.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROC_FD = '/proc/self/fd';
const REQUIRED_GATES = Object.freeze([
  'scope', 'changedFiles', 'syntax', 'requiredTests', 'integration',
  'security', 'independentReview', 'regression',
]);
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function json(value) { return JSON.stringify(value); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function changeDigest(changes) {
  const normalized = changes.map((item) => ({
    path: item.path, beforeDigest: item.beforeDigest,
    afterDigest: item.afterDigest, kind: item.kind,
  })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return sha(json(normalized));
}
function safeRelative(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') ||
      value.includes('\\') || value.includes('\0') ||
      value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new TypeError('integration path must be confined and relative');
  }
  return value;
}

function createIntegrationManager(sourceRoot, backupRoot, options = {}) {
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot) ||
      typeof backupRoot !== 'string' || !path.isAbsolute(backupRoot)) {
    throw new TypeError('sourceRoot and backupRoot must be absolute');
  }
  const root = fs.realpathSync(sourceRoot);
  const rootStat = fs.statSync(root);
  if (!rootStat.isDirectory()) throw new Error('sourceRoot must be a directory');
  const requestedBackupDirectory = path.resolve(backupRoot);
  fs.mkdirSync(requestedBackupDirectory, { recursive: true, mode: 0o700 });
  const backupDirectory = fs.realpathSync(requestedBackupDirectory);
  const backupStat = fs.statSync(backupDirectory);
  if (!backupStat.isDirectory()) throw new Error('backupRoot must resolve to a directory');
  if (backupDirectory === root || backupDirectory.startsWith(`${root}${path.sep}`)) {
    throw new Error('backupRoot must resolve outside sourceRoot');
  }
  if (!fs.constants.O_NOFOLLOW || !fs.constants.O_DIRECTORY || !fs.existsSync(PROC_FD)) {
    throw new Error('safe descriptor-relative integration is unavailable');
  }
  const workspaceManager = options.workspaceManager;
  if (!workspaceManager || typeof workspaceManager.changes !== 'function' ||
      typeof workspaceManager.workspacePath !== 'function') throw new TypeError('workspaceManager is required');
  const lockPath = path.join(backupDirectory, '.integration.lock');
  const lockToken = crypto.randomBytes(16).toString('hex');
  let lockFd;
  let closed = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      lockFd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeFileSync(lockFd, json({ pid: process.pid, token: lockToken }));
      fs.fsyncSync(lockFd);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing;
      try { existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')); }
      catch (_) { throw new Error('integration manager lock is malformed; manual recovery required'); }
      if (!existing || !Number.isSafeInteger(existing.pid) || existing.pid <= 0 ||
          typeof existing.token !== 'string') throw new Error('integration manager lock is malformed; manual recovery required');
      let alive = true;
      try { process.kill(existing.pid, 0); }
      catch (probe) { if (probe.code === 'ESRCH') alive = false; else throw probe; }
      if (alive) throw new Error('integration manager already has an active owner');
      const stat = fs.lstatSync(lockPath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('integration manager lock is not a regular file');
      fs.unlinkSync(lockPath);
    }
  }
  if (lockFd === undefined) throw new Error('unable to acquire integration manager lock');

  function openRoot() {
    const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (stat.dev !== rootStat.dev || stat.ino !== rootStat.ino) {
      fs.closeSync(fd);
      throw new Error('integration root identity changed');
    }
    return fd;
  }
  function openParent(relative) {
    const parts = safeRelative(relative).split('/');
    let fd = openRoot();
    try {
      for (const part of parts.slice(0, -1)) {
        const next = fs.openSync(`${PROC_FD}/${fd}/${part}`,
          fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
        fs.closeSync(fd);
        fd = next;
      }
      return { fd, leaf: parts[parts.length - 1] };
    } catch (error) {
      fs.closeSync(fd);
      throw error;
    }
  }
  function readRelative(base, relative) {
    const parts = safeRelative(relative).split('/');
    let fd = fs.openSync(base, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      for (const part of parts.slice(0, -1)) {
        const next = fs.openSync(`${PROC_FD}/${fd}/${part}`,
          fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
        fs.closeSync(fd); fd = next;
      }
      const leafFd = fs.openSync(`${PROC_FD}/${fd}/${parts.at(-1)}`,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        if (!fs.fstatSync(leafFd).isFile()) throw new Error('integration artifact is not a regular file');
        return fs.readFileSync(leafFd);
      } finally { fs.closeSync(leafFd); }
    } finally { fs.closeSync(fd); }
  }
  function writeRelative(relative, bytes, mode = 0o600) {
    const { fd, leaf } = openParent(relative);
    const temp = `.eng-${crypto.randomBytes(8).toString('hex')}.tmp`;
    const parentPath = `${PROC_FD}/${fd}`;
    let tempFd;
    try {
      tempFd = fs.openSync(`${parentPath}/${temp}`,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode);
      fs.writeFileSync(tempFd, bytes);
      fs.fsyncSync(tempFd);
      fs.closeSync(tempFd); tempFd = undefined;
      fs.renameSync(`${parentPath}/${temp}`, `${parentPath}/${leaf}`);
      fs.fsyncSync(fd);
    } catch (error) {
      if (tempFd !== undefined) try { fs.closeSync(tempFd); } catch (_) {}
      try { fs.unlinkSync(`${parentPath}/${temp}`); } catch (_) {}
      throw error;
    } finally { fs.closeSync(fd); }
  }
  function unlinkRelative(relative) {
    const { fd, leaf } = openParent(relative);
    try {
      const stat = fs.lstatSync(`${PROC_FD}/${fd}/${leaf}`);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('refusing to delete a non-regular integration target');
      fs.unlinkSync(`${PROC_FD}/${fd}/${leaf}`);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
  }
  function targetState(relative) {
    try {
      const { fd, leaf } = openParent(relative);
      try {
        const stat = fs.lstatSync(`${PROC_FD}/${fd}/${leaf}`);
        if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('integration target is not a regular file');
        const bytes = readRelative(root, relative);
        return { exists: true, bytes, digest: sha(bytes), mode: stat.mode & 0o777 };
      } finally { fs.closeSync(fd); }
    } catch (error) {
      if (error.code === 'ENOENT') return { exists: false, bytes: null, digest: null };
      throw error;
    }
  }
  function manifestPath(taskId) { return path.join(backupDirectory, taskId, 'integration.json'); }
  function backupPath(taskId, rel) { return path.join(backupDirectory, taskId, `${sha(rel).slice(0, 32)}.bak`); }
  function persistManifest(manifest) {
    const { checksum, ...body } = manifest;
    const record = { ...body, checksum: sha(json(body)) };
    const target = manifestPath(record.taskId);
    const temp = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    let fd;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fd = fs.openSync(temp, 'wx', 0o600);
      fs.writeFileSync(fd, json(record));
      fs.fsyncSync(fd);
      fs.closeSync(fd); fd = undefined;
      fs.renameSync(temp, target);
      return record;
    } catch (error) {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      try { fs.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }
  function readManifest(taskId) {
    let value;
    try { value = JSON.parse(fs.readFileSync(manifestPath(taskId), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('integration manifest is unreadable'); }
    const { checksum, ...body } = value || {};
    if (!value || value.version !== 1 || body.taskId !== taskId || checksum !== sha(json(body)) ||
        !Array.isArray(body.files)) throw new Error('integration manifest checksum/schema invalid');
    return value;
  }
  function restoreManifest(manifest) {
    for (const item of manifest.files.slice().reverse()) {
      const current = targetState(item.path);
      const alreadyBefore = item.existedBefore
        ? current.exists && current.digest === item.beforeDigest
        : !current.exists;
      if (alreadyBefore) continue;
      const expectedAfter = item.kind === 'deleted'
        ? !current.exists
        : current.exists && current.digest === item.afterDigest;
      if (!expectedAfter) throw new Error(`rollback conflict: target changed after integration began: ${item.path}`);
      if (item.existedBefore) {
        const bytes = fs.readFileSync(path.join(backupDirectory, manifest.taskId, item.backupFile));
        if (sha(bytes) !== item.beforeDigest) throw new Error('integration backup digest invalid');
        writeRelative(item.path, bytes, item.modeBefore || 0o600);
      } else {
        const state = targetState(item.path);
        if (state.exists) unlinkRelative(item.path);
      }
    }
  }
  function validateVerification(verification) {
    if (!verification || verification.verified !== true || !verification.gates ||
        REQUIRED_GATES.some((gate) => verification.gates[gate] !== 'passed')) {
      throw new Error('all verification gates must pass before integration');
    }
  }
  function validateReview(review, workerId, changes) {
    if (!review || review.decision !== 'accept' || typeof review.reviewerId !== 'string' ||
        !review.reviewerId.trim() || review.reviewerId === workerId) {
      throw new Error('an accepting independent reviewer is required');
    }
    if (review.artifactDigest !== changeDigest(changes)) throw new Error('review digest does not match workspace changes');
  }
  function prepareChanges(taskId, allowedFileScope) {
    const changes = workspaceManager.changes(taskId);
    if (!changes.length) throw new Error('there are no workspace changes to integrate');
    const workspaceRoot = workspaceManager.workspacePath(taskId);
    return changes.map((change) => {
      const relative = safeRelative(change.path);
      if (!['added', 'modified', 'deleted'].includes(change.kind)) throw new Error(`unsupported change kind: ${relative}`);
      const inScope = Array.isArray(allowedFileScope) && allowedFileScope.some((scope) =>
        relative === scope || relative.startsWith(`${scope}/`));
      if (!inScope) throw new Error(`changed file is outside task scope: ${relative}`);
      const before = targetState(relative);
      if (change.kind === 'added') {
        if (before.exists || change.beforeDigest !== null) throw new Error(`integration target already exists: ${relative}`);
      } else if (!before.exists || before.digest !== change.beforeDigest) {
        throw new Error(`integration base changed: ${relative}`);
      }
      let afterBytes = null;
      if (change.kind !== 'deleted') {
        afterBytes = readRelative(workspaceRoot, relative);
        if (sha(afterBytes) !== change.afterDigest) throw new Error(`workspace changed after verification: ${relative}`);
      }
      return {
        ...change, bytes: afterBytes, beforeBytes: before.bytes,
        existedBefore: before.exists, modeBefore: before.mode,
      };
    });
  }
  function recoverInterrupted() {
    for (const name of fs.readdirSync(backupDirectory).sort()) {
      const entryPath = path.join(backupDirectory, name);
      const entryStat = fs.lstatSync(entryPath);
      if (entryStat.isSymbolicLink()) throw new Error('integration backup root contains a symlink');
      if (!entryStat.isDirectory()) continue;
      const candidate = path.join(entryPath, 'integration.json');
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(candidate, 'utf8')); }
      catch (error) {
        if (error.code === 'ENOENT') continue;
        throw new Error('integration recovery manifest is corrupt; manual recovery required');
      }
      const { checksum, ...body } = manifest || {};
      if (!manifest || manifest.version !== 1 || checksum !== sha(json(body))) {
        throw new Error('integration recovery manifest checksum invalid; manual recovery required');
      }
      if (manifest.state === 'APPLYING') {
        restoreManifest(manifest);
        persistManifest({ ...manifest, state: 'ROLLED_BACK', updatedAt: new Date().toISOString() });
      }
    }
  }
  recoverInterrupted();

  return Object.freeze({
    preflight(input) {
      if (closed) throw new Error('integration manager is closed');
      if (!input || typeof input !== 'object' || !TASK_ID.test(input.taskId || '')) {
        throw new TypeError('integration preflight input is invalid');
      }
      const prepared = prepareChanges(input.taskId, input.allowedFileScope);
      return {
        ok: true,
        taskId: input.taskId,
        changeDigest: changeDigest(prepared),
        changedFiles: prepared.map(({ path: relative, kind, beforeDigest, afterDigest }) => ({
          path: relative, kind, beforeDigest, afterDigest,
        })),
      };
    },
    integrate(input) {
      if (closed) throw new Error('integration manager is closed');
      if (!input || typeof input !== 'object' || !TASK_ID.test(input.taskId || '') ||
          typeof input.workerId !== 'string' || !input.workerId.trim()) throw new TypeError('integration input is invalid');
      validateVerification(input.verification);
      const changes = workspaceManager.changes(input.taskId);
      validateReview(input.review, input.workerId, changes);
      if (readManifest(input.taskId)) throw new Error(`integration already recorded for task ${input.taskId}`);
      const prepared = prepareChanges(input.taskId, input.allowedFileScope);
      fs.mkdirSync(path.join(backupDirectory, input.taskId), { recursive: true, mode: 0o700 });
      for (const item of prepared) if (item.existedBefore) {
        const filename = backupPath(input.taskId, item.path);
        const bytes = item.beforeBytes;
        const fd = fs.openSync(filename, 'wx', 0o600);
        try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      }
      let manifest = persistManifest({
        version: 1, taskId: input.taskId, workerId: input.workerId,
        reviewerId: input.review.reviewerId, changeDigest: changeDigest(changes),
        state: 'APPLYING', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        files: prepared.map((item) => ({
          path: item.path, kind: item.kind,
          existedBefore: item.existedBefore, beforeDigest: item.beforeDigest,
          afterDigest: item.afterDigest,
          modeBefore: item.modeBefore,
          backupFile: item.existedBefore ? path.basename(backupPath(input.taskId, item.path)) : null,
        })),
      });
      try {
        for (let index = 0; index < prepared.length; index += 1) {
          const item = prepared[index];
          if (typeof options.beforeApply === 'function') options.beforeApply(clone(item), index);
          if (item.kind === 'deleted') unlinkRelative(item.path);
          else writeRelative(item.path, item.bytes, item.modeBefore || 0o600);
        }
        manifest = persistManifest({ ...manifest, state: 'APPLIED', updatedAt: new Date().toISOString() });
        return clone(manifest);
      } catch (error) {
        restoreManifest(manifest);
        persistManifest({ ...manifest, state: 'ROLLED_BACK', updatedAt: new Date().toISOString() });
        throw error;
      }
    },
    rollback(taskId) {
      if (closed) throw new Error('integration manager is closed');
      if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw new TypeError('taskId is invalid');
      const manifest = readManifest(taskId);
      if (!manifest || manifest.state !== 'APPLIED') throw new Error('applied integration manifest is required');
      restoreManifest(manifest);
      return clone(persistManifest({ ...manifest, state: 'ROLLED_BACK', updatedAt: new Date().toISOString() }));
    },
    get(taskId) { if (closed) throw new Error('integration manager is closed'); return readManifest(taskId); },
    close() {
      if (closed) return;
      closed = true;
      try { fs.closeSync(lockFd); } catch (_) {}
      try {
        const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        if (lock.token === lockToken) fs.unlinkSync(lockPath);
      } catch (_) {}
    },
  });
}

module.exports = { createIntegrationManager, REQUIRED_GATES, changeDigest };
