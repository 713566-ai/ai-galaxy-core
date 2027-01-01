'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const MODULE_KINDS = Object.freeze([
  'production',
  'test',
  'fixture',
  'evidence',
  'config',
  'root-script',
]);

const PRODUCTION_DIRECTORIES = Object.freeze(new Set([
  'agents',
  'runtime',
  'kernel',
  'technology-intelligence',
  'civilization',
  'economy',
  'api',
  'domain',
  'events',
  'adapters',
  'persistence',
  'rng',
  'clock',
  'commands',
]));

const SOURCE_FILE_EXTENSIONS = Object.freeze(new Set(['.js', '.cjs', '.mjs']));

function classifyModulePath(relativePath) {
  const normalized = String(relativePath || '').replaceAll('\\', '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const baseName = parts[parts.length - 1];
  const extension = path.posix.extname(baseName).toLowerCase();

  if (parts.includes('evidence')) return 'evidence';

  if (parts[0] === 'config' ||
      baseName === 'package.json' ||
      /\.config\.(js|cjs|mjs)$/i.test(baseName)) {
    return 'config';
  }

  if (parts.length === 1 && SOURCE_FILE_EXTENSIONS.has(extension)) {
    return 'root-script';
  }

  if (parts[0] === 'tests' &&
      /(?:^|[/_-])fixtures?(?:[/_.-]|$)/i.test(normalized)) {
    return 'fixture';
  }

  if (parts[0] === 'tests') return 'test';

  if (PRODUCTION_DIRECTORIES.has(parts[0])) return 'production';

  return null;
}

function normalizeLoadedModel(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.modules)) return body;
  const modules = body.modules.map((module) => {
    if (!module || typeof module !== 'object' ||
        Object.prototype.hasOwnProperty.call(module, 'moduleKind')) {
      return module;
    }
    return { ...module, moduleKind: classifyModulePath(module.path) };
  });
  const derivedUnclassified = modules
    .filter((module) => module && module.moduleKind === null)
    .map((module) => module.path);
  return {
    ...body,
    modules,
    unclassifiedModules: Array.isArray(body.unclassifiedModules)
      ? body.unclassifiedModules
      : derivedUnclassified,
    allModulesClassified: typeof body.allModulesClassified === 'boolean'
      ? body.allModulesClassified
      : derivedUnclassified.length === 0,
    moduleKindCompatibility: body.moduleKindCompatibility ||
      'missing moduleKind derived in memory; historical snapshot file unchanged',
  };
}

