'use strict';

// Stage 4.1: automatic real focused-test verification in a task workspace.
// Focused tests are local feedback only. They are never registered as an
// approved integration suite and never change APPROVED_SUITES.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { spawnSync } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TEST_FILES = 256;
const MAX_SCAN_BYTES = 256 * 1024;
const MAX_OUTPUT_CHARS = 8192;
const TEST_PATH_PATTERN = /(^tests\/)|\.(?:test|spec)\.[cm]?js$/i;
const JS_PATTERN = /\.[cm]?js$/i;
const ASSERTION_COUNTER_PATH = path.resolve(__dirname, 'assertionCounterHook.js');

function sha256(value) {
  return require('node:crypto').createHash('sha256').update(value).digest('hex');
}

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    !path.isAbsolute(value) && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..');
}

function insideWorkspace(workspacePath, relativePath) {
  if (!safeRelative(relativePath)) return null;
  const root = path.resolve(workspacePath);
  const candidate = path.resolve(root, relativePath);
  if (candidate !== root && candidate.startsWith(`${root}${path.sep}`)) return candidate;
  return null;
}

function normalizeChangedFiles(changedFiles) {
  if (!Array.isArray(changedFiles)) throw new TypeError('changedFiles must be an array');
  const seen = new Set();
  const result = [];
  for (const item of changedFiles) {
    const filePath = typeof item === 'string' ? item : item && item.path;
    if (!safeRelative(filePath) || seen.has(filePath)) continue;
    seen.add(filePath);
    result.push(typeof item === 'string' ? { path: filePath, kind: 'modified' } : { ...item, path: filePath });
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

function listWorkspaceFiles(workspacePath) {
  const files = [];
  if (!fs.existsSync(workspacePath)) return files;
  const root = path.resolve(workspacePath);
  function visit(absoluteDirectory, relativeDirectory) {
    for (const name of fs.readdirSync(absoluteDirectory).sort()) {
      if (name === '.git' || name === 'node_modules') continue;
      const absolute = path.join(absoluteDirectory, name);
      const relative = relativeDirectory ? `${relativeDirectory}/${name}` : name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) visit(absolute, relative);
      else if (stat.isFile() && files.length < MAX_TEST_FILES && JS_PATTERN.test(relative)) {
        files.push({ relative, absolute, size: stat.size });
      }
    }
  }
  visit(root, '');
  return files;
}

function normalizedImportCandidates(fromTestPath, specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith('.')) return [];
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromTestPath), specifier));
  if (base.startsWith('../') || base === '..') return [];
  if (/\.[cm]?js$/i.test(base)) return [base];
  return [`${base}.js`, `${base}.cjs`, `${base}.mjs`, `${base}/index.js`];
}

function importedSpecifiers(source) {
  const result = [];
  const pattern = /(?:require\s*\(\s*|from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match[1].startsWith('.')) result.push(match[1]);
  }
  return result;
}

function namingCandidates(changedPath) {
  if (!JS_PATTERN.test(changedPath)) return [];
  const normalized = changedPath.replace(/\.[cm]?js$/i, '');
  const base = path.posix.basename(normalized);
  const directory = path.posix.dirname(normalized);
  const candidates = [
    `tests/${base}.test.js`,
    `tests/${base}.spec.js`,
    `tests/${base}.js`,
    `${directory}/${base}.test.js`,
    `${directory}/__tests__/${base}.test.js`,
  ];
  return Array.from(new Set(candidates.map((entry) => path.posix.normalize(entry))));
}

