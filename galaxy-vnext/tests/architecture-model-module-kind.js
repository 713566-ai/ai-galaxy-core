'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepositoryAnalyzer } = require('../agents/engineering/repositoryAnalyzer');
const {
  createArchitectureModel,
  classifyModulePath,
  sha256,
} = require('../agents/engineering/architectureModel');

function writeFile(root, relativePath, source = 'module.exports = {};\n') {
  const full = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, source);
}

function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-module-kind-'));
  try {
    writeFile(root, 'agents/engineering/production.js');
    writeFile(root, 'tests/real-test.js');
    writeFile(root, 'tests/fixtures/data.js');
    writeFile(root, 'tests/sample-fixture.js');
    writeFile(root, 'config/runtime.js');
    writeFile(root, 'run-runtime.js');
    writeFile(root, 'scripts/unknown-tool.js');
    writeFile(root, 'evidence/old-evidence.js');

    const analyzer = createRepositoryAnalyzer(root, { maxFiles: 100, maxEntries: 1000, maxDepth: 20 });
    const modelPath = path.join(root, 'architecture-model.json');
    const model = createArchitectureModel({ repositoryAnalyzer: analyzer, filePath: modelPath });
    const snapshot = model.rebuild({ workspacePath: root, entryPoints: ['run-runtime.js'] });

    const byPath = Object.fromEntries(snapshot.modules.map((module) => [module.path, module]));
    assert.equal(byPath['agents/engineering/production.js'].moduleKind, 'production');
    assert.equal(byPath['tests/real-test.js'].moduleKind, 'test');
    assert.equal(byPath['tests/fixtures/data.js'].moduleKind, 'fixture');
    assert.equal(byPath['tests/sample-fixture.js'].moduleKind, 'fixture');
    assert.equal(byPath['config/runtime.js'].moduleKind, 'config');
    assert.equal(byPath['run-runtime.js'].moduleKind, 'root-script');
    assert.equal(byPath['scripts/unknown-tool.js'].moduleKind, null);
    assert.equal(Object.prototype.hasOwnProperty.call(byPath['scripts/unknown-tool.js'], 'moduleKind'), true);

    assert.deepEqual(snapshot.productionModules, ['agents/engineering/production.js']);
    assert.deepEqual(snapshot.testModules, ['tests/real-test.js']);
    assert.deepEqual(snapshot.fixtureModules.sort(), [
      'tests/fixtures/data.js',
      'tests/sample-fixture.js',
    ]);
    assert.deepEqual(snapshot.configModules, ['config/runtime.js']);
    assert.deepEqual(snapshot.rootScriptModules, ['run-runtime.js']);
    assert.deepEqual(snapshot.unclassifiedModules, ['scripts/unknown-tool.js']);
    assert.equal(snapshot.allModulesClassified, false);
    assert.equal(snapshot.moduleKindCounts.fixture, 2);
    assert.equal(snapshot.moduleKindCounts.test, 1);
    assert.equal(snapshot.moduleKindCounts.production, 1);
    assert.equal(snapshot.moduleKindCounts.config, 1);
    assert.equal(snapshot.moduleKindCounts['root-script'], 1);

    assert.equal(classifyModulePath('evidence/old-evidence.js'), 'evidence');
    assert.equal(classifyModulePath('economy/real-economy/config.js'), 'production',
      'a config.js inside a production subsystem is production, not global config');
    assert.equal(classifyModulePath('config/config.js'), 'config');
    assert.equal(snapshot.evidenceModules.length, 0, 'analyzer excludes evidence source before model rebuild');

    const classifiedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-module-kind-all-'));
    try {
      writeFile(classifiedRoot, 'agents/a.js');
      writeFile(classifiedRoot, 'tests/a-test.js');
      writeFile(classifiedRoot, 'config/a.js');
      writeFile(classifiedRoot, 'run-a.js');
      const classifiedAnalyzer = createRepositoryAnalyzer(classifiedRoot, {
        maxFiles: 50, maxEntries: 500, maxDepth: 10,
      });
      const classifiedModel = createArchitectureModel({
        repositoryAnalyzer: classifiedAnalyzer,
        filePath: path.join(classifiedRoot, 'model.json'),
      });
      const classifiedSnapshot = classifiedModel.rebuild({ workspacePath: classifiedRoot });
      assert.deepEqual(classifiedSnapshot.unclassifiedModules, []);
      assert.equal(classifiedSnapshot.allModulesClassified, true);
    } finally {
      fs.rmSync(classifiedRoot, { recursive: true, force: true });
    }

    const oldBody = {
      version: 1,
      repositoryAnalysis: { sourceFiles: ['agents/old.js', 'tests/old-test.js', 'scripts/mystery.js'], analyzedFiles: [] },
      entryPoints: ['agents/old.js'],
      modules: [
        { path: 'agents/old.js', imports: [], exports: [], declarations: [], status: 'present', domain: 'agents' },
        { path: 'tests/old-test.js', imports: [], exports: [], declarations: [], status: 'present', domain: 'tests' },
        { path: 'scripts/mystery.js', imports: [], exports: [], declarations: [], status: 'present', domain: 'scripts' },
      ],
      dependencyEdges: [],
      contracts: [{ modulePath: 'agents/old.js', symbol: 'module.exports', sourceLine: 1, status: 'declared' }],
      domains: ['agents', 'scripts', 'tests'],
      expectedModules: [],
      gaps: [],
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const oldPath = path.join(root, 'old-model.json');
    fs.writeFileSync(oldPath, JSON.stringify({ ...oldBody, checksum: sha256(JSON.stringify(oldBody)) }));
    const oldModel = createArchitectureModel({ repositoryAnalyzer: analyzer, filePath: oldPath });
    const loaded = oldModel.snapshot();
    assert.equal(loaded.modules[0].moduleKind, 'production');
    assert.equal(loaded.modules[1].moduleKind, 'test');
    assert.equal(loaded.modules[2].moduleKind, null);
    assert.deepEqual(loaded.contracts, oldBody.contracts, 'historical contracts are preserved');
    assert.deepEqual(loaded.domains, oldBody.domains, 'historical domains are preserved');
    assert.equal(loaded.allModulesClassified, false);
    const rawOldFile = JSON.parse(fs.readFileSync(oldPath, 'utf8'));
    assert.equal(Object.prototype.hasOwnProperty.call(rawOldFile.modules[0], 'moduleKind'), false,
      'loading must not rewrite the historical snapshot file');

    console.log('PASS architecture model moduleKind classification, aggregates, null unclassified, and backward compatibility');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main();