function createArchitectureModel(options = {}) {
  const repositoryAnalyzer = options.repositoryAnalyzer;
  if (!repositoryAnalyzer || typeof repositoryAnalyzer.listSourceFiles !== 'function' ||
      typeof repositoryAnalyzer.analyzeFile !== 'function') {
    throw new TypeError('existing repositoryAnalyzer is required');
  }
  const filePath = options.filePath;
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('architecture model filePath must be absolute');
  }
  const fsApi = options.fs || fs;
  let model = null;
  try {
    const loaded = JSON.parse(fsApi.readFileSync(filePath, 'utf8'));
    const { checksum, ...body } = loaded || {};
    if (!loaded || loaded.version !== 1 || checksum !== sha256(JSON.stringify(body)) ||
        !body.repositoryAnalysis || !Array.isArray(body.entryPoints) ||
        (body.modules !== undefined && !Array.isArray(body.modules)) ||
        (body.gaps !== undefined && !Array.isArray(body.gaps))) {
      throw new Error('architecture model is corrupt');
    }
    model = normalizeLoadedModel(body);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }

  function persist(value) {
    const body = { version: 1, ...value };
    const record = { ...body, checksum: sha256(JSON.stringify(body)) };
    fsApi.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temp = `${filePath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd;
    try {
      fd = fsApi.openSync(temp, 'wx', 0o600);
      fsApi.writeFileSync(fd, JSON.stringify(record));
      fsApi.fsyncSync(fd);
      fsApi.closeSync(fd);
      fd = undefined;
      fsApi.renameSync(temp, filePath);
    } catch (error) {
      if (fd !== undefined) try { fsApi.closeSync(fd); } catch (_) {}
      try { fsApi.unlinkSync(temp); } catch (_) {}
      throw error;
    }
  }

  function rebuild(input = {}) {
    const workspacePath = input.workspacePath;
    if (typeof workspacePath !== 'string' || !path.isAbsolute(workspacePath)) {
      throw new TypeError('workspacePath must be absolute');
    }
    const sourceFiles = repositoryAnalyzer.listSourceFiles()
      .filter((file) => typeof file === 'string').slice(0, 512);
    const analyzedFiles = sourceFiles.map((file) => {
      try { return repositoryAnalyzer.analyzeFile(file); } catch (_) { return null; }
    }).filter(Boolean);
    const modules = analyzedFiles.map((facts, index) => {
      const modulePath = sourceFiles[index];
      return {
        path: modulePath,
        moduleKind: classifyModulePath(modulePath),
        imports: Array.isArray(facts.imports) ? facts.imports : [],
        exports: Array.isArray(facts.exports) ? facts.exports : [],
        declarations: Array.isArray(facts.declarations) ? facts.declarations : [],
        status: 'present',
        domain: modulePath.split('/')[0] || 'root',
      };
    });
    const modulesByKind = Object.fromEntries(MODULE_KINDS.map((kind) => [kind, []]));
    const unclassifiedModules = [];
    for (const module of modules) {
      if (module.moduleKind && Array.isArray(modulesByKind[module.moduleKind])) {
        modulesByKind[module.moduleKind].push(module.path);
      } else {
        module.moduleKind = null;
        unclassifiedModules.push(module.path);
      }
    }
    const moduleKindCounts = Object.fromEntries(
      MODULE_KINDS.map((kind) => [kind, modulesByKind[kind].length]),
    );
    const expectedModules = Array.isArray(input.expectedModules)
      ? input.expectedModules.filter((item) => typeof item === 'string').slice(0, 256) : [];
    const presentPaths = new Set(sourceFiles);
    const gaps = expectedModules.filter((item) => !presentPaths.has(item))
      .map((item) => ({ path: item, status: 'missing' }));
    const contracts = modules.flatMap((item) => item.exports.map((entry) => ({
      modulePath: item.path,
      symbol: entry.value,
      sourceLine: entry.line,
      status: 'declared',
    })));
    const dependencyEdges = modules.flatMap((item) => item.imports.map((entry) => ({
      from: item.path,
      import: entry.value,
      sourceLine: entry.line,
    })));
    const repositoryAnalysis = { sourceFiles, analyzedFiles };
    const entryPoints = Array.isArray(input.entryPoints) ? input.entryPoints.slice(0, 256) : [];
    const next = {
      repositoryAnalysis,
      moduleKindVersion: 1,
      moduleKinds: MODULE_KINDS.slice(),
      moduleKindCounts,
      productionModules: modulesByKind.production,
      testModules: modulesByKind.test,
      fixtureModules: modulesByKind.fixture,
      evidenceModules: modulesByKind.evidence,
      configModules: modulesByKind.config,
      rootScriptModules: modulesByKind['root-script'],
      unclassifiedModules,
      allModulesClassified: unclassifiedModules.length === 0,
      modules,
      dependencyEdges,
      contracts,
      domains: Array.from(new Set(modules.map((item) => item.domain))).sort(),
      entryPoints,
      expectedModules,
      gaps,
      updatedAt: new Date().toISOString(),
    };
    persist(next);
    model = { version: 1, ...next };
    return snapshot();
  }

  function snapshot() {
    return model ? JSON.parse(JSON.stringify(model)) : null;
  }

  function queryGaps(expectedModules) {
    if (!Array.isArray(expectedModules) || expectedModules.some((item) => typeof item !== 'string')) {
      throw new TypeError('expectedModules must be an array of relative paths');
    }
    const current = snapshot();
    if (!current) return expectedModules.map((modulePath) => ({ path: modulePath, status: 'architecture_model_unavailable' }));
    const present = new Set(current.repositoryAnalysis.sourceFiles);
    return expectedModules.map((modulePath) => ({
      path: modulePath,
      status: present.has(modulePath) ? 'present' : 'missing',
    }));
  }

  function findModule(modulePath) {
    const current = snapshot();
    return current ? current.modules.find((item) => item.path === modulePath) || null : null;
  }

  return Object.freeze({ rebuild, snapshot, queryGaps, findModule });
}

module.exports = {
  createArchitectureModel,
  classifyModulePath,
  normalizeLoadedModel,
  MODULE_KINDS,
  PRODUCTION_DIRECTORIES,
  sha256,
};
