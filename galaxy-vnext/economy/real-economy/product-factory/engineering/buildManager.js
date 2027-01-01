'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { assertBuildOperationAllowed } = require('../safety/buildPolicy');

function createLocalFileBuildAdapter() {
  return {
    id: 'local_file_build_adapter',
    listAgents: () => [{ agentId: 'dev_local_1', role: 'dev', status: 'active' }],
    async executeTask(task, ctx) {
      const spec = ctx.spec;
      if (!spec) return { ok: false, reason: 'missing_specification' };
      const files = [];

      if (task.taskId.endsWith('_1_scaffold')) {
        const pkg = JSON.stringify({
          name: spec.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || spec.productId,
          version: spec.version || '0.1.0',
          private: true,
          description: spec.description,
          main: 'src/index.js',
          scripts: { test: 'node tests/index.test.js' },
          dependencies: {},
        }, null, 2);
        files.push({ relPath: 'package.json', type: 'config', content: pkg });
      } else if (task.taskId.endsWith('_2_core')) {
        const validatorSrc = `'use strict';

function validateInput(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('payload must be a plain object');
  }
  if (typeof payload.input !== 'string' || !payload.input.trim()) {
    throw new TypeError('payload.input must be a non-empty string');
  }
  return { input: payload.input.trim() };
}

module.exports = { validateInput };
`;
        const indexSrc = `'use strict';

const { validateInput } = require('./validator');

function createService(config = {}) {
  const name = config.name || ${JSON.stringify(spec.name)};
  const version = config.version || ${JSON.stringify(spec.version || '0.1.0')};

  function execute(payload) {
    const clean = validateInput(payload);
    return {
      ok: true,
      product: name,
      version,
      output: clean.input.toUpperCase(),
      length: clean.input.length,
    };
  }

  function getStatus() {
    return { name, version, mode: 'local_deterministic', ok: true };
  }

  return { execute, getStatus };
}

module.exports = { createService };
`;
        files.push({ relPath: 'src/validator.js', type: 'source_code', content: validatorSrc });
        files.push({ relPath: 'src/index.js', type: 'source_code', content: indexSrc });
      } else if (task.taskId.endsWith('_3_tests')) {
        const testSrc = `'use strict';

const assert = require('assert');
const { createService } = require('../src/index');

const svc = createService();
assert.strictEqual(svc.getStatus().ok, true);

const out = svc.execute({ input: 'hello galaxy' });
assert.strictEqual(out.ok, true);
assert.strictEqual(out.output, 'HELLO GALAXY');
assert.strictEqual(out.length, 12);

assert.throws(() => svc.execute(null), /plain object/);
assert.throws(() => svc.execute({ input: '   ' }), /non-empty string/);

console.log('PRODUCT_LOCAL_TESTS_PASS');
`;
        files.push({ relPath: 'tests/index.test.js', type: 'test', content: testSrc });
      } else if (task.taskId.endsWith('_4_docs') || task.title.toLowerCase().includes('fix')) {
        const readme = `# ${spec.name}\n\n${spec.description}\n\n## Value Proposition\n${spec.valueProposition}\n\n## Usage\nRun \`node tests/index.test.js\` to verify locally.\n`;
        const archDoc = `# Architecture (${spec.name})\n\nStyle: ${spec.architecture ? spec.architecture.style : 'modular_monolith'}\n\nRuntime: Node.js >= 18 (zero external dependencies).\n`;
        const changelog = `# Changelog\n\n## ${spec.version || '0.1.0'}\n- Initial autonomous local build.\n`;
        const specJson = JSON.stringify(spec, null, 2);
        files.push({ relPath: 'README.md', type: 'readme', content: readme });
        files.push({ relPath: 'ARCHITECTURE.md', type: 'architecture_doc', content: archDoc });
        files.push({ relPath: 'CHANGELOG.md', type: 'changelog', content: changelog });
        files.push({ relPath: 'SPECIFICATION.json', type: 'specification', content: specJson });
      }

      return { ok: true, files };
    },
  };
}

class BuildManager {
  constructor({ config, store, agentCoordinator, artifactManager, workspaceGuard }) {
    this.config = config;
    this.store = store;
    this.agentCoordinator = agentCoordinator;
    this.artifactManager = artifactManager;
    this.workspaceGuard = workspaceGuard;
  }

