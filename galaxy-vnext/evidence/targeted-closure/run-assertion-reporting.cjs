'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const evidenceDir = __dirname;
const root = path.resolve(evidenceDir, '..', '..');
const outputDir = path.join(evidenceDir, 'test-output', 'instrumented');
const countsDir = path.join(outputDir, 'assertion-counts');
fs.mkdirSync(countsDir, { recursive: true, mode: 0o700 });

const hook = path.join(evidenceDir, 'assertion-counter-hook.cjs');
const suites = [
  { id: 'a1-persistence-order', test: 'tests/a1-generator-persistence-order.js', group: 'required-seven' },
  { id: 'provider-adapter-generator', test: 'tests/provider-adapter-generator.js', group: 'required-seven' },
  { id: 'provider-adapter-lifecycle', test: 'tests/provider-adapter-lifecycle.js', group: 'required-seven' },
  { id: 'provider-inference-result-store', test: 'tests/provider-inference-result-store.js', group: 'required-seven' },
  { id: 'dev009-sandbox-architecture-parallel', test: 'tests/dev009-sandbox-architecture-parallel.js', group: 'required-seven' },
  { id: 'engineering-code-verification-runner', test: 'tests/engineering-code-verification-runner.js', group: 'required-seven' },
  { id: 'engineering-runtime-factory', test: 'tests/engineering-runtime-factory.js', group: 'required-seven' },
  { id: 'a1-generate-return-contract', test: 'tests/a1-generate-return-contract.js', group: 'supplemental-return-contract' },
];

const results = [];
for (const suite of suites) {
  const countFile = path.join(countsDir, `${suite.id}.json`);
  const logFile = path.join(outputDir, `${suite.id}.log`);
  try { fs.unlinkSync(countFile); } catch (_) {}
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const result = spawnSync(process.execPath, ['--require', hook, suite.test], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, ASSERTION_COUNT_FILE: countFile },
  });
  const durationMs = Date.now() - started;
  const completedAt = new Date().toISOString();
  const combined = [
    `# command: node --require ${path.relative(root, hook)} ${suite.test}`,
    `# startedAt: ${startedAt}`,
    `# completedAt: ${completedAt}`,
    `# durationMs: ${durationMs}`,
    `# status: ${result.status}`,
    `# signal: ${result.signal || ''}`,
    '',
    result.stdout || '',
    result.stderr ? `\n# stderr\n${result.stderr}` : '',
  ].join('\n');
  fs.writeFileSync(logFile, combined, { mode: 0o600 });
  let counts = null;
  try { counts = JSON.parse(fs.readFileSync(countFile, 'utf8')); } catch (_) {}
  results.push({
    ...suite,
    command: `node --require evidence/targeted-closure/assertion-counter-hook.cjs ${suite.test}`,
    startedAt,
    completedAt,
    durationMs,
    exitCode: result.status,
    signal: result.signal || null,
    passed: result.status === 0 && !result.error,
    spawnError: result.error ? { code: result.error.code || null, message: result.error.message } : null,
    logFile: path.relative(root, logFile),
    countFile: counts ? path.relative(root, countFile) : null,
    assertionCalls: counts ? counts.totalAssertionCalls : null,
    assertionCountsByMethod: counts ? counts.byMethod : null,
  });
}

const summary = {
  schema: 'ai-galaxy.assertion-reporting.v1',
  generatedAt: new Date().toISOString(),
  root,
  hook: path.relative(root, hook),
  requiredSevenPassed: results.filter((r) => r.group === 'required-seven' && r.passed).length,
  requiredSevenFailed: results.filter((r) => r.group === 'required-seven' && !r.passed).length,
  supplementalPassed: results.filter((r) => r.group === 'supplemental-return-contract' && r.passed).length,
  totalAssertionCallsRequiredSeven: results
    .filter((r) => r.group === 'required-seven')
    .reduce((sum, r) => sum + (r.assertionCalls || 0), 0),
  results,
};
const outFile = path.join(evidenceDir, 'test-assertion-reporting.generated.json');
fs.writeFileSync(outFile, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify({
  outFile: path.relative(root, outFile),
  requiredSevenPassed: summary.requiredSevenPassed,
  requiredSevenFailed: summary.requiredSevenFailed,
  supplementalPassed: summary.supplementalPassed,
  totalAssertionCallsRequiredSeven: summary.totalAssertionCallsRequiredSeven,
  perSuite: results.map((r) => ({ id: r.id, passed: r.passed, exitCode: r.exitCode, assertions: r.assertionCalls })),
}, null, 2));
