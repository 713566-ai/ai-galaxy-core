'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../kernel/errors');
const { sha256Text } = require('./adoptionSchema');
const { resolveSafeWorkspacePath, isProtectedPath } = require('./adoptionPolicy');

function dryRunPatches(adoption, workspaceRoot, maxBytes) {
  const items = [];
  let totalBytes = 0;

  for (const patch of adoption.filePatches || []) {
    const check = resolveSafeWorkspacePath(patch.path, workspaceRoot);
    if (!check.safe) throw err('auth.forbidden', `unsafe path in dry-run: ${patch.path} (${check.reason})`);
    if (isProtectedPath(check.relPath)) throw err('auth.forbidden', `protected area in dry-run: ${patch.path}`);

    const content = typeof patch.content === 'string' ? patch.content : '';
    const bytes = Buffer.byteLength(content, 'utf8');
    totalBytes += bytes;
    if (totalBytes > maxBytes) {
      throw err('limit.exceeded', `adoption change bytes (${totalBytes}) exceeds maxAdoptionChangeBytes (${maxBytes})`);
    }

    const exists = fs.existsSync(check.absPath);
    const currentContent = exists ? fs.readFileSync(check.absPath, 'utf8') : null;
    const currentHash = exists ? sha256Text(currentContent) : null;

    if (patch.expectedBaseHash && currentHash !== patch.expectedBaseHash) {
      throw err('validation.conflict', `base file hash conflict for ${patch.path}`);
    }

    items.push({
      path: check.relPath,
      existed: exists,
      currentHash,
      newHash: sha256Text(content),
      sizeBytes: bytes,
    });
  }

  return {
    dryRun: true,
    filesCount: items.length,
    totalBytes,
    files: items,
  };
}

function applyApprovedPatches(adoption, workspaceRoot, backupRoot, maxBytes, nowMs = Date.now()) {
  const dry = dryRunPatches(adoption, workspaceRoot, maxBytes);

  // 1. Create backup of original files (never deleting previous backups)
  const backupId = `adoption-backup-${adoption.adoptionId}-${nowMs}`;
  const backupDir = path.join(backupRoot, backupId);
  fs.mkdirSync(backupDir, { recursive: true });

  const backupManifest = [];
  for (const f of dry.files) {
    const absTarget = path.join(workspaceRoot, f.path);
    const existed = fs.existsSync(absTarget);
    let backupFile = null;
    let backupHash = null;
    if (existed) {
      const content = fs.readFileSync(absTarget, 'utf8');
      backupHash = sha256Text(content);
      backupFile = path.join(backupDir, f.path);
      fs.mkdirSync(path.dirname(backupFile), { recursive: true });
      fs.writeFileSync(backupFile, content, 'utf8');
      // Verify backup integrity immediately
      const verifyHash = sha256Text(fs.readFileSync(backupFile, 'utf8'));
      if (verifyHash !== backupHash) {
        throw err('io.integrity', `backup integrity check failed for ${f.path}`);
      }
    }
    backupManifest.push({
      path: f.path,
      existed,
      backupFile,
      originalHash: backupHash,
    });
  }

  // 2. Stage changes in temporary staging directory and verify staged hashes
  const stagingDir = path.join(backupRoot, `_staging_${adoption.adoptionId}_${nowMs}`);
  fs.mkdirSync(stagingDir, { recursive: true });
  const staged = [];
  try {
    for (const patch of adoption.filePatches || []) {
      const check = resolveSafeWorkspacePath(patch.path, workspaceRoot);
      const content = typeof patch.content === 'string' ? patch.content : '';
      const expectedHash = sha256Text(content);
      const stagedPath = path.join(stagingDir, check.relPath);
      fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
      fs.writeFileSync(stagedPath, content, 'utf8');
      const actualHash = sha256Text(fs.readFileSync(stagedPath, 'utf8'));
      if (actualHash !== expectedHash) {
        throw err('io.integrity', `staging hash mismatch for ${check.relPath}`);
      }
      staged.push({ relPath: check.relPath, absTarget: check.absPath, stagedPath, appliedHash: expectedHash });
    }

    // 3. Atomically transfer verified staged files to allowed workspace paths
    const appliedFiles = [];
    for (const item of staged) {
      fs.mkdirSync(path.dirname(item.absTarget), { recursive: true });
      const tmpTarget = `${item.absTarget}.adoption.tmp`;
      fs.copyFileSync(item.stagedPath, tmpTarget);
      fs.renameSync(tmpTarget, item.absTarget);
      appliedFiles.push({ path: item.relPath, appliedHash: item.appliedHash });
    }

    return {
      backupId,
      backupDir,
      backupManifest,
      appliedFiles,
    };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

module.exports = {
  dryRunPatches,
  applyApprovedPatches,
};
