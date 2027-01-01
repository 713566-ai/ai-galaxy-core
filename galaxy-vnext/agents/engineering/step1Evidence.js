'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function nowIso(now) {
  const value = now === undefined ? new Date() : now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(value.getTime())) throw new TypeError('evidence date is invalid');
  return value.toISOString();
}

function createEvidenceRecord(body, metadata = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new TypeError('evidence body must be an object');
  }
  const relatedSourceFiles = Array.isArray(metadata.relatedSourceFiles)
    ? metadata.relatedSourceFiles.slice().sort()
    : [];
  const recordMetadata = {
    purpose: String(metadata.purpose || 'Step 1 execution-cycle automation evidence'),
    date: nowIso(metadata.date),
    sourceData: metadata.sourceData === undefined ? null : metadata.sourceData,
    relatedSourceFiles,
    evidentiaryStatus: String(metadata.evidentiaryStatus || 'UNVERIFIED'),
    mockUsed: metadata.mockUsed === undefined ? null : metadata.mockUsed,
    hashAlgorithm: 'sha256',
  };
  const content = { ...body, metadata: recordMetadata };
  recordMetadata.contentSha256 = sha256(JSON.stringify(content));
  return content;
}

function writeEvidenceJson(filePath, body, metadata = {}, options = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('evidence file path must be absolute');
  }
  if (options.overwrite !== true && fs.existsSync(filePath)) {
    throw new Error(`evidence file already exists and will not be overwritten: ${filePath}`);
  }
  const record = createEvidenceRecord(body, metadata);
  const directory = path.dirname(filePath);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(record, null, 2) + '\n';
  const temp = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, serialized);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, filePath);
    try {
      const dirFd = fs.openSync(directory, 'r');
      try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
    } catch (_) {}
  } catch (error) {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
    try { fs.unlinkSync(temp); } catch (_) {}
    throw error;
  }
  return record;
}

function fileSha256(filePath) {
  return sha256(fs.readFileSync(filePath));
}

module.exports = {
  sha256,
  nowIso,
  createEvidenceRecord,
  writeEvidenceJson,
  fileSha256,
};
