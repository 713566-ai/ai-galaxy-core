'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepositoryAnalyzer } = require('../agents/engineering/repositoryAnalyzer');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-analyzer-evidence-'));
try {
  const root = path.join(temp, 'repo');
  const dirs = [
    'src',
    'tests',
    'evidence/targeted-closure',
    'evidence/step1-automation',
    'src/evidence',
  ];
  for (const dir of dirs) fs.mkdirSync(path.join(root, dir), { recursive: true });

  fs.writeFileSync(path.join(root, 'src', 'production.js'), "module.exports = 'production';\n");
  fs.writeFileSync(path.join(root, 'tests', 'sample-test.js'), "require('../src/production');\n");
  fs.writeFileSync(path.join(root, 'evidence', 'evidence-snapshot.js'), "module.exports = 'evidence';\n");
  fs.writeFileSync(path.join(root, 'evidence', 'targeted-closure', 'old-evidence.js'), "module.exports = 'old';\n");
  fs.writeFileSync(path.join(root, 'evidence', 'step1-automation', 'new-evidence.js'), "module.exports = 'new';\n");
  fs.writeFileSync(path.join(root, 'src', 'evidence', 'nested-evidence.js'), "module.exports = 'nested';\n");
  fs.writeFileSync(path.join(root, 'evidence', 'artifact.json'), JSON.stringify({ evidence: true }));

  const analyzer = createRepositoryAnalyzer(root, { maxFiles: 50, maxEntries: 500, maxDepth: 12 });
  const files = analyzer.listSourceFiles();

  assert.deepEqual(files, ['src/production.js', 'tests/sample-test.js']);
  assert.equal(files.some((file) => file.startsWith('evidence/')), false);
  assert.equal(files.some((file) => file.includes('/evidence/')), false);
  assert.equal(files.includes('tests/sample-test.js'), true, 'test files must remain included');

  assert.throws(
    () => analyzer.analyzeFile('evidence/targeted-closure/old-evidence.js'),
    /evidence directories are excluded from source analysis/,
  );
  assert.throws(
    () => analyzer.readFile('evidence/step1-automation/new-evidence.js'),
    /evidence directories are excluded from source analysis/,
  );
  assert.equal(
    analyzer.readArtifact('evidence/artifact.json'),
    JSON.stringify({ evidence: true }),
    'non-source artifact reads remain available for evidence storage',
  );

  console.log('PASS repository analyzer excludes evidence source files while retaining production and test files');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
