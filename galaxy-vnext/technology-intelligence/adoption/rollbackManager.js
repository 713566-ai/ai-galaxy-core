'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../kernel/errors');
const { sha256Text } = require('./adoptionSchema');
const { resolveSafeWorkspacePath } = require('./adoptionPolicy');

function executeRollback(adoption, workspaceRoot, nowMs = Date.now()) {
  const backupManifest = Array.isArray(adoption.backupManifest) ? adoption.backupManifest : [];
  const appliedFiles = Array.isArray(adoption.appliedFiles) ? adoption.appliedFiles : [];

  if (appliedFiles.length === 0 && backupManifest.length === 0) {
    throw err('validation.invalid', 'no applied files or backup manifest available for rollback');
  }

  // 1. Check for newer user changes & verify backup integrity BEFORE modifying any file
  for (const applied of appliedFiles) {
    const check = resolveSafeWorkspacePath(applied.path, workspaceRoot);
    if (!check.safe) throw err('auth.forbidden', `unsafe rollback path: ${applied.path}`);
    if (fs.existsSync(check.absPath)) {
      const currentHash = sha256Text(fs.readFileSync(check.absPath, 'utf8'));
      if (currentHash !== applied.appliedHash) {
        throw err(
          'validation.conflict',
          `rollback aborted: ${applied.path} has newer modifications since adoption`,
          { path: applied.path, expectedHash: applied.appliedHash, currentHash }
        );
      }
    }
  }

  for (const bk of backupManifest) {
    if (bk.existed) {
      if (!bk.backupFile || !fs.existsSync(bk.backupFile)) {
        throw err('io.integrity', `backup file missing for ${bk.path}`);
      }
      const bkHash = sha256Text(fs.readFileSync(bk.backupFile, 'utf8'));
      if (bkHash !== bk.originalHash) {
        throw err('io.integrity', `backup integrity mismatch for ${bk.path}`);
      }
    }
  }

  // 2. Restore original files (never deleting backup files)
  const restored = [];
  for (const bk of backupManifest) {
    const check = resolveSafeWorkspacePath(bk.path, workspaceRoot);
    if (bk.existed) {
      fs.mkdirSync(path.dirname(check.absPath), { recursive: true });
      const tmp = `${check.absPath}.rollback.tmp`;
      fs.copyFileSync(bk.backupFile, tmp);
      fs.renameSync(tmp, check.absPath);
      restored.push({ path: bk.path, action: 'restored_from_backup' });
    } else if (fs.existsSync(check.absPath)) {
      fs.unlinkSync(check.absPath);
      restored.push({ path: bk.path, action: 'removed_newly_created_file' });
    }
  }

  return {
    rolledBack: true,
    restoredFiles: restored,
    backupsPreserved: true,
    rolledBackAt: new Date(nowMs).toISOString(),
  };
}

module.exports = { executeRollback };
