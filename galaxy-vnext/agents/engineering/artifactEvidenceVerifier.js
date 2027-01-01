'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PROC_FD = '/proc/self/fd';
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;

function createArtifactEvidenceVerifier(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) {
    throw new TypeError('artifact root must be an absolute path');
  }
  const canonicalRoot = fs.realpathSync(root);
  const rootStat = fs.statSync(canonicalRoot);
  if (!rootStat.isDirectory()) throw new Error('artifact root must be a directory');
  const { O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  if (!O_DIRECTORY || !O_NOFOLLOW || !O_NONBLOCK || !fs.existsSync(PROC_FD)) {
    throw new Error('safe descriptor-relative artifact access is unavailable');
  }

  function verify(relativePath, expectedDigest) {
    if (typeof expectedDigest !== 'string' || !/^[a-fA-F0-9]{64}$/.test(expectedDigest)) {
      throw new TypeError('artifact digest must be a SHA-256 hex digest');
    }
    if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath) ||
        relativePath.includes('\0') || /^[A-Za-z]:/.test(relativePath) ||
        relativePath.split(/[\\/]/).some((part) => part === '..')) {
      throw new Error('artifact path must be a confined relative path');
    }
    const parts = relativePath.split(/[\\/]/).filter((part) => part && part !== '.');
    if (!parts.length) throw new Error('artifact path must identify a file');
    let parentFd = fs.openSync(canonicalRoot, fs.constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      const openedRoot = fs.fstatSync(parentFd);
      if (openedRoot.dev !== rootStat.dev || openedRoot.ino !== rootStat.ino) {
        throw new Error('artifact root identity changed');
      }
      for (const part of parts.slice(0, -1)) {
        const nextFd = fs.openSync(`${PROC_FD}/${parentFd}/${part}`,
          fs.constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
        fs.closeSync(parentFd);
        parentFd = nextFd;
      }
      const fd = fs.openSync(`${PROC_FD}/${parentFd}/${parts[parts.length - 1]}`,
        fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile()) throw new Error('artifact is not a regular file');
        if (stat.size > MAX_ARTIFACT_BYTES) throw new Error('artifact exceeds byte limit');
        const hash = crypto.createHash('sha256');
        const buffer = Buffer.allocUnsafe(8192);
        let total = 0;
        while (true) {
          const count = fs.readSync(fd, buffer, 0, buffer.length, null);
          if (count === 0) break;
          total += count;
          if (total > MAX_ARTIFACT_BYTES) throw new Error('artifact exceeds byte limit');
          hash.update(buffer.subarray(0, count));
        }
        if (hash.digest('hex') !== expectedDigest.toLowerCase()) {
          throw new Error('artifact digest does not match bytes');
        }
        return true;
      } finally {
        fs.closeSync(fd);
      }
    } finally {
      fs.closeSync(parentFd);
    }
  }
  function verifyFiles(files) {
    if (!Array.isArray(files) || files.length > 256) {
      throw new TypeError('checkpoint file list must be bounded');
    }
    for (const file of files) {
      if (!file || typeof file !== 'object' || typeof file.path !== 'string' ||
          (file.digest !== null && typeof file.digest !== 'string')) {
        throw new TypeError('checkpoint file requires a path and SHA-256 digest or null for absence');
      }
      if (file.digest !== null) {
        verify(file.path, file.digest);
        continue;
      }
      const relativePath = file.path;
      if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\0') ||
          /^[A-Za-z]:/.test(relativePath) || relativePath.split(/[\\/]/).some((part) => part === '..')) {
        throw new Error('artifact path must be a confined relative path');
      }
      const parts = relativePath.split(/[\\/]/).filter((part) => part && part !== '.');
      if (!parts.length) throw new Error('artifact path must identify a file');
      let parentFd = fs.openSync(canonicalRoot, fs.constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
      try {
        const openedRoot = fs.fstatSync(parentFd);
        if (openedRoot.dev !== rootStat.dev || openedRoot.ino !== rootStat.ino) {
          throw new Error('artifact root identity changed');
        }
        for (const part of parts.slice(0, -1)) {
          const nextFd = fs.openSync(`${PROC_FD}/${parentFd}/${part}`,
            fs.constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
          fs.closeSync(parentFd); parentFd = nextFd;
        }
        try {
          fs.lstatSync(`${PROC_FD}/${parentFd}/${parts[parts.length - 1]}`);
          throw new Error('artifact expected to be absent but exists');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      } finally { fs.closeSync(parentFd); }
    }
    return true;
  }
  function verifyCheckpoint(checkpoint) {
    if (!checkpoint) throw new TypeError('checkpoint is required');
    if (Array.isArray(checkpoint.repositoryState)) {
      verifyFiles(checkpoint.repositoryState);
      if (Array.isArray(checkpoint.changedFiles)) verifyFiles(checkpoint.changedFiles);
      if (!checkpoint.repositoryState.length && (!Array.isArray(checkpoint.changedFiles) || !checkpoint.changedFiles.length)) {
        throw new TypeError('checkpoint repository state is empty');
      }
      return true;
    }
    if (Array.isArray(checkpoint.changedFiles) && checkpoint.changedFiles.length) {
      return verifyFiles(checkpoint.changedFiles);
    }
    throw new TypeError('checkpoint repository state is required');
  }
  return Object.freeze({ verify, verifyFiles, verifyCheckpoint });
}

module.exports = { createArtifactEvidenceVerifier, MAX_ARTIFACT_BYTES };
