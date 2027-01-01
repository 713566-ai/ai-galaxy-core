'use strict';

// Read-only bounded repository inspection. Fact extraction is a line-oriented
// lexical/regex pass, not an AST parser: comments/strings can cause false
// positives and multiline syntax can be missed. Computed/dynamic module paths
// are never evaluated and may be reported as unsupported.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = Object.freeze({ maxFiles: 500, maxFileBytes: 1024 * 1024, maxEntries: 10000, maxDepth: 32 });
const HARD_MAX_FILES = 2000;
const HARD_MAX_FILE_BYTES = 8 * 1024 * 1024;
const HARD_MAX_ENTRIES = 20000;
const HARD_MAX_DEPTH = 64;
const SOURCE_EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
const EXCLUDED_SOURCE_DIRECTORY_NAMES = new Set(['evidence']);
const PROC_FD = '/proc/self/fd';

function isExcludedSourceRelativePath(relativePath) {
  return String(relativePath || '')
    .split(/[\\/]/)
    .some((part) => EXCLUDED_SOURCE_DIRECTORY_NAMES.has(part));
}

function createRepositoryAnalyzer(root, options = {}) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new TypeError('root must be an absolute path');
  const canonicalRoot = fs.realpathSync(root);
  const initialRootStat = fs.statSync(canonicalRoot);
  if (!initialRootStat.isDirectory()) throw new Error('root must be a directory');
  const maxFiles = positiveLimit(options.maxFiles, DEFAULTS.maxFiles, 'maxFiles');
  if (maxFiles > HARD_MAX_FILES) throw new RangeError(`maxFiles exceeds hard cap (${HARD_MAX_FILES})`);
  const maxFileBytes = positiveLimit(options.maxFileBytes, DEFAULTS.maxFileBytes, 'maxFileBytes');
  if (maxFileBytes > HARD_MAX_FILE_BYTES) throw new RangeError(`maxFileBytes exceeds hard cap (${HARD_MAX_FILE_BYTES})`);
  const maxEntries = positiveLimit(options.maxEntries, DEFAULTS.maxEntries, 'maxEntries');
  if (maxEntries > HARD_MAX_ENTRIES) throw new RangeError(`maxEntries exceeds hard cap (${HARD_MAX_ENTRIES})`);
  const maxDepth = positiveLimit(options.maxDepth, DEFAULTS.maxDepth, 'maxDepth');
  if (maxDepth > HARD_MAX_DEPTH) throw new RangeError(`maxDepth exceeds hard cap (${HARD_MAX_DEPTH})`);
  const directoryFlag = fs.constants.O_DIRECTORY;
  const noFollowFlag = fs.constants.O_NOFOLLOW;
  const nonBlockFlag = fs.constants.O_NONBLOCK;
  if (!directoryFlag || !noFollowFlag || !nonBlockFlag || !fs.existsSync(PROC_FD)) {
    throw new Error('safe descriptor-relative traversal is unavailable on this platform');
  }

  function openRoot() {
    const fd = fs.openSync(canonicalRoot, fs.constants.O_RDONLY | directoryFlag | noFollowFlag);
    try {
      const opened = fs.fstatSync(fd);
      if (!opened.isDirectory() || opened.dev !== initialRootStat.dev || opened.ino !== initialRootStat.ino) {
        throw new Error('repository root identity changed');
      }
      return fd;
    } catch (error) {
      fs.closeSync(fd);
      throw error;
    }
  }

  function openChildDirectory(parentFd, name) {
    return fs.openSync(`${PROC_FD}/${parentFd}/${name}`, fs.constants.O_RDONLY | directoryFlag | noFollowFlag);
  }

  function openRelativeFile(relativePath, sourceOnly = true) {
    const parts = validateRelative(relativePath);
    if (sourceOnly && !SOURCE_EXTENSIONS.has(path.posix.extname(parts[parts.length - 1]))) {
      throw new Error('not an eligible source file');
    }
    if (sourceOnly && parts.some((part) => EXCLUDED_SOURCE_DIRECTORY_NAMES.has(part))) {
      throw new Error('evidence directories are excluded from source analysis');
    }
    let parentFd = openRoot();
    try {
      for (const part of parts.slice(0, -1)) {
        const nextFd = openChildDirectory(parentFd, part);
        fs.closeSync(parentFd);
        parentFd = nextFd;
      }
      let fd;
      try {
        fd = fs.openSync(`${PROC_FD}/${parentFd}/${parts[parts.length - 1]}`,
          fs.constants.O_RDONLY | noFollowFlag | nonBlockFlag);
      } catch (error) {
        if (error.code === 'ELOOP') throw new Error('symlink is not eligible', { cause: error });
        throw error;
      }
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile()) throw new Error('source path is not a regular file');
        return fd;
      } catch (error) {
        fs.closeSync(fd);
        throw error;
      }
    } finally {
      fs.closeSync(parentFd);
    }
  }

  function listSourceFiles() {
    const files = [];
    let entriesSeen = 0;
    const rootFd = openRoot();
    try {
      function walk(directoryFd, prefix, depth) {
        if (depth > maxDepth) throw new Error(`directory depth exceeds limit (${maxDepth})`);
        const dir = fs.opendirSync(`${PROC_FD}/${directoryFd}`);
        try {
          let entry;
          while ((entry = dir.readSync()) !== null) {
            entriesSeen += 1;
            if (entriesSeen > maxEntries) throw new Error(`entry count exceeds limit (${maxEntries})`);
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory() && isExcludedSourceRelativePath(relative)) {
              continue;
            }
            if (entry.isDirectory()) {
              if (depth >= maxDepth) throw new Error(`directory depth exceeds limit (${maxDepth})`);
              let childFd;
              try {
                childFd = openChildDirectory(directoryFd, entry.name);
                walk(childFd, relative, depth + 1);
              } catch (error) {
                if (error.code === 'ELOOP' || error.code === 'ENOTDIR') continue;
                throw error;
              } finally {
                if (childFd !== undefined) fs.closeSync(childFd);
              }
            } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.posix.extname(entry.name))) {
              let fd;
              try {
                fd = fs.openSync(`${PROC_FD}/${directoryFd}/${entry.name}`,
                  fs.constants.O_RDONLY | noFollowFlag | nonBlockFlag);
                const stat = fs.fstatSync(fd);
                if (stat.isFile() && stat.size <= maxFileBytes) files.push(relative);
              } catch (error) {
                if (error.code !== 'ELOOP' && error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
              } finally {
                if (fd !== undefined) fs.closeSync(fd);
              }
              if (files.length > maxFiles) throw new Error(`file count exceeds limit (${maxFiles})`);
            }
          }
        } finally {
          dir.closeSync();
        }
      }
      walk(rootFd, '', 0);
    } finally {
      fs.closeSync(rootFd);
    }
    return files.sort();
  }

  function readFile(relativePath) {
    return readBoundedFile(relativePath, true);
  }

  function readArtifact(relativePath) {
    return readBoundedFile(relativePath, false);
  }

  function readBoundedFile(relativePath, sourceOnly) {
    return readBoundedBytes(relativePath, sourceOnly).toString('utf8');
  }

  function readBoundedBytes(relativePath, sourceOnly) {
    const fd = openRelativeFile(relativePath, sourceOnly);
    try {
      if (fs.fstatSync(fd).size > maxFileBytes) throw new Error(`file exceeds byte limit (${maxFileBytes})`);
      const chunks = [];
      let total = 0;
      const chunk = Buffer.allocUnsafe(Math.min(8192, maxFileBytes + 1));
      while (true) {
        const read = fs.readSync(fd, chunk, 0, Math.min(chunk.length, maxFileBytes + 1 - total), null);
        if (read === 0) break;
        total += read;
        if (total > maxFileBytes) throw new Error(`file exceeds byte limit (${maxFileBytes})`);
        chunks.push(Buffer.from(chunk.subarray(0, read)));
      }
      return Buffer.concat(chunks, total);
    } finally {
      fs.closeSync(fd);
    }
  }

  function analyzeFile(relativePath) {
    return extractModuleFacts(readFile(relativePath));
  }

  function artifactDigest(relativePath) {
    const bytes = readBoundedBytes(relativePath, false);
    return {
      path: relativePath,
      digest: crypto.createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    };
  }

  return Object.freeze({
    root: canonicalRoot, listSourceFiles, readFile, readArtifact, artifactDigest, analyzeFile,
  });

  function validateRelative(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath) ||
        relativePath.includes('\0') || /^[A-Za-z]:/.test(relativePath) ||
        relativePath.split(/[\\/]/).some((part) => part === '..')) {
      throw new Error('path must be a non-empty confined relative path');
    }
    const parts = relativePath.split(/[\\/]/).filter((part) => part && part !== '.');
    if (!parts.length) throw new Error('path must identify a file');
    return parts;
  }
}

