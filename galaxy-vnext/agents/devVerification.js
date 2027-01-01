'use strict';

const fs = require('fs');
const path = require('path');
const { hashObject } = require('../kernel/canonical');
const { CAPS } = require('./constants');
const { deterministicId, shortText } = require('./state');
const { CATALOG_BY_PATH } = require('./moduleCatalog');

const MAX_SOURCE_BYTES = 256 * 1024;
const FORBIDDEN_PATTERNS = Object.freeze([
  /\beval\s*\(/, /\bnew\s+Function\s*\(/,
  /\bchild_process\b/, /\brequire\s*\(\s*[^'"`\s)]/,
]);
// Determinism rules apply only to simulation/agent code; runtime bootstrap may use them safely.
const DETERMINISM_LAYERS = Object.freeze(['agents', 'commands', 'domain', 'kernel']);
const DETERMINISM_PATTERNS = Object.freeze([/\bMath\.random\s*\(/, /\bprocess\.exit\s*\(/]);

function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        out += src[i];
        if (src[i] === quote) { i += 1; break; }
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// Balanced delimiter check that ignores JS strings, regex literals and comments.
function checkSyntaxBalance(src) {
  const stack = [];
  const pairs = { ')': '(', ']': '[', '}': '{' };
  let i = 0;
  let prevSignificant = '';
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === quote) { i += 1; break; }
        i += 1;
      }
      prevSignificant = quote;
      continue;
    }
    // Regex literal heuristic: '/' after expression-start token.
    if (ch === '/' && /^(|[=(,:!&|?;{}[\-+*%^~]|return|throw|case|typeof|instanceof|in|of)$/.test(prevSignificant)) {
      i += 1;
      let inClass = false;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) { i += 1; break; }
        else if (src[i] === '\n') break;
        i += 1;
      }
      while (i < src.length && /[gimsuy]/.test(src[i])) i += 1;
      prevSignificant = '/';
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') stack.push(ch);
    else if (pairs[ch]) {
      if (stack.pop() !== pairs[ch]) return false;
    }
    if (!/\s/.test(ch)) prevSignificant = /^[A-Za-z0-9_$]$/.test(ch) ? prevSignificant + ch : ch;
    if (/\s/.test(ch)) prevSignificant = ch;
    i += 1;
  }
  return stack.length === 0;
}

function checkForbiddenPatterns(src) {
  const code = stripComments(src);
  return !FORBIDDEN_PATTERNS.some(re => re.test(code));
}

function checkDeterminism(src, layer) {
  if (!DETERMINISM_LAYERS.includes(layer)) return true;
  const code = stripComments(src);
  return !DETERMINISM_PATTERNS.some(re => re.test(code));
}

function resolveSafeTarget(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.startsWith('galaxy-vnext/')) return null;
  if (targetPath.includes('..') || targetPath.includes('\\') || path.isAbsolute(targetPath)) return null;
  if (!/^galaxy-vnext\/[A-Za-z0-9_./-]+\.js$/.test(targetPath)) return null;
  return path.resolve(__dirname, '..', '..', targetPath);
}

/**
 * Read-only deterministic static verification of a DevAgent proposal.
 * Never executes code, never writes files, never mutates WorldState.
 */
function verifyProposal(state, ac, proposalId, tick) {
  const proposal = ac.dev.proposals[proposalId];
  if (!proposal) throw new Error('proposal not found');
  const spec = ac.dev.specs[proposal.specId];
  const moduleDef = CATALOG_BY_PATH[proposal.targetPath];
  const checks = [];
  let verifiedHash = null;

  checks.push({
    name: 'catalog_reference',
    passed: !!moduleDef,
    detail: moduleDef ? moduleDef.id : 'targetPath not in read-only module catalog',
  });
  checks.push({
    name: 'spec_reference',
    passed: !!spec && spec.moduleId === (moduleDef && moduleDef.id),
    detail: spec ? spec.id : 'spec missing or module mismatch',
  });
  const intentText = `${proposal.title} ${proposal.intent}`;
  checks.push({
    name: 'allowed_intent',
    passed: !!moduleDef && moduleDef.allowedIntents.includes(proposal.intent),
    detail: proposal.intent,
  });
  checks.push({
    name: 'diff_integrity',
    passed: proposal.diffHash === hashObject({ targetPath: proposal.targetPath, specId: proposal.specId, intent: proposal.intent, title: proposal.title }),
    detail: 'canonical proposal hash',
  });
  checks.push({
    name: 'no_kernel_bypass',
    passed: !/(bypass_kernel|direct_state_write|disable_auth|skip_validation|eval\s*\()/i.test(intentText),
    detail: 'forbidden intent directives',
  });

  const absPath = resolveSafeTarget(proposal.targetPath);
  if (absPath) {
    try {
      const src = fs.readFileSync(absPath, 'utf8');
      if (Buffer.byteLength(src, 'utf8') > MAX_SOURCE_BYTES) throw new Error('source too large');
      verifiedHash = hashObject(src);
      checks.push({ name: 'target_readable', passed: true, detail: `bytes=${Buffer.byteLength(src, 'utf8')}` });
      checks.push({ name: 'syntax_balance', passed: checkSyntaxBalance(src), detail: 'delimiter balance' });
      checks.push({ name: 'forbidden_patterns', passed: checkForbiddenPatterns(src), detail: 'no eval/new Function/child_process/dynamic require' });
      checks.push({ name: 'determinism', passed: checkDeterminism(src, moduleDef.layer), detail: 'no Math.random/process.exit in simulation code' });
    } catch (e) {
      checks.push({ name: 'target_readable', passed: false, detail: String(e.code || e.message) });
    }
  } else {
    checks.push({ name: 'target_path_safety', passed: false, detail: 'unsafe target path' });
  }

  // Registered dev tools contribute additional read-only static checks.
  for (const tool of Object.values(ac.dev.tools || {})) {
    if (tool.status !== 'active') continue;
    if (tool.check === 'acceptance_criteria') {
      checks.push({
        name: `tool:${tool.name}`,
        passed: !!spec && Array.isArray(spec.acceptanceCriteria) && spec.acceptanceCriteria.length >= 2,
        detail: 'spec has measurable acceptance criteria',
      });
    }
  }

  const passed = checks.filter(c => c.passed).length;
  const failed = checks.length - passed;
  const seq = ac.dev.metrics ? ac.dev.metrics.testsRun : Object.keys(ac.dev.testReports).length;
  let reportId = deterministicId('test', proposalId, tick, seq);
  let salt = seq;
  while (ac.dev.testReports[reportId]) {
    reportId = deterministicId('test', proposalId, tick, ++salt);
  }
  const report = {
    id: reportId,
    proposalId,
    specId: proposal.specId,
    tick,
    seq,
    checks,
    passed,
    failed,
    ok: failed === 0,
    verifiedHash,
    verifier: 'static-readonly-v1',
  };
  ac.dev.testReports[report.id] = report;
  pruneTestReports(ac, CAPS.DEV_TEST_REPORTS);
  return report;
}

/**
 * Deterministically prunes oldest unreferenced testReports by (tick, seq, id).
 * Reports still referenced by existing proposals are preserved.
 */
function pruneTestReports(ac, maxKeep = CAPS.DEV_TEST_REPORTS) {
  if (!ac || !ac.dev || !ac.dev.testReports) return 0;
  const total = Object.keys(ac.dev.testReports).length;
  if (total <= maxKeep) return 0;
  const referenced = new Set(
    Object.values(ac.dev.proposals || {}).map(p => p.testReportId).filter(Boolean)
  );
  const candidates = Object.values(ac.dev.testReports)
    .filter(r => !referenced.has(r.id))
    .sort((a, b) => (a.tick - b.tick) || ((a.seq ?? 0) - (b.seq ?? 0)) || a.id.localeCompare(b.id));
  let removed = 0;
  const excess = total - maxKeep;
  for (let i = 0; i < candidates.length && removed < excess; i++) {
    delete ac.dev.testReports[candidates[i].id];
    removed += 1;
  }
  return removed;
}

module.exports = { verifyProposal, pruneTestReports, checkSyntaxBalance, checkForbiddenPatterns, checkDeterminism, stripComments, resolveSafeTarget };
