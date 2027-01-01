'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const {
  createTechnologyIntelligence,
  DISCOVERY_STATUSES,
  DEFAULT_CATEGORIES,
} = require('../technology-intelligence/engine');
const { SourceRegistry } = require('../technology-intelligence/discovery/sourceRegistry');
const { GitHubSource } = require('../technology-intelligence/discovery/sources/githubSource');
const { normalizeCandidate } = require('../technology-intelligence/discovery/normalizer');
const { deduplicateCandidates } = require('../technology-intelligence/discovery/deduplicator');
const { rankCandidates } = require('../technology-intelligence/discovery/relevanceScorer');
const { DiscoveryStore } = require('../technology-intelligence/storage/discoveryStore');
const { createConfig } = require('../technology-intelligence/config');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function makeGhItem(overrides = {}) {
  return {
    id: 1001,
    full_name: 'org/deterministic-agent-sim',
    description: 'Deterministic multi-agent simulation runtime with WAL storage and memory graph.',
    html_url: 'https://github.com/org/deterministic-agent-sim',
    language: 'JavaScript',
    topics: ['multi-agent', 'simulation', 'deterministic', 'wal'],
    stargazers_count: 120,
    forks_count: 15,
    created_at: '2025-01-10T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z',
    pushed_at: '2026-12-15T00:00:00.000Z',
    license: { key: 'mit', name: 'MIT License', spdx_id: 'MIT' },
    latest_release: { tag_name: 'v1.2.0', published_at: '2026-11-01T00:00:00.000Z' },
    archived: false,
    fork: false,
    ...overrides,
  };
}

