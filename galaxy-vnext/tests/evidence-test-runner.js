'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const evidenceRoot = '/data/data/com.termux/files/usr/tmp/opencode/ai-galaxy-evidence';
fs.mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
const tests = [
  'provider-adapter-generator.js',
  'provider-adapter-lifecycle.js',
  'provider-inference-result-store.js',
  'galaxy-inference-gateway.js',
  'engineering-provider-router.js',
  'engineering-internet-model-discovery.js',
  'engineering-runtime-factory.js',
];
const runAt = new Date().toISOString();
const results = [];
for (const testFile of tests) {
  const startedAt = new Date().toISOString();
  const result = spawnSync(process.execPath, [`tests/${testFile}`], {
    cwd: path.resolve(__dirname, '..'),
    shell: false,
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  const completedAt = new Date().toISOString();
  const output = `${result.stdout || ''}${result.stderr || ''}`.slice(0, 32 * 1024);
  results.push({
    testFile,
    command: `node tests/${testFile}`,
    startedAt,
    completedAt,
    status: result.error ? 'process_error' : result.status === 0 ? 'passed' : 'failed',
    exitCode: result.status,
    errorCode: result.error && result.error.code || null,
    output,
  });
}
const passed = results.filter((item) => item.status === 'passed').length;
const failed = results.length - passed;
const report = { runAt, passed, failed, total: results.length, results };
const json = JSON.stringify(report, null, 2);
const tracePath = path.join(evidenceRoot, 'a5-test-output.json');
fs.writeFileSync(tracePath, json, { mode: 0o600 });
console.log(JSON.stringify({ ...report, tracePath, traceSha256: crypto.createHash('sha256').update(json).digest('hex') }));