function positiveLimit(value, fallback, name) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive safe integer`);
  return value;
}

function extractModuleFacts(source) {
  if (typeof source !== 'string') throw new TypeError('source must be a string');
  const facts = { imports: [], exports: [], declarations: [], unsupported: [] };
  source.split(/\r?\n/).forEach((text, index) => {
    const line = index + 1;
    for (const match of text.matchAll(/\brequire\s*\(\s*(['"])([^'"\\\n]+)\1\s*\)/g)) {
      facts.imports.push({ type: 'require', value: match[2], line });
    }
    for (const match of text.matchAll(/\bimport\s+(?:[^'"]*?\s+from\s*)?(['"])([^'"\\\n]+)\1/g)) {
      facts.imports.push({ type: 'import', value: match[2], line });
    }
    const importStatement = /\bimport\b/.test(text);
    const dynamicImport = /\bimport\s*\(/.test(text);
    if (importStatement && (dynamicImport ||
        !/\bimport\s+(?:[^'"]*?\s+from\s*)?(['"])[^'"\\\n]+\1/.test(text) &&
        !/^\s*import\s+[^'"]/.test(text))) {
      facts.unsupported.push({ type: 'non-literal-or-unrecognized-module-syntax', line });
    }
    for (const match of text.matchAll(/\b(module\.exports|exports(?:\.[A-Za-z_$][\w$]*|\[['"][^'"]+['"]\]))\s*=/g)) {
      facts.exports.push({ type: match[1].startsWith('module.') ? 'module.exports' : 'exports', value: match[1], line });
    }
    for (const match of text.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) facts.declarations.push({ type: 'class', value: match[1], line });
    for (const match of text.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) facts.declarations.push({ type: 'function', value: match[1], line });
  });
  return facts;
}

module.exports = {
  createRepositoryAnalyzer,
  extractModuleFacts,
  isExcludedSourceRelativePath,
  EXCLUDED_SOURCE_DIRECTORY_NAMES,
  HARD_MAX_FILES,
  HARD_MAX_FILE_BYTES,
  HARD_MAX_ENTRIES,
  HARD_MAX_DEPTH,
};