async function run() {
  const results = [];

  results.push(await test('1. Source registration & URL allowlist enforcement', async () => {
    const reg = new SourceRegistry(['api.github.com']);
    assert.equal(reg.isUrlAllowed('https://api.github.com/search/repositories'), true);
    assert.equal(reg.isUrlAllowed('http://api.github.com/search/repositories'), false);
    assert.equal(reg.isUrlAllowed('https://evil.example.com/api'), false);
    assert.equal(reg.isUrlAllowed('not-a-url'), false);

    assert.throws(() => reg.registerSource({ id: '', search: async () => [] }), e => e.code === 'validation.invalid');
    assert.throws(() => reg.registerSource({ id: 'bad', search: 'nope' }), e => e.code === 'validation.invalid');
    assert.throws(
      () => reg.registerSource({ id: 'ssrf', baseUrl: 'http://127.0.0.1:8080', search: async () => [] }),
      e => e.code === 'auth.forbidden'
    );

    reg.registerSource({ id: 'github', baseUrl: 'https://api.github.com', search: async () => [] });
    assert.deepEqual(reg.listSources(), ['github']);
    assert.ok(reg.getSource('GITHUB'));
  }));

  results.push(await test('2. GitHub result normalization & invalid record rejection', async () => {
    const valid = normalizeCandidate(makeGhItem({
      description: '  Hello\x00\x07  world   ' + 'x'.repeat(600),
    }), { source: 'github', query: 'agent sim', category: 'autonomous_agents', nowMs: FIXED_NOW });

    assert.equal(valid.id, 'github:1001');
    assert.equal(valid.externalId, '1001');
    assert.equal(valid.source, 'github');
    assert.equal(valid.status, 'discovered');
    assert.equal(valid.permissionGranted, false);
    assert.equal(valid.flags.untrustedExternalMetadata, true);
    assert.ok(valid.description.length <= 500);
    assert.ok(!valid.description.includes('\x00'));
    assert.equal(valid.latestRelease.tagName, 'v1.2.0');
    assert.equal(valid.provenance.source, 'github');
    assert.equal(valid.provenance.category, 'autonomous_agents');

    // Missing license never implies permission
    const noLic = normalizeCandidate(makeGhItem({ id: 1002, license: null }), { nowMs: FIXED_NOW });
    assert.equal(noLic.hasLicense, false);
    assert.equal(noLic.permissionGranted, false);

    // Reject missing ID, missing name, non-HTTPS URL
    assert.equal(normalizeCandidate(makeGhItem({ id: null })), null);
    assert.equal(normalizeCandidate(makeGhItem({ id: -5 })), null);
    assert.equal(normalizeCandidate(makeGhItem({ full_name: '' })), null);
    assert.equal(normalizeCandidate(makeGhItem({ html_url: 'http://github.com/a/b' })), null);
    assert.equal(normalizeCandidate(null), null);
  }));

  results.push(await test('3. Deduplication by stable ID and URL', async () => {
    const a1 = normalizeCandidate(makeGhItem({ id: 10, html_url: 'https://github.com/o/a' }), { category: 'autonomous_agents', query: 'q1', nowMs: FIXED_NOW });
    const a2 = normalizeCandidate(makeGhItem({ id: 10, html_url: 'https://github.com/o/a' }), { category: 'multi_agent_systems', query: 'q2', nowMs: FIXED_NOW });
    const urlDup = normalizeCandidate(makeGhItem({ id: 11, html_url: 'https://github.com/o/a' }), { category: 'autonomous_agents', query: 'q1', nowMs: FIXED_NOW });
    const b = normalizeCandidate(makeGhItem({ id: 12, full_name: 'o/b', html_url: 'https://github.com/o/b' }), { category: 'autonomous_agents', query: 'q1', nowMs: FIXED_NOW });

    const existing = new Map([[a1.id, a1]]);
    const { items, duplicatesRemoved } = deduplicateCandidates([a1, a2, urlDup, b], existing);
    assert.equal(duplicatesRemoved, 2);
    assert.equal(items.length, 2);
    assert.deepEqual(items[0].categories, ['autonomous_agents', 'multi_agent_systems']);
    assert.deepEqual(items[0].matchedQueries, ['q1', 'q2']);
    assert.equal(items[0].flags.alreadyDiscovered, true);
    assert.equal(items[1].flags.alreadyDiscovered, false);
  }));

  results.push(await test('4. Categorization: 14 default categories & dynamic category extension', async () => {
    const dir = mkTmp();
    try {
      const expectedCategories = [
        'artificial_intelligence', 'llm_and_inference', 'autonomous_agents', 'multi_agent_systems',
        'distributed_systems', 'peer_to_peer_networking', 'cryptography_and_privacy', 'databases_and_storage',
        'simulation_and_world_engines', 'robotics_and_automation', 'developer_tooling',
        'mobile_and_edge_computing', 'networking_and_protocols', 'knowledge_graphs_and_memory',
      ];
      for (const c of expectedCategories) {
        assert.ok(DEFAULT_CATEGORIES[c], `missing default category: ${c}`);
      }

      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'discovery.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 2001 })] },
        }),
      });

      const report = await ti.discoverByCategory('simulation_and_world_engines', { nowMs: FIXED_NOW });
      assert.equal(report.mode, 'category');
      assert.equal(report.category, 'simulation_and_world_engines');
      assert.ok(report.results.length >= 1);
      assert.equal(report.results[0].status, 'discovered');

      // Dynamic category registration without rewriting engine
      ti.planner.registerCategory('wasm_runtimes', ['webassembly edge runtime'], ['wasm', 'sandbox']);
      const customReport = await ti.discoverByCategory('wasm_runtimes', { nowMs: FIXED_NOW });
      assert.equal(customReport.category, 'wasm_runtimes');

      await assert.rejects(
        () => ti.discoverByCategory('nonexistent_category'),
        e => e.code === 'not_found'
      );
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('5. Deterministic relevance scoring & explainability', async () => {
    const strong = normalizeCandidate(makeGhItem({
      id: 3001,
      stargazers_count: 50,
      description: 'Deterministic multi-agent simulation with WAL storage and memory.',
      topics: ['agent', 'simulation', 'deterministic'],
    }), { nowMs: FIXED_NOW });

    const weakHighStars = normalizeCandidate(makeGhItem({
      id: 3002,
      full_name: 'org/stale-archived-fork',
      description: 'Short',
      topics: [],
      stargazers_count: 99999,
      pushed_at: '2020-01-01T00:00:00.000Z',
      license: null,
      archived: true,
      fork: true,
    }), { nowMs: FIXED_NOW });

    const r1 = rankCandidates([weakHighStars, strong], { keywords: ['agent', 'simulation'], nowMs: FIXED_NOW });
    const r2 = rankCandidates([weakHighStars, strong], { keywords: ['agent', 'simulation'], nowMs: FIXED_NOW });

    assert.deepEqual(r1, r2, 'ranking must be deterministic');
    assert.equal(r1[0].id, 'github:3001', 'high stars alone must not beat relevant active project');
    assert.ok(r1[0].relevance.total > r1[1].relevance.total);
    assert.equal(r1[0].relevance.disclaimer, 'heuristic_relevance_only_not_security_audit');
    assert.ok(r1[0].relevance.positiveReasons.length > 0);
    assert.ok(r1[1].relevance.negativeReasons.includes('repository_archived'));
    assert.ok(r1[1].relevance.negativeReasons.includes('stale_over_2_years'));
    assert.ok(r1[1].relevance.negativeReasons.includes('missing_or_unclear_license'));
  }));

  results.push(await test('6. Empty search result handling', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'discovery.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({ status: 200, headers: {}, data: { items: [] } }),
      });

      const report = await ti.searchTechnologies('obscure technology xyz', { nowMs: FIXED_NOW });
      assert.equal(report.fetchedCount, 0);
      assert.equal(report.normalizedCount, 0);
      assert.deepEqual(report.results, []);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('7. Malformed response, HTTP 500, and redirect rejection', async () => {
    const dir = mkTmp();
    try {
      const tiBadPayload = createTechnologyIntelligence({
        storePath: path.join(dir, 'd1.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({ status: 200, headers: {}, data: { unexpected: true } }),
      });
      await assert.rejects(() => tiBadPayload.searchTechnologies('agent'), e => e.code === 'schema.invalid');

      const ti500 = createTechnologyIntelligence({
        storePath: path.join(dir, 'd2.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({ status: 500, headers: {}, data: {} }),
      });
      await assert.rejects(() => ti500.searchTechnologies('agent'), e => e.code === 'network.http_error');

      const ghRedirect = new GitHubSource(createConfig({ minRequestIntervalMs: 0 }), {
        requestImpl: async () => {
          const { err } = require('../kernel/errors');
          throw err('auth.forbidden', 'unexpected redirect status 302');
        },
      });
      await assert.rejects(() => ghRedirect.search('agent'), e => e.code === 'auth.forbidden');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('8. Timeout retry & HTTP 429 Retry-After handling', async () => {
    const dir = mkTmp();
    try {
      let timeoutAttempts = 0;
      const tiTimeout = createTechnologyIntelligence({
        storePath: path.join(dir, 't.json'),
        minRequestIntervalMs: 0,
        maxRetries: 1,
      }, {
        requestImpl: async () => {
          timeoutAttempts += 1;
          const { err } = require('../kernel/errors');
          throw err('network.timeout', 'request timed out');
        },
      });
      await assert.rejects(() => tiTimeout.searchTechnologies('agent'), e => e.code === 'network.timeout');
      assert.equal(timeoutAttempts, 2, 'should retry once when maxRetries=1');

      let rateAttempts = 0;
      const ti429 = createTechnologyIntelligence({
        storePath: path.join(dir, 'r.json'),
        minRequestIntervalMs: 0,
        maxRetries: 1,
        retryAfterCapMs: 50,
      }, {
        requestImpl: async () => {
          rateAttempts += 1;
          return { status: 429, headers: { 'retry-after': '1' }, data: {} };
        },
      });
      await assert.rejects(() => ti429.searchTechnologies('agent'), e => e.code === 'network.rate_limited');
      assert.equal(rateAttempts, 2);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('9. Request cycle & per-query result limits enforced', async () => {
    const dir = mkTmp();
    try {
      let calls = 0;
      const manyItems = Array.from({ length: 25 }, (_, i) => makeGhItem({
        id: 4000 + i,
        full_name: `org/repo-${i}`,
        html_url: `https://github.com/org/repo-${i}`,
      }));
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'lim.json'),
        maxRequestsPerCycle: 2,
        maxResultsPerQuery: 3,
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => {
          calls += 1;
          return { status: 200, headers: {}, data: { items: manyItems } };
        },
      });

      const report = await ti.discoverByCategory('autonomous_agents', {
        maxRequests: 99,
        maxResults: 99,
        nowMs: FIXED_NOW,
      });
      assert.ok(calls <= 2, `calls=${calls} exceeded maxRequestsPerCycle=2`);
      assert.ok(report.results.length <= 6);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10. Safe storage persistence, reload, limit enforcement & corruption recovery', async () => {
    const dir = mkTmp();
    try {
      const storePath = path.join(dir, 'discovery.json');
      const ti1 = createTechnologyIntelligence({
        storePath,
        maxStoreEntries: 2,
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: {
            items: [
              makeGhItem({ id: 5001, full_name: 'org/r1', html_url: 'https://github.com/org/r1' }),
              makeGhItem({ id: 5002, full_name: 'org/r2', html_url: 'https://github.com/org/r2' }),
              makeGhItem({ id: 5003, full_name: 'org/r3', html_url: 'https://github.com/org/r3' }),
            ],
          },
        }),
      });

      await ti1.searchTechnologies('agent simulation', { nowMs: FIXED_NOW });
      const loaded1 = ti1.getDiscoveryResults();
      assert.equal(loaded1.length, 2, 'maxStoreEntries=2 must cap stored entries');

      // Reload from disk in fresh instance
      const ti2 = createTechnologyIntelligence({ storePath, maxStoreEntries: 2, networkEnabled: false });
      const loaded2 = ti2.getDiscoveryResults();
      assert.equal(loaded2.length, 2);
      assert.ok(DISCOVERY_STATUSES.includes(loaded2[0].status));

      // Corrupted JSON file handled gracefully
      const corruptPath = path.join(dir, 'corrupt.json');
      fs.writeFileSync(corruptPath, '{not-valid-json', 'utf8');
      const corruptStore = new DiscoveryStore(corruptPath, 10);
      const loadRes = corruptStore.load();
      assert.equal(loadRes.loaded, 0);
      assert.equal(loadRes.corrupted, 1);

      // Partially corrupted records array skips bad records, keeps valid ones
      const partialPath = path.join(dir, 'partial.json');
      fs.writeFileSync(partialPath, JSON.stringify({
        version: 1,
        records: [
          { id: 'bad-no-url' },
          { id: 'github:777', url: 'https://github.com/o/ok', status: 'discovered', relevance: { total: 50 } },
        ],
      }), 'utf8');
      const partialStore = new DiscoveryStore(partialPath, 10);
      const partialRes = partialStore.load();
      assert.equal(partialRes.loaded, 1);
      assert.equal(partialRes.corrupted, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10a. Failed discovery-store rename cleans its temp file and preserves target', async () => {
    const dir = mkTmp();
    const storePath = path.join(dir, 'discovery.json');
    const originalBytes = '{"existing":"readable"}';
    const originalError = new Error('injected rename failure');
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    const renameSync = fs.renameSync;
    try {
      fs.writeFileSync(storePath, originalBytes, 'utf8');
      const store = new DiscoveryStore(storePath);
      const expectedRename = (source, target) => source === tmpPath && target === storePath;
      fs.renameSync = (source, target) => {
        if (expectedRename(source, target)) throw originalError;
        return renameSync.call(fs, source, target);
      };

      let thrown;
      try {
        store.save();
      } catch (error) {
        thrown = error;
      }
      assert.strictEqual(thrown, originalError, 'save must propagate the exact rename error');
      assert.equal(fs.readFileSync(storePath, 'utf8'), originalBytes, 'existing target bytes must remain unchanged');
      assert.equal(fs.existsSync(tmpPath), false, 'the store temp file must be removed');
    } finally {
      fs.renameSync = renameSync;
      rmrf(dir);
    }
  }));

  results.push(await test('11. Offline mode disables network and returns cached results', async () => {
    const dir = mkTmp();
    try {
      const storePath = path.join(dir, 'offline.json');
      const tiOnline = createTechnologyIntelligence({
        storePath,
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 6001 })] },
        }),
      });
      await tiOnline.discoverByCategory('autonomous_agents', { nowMs: FIXED_NOW });

      let networkCalled = false;
      const tiOffline = createTechnologyIntelligence({
        storePath,
        networkEnabled: false,
      }, {
        requestImpl: async () => {
          networkCalled = true;
          return { status: 200, headers: {}, data: { items: [] } };
        },
      });

      const offlineReport = await tiOffline.discoverByCategory('autonomous_agents');
      assert.equal(networkCalled, false);
      assert.equal(offlineReport.offline, true);
      assert.equal(offlineReport.results.length, 1);
      assert.equal(offlineReport.results[0].id, 'github:6001');
      assert.equal(tiOffline.getDiscoveryStatus().networkEnabled, false);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('12. No external code execution & no token leakage', async () => {
    const dir = mkTmp();
    try {
      const storePath = path.join(dir, 'sec.json');
      const secretToken = 'ghp_SUPER_SECRET_TEST_TOKEN_12345';
      let observedAuthHeader = null;

      const ti = createTechnologyIntelligence({
        storePath,
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async (_url, opts) => {
          observedAuthHeader = opts.headers.Authorization || null;
          return {
            status: 200,
            headers: {},
            data: {
              items: [
                makeGhItem({
                  id: 7001,
                  description: '$(touch /tmp/pwned); require("child_process").execSync("id"); <script>alert(1)</script>',
                  topics: ['$(whoami)', 'agent'],
                }),
              ],
            },
          };
        },
      });

      const report = await ti.searchTechnologies('agent', { token: secretToken, nowMs: FIXED_NOW });
      assert.equal(observedAuthHeader, `Bearer ${secretToken}`);
      assert.equal(report.results[0].flags.untrustedExternalMetadata, true);

      const serializedReport = JSON.stringify(report);
      const serializedStatus = JSON.stringify(ti.getDiscoveryStatus());
      const serializedStore = fs.readFileSync(storePath, 'utf8');
      assert.ok(!serializedReport.includes(secretToken), 'token must not appear in report');
      assert.ok(!serializedStatus.includes(secretToken), 'token must not appear in status');
      assert.ok(!serializedStore.includes(secretToken), 'token must not appear in store');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('13. Isolation from SimulationKernel, WAL, WorldState & Agent Civilization', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const tiStorePath = path.join(dir, 'ti', 'discovery.json');
      const fastFs = { ...fs, fsyncSync: () => {} };

      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase5-isolation',
        worldId: 'w-iso',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const ti = createTechnologyIntelligence({
        storePath: tiStorePath,
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 8001 })] },
        }),
      });
      await ti.discoverByCategory('autonomous_agents', { nowMs: FIXED_NOW });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore, 'Discovery must not mutate SimulationKernel or WorldState');
      k.close();

      // Verify technology-intelligence modules do not import kernel/kernel, persistence, worldState, or agents
      const tiFiles = [
        'engine.js',
        'config.js',
        'discovery/discoveryEngine.js',
        'discovery/queryPlanner.js',
        'discovery/sourceRegistry.js',
        'discovery/sources/githubSource.js',
        'discovery/normalizer.js',
        'discovery/deduplicator.js',
        'discovery/relevanceScorer.js',
        'storage/discoveryStore.js',
      ];
      for (const rel of tiFiles) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'technology-intelligence', rel), 'utf8');
        assert.ok(!src.includes('kernel/kernel'), `${rel} must not import kernel/kernel`);
        assert.ok(!src.includes('persistence/'), `${rel} must not import persistence`);
        assert.ok(!src.includes('domain/worldState'), `${rel} must not import domain/worldState`);
        assert.ok(!src.includes('agents/'), `${rel} must not import agents`);
      }
    } finally {
      rmrf(dir);
    }
  }));

  const failed = results.filter(r => !r.ok).length;
  console.log(`\nPhase 5.0-A Technology Discovery Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
