'use strict';

const { execFileSync } = require('child_process');
const { err } = require('../../../../kernel/errors');

const FORBIDDEN_CODE_PATTERNS = Object.freeze([
  /child_process/i,
  /\bexecSync\b/,
  /\bspawnSync\b/,
  /\bprocess\.exit\b/,
  /require\s*\(\s*['"]https?['"]\s*\)/,
  /eval\s*\(/,
  /new\s+Function\s*\(/,
]);

class ExecutionGuard {
  constructor(config, workspaceGuard) {
    this.config = config;
    this.workspaceGuard = workspaceGuard;
  }

  scanSourceSafety(codeStr, relPath) {
    const findings = [];
    for (const pat of FORBIDDEN_CODE_PATTERNS) {
      if (pat.test(codeStr)) {
        findings.push(`forbidden_pattern:${pat.source} in ${relPath}`);
      }
    }
    return { ok: findings.length === 0, findings };
  }

  assertCommandAllowed(kind, relPath) {
    if (kind !== 'node_check' && kind !== 'node_test') {
      throw err('policy.forbidden', `command kind ${kind} is forbidden; only node_check and node_test inside workspace are allowed`);
    }
    if (typeof relPath !== 'string' || !relPath.endsWith('.js')) {
      throw err('policy.forbidden', 'execution guard only permits .js files inside workspace');
    }
  }

  runNodeCheck(productId, relPath) {
    this.assertCommandAllowed('node_check', relPath);
    const { wsDir, absPath, relPath: cleanRel } = this.workspaceGuard.resolveSafePath(productId, relPath);
    try {
      execFileSync(process.execPath, ['--check', absPath], {
        cwd: wsDir,
        timeout: this.config.commandTimeoutMs,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { ok: true, relPath: cleanRel, error: null };
    } catch (e) {
      return {
        ok: false,
        relPath: cleanRel,
        error: String(e.stderr || e.message || 'syntax check failed').slice(0, 600),
      };
    }
  }

  runNodeTest(productId, relPath) {
    this.assertCommandAllowed('node_test', relPath);
    const { wsDir, absPath, relPath: cleanRel } = this.workspaceGuard.resolveSafePath(productId, relPath);
    try {
      const stdout = execFileSync(process.execPath, [absPath], {
        cwd: wsDir,
        timeout: this.config.commandTimeoutMs,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { NODE_ENV: 'test', PATH: process.env.PATH || '' },
      });
      return { ok: true, relPath: cleanRel, stdout: String(stdout || '').slice(0, 1000), error: null };
    } catch (e) {
      return {
        ok: false,
        relPath: cleanRel,
        stdout: String(e.stdout || '').slice(0, 500),
        error: String(e.stderr || e.message || 'test execution failed').slice(0, 800),
      };
    }
  }
}

module.exports = { ExecutionGuard, FORBIDDEN_CODE_PATTERNS };
