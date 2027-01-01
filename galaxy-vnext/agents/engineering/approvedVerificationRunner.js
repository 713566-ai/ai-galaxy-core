'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const MAX_CHANGES = 8;
const MAX_FILE_BYTES = 32 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024;
const MAX_RUN_MS = 1000;
const MAX_PROJECT_TEST_MS = 30000;
const APPROVED_SUITES = Object.freeze({
  'engineering-doc-v1': Object.freeze({
    type: 'documentation',
    paths: Object.freeze(['docs/ENGINEERING_RUNTIME.md']),
    kinds: Object.freeze(['modified']),
    extensions: Object.freeze(['.md']),
    maxChanges: 2,
    requiredHeadings: Object.freeze([
      '# Engineering execution runtime',
      '## Start',
      '## Current acceptance boundary',
      '## Provider recovery',
    ]),
    requiredTerms: Object.freeze(['Ollama', 'checkpoint', 'quota', 'resume']),
  }),
  'engineering-agent-task-priority-v1': Object.freeze({
    type: 'javascript-source',
    paths: Object.freeze(['agents/tasks.js']),
    kinds: Object.freeze(['modified']),
    extensions: Object.freeze(['.js']),
    maxChanges: 1,
    projectTest: 'tests/engineering-agent-task-priority.js',
  }),
  'engineering-runtime-factory-v1': Object.freeze({
    type: 'javascript-project-test',
    paths: Object.freeze(['tests/engineering-runtime-factory.js']),
    kinds: Object.freeze(['modified']),
    extensions: Object.freeze(['.js']),
    maxChanges: 2,
    projectTest: 'tests/engineering-runtime-factory.js',
  }),
  'engineering-managed-local-service-v1': Object.freeze({
    type: 'javascript-project-test',
    paths: Object.freeze([
      'agents/engineering/managedLocalService.js',
      'tests/engineering-managed-local-service.js',
    ]),
    kinds: Object.freeze(['modified']),
    extensions: Object.freeze(['.js']),
    maxChanges: 2,
    projectTest: 'tests/engineering-managed-local-service.js',
  }),
});

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 &&
    !path.isAbsolute(value) && !value.includes('\\') && !value.includes('\0') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..');
}