function selectFocusedTests(options = {}) {
  const workspacePath = options.workspacePath;
  if (typeof workspacePath !== 'string' || !path.isAbsolute(workspacePath)) {
    throw new TypeError('workspacePath must be an absolute path');
  }
  const changedFiles = normalizeChangedFiles(options.changedFiles || []);
  const explicitTests = Array.isArray(options.explicitTests) ? options.explicitTests : [];
  const testMap = options.testMap && typeof options.testMap === 'object' ? options.testMap : {};
  const reasonsByPath = new Map();
  function add(testPath, reason) {
    if (!safeRelative(testPath)) return;
    const absolute = insideWorkspace(workspacePath, testPath);
    if (!absolute) return;
    let stat;
    try { stat = fs.lstatSync(absolute); } catch (_) { return; }
    if (!stat.isFile() || stat.isSymbolicLink()) return;
    if (!reasonsByPath.has(testPath)) reasonsByPath.set(testPath, new Set());
    reasonsByPath.get(testPath).add(reason);
  }

  for (const testPath of explicitTests) add(testPath, 'explicit_task_focused_tests');
  for (const changed of changedFiles) {
    if (Array.isArray(testMap[changed.path])) {
      for (const mapped of testMap[changed.path]) add(mapped, `configured_test_mapping:${changed.path}`);
    }
    if (TEST_PATH_PATTERN.test(changed.path)) {
      add(changed.path, 'changed_test_file');
      continue;
    }
    if (!JS_PATTERN.test(changed.path)) continue;
    for (const candidate of namingCandidates(changed.path)) {
      add(candidate, `test_naming_convention:${changed.path}`);
    }
  }

  const sourceChanged = changedFiles.filter((entry) => JS_PATTERN.test(entry.path) && !TEST_PATH_PATTERN.test(entry.path));
  if (sourceChanged.length) {
    const sourcePaths = new Set(sourceChanged.map((entry) => entry.path));
    for (const file of listWorkspaceFiles(workspacePath)) {
      if (!TEST_PATH_PATTERN.test(file.relative) || file.size > MAX_SCAN_BYTES) continue;
      let text;
      try { text = fs.readFileSync(file.absolute, 'utf8'); } catch (_) { continue; }
      for (const specifier of importedSpecifiers(text)) {
        for (const candidate of normalizedImportCandidates(file.relative, specifier)) {
          if (sourcePaths.has(candidate)) {
            add(file.relative, `test_imports_changed_file:${candidate}`);
          }
        }
      }
    }
  }

  return Array.from(reasonsByPath.entries())
    .map(([testPath, reasons]) => {
      const sortedReasons = Array.from(reasons).sort();
      return { path: testPath, reasons: sortedReasons, selectionReason: sortedReasons.join('; ') };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

function truncate(value) {
  const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  return text.length <= MAX_OUTPUT_CHARS ? text : `${text.slice(0, MAX_OUTPUT_CHARS)}...[truncated]`;
}

function defaultMockDisclosure(override) {
  if (!override) {
    return {
      used: false,
      specifics: [],
      verificationMocked: false,
      disclosure: 'No mock, stub, or synthetic test result is used by focused test selection or execution; each selected test runs in a real Node child process.',
    };
  }
  return {
    used: override.used === true,
    specifics: Array.isArray(override.specifics) ? override.specifics.slice() : [],
    verificationMocked: override.verificationMocked === true,
    disclosure: String(override.disclosure || 'Explicit caller-provided mock disclosure.'),
  };
}

function runFocusedVerification(options = {}) {
  const workspacePath = options.workspacePath;
  const taskId = options.taskId;
  if (typeof workspacePath !== 'string' || !path.isAbsolute(workspacePath)) {
    throw new TypeError('workspacePath must be an absolute path');
  }
  if (typeof taskId !== 'string' || !taskId) throw new TypeError('taskId is required');
  const timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
    throw new TypeError('timeoutMs is invalid');
  }
  const spawnImpl = options.spawnSync || spawnSync;
  const nodeExecutable = options.nodeExecutable || process.execPath;
  const assertionCounterPath = options.assertionCounterPath || ASSERTION_COUNTER_PATH;
  const changedFiles = normalizeChangedFiles(options.changedFiles || []);
  const selected = selectFocusedTests({
    workspacePath,
    changedFiles,
    explicitTests: options.explicitTests,
    testMap: options.testMap,
  });
  const mockUsed = defaultMockDisclosure(options.mockUsed);
  const timestamp = typeof options.now === 'function'
    ? new Date(options.now()).toISOString()
    : new Date().toISOString();
  const selectedTests = [];
  let totalAssertions = null;
  let failedCount = 0;

  for (const entry of selected) {
    const testAbsolute = insideWorkspace(workspacePath, entry.path);
    if (!testAbsolute) {
      failedCount += 1;
      selectedTests.push({
        path: entry.path, reasons: entry.reasons, selectionReason: entry.selectionReason,
        command: null, passed: false, exitCode: null, assertions: null,
        error: 'focused_test_path_escape',
      });
      continue;
    }
    const countDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-step1-assert-'));
    const countFile = path.join(countDirectory, 'counts.json');
    const env = {};
    for (const name of ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL']) {
      if (process.env[name] !== undefined) env[name] = process.env[name];
    }
    env.STEP1_ASSERTION_COUNT_FILE = countFile;
    const started = performance.now();
    const result = spawnImpl(nodeExecutable, ['-r', assertionCounterPath, testAbsolute], {
      cwd: workspacePath,
      shell: false,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      env,
    });
    const durationMs = Math.max(0, Math.round(performance.now() - started));
    let assertionData = null;
    try {
      if (fs.existsSync(countFile)) assertionData = JSON.parse(fs.readFileSync(countFile, 'utf8'));
    } catch (_) { assertionData = null; }
    try { fs.rmSync(countDirectory, { recursive: true, force: true }); } catch (_) {}
    const timedOut = Boolean(result && result.error && result.error.code === 'ETIMEDOUT');
    const passed = Boolean(result && result.status === 0 && !result.error);
    if (!passed) failedCount += 1;
    const assertions = assertionData && Number.isFinite(assertionData.totalAssertionCalls)
      ? assertionData.totalAssertionCalls : null;
    if (assertions !== null) totalAssertions = (totalAssertions || 0) + assertions;
    selectedTests.push({
      path: entry.path,
      reasons: entry.reasons,
      selectionReason: entry.selectionReason,
      command: `${path.basename(nodeExecutable)} -r ${path.relative(workspacePath, assertionCounterPath) || assertionCounterPath} ${entry.path}`,
      passed,
      exitCode: result && Number.isInteger(result.status) ? result.status : null,
      signal: result && result.signal || null,
      timedOut,
      error: result && result.error ? String(result.error.code || result.error.message || 'spawn_error') : null,
      assertions,
      assertionMethods: assertionData && assertionData.byMethod || null,
      durationMs,
      stdout: truncate(result && result.stdout),
      stderr: truncate(result && result.stderr),
    });
  }

  const allPassed = selectedTests.length > 0 && selectedTests.every((entry) => entry.passed === true);
  const failedTests = selectedTests.filter((entry) => !entry.passed);
  const firstFailureExitCode = failedTests.find((entry) => Number.isInteger(entry.exitCode));
  const aggregateExitCode = selectedTests.length === 0 ? null :
    allPassed ? 0 : (firstFailureExitCode ? firstFailureExitCode.exitCode : null);
  const status = selectedTests.length === 0 ? 'NO_FOCUSED_TESTS_SELECTED'
    : allPassed ? 'PASSED' : 'FAILED';
  const testOutput = {
    passed: allPassed,
    failed: !allPassed,
    passedTests: selectedTests.length - failedCount,
    failedTests: failedCount,
    assertions: totalAssertions,
    exitCode: aggregateExitCode,
    timestamp,
    tests: selectedTests.map((entry) => ({
      path: entry.path,
      passed: entry.passed,
      exitCode: entry.exitCode,
      assertions: entry.assertions,
      durationMs: entry.durationMs,
    })),
  };
  const limitations = Array.isArray(options.limitations) ? options.limitations.slice() : [];
  limitations.push('Focused tests are local feedback only; they are not an approved integration suite and do not satisfy the approved verification gate.');
  if (selectedTests.length === 0) {
    limitations.push('No focused test matched the changed files or explicit selection inputs.');
  }
  return {
    schema: 'ai-galaxy.verification-in-cycle.v1',
    taskId,
    status,
    changedFiles,
    selectedTests,
    failedTests: failedTests.map((entry) => ({
      path: entry.path,
      exitCode: entry.exitCode,
      assertions: entry.assertions,
      stderr: entry.stderr,
    })),
    testOutput,
    evidencePath: typeof options.evidencePath === 'string' ? options.evidencePath : null,
    mockUsed,
    limitations,
  };
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  ASSERTION_COUNTER_PATH,
  selectFocusedTests,
  runFocusedVerification,
  normalizeChangedFiles,
};
