'use strict';

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--confirm-no-writer') {
      values.confirmNoWriter = true;
      continue;
    }
    if (arg === '--data-dir' || arg === '--domain') {
      if (!argv[i + 1]) throw new Error(`missing value for ${arg}`);
      values[arg === '--data-dir' ? 'dataDir' : 'domain'] = argv[++i];
      continue;
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  if (!values.dataDir || !['economic', 'technology'].includes(values.domain)) {
    throw new Error('usage: node scripts/recover-ingress-lock.js --data-dir PATH --domain economic|technology --confirm-no-writer');
  }
  if (!values.confirmNoWriter) {
    throw new Error('refusing lock recovery without --confirm-no-writer');
  }
  return values;
}

function recoverMalformedIngressLock({ dataDir, domain, confirmNoWriter }) {
  if (confirmNoWriter !== true) {
    const error = new Error('operator confirmation that no writer is active is required');
    error.code = 'ingress.lock_recovery_confirmation_required';
    throw error;
  }
  if (!['economic', 'technology'].includes(domain)) {
    const error = new Error('unsupported ingress domain');
    error.code = 'ingress.lock_recovery_invalid_domain';
    throw error;
  }

  const root = path.resolve(dataDir);
  const ingressDir = path.join(root, 'ingress');
  const lockPath = path.join(ingressDir, `${domain}-ingress.lock`);
  const gatePath = path.join(ingressDir, `${domain}-ingress.recovery.gate`);
  const claimPrefix = `${domain}-ingress.writer-`;
  const claimSuffix = '.claim';
  let gateFd;
  let gateIdentity;
  try {
    gateFd = fs.openSync(gatePath, 'wx', 0o600);
    const gateStat = fs.fstatSync(gateFd);
    gateIdentity = { dev: gateStat.dev, ino: gateStat.ino };
    const gate = JSON.stringify({ pid: process.pid, token: `${process.pid}:${Date.now()}:${Math.random()}` });
    fs.writeFileSync(gateFd, gate, 'utf8');
    fs.fsyncSync(gateFd);
  } catch (error) {
    if (gateFd !== undefined) {
      if (!gateIdentity) {
        try {
          const gateStat = fs.fstatSync(gateFd);
          gateIdentity = { dev: gateStat.dev, ino: gateStat.ino };
        } catch (_) {
          // Without descriptor identity, leave the gate in place and fail closed.
        }
      }
      try { fs.closeSync(gateFd); } catch (_) {}
      gateFd = undefined;
    }
    if (gateIdentity) {
      try {
        const currentGate = fs.lstatSync(gatePath);
        if (currentGate.dev === gateIdentity.dev && currentGate.ino === gateIdentity.ino) {
          fs.unlinkSync(gatePath);
        }
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') {
          try { error.cleanupError = cleanupError; } catch (_) {}
        }
      }
    }
    if (error.code === 'EEXIST') {
      error.code = 'ingress.lock_recovery_fenced';
      error.message = 'another ingress recovery gate already exists';
    }
    throw error;
  } finally {
    if (gateFd !== undefined) {
      try { fs.closeSync(gateFd); } catch (_) {}
      gateFd = undefined;
    }
  }
  try {
    const claims = fs.readdirSync(ingressDir)
      .filter((name) => name.startsWith(claimPrefix) && name.endsWith(claimSuffix));
    if (claims.length) {
      const error = new Error(`writer claim exists; refusing recovery: ${claims[0]}`);
      error.code = 'ingress.lock_recovery_writer_claim';
      throw error;
    }
  let before;
  try {
    before = fs.lstatSync(lockPath);
  } catch (error) {
    if (error.code === 'ENOENT') return { removed: false, reason: 'lock_not_found' };
    throw error;
  }
  if (!before.isFile() || before.isSymbolicLink()) {
    const error = new Error('refusing to recover a non-regular ingress lock');
    error.code = 'ingress.lock_recovery_unsafe_file';
    throw error;
  }

  let lock;
  try {
    lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  } catch (_) {
    lock = null;
  }
  const expectedStatePath = path.join(ingressDir, `${domain}-ingress.json`);
  const validMetadata = lock && lock.schemaVersion === 1 &&
    Number.isSafeInteger(lock.pid) && lock.pid > 0 &&
    typeof lock.token === 'string' && lock.token.length > 0 &&
    lock.domain === domain && lock.statePath === expectedStatePath;
  if (validMetadata && isPidAlive(lock.pid)) {
    const error = new Error('lock metadata is valid; normal ingress startup owns stale/live lock recovery');
    error.code = 'ingress.lock_recovery_live_owner';
    throw error;
  }
  if (lock && Number.isSafeInteger(lock.pid) && lock.pid > 0 && isPidAlive(lock.pid)) {
    const error = new Error(`refusing to recover malformed lock with live owner pid ${lock.pid}`);
    error.code = 'ingress.lock_recovery_live_owner';
    throw error;
  }

  const current = fs.lstatSync(lockPath);
  if (current.dev !== before.dev || current.ino !== before.ino) {
    const error = new Error('ingress lock changed during operator recovery');
    error.code = 'ingress.lock_recovery_raced';
    throw error;
  }
  fs.unlinkSync(lockPath);
  try {
    const dirFd = fs.openSync(ingressDir, 'r');
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  } catch (_) { /* best effort where directory fsync is unavailable */ }
  return { removed: true, lockPath };
  } finally {
    try {
      const currentGate = fs.lstatSync(gatePath);
      if (gateIdentity && currentGate.dev === gateIdentity.dev && currentGate.ino === gateIdentity.ino) {
        fs.unlinkSync(gatePath);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

if (require.main === module) {
  try {
    const result = recoverMalformedIngressLock({
      ...parseArgs(process.argv.slice(2)),
      confirmNoWriter: process.argv.includes('--confirm-no-writer'),
    });
    console.log(result.removed ? `removed stale or malformed lock: ${result.lockPath}` : result.reason);
  } catch (error) {
    console.error(`${error.code || 'ingress.lock_recovery_failed'}: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { recoverMalformedIngressLock };