function within(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function createApprovedVerificationRunner(options = {}) {
  const workspaceManager = options.workspaceManager;
  const integrationManager = options.integrationManager;
  const sourceRoot = options.sourceRoot;
  const fsApi = options.fs || fs;
  const clock = options.now || (() => performance.now());
  if (!workspaceManager || typeof workspaceManager.get !== 'function' ||
      typeof workspaceManager.workspacePath !== 'function' ||
      typeof workspaceManager.changes !== 'function' ||
      !integrationManager || typeof integrationManager.preflight !== 'function') {
    throw new TypeError('workspaceManager is required');
  }
  if (sourceRoot !== undefined &&
      (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot))) {
    throw new TypeError('sourceRoot must be an absolute path');
  }

  function run(taskId, task, changes) {
    const startedAt = clock();
    const suiteIds = task && task.requiredTests;
    const evidence = [];
    const failures = [];
    if (!Array.isArray(suiteIds) || suiteIds.length === 0 || suiteIds.length > 8 ||
        suiteIds.some((id) => typeof id !== 'string' || !APPROVED_SUITES[id]) ||
        new Set(suiteIds).size !== suiteIds.length) {
      return {
        passed: false,
        failureCode: 'verification.unapproved_suite',
        suites: [],
        resourceLimits: { maxChanges: MAX_CHANGES, maxFileBytes: MAX_FILE_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, maxRunMs: MAX_RUN_MS },
      };
    }
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_CHANGES) {
      return {
        passed: false,
        failureCode: 'verification.change_limit',
        suites: [],
        resourceLimits: { maxChanges: MAX_CHANGES, maxFileBytes: MAX_FILE_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, maxRunMs: MAX_RUN_MS },
      };
    }
    const workspace = workspaceManager.get(taskId);
    if (!workspace || workspace.state !== 'ACTIVE') {
      return { passed: false, failureCode: 'verification.workspace_not_active', suites: [] };
    }
    const workspacePath = fsApi.realpathSync(workspaceManager.workspacePath(taskId));
    let totalBytes = 0;
    const contents = [];
    for (const change of changes) {
      if (!change || !safeRelative(change.path) ||
          !task.allowedFileScope.some((scope) => change.path === scope || change.path.startsWith(`${scope}/`))) {
        failures.push({ path: change && change.path || null, code: 'verification.path_outside_scope' });
        continue;
      }
      if (!APPROVED_SUITES[suiteIds[0]].kinds.includes(change.kind)) {
        failures.push({ path: change.path, code: 'verification.change_kind_unapproved' });
        continue;
      }
      const filename = path.resolve(workspacePath, change.path);
      if (!within(workspacePath, filename)) {
        failures.push({ path: change.path, code: 'verification.path_escape' });
        continue;
      }
      let stat;
      try { stat = fsApi.lstatSync(filename); }
      catch (_) {
        failures.push({ path: change.path, code: 'verification.artifact_missing' });
        continue;
      }
      if (!stat.isFile() || stat.isSymbolicLink()) {
        failures.push({ path: change.path, code: 'verification.artifact_not_regular' });
        continue;
      }
      const extension = path.extname(change.path).toLowerCase();
      if (stat.size > MAX_FILE_BYTES || totalBytes + stat.size > MAX_TOTAL_BYTES) {
        failures.push({ path: change.path, code: 'verification.resource_limit' });
        continue;
      }
      const bytes = fsApi.readFileSync(filename);
      totalBytes += bytes.length;
      const text = bytes.toString('utf8');
      if (Buffer.from(text, 'utf8').compare(bytes) !== 0 || text.includes('\0')) {
        failures.push({ path: change.path, code: 'verification.invalid_utf8_text' });
        continue;
      }
      contents.push({ path: change.path, extension, text });
    }
    const suiteResults = [];
    for (const suiteId of suiteIds) {
      const suite = APPROVED_SUITES[suiteId];
      const suiteFailures = [];
      if (changes.length > suite.maxChanges) suiteFailures.push('suite_change_limit');
      for (const item of contents) {
        if (!suite.paths.includes(item.path) || !suite.extensions.includes(item.extension)) {
          suiteFailures.push(`unapproved_extension:${item.path}`);
          continue;
        }
        if (suite.type === 'documentation') {
          const headings = item.text.split(/\r?\n/).map((line) => line.trim());
          for (const expected of suite.requiredHeadings) {
            if (!headings.includes(expected)) suiteFailures.push(`missing_heading:${expected}`);
          }
          for (const expected of suite.requiredTerms) {
            if (!item.text.includes(expected)) suiteFailures.push(`missing_term:${expected}`);
          }
          if (/<\s*script\b|javascript:|<\s*iframe\b/i.test(item.text)) {
            suiteFailures.push(`active_content:${item.path}`);
          }
        }
      }
      if (['javascript-source', 'javascript-project-test'].includes(suite.type) &&
          !suiteFailures.length) {
        if (!sourceRoot) {
          suiteFailures.push('source_root_unconfigured');
        } else {
          const canonicalSourceRoot = path.resolve(sourceRoot);
          const projectTest = path.resolve(canonicalSourceRoot, suite.projectTest);
          let projectTestStat;
          let canonicalProjectTest;
          try {
            projectTestStat = fsApi.lstatSync(projectTest);
            canonicalProjectTest = fsApi.realpathSync(projectTest);
          } catch (_) {}
          if (!within(canonicalSourceRoot, projectTest) || !projectTestStat ||
              !projectTestStat.isFile() || projectTestStat.isSymbolicLink() ||
              !canonicalProjectTest || !within(canonicalSourceRoot, canonicalProjectTest)) {
            suiteFailures.push('approved_project_test_unavailable');
          } else {
            const env = {};
            for (const name of ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL']) {
              if (process.env[name] !== undefined) env[name] = process.env[name];
            }
            const testArguments = suite.type === 'javascript-source'
              ? [canonicalProjectTest, path.resolve(workspacePath, 'agents/tasks.js')]
              : [canonicalProjectTest];
            const result = spawnSync(process.execPath, testArguments, {
              cwd: canonicalSourceRoot,
              shell: false,
              encoding: 'utf8',
              timeout: MAX_PROJECT_TEST_MS,
              maxBuffer: 128 * 1024,
              env,
            });
            if (result.error || result.status !== 0) {
              suiteFailures.push(result.error && result.error.code === 'ETIMEDOUT'
                ? 'approved_project_test_timeout' : 'approved_project_test_failed');
            }
          }
        }
      }
      const suiteTimeLimit = ['javascript-source', 'javascript-project-test'].includes(suite.type)
        ? MAX_PROJECT_TEST_MS : MAX_RUN_MS;
      if (clock() - startedAt > suiteTimeLimit) suiteFailures.push('suite_timeout');
      suiteResults.push({
        suiteId,
        status: suiteFailures.length ? 'failed' : 'passed',
        failures: suiteFailures,
        bytesInspected: totalBytes,
      });
      failures.push(...suiteFailures.map((failure) => ({ suiteId, code: failure })));
    }
    const maxVerificationMs = suiteIds.some((suiteId) =>
      ['javascript-source', 'javascript-project-test'].includes(APPROVED_SUITES[suiteId].type))
      ? MAX_PROJECT_TEST_MS : MAX_RUN_MS;
    if (clock() - startedAt > maxVerificationMs) failures.push({ code: 'verification.timeout' });
    const currentWorkspaceChanges = workspaceManager.changes(taskId);
    if (JSON.stringify(currentWorkspaceChanges) !== JSON.stringify(changes)) {
      failures.push({ code: 'verification.workspace_changed_during_run' });
    }
    // Integration's preflight will repeat these base-digest checks immediately
    // before writing. Here, reject stale/mismatched workspace bases up front.
    for (const change of changes) {
      const baseDigest = workspace.baseDigests && workspace.baseDigests[change.path];
      if (change.kind === 'added' && baseDigest !== undefined) {
        failures.push({ path: change.path, code: 'verification.added_path_exists_in_base' });
      } else if (change.kind !== 'added' && baseDigest !== change.beforeDigest) {
        failures.push({ path: change.path, code: 'verification.base_digest_mismatch' });
      }
    }
    let integrationPreflight;
    try {
      integrationPreflight = integrationManager.preflight({
        taskId, allowedFileScope: task.allowedFileScope,
      });
      if (integrationPreflight.changeDigest !== require('node:crypto')
        .createHash('sha256').update(JSON.stringify(changes.map((item) => ({
          path: item.path, beforeDigest: item.beforeDigest,
          afterDigest: item.afterDigest, kind: item.kind,
        })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0))).digest('hex')) {
        failures.push({ code: 'verification.integration_preflight_mismatch' });
      }
    } catch (error) {
      failures.push({
        code: 'verification.integration_preflight_failed',
        message: String(error.message || 'integration preflight failed').slice(0, 256),
      });
    }
    return {
      passed: failures.length === 0 && suiteResults.every((suite) => suite.status === 'passed'),
      failureCode: failures.length ? 'verification.approved_suite_failed' : null,
      suites: suiteResults,
      failures,
      evidence: contents.map((item) => ({ path: item.path, bytes: Buffer.byteLength(item.text, 'utf8') })),
      bytesInspected: totalBytes,
      durationMs: Math.max(0, clock() - startedAt),
      integrationPreflight: integrationPreflight || null,
      resourceLimits: {
        maxChanges: MAX_CHANGES,
        maxFileBytes: MAX_FILE_BYTES,
        maxTotalBytes: MAX_TOTAL_BYTES,
        maxRunMs: maxVerificationMs,
      },
      execution: 'allowlisted checks only; project tests use a fixed executable and no shell',
    };
  }
  return Object.freeze({ run, approvedSuites: Object.keys(APPROVED_SUITES) });
}

module.exports = {
  createApprovedVerificationRunner,
  APPROVED_SUITES,
  MAX_CHANGES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_RUN_MS,
  MAX_PROJECT_TEST_MS,
};