  async startBuild(productId, options = {}) {
    assertBuildOperationAllowed('factory.build', options);
    const product = this.store.getProduct(productId);
    const spec = this.store.getSpecification(productId);
    if (!product || !spec) {
      throw err('conflict.invalid_state', `product ${productId} must be specified before building`);
    }
    const idempotencyKey = options.idempotencyKey
      ? String(options.idempotencyKey)
      : null;
    if (idempotencyKey) {
      const existing = this.store.listBuilds(productId).find(b => b.idempotencyKey === idempotencyKey);
      if (existing) {
        return { build: existing, deduplicated: true };
      }
    }

    if (!['planned', 'building', 'blocked', 'failed', 'ready_for_release'].includes(product.status)) {
      throw err('conflict.invalid_state', `product ${productId} must be in planned status before building (got ${product.status})`);
    }

    const tasks = this.store.listTasks(productId);
    if (tasks.length === 0) {
      throw err('conflict.invalid_state', `no engineering tasks found for ${productId}`);
    }

    const nowIso = options.nowIso || new Date().toISOString();
    const buildId = `bld_${productId}_${crypto.createHash('sha256').update(`${productId}:${idempotencyKey || nowIso}:${this.store.listBuilds(productId).length}`).digest('hex').slice(0, 8)}`;

    const build = {
      buildId,
      productId,
      version: product.version || '0.1.0',
      idempotencyKey,
      status: 'building',
      completedTaskIds: [],
      failedTaskIds: [],
      artifactIds: [],
      actualComputeCostMinor: 100,
      startedAt: nowIso,
      updatedAt: nowIso,
      error: null,
    };

    product.status = 'building';
    product.updatedAt = nowIso;
    this.store.upsertProduct(product);
    this.store.upsertBuild(build);

    // Execute tasks in topological order
    const remaining = new Map(tasks.map(t => [t.taskId, t]));
    let progress = true;
    while (remaining.size > 0 && progress) {
      progress = false;
      for (const [tid, task] of Array.from(remaining.entries())) {
        if (task.status === 'completed') {
          if (!build.completedTaskIds.includes(tid)) build.completedTaskIds.push(tid);
          remaining.delete(tid);
          progress = true;
          continue;
        }
        const depsReady = task.dependencies.every(depId => {
          const d = tasks.find(x => x.taskId === depId);
          return d && d.status === 'completed';
        });
        if (!depsReady) continue;

        const res = await this.agentCoordinator.assignTask(tid, {
          ...options,
          spec,
          workspaceGuard: this.workspaceGuard,
        });
        if (!res.ok) {
          build.failedTaskIds.push(tid);
          build.status = res.reason === 'adapter_unavailable' ? 'blocked' : 'failed';
          build.error = res.reason;
          build.updatedAt = new Date().toISOString();
          product.status = build.status;
          this.store.upsertBuild(build);
          this.store.upsertProduct(product);
          return { build, deduplicated: false };
        }

        const files = Array.isArray(res.execRes && res.execRes.files) ? res.execRes.files : [];
        for (const f of files) {
          const art = this.artifactManager.writeArtifact(productId, f.relPath, f.type, f.content, {
            version: build.version,
            nowIso,
          });
          if (!build.artifactIds.includes(art.artifactId)) build.artifactIds.push(art.artifactId);
        }

        build.completedTaskIds.push(tid);
        remaining.delete(tid);
        progress = true;
      }
    }

    build.status = 'testing';
    build.updatedAt = new Date().toISOString();
    product.status = 'testing';
    product.updatedAt = build.updatedAt;
    this.store.upsertBuild(build);
    this.store.upsertProduct(product);

    this.store.appendHistory({
      productId,
      kind: 'build_completed_to_testing',
      details: { buildId, artifacts: build.artifactIds.length },
    });

    return { build, deduplicated: false };
  }

  getBuildStatus(buildIdOrProductId) {
    const byBuild = this.store.getBuild(buildIdOrProductId);
    if (byBuild) return byBuild;
    const list = this.store.listBuilds(buildIdOrProductId);
    return list.length > 0 ? list[list.length - 1] : null;
  }

  recordBuildResult(buildId, result = {}, options = {}) {
    const build = this.store.getBuild(buildId);
    if (!build) throw err('not_found', `build not found: ${buildId}`);
    if (result.status) build.status = result.status;
    if (result.error !== undefined) build.error = result.error;
    build.updatedAt = options.nowIso || new Date().toISOString();
    this.store.upsertBuild(build);
    return build;
  }
}

module.exports = { BuildManager, createLocalFileBuildAdapter };
