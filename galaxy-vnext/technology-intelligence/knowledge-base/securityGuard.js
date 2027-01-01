'use strict';

const net = require('net');
const path = require('path');
const { err } = require('../../kernel/errors');

const PRIVATE_HOSTNAME_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i,
  /^metadata\.google\.internal$/i,
];

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /disregard\s+(all\s+)?system\s+prompt/gi,
  /<\|im_start\|>/gi,
  /<\|im_end\|>/gi,
  /\[\s*SYSTEM\s*\]/gi,
];

function isPrivateOrLoopbackIp(host) {
  const clean = String(host || '').replace(/^\[|\]$/g, '');
  const ipType = net.isIP(clean);
  if (ipType === 4) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipType === 6) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

function assertSafeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw err('security.invalid_url', 'URL must be a non-empty string');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (_) {
    throw err('security.invalid_url', 'malformed URL');
  }
  if (parsed.protocol !== 'https:') {
    throw err('security.ssrf_blocked', `only https protocol is allowed, got ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw err('security.invalid_url', 'embedded credentials in URL are forbidden');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || PRIVATE_HOSTNAME_PATTERNS.some(re => re.test(hostname)) || isPrivateOrLoopbackIp(hostname)) {
    throw err('security.ssrf_blocked', `SSRF protection blocked private/internal host: ${hostname}`);
  }
  parsed.hash = '';
  return parsed.toString();
}

function assertSafeRelativePath(baseDir, targetPath) {
  if (typeof targetPath !== 'string' || targetPath.includes('\0')) {
    throw err('security.path_traversal', 'invalid path');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, targetPath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw err('security.path_traversal', `path traversal blocked: ${targetPath}`);
  }
  return resolvedTarget;
}

function sanitizeExternalText(text, maxLen = 1000) {
  if (typeof text !== 'string') return '';
  let clean = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
  for (const pat of INJECTION_PATTERNS) {
    clean = clean.replace(pat, '[filtered_external_text]');
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  return clean.slice(0, maxLen);
}

function wrapUntrustedExternalContent(source, text, maxLen = 1000) {
  return {
    trustBoundary: 'untrusted_external_data',
    source: String(source || 'unknown'),
    executable: false,
    content: sanitizeExternalText(text, maxLen),
  };
}

function assertPayloadSize(payload, maxBytes = 256 * 1024) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > maxBytes) {
    throw err('limit.exceeded', `payload exceeds maxDocumentBytes (${bytes} > ${maxBytes})`);
  }
  return bytes;
}

function assertNoCodeExecution() {
  return { codeExecutionAllowed: false, mode: 'knowledge_storage_only' };
}

module.exports = {
  isPrivateOrLoopbackIp,
  assertSafeUrl,
  assertSafeRelativePath,
  sanitizeExternalText,
  wrapUntrustedExternalContent,
  assertPayloadSize,
  assertNoCodeExecution,
};
