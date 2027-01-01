'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createRepositoryAnalyzer,
  extractModuleFacts,
  HARD_MAX_FILES,
  HARD_MAX_FILE_BYTES,
  HARD_MAX_ENTRIES,
  HARD_MAX_DEPTH,
} = require('../agents/engineering/repositoryAnalyzer');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-repo-analyzer-'));
try {
  const root = path.join(temp, 'repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'sample.js'), [
    "const dep = require('./dep');",
    "import thing from 'pkg';",
    'export const publicValue = 42;',
    'export default function defaultThing() {}',
    'module.exports = dep;',
    'exports.named = thing;',
    'class Widget {}',
    'function makeWidget() {}',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'src', 'dep.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(root, 'ignore.txt'), 'ignored');
  const analyzer = createRepositoryAnalyzer(root, { maxFiles: 3, maxFileBytes: 512 });

  assert.deepStrictEqual(analyzer.listSourceFiles(), ['src/dep.js', 'src/sample.js']);
  const facts = analyzer.analyzeFile('src/sample.js');
  assert.deepStrictEqual(facts.imports, [
    { type: 'require', value: './dep', line: 1 },
    { type: 'import', value: 'pkg', line: 2 },
  ]);
  assert.deepStrictEqual(facts.exports, [
    { type: 'module.exports', value: 'module.exports', line: 5 },
    { type: 'exports', value: 'exports.named', line: 6 },
  ]);
  assert.deepStrictEqual(facts.declarations, [
    { type: 'function', value: 'defaultThing', line: 4 },
    { type: 'class', value: 'Widget', line: 7 },
    { type: 'function', value: 'makeWidget', line: 8 },
  ]);
  assert.deepStrictEqual(facts.unsupported, []);
  assert.deepStrictEqual(extractModuleFacts('export const value = 1;\nexport default value;').unsupported, []);
  assert.throws(() => analyzer.readFile('../outside.js'), /relative path/);
  assert.throws(() => analyzer.readFile(path.join(root, 'src', 'sample.js')), /relative path/);

  const outside = path.join(temp, 'outside.js');
  fs.writeFileSync(outside, 'outside');
  let symlinkCreated = true;
  try {
    fs.symlinkSync(outside, path.join(root, 'escape.js'));
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'ENOSYS' || error.code === 'EOPNOTSUPP') symlinkCreated = false;
    else throw error;
  }
  if (symlinkCreated) {
    assert.throws(() => analyzer.readFile('escape.js'), (error) => error.message === 'symlink is not eligible');
    assert.ok(!analyzer.listSourceFiles().includes('escape.js'));
  }

  const small = createRepositoryAnalyzer(root, { maxFileBytes: 8 });
  assert.throws(() => small.readFile('src/sample.js'), /byte limit/);
  assert.throws(() => createRepositoryAnalyzer(root, { maxFileBytes: HARD_MAX_FILE_BYTES + 1 }), /hard cap/);
  assert.throws(() => createRepositoryAnalyzer(root, { maxFiles: HARD_MAX_FILES + 1 }), /hard cap/);
  assert.throws(() => createRepositoryAnalyzer(root, { maxEntries: HARD_MAX_ENTRIES + 1 }), /hard cap/);
  assert.throws(() => createRepositoryAnalyzer(root, { maxDepth: HARD_MAX_DEPTH + 1 }), /hard cap/);
  const exactBound = path.join(root, 'src', 'bounded.js');
  fs.writeFileSync(exactBound, '12345678');
  assert.strictEqual(createRepositoryAnalyzer(root, { maxFileBytes: 8 }).readFile('src/bounded.js'), '12345678');
  fs.writeFileSync(exactBound, '123456789');
  assert.throws(() => createRepositoryAnalyzer(root, { maxFileBytes: 8 }).readFile('src/bounded.js'), /byte limit/);
  const crowded = path.join(temp, 'crowded');
  fs.mkdirSync(crowded);
  fs.writeFileSync(path.join(crowded, 'a.js'), '');
  fs.writeFileSync(path.join(crowded, 'b.js'), '');
  assert.throws(() => createRepositoryAnalyzer(crowded, { maxFiles: 1 }).listSourceFiles(), /file count/);
  assert.throws(() => createRepositoryAnalyzer(crowded, { maxEntries: 1 }).listSourceFiles(), /entry count/);
  const deep = path.join(temp, 'deep');
  fs.mkdirSync(path.join(deep, 'one', 'two'), { recursive: true });
  assert.throws(() => createRepositoryAnalyzer(deep, { maxDepth: 1 }).listSourceFiles(), /depth/);
  console.log('PASS repository analyzer findings, confinement, symlinks, and limits');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
