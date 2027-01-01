'use strict';

// Owns only a process it starts itself (or can prove was started by an earlier
// Galaxy instance). A healthy foreign service is observed, never signalled.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

function processIdentity(pid, fsApi = fs) {
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  try {
    const stat = fsApi.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    if (end < 0) return null;
    const fields = stat.slice(end + 2).trim().split(/\s+/);
    let boot = 'unknown';
    try { boot = fsApi.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); } catch (_) {}
    return `${boot}:${fields[19]}`;
  } catch (_) { return null; }
}

function createManagedLocalService(options = {}) {
  const {
    id, executable, args = [], healthUrl, statePath,
  } = options;
  const fsApi = options.fs || fs;
  const spawnImpl = options.spawn || spawn;
  const killImpl = options.kill || process.kill.bind(process);
  const identityImpl = options.processIdentity || processIdentity;
  const fetchImpl = options.fetch || globalThis.fetch;
  const healthHeaders = options.healthHeaders || {};
  const now = options.now || Date.now;
  const healthTimeoutMs = options.healthTimeoutMs === undefined ? 1500 : options.healthTimeoutMs;
  const startupTimeoutMs = options.startupTimeoutMs === undefined ? 15000 : options.startupTimeoutMs;
  const restartBaseMs = options.restartBaseMs === undefined ? 1000 : options.restartBaseMs;
  if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(id) ||
      typeof executable !== 'string' || !executable.trim() ||
      !Array.isArray(args) || args.some((item) => typeof item !== 'string' || item.includes('\0')) ||
      typeof healthUrl !== 'string' || typeof fetchImpl !== 'function' ||
      typeof statePath !== 'string' || !path.isAbsolute(statePath) ||
      ![healthTimeoutMs, startupTimeoutMs, restartBaseMs].every(Number.isInteger) ||
      healthTimeoutMs < 50 || startupTimeoutMs < healthTimeoutMs || restartBaseMs < 10) {
    throw new TypeError('managed local service configuration is invalid');
  }
  const lockPath = `${statePath}.lock`;
  fsApi.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  let child = null;
  let childIdentity = null;
  let ownedPid = null;
  let lockToken = null;
  let attempts = 0;
  let closed = false;
  let operation = Promise.resolve();
  let monitor = null;
  let lastStatus = { id, health: 'unknown', owned: false, pid: null, attempts: 0, lastError: null };

  function alive(pid, identity) {
    if (identityImpl(pid, fsApi) !== identity || !identity) return false;
    try { killImpl(pid, 0); return true; } catch (error) {
      if (error.code === 'EPERM') return true;
      return false;
    }
  }
  function readOwner() {
    let raw;
    try { raw = fsApi.readFileSync(lockPath, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    try {
      const record = JSON.parse(raw);
      if (!record || record.version !== 1 || record.id !== id ||
          !Number.isSafeInteger(record.pid) || typeof record.identity !== 'string' ||
          !record.identity || typeof record.token !== 'string' || !record.token ||
          !Number.isSafeInteger(record.guardianPid) ||
          typeof record.guardianIdentity !== 'string' || !record.guardianIdentity) {
        throw new Error('managed service lock is malformed; manual recovery required');
      }
      return record;
    } catch (error) {
      if (error.message === 'managed service lock is malformed; manual recovery required') throw error;
      throw new Error('managed service lock is malformed; manual recovery required');
    }
  }
  async function probe() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), healthTimeoutMs);
    try {
      const response = await fetchImpl(healthUrl, {
        method: 'GET', headers: healthHeaders, signal: controller.signal,
      });
      if (!response || !response.ok) return false;
      if (id === 'opencode') {
        if (typeof response.json !== 'function') return false;
        const payload = await response.json();
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
        const sessionCollection = payload.paths && payload.paths['/api/session'];
        const sessionResource = payload.paths && payload.paths['/api/session/{sessionID}'];
        const sessionMessages = payload.paths &&
          payload.paths['/api/session/{sessionID}/message'];
        const hasSuccessResponse = (operation) => {
          if (!operation || typeof operation !== 'object' || Array.isArray(operation) ||
              !operation.responses || typeof operation.responses !== 'object' ||
              Array.isArray(operation.responses) || !Object.keys(operation.responses).length) return false;
          return Object.entries(operation.responses).some(([status, response]) =>
            /^2\d\d$/.test(status) && response && typeof response === 'object' && !Array.isArray(response));
        };
        return /^3\.\d+(?:\.\d+)?$/.test(payload.openapi || '') &&
          payload.info && payload.info.title === 'opencode HttpApi' &&
          typeof payload.info.version === 'string' &&
          /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(payload.info.version) &&
          payload.paths && typeof payload.paths === 'object' && !Array.isArray(payload.paths) &&
          sessionCollection && typeof sessionCollection === 'object' &&
          hasSuccessResponse(sessionCollection.get) &&
          sessionResource && typeof sessionResource === 'object' &&
          hasSuccessResponse(sessionResource.get) &&
          sessionMessages && typeof sessionMessages === 'object' &&
          hasSuccessResponse(sessionMessages.get);
      }
      return true;
    } catch (_) { return false; }
    finally { clearTimeout(timer); }
  }
  function writeOwner(record) {
    const temp = `${statePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fsApi.writeFileSync(temp, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    fsApi.renameSync(temp, lockPath);
  }
  function clearOwnLock() {
    if (!lockToken) return;
    const owner = readOwner();
    if (owner && owner.token === lockToken) {
      try { fsApi.unlinkSync(lockPath); } catch (_) {}
    }
    lockToken = null;
    ownedPid = null;
  }
  function signalOwned(signal) {
    const owner = readOwner();
    if (!owner || owner.token !== lockToken || owner.pid !== ownedPid ||
        !alive(owner.pid, owner.identity)) return false;
    try { killImpl(owner.pid, signal); return true; } catch (_) { return false; }
  }
  async function waitReady() {
    const deadline = now() + startupTimeoutMs;
    while (now() < deadline) {
      if (spawnError || child && child.exitCode !== null) return false;
      if (await probe()) return true;
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, Math.max(10, deadline - now()))));
    }
    return false;
  }
  let spawnError = null;
  async function startOwned() {
    const token = crypto.randomBytes(16).toString('hex');
    const guardianIdentity = identityImpl(process.pid, fsApi);
    if (!guardianIdentity) {
      lastStatus = {
        id, health: 'unavailable', owned: false, pid: null, attempts,
        lastError: 'Galaxy process identity is unavailable',
      };
      return false;
    }
    let fd;
    try {
      fd = fsApi.openSync(lockPath, 'wx', 0o600);
      fsApi.writeFileSync(fd, JSON.stringify({
        version: 1, id, pid: process.pid, identity: guardianIdentity,
        guardianPid: process.pid, guardianIdentity, token,
      }));
      fsApi.fsyncSync(fd);
      lockToken = token;
      ownedPid = process.pid;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = readOwner();
      if (owner && alive(owner.pid, owner.identity)) {
        lastStatus = { ...lastStatus, health: 'unavailable', owned: owner.pid !== process.pid, pid: owner.pid,
          lastError: 'galaxy_service_owner_already_active' };
        return false;
      }
      try { fsApi.unlinkSync(lockPath); } catch (_) {}
      return startOwned();
    } finally {
      if (fd !== undefined) fsApi.closeSync(fd);
    }
    try {
      child = spawnImpl(executable, args, {
        shell: false, detached: false, stdio: 'ignore', windowsHide: true,
        ...(options.env ? { env: options.env } : {}),
      });
    } catch (error) {
      clearOwnLock();
      lastStatus = {
        id, health: 'unavailable', owned: false, pid: null, attempts,
        lastError: String(error.message || 'service process launch failed').slice(0, 256),
      };
      return false;
    }
    if (!child || !Number.isSafeInteger(child.pid)) {
      clearOwnLock();
      lastStatus = {
        id, health: 'unavailable', owned: false, pid: null, attempts,
        lastError: 'service process did not expose a PID',
      };
      return false;
    }
    const startedPid = child.pid;
    childIdentity = identityImpl(child.pid, fsApi);
    if (!childIdentity) {
      try { child.kill('SIGTERM'); } catch (_) {}
      clearOwnLock();
      lastStatus = {
        id, health: 'unavailable', owned: false, pid: null, attempts,
        lastError: 'service process identity is unavailable',
      };
      return false;
    }
    try {
      writeOwner({
        version: 1, id, pid: child.pid, identity: childIdentity,
        guardianPid: process.pid, guardianIdentity, token,
      });
      ownedPid = child.pid;
    } catch (error) {
      try { child.kill('SIGTERM'); } catch (_) {}
      clearOwnLock();
      lastStatus = {
        id, health: 'unavailable', owned: false, pid: null, attempts,
        lastError: String(error.message || 'service ownership persistence failed').slice(0, 256),
      };
      return false;
    }
    spawnError = null;
    child.once('error', (error) => { spawnError = error; });
    child.once('exit', (code, signal) => {
      if (child && child.pid === startedPid) child = null;
      lastStatus = { ...lastStatus, health: 'unavailable', lastError: `process_exit:${code}:${signal}` };
    });
    const ready = await waitReady();
    lastStatus = {
      id, health: ready ? 'available' : 'unavailable', owned: true, pid: startedPid,
      attempts, lastError: ready ? null : 'startup_health_timeout',
    };
    if (!ready) {
      signalOwned('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 100));
      signalOwned('SIGKILL');
      clearOwnLock();
      if (child && child.pid === startedPid) child = null;
      ownedPid = null;
    }
    return ready;
  }
  async function ensureAvailable() {
    if (closed) throw new Error(`${id} lifecycle is closed`);
    const previous = operation;
    let release;
    operation = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      if (await probe()) {
        const owner = readOwner();
        const guardianIsAnotherLiveGalaxy = owner && owner.token !== lockToken &&
          alive(owner.guardianPid, owner.guardianIdentity);
        if (owner && alive(owner.pid, owner.identity) && !guardianIsAnotherLiveGalaxy) {
          lockToken = owner.token;
          ownedPid = owner.pid;
          lastStatus = {
            ...lastStatus, health: 'available', owned: true, pid: owner.pid, lastError: null,
          };
        } else {
          lastStatus = {
            ...lastStatus, health: 'available',
            owned: Boolean(owner && guardianIsAnotherLiveGalaxy),
            pid: owner && guardianIsAnotherLiveGalaxy ? owner.pid : null,
            lastError: null,
          };
        }
        return { ...lastStatus, recovered: false };
      }
      const owner = readOwner();
      const guardianActive = owner && owner.token !== lockToken &&
        alive(owner.guardianPid, owner.guardianIdentity);
      if (owner && !guardianActive && alive(owner.pid, owner.identity)) {
        lockToken = owner.token;
        ownedPid = owner.pid;
      }
      if (owner && guardianActive) {
        lastStatus = { ...lastStatus, health: 'unavailable', owned: true, pid: owner.pid,
          lastError: 'owned_service_unhealthy_elsewhere' };
        return { ...lastStatus, recovered: false };
      }
      if (lockToken && ownedPid && alive(ownedPid, readOwner() && readOwner().identity)) {
        signalOwned('SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 100));
        signalOwned('SIGKILL');
        clearOwnLock();
        child = null;
        ownedPid = null;
      }
      attempts += 1;
      const recovered = await startOwned();
      if (!recovered) {
        lastStatus = { ...lastStatus, attempts, lastError: lastStatus.lastError || 'service_unavailable' };
      }
      return { ...lastStatus, recovered };
    } finally { release(); }
  }
  function startMonitor(intervalMs = 5000) {
    if (!Number.isInteger(intervalMs) || intervalMs < 250 || intervalMs > 60 * 60 * 1000) {
      throw new TypeError('service monitor interval is invalid');
    }
    if (monitor || closed) return;
    monitor = setInterval(() => {
      ensureAvailable().catch((error) => {
        lastStatus = { ...lastStatus, health: 'unavailable', lastError: String(error.message).slice(0, 256) };
      });
    }, Math.min(intervalMs, restartBaseMs * Math.min(32, 2 ** Math.min(attempts, 5))));
    if (monitor.unref) monitor.unref();
  }
  async function stop() {
    if (monitor) clearInterval(monitor);
    monitor = null;
    if (lockToken && ownedPid) {
      signalOwned('SIGTERM');
      const deadline = now() + 3000;
      while (alive(ownedPid, (readOwner() || {}).identity) && now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (alive(ownedPid, (readOwner() || {}).identity)) signalOwned('SIGKILL');
      clearOwnLock();
      ownedPid = null;
    }
    lastStatus = { ...lastStatus, health: 'stopped', owned: false };
    return { ...lastStatus };
  }
  return Object.freeze({
    id,
    probe,
    ensureAvailable,
    startMonitor,
    status: () => ({ ...lastStatus }),
    async close() { closed = true; await stop(); },
  });
}

module.exports = { createManagedLocalService, processIdentity };
