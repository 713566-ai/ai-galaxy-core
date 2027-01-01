'use strict';

const fs = require('fs');
const path = require('path');
const { err } = require('../../../../kernel/errors');

const FORBIDDEN_SEGMENTS = new Set(['.git', 'node_modules', '.env', '.ssh', 'legacy', 'kernel', 'persistence']);

function _assertCleanRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw err('security.path_invalid', 'relative path must be a non-empty string');
  }
  if (relPath.includes('\0')) {
    throw err('security.path_invalid', 'null byte in path is forbidden');
  }
  if (path.isAbsolute(relPath)) {
    throw err('security.path_traversal', 'absolute paths are forbidden inside product workspace');
  }
  const normalized = path.posix.normalize(relPath.replace(/\\/g, '/'));
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw err('security.path_traversal', `path traversal detected: ${relPath}`);
  }
  const parts = normalized.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw err('security.path_traversal', `invalid path segment: ${part}`);
    }
    if (FORBIDDEN_SEGMENTS.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env')) {
      throw err('security.forbidden_target', `forbidden target path segment: ${part}`);
    }
  }
  return parts.join('/');
}

class WorkspaceGuard {
  constructor(config) {
    this.config = config;
    this.workspaceRoot = path.resolve(config.workspaceRoot);
  }

  getProductWorkspace(productId) {
    if (typeof productId !== 'string' || !/^[a-zA-Z0-9_-]{3,80}$/.test(productId)) {
      throw err('validation.invalid', `invalid productId for workspace: ${productId}`);
    }
    const dir = path.resolve(this.workspaceRoot, productId);
    if (!dir.startsWith(this.workspaceRoot + path.sep)) {
      throw err('security.path_traversal', 'product workspace escaped workspaceRoot');
    }
    return dir;
  }

  ensureProductWorkspace(productId) {
    fs.mkdirSync(this.workspaceRoot, { recursive: true });
    const rootReal = fs.realpathSync(this.workspaceRoot);
    const dir = this.getProductWorkspace(productId);
    fs.mkdirSync(dir, { recursive: true });
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink()) {
      throw err('security.symlink_escape', 'product workspace cannot be a symlink');
    }
    const dirReal = fs.realpathSync(dir);
    if (!dirReal.startsWith(rootReal + path.sep)) {
      throw err('security.symlink_escape', 'product workspace realpath escaped workspaceRoot');
    }
    return dirReal;
  }

  resolveSafePath(productId, relPath) {
    const cleanRel = _assertCleanRelPath(relPath);
    const wsDir = this.ensureProductWorkspace(productId);
    const resolved = path.resolve(wsDir, cleanRel);
    if (resolved !== wsDir && !resolved.startsWith(wsDir + path.sep)) {
      throw err('security.path_traversal', `path escaped workspace: ${relPath}`);
    }

    // Check every existing segment along the path for symlinks
    const parts = cleanRel.split('/');
    let cur = wsDir;
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      if (fs.existsSync(cur)) {
        const st = fs.lstatSync(cur);
        if (st.isSymbolicLink()) {
          throw err('security.symlink_escape', `symlink detected inside workspace path: ${relPath}`);
        }
        const real = fs.realpathSync(cur);
        if (!real.startsWith(wsDir + path.sep) && real !== wsDir) {
          throw err('security.symlink_escape', `symlink target outside workspace: ${relPath}`);
        }
      }
    }
    return { wsDir, absPath: resolved, relPath: cleanRel };
  }

  writeSafeFile(productId, relPath, content) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    if (buf.length > this.config.maxFileBytes) {
      throw err('limit.exceeded', `file ${relPath} size ${buf.length} exceeds maxFileBytes (${this.config.maxFileBytes})`);
    }
    const { wsDir, absPath, relPath: cleanRel } = this.resolveSafePath(productId, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    // Re-verify parent directory is not a symlink
    const parentReal = fs.realpathSync(path.dirname(absPath));
    if (parentReal !== wsDir && !parentReal.startsWith(wsDir + path.sep)) {
      throw err('security.symlink_escape', 'parent directory escaped workspace');
    }
    const tmp = `${absPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, absPath);
    return { absPath, relPath: cleanRel, size: buf.length };
  }

  readSafeFile(productId, relPath) {
    const { absPath, relPath: cleanRel } = this.resolveSafePath(productId, relPath);
    if (!fs.existsSync(absPath)) return null;
    const st = fs.lstatSync(absPath);
    if (st.isSymbolicLink()) {
      throw err('security.symlink_escape', `cannot read symlink: ${relPath}`);
    }
    return { relPath: cleanRel, content: fs.readFileSync(absPath, 'utf8'), size: st.size };
  }
}

module.exports = { WorkspaceGuard };
