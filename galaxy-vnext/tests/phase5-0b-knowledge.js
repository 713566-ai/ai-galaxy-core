'use strict';

const { fs, path, assert, mkTmp, rmrf, test, sysAuth } = require('./harness');
const { createTechnologyIntelligence } = require('../technology-intelligence/engine');
const { validateKnowledgeRecord, FIELD_LIMITS } = require('../technology-intelligence/knowledge/knowledgeSchema');
const { KnowledgeStore } = require('../technology-intelligence/knowledge/knowledgeStore');
const { SimulationKernel } = require('../kernel/kernel');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('../domain/worldState');

const FIXED_NOW = Date.parse('2026-12-20T00:00:00.000Z');

function makeGhItem(overrides = {}) {
  return {
    id: 9001,
    full_name: 'org/deterministic-wal-db',
    description: 'Embedded deterministic WAL storage engine for edge agents.',
    html_url: 'https://github.com/org/deterministic-wal-db',
    language: 'Rust',
    topics: ['wal', 'storage', 'deterministic'],
    stargazers_count: 250,
    forks_count: 30,
    created_at: '2025-02-01T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z',
    pushed_at: '2026-12-15T00:00:00.000Z',
    license: { key: 'apache-2.0', name: 'Apache License 2.0', spdx_id: 'Apache-2.0' },
    archived: false,
    fork: false,
    ...overrides,
  };
}

async function run() {
  const results = [];

  results.push(await test('1. Create knowledge record with unknown defaults for missing specs', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });

      const res = ti.addKnowledge({
        source: 'manual',
        externalId: 'lib-1',
        name: 'Compact Graph Engine',
        url: 'https://github.com/example/compact-graph',
        categories: ['knowledge_graphs_and_memory'],
        tags: ['graph', 'memory'],
      }, { nowMs: FIXED_NOW });

      assert.equal(res.action, 'created');
      assert.equal(res.record.id, 'manual:lib-1');
      assert.equal(res.record.purpose, 'unknown');
      assert.equal(res.record.description, 'unknown');
      assert.equal(res.record.language, 'unknown');
      assert.deepEqual(res.record.dependencies, []);
      assert.equal(res.record.analysis.summary, 'unknown');
      assert.equal(res.record.analysis.evaluationStatus, 'pending');
      assert.equal(res.record.status, 'indexed');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('2. Schema validation rejects invalid knowledge records', async () => {
    assert.equal(validateKnowledgeRecord(null).valid, false);
    const bad = validateKnowledgeRecord({
      id: 'k1',
      source: 'github',
      name: 'Bad',
      url: 'http://insecure.example.com',
      status: 'bogus',
    });
    assert.equal(bad.valid, false);
    assert.ok(bad.errors.includes('invalid_https_url'));
    assert.ok(bad.errors.includes('invalid_status'));
    assert.ok(bad.errors.includes('missing_confirmed_facts'));

    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      assert.throws(
        () => ti.addKnowledge({ id: 'x', name: 'Bad URL', url: 'http://github.com/a/b' }),
        e => e.code === 'validation.invalid'
      );
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('3. Ingest Discovery results without mutating Discovery records', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 9001 }), makeGhItem({ id: 9002, full_name: 'org/p2p-mesh', html_url: 'https://github.com/org/p2p-mesh' })] },
        }),
      });

      await ti.discoverByCategory('databases_and_storage', { nowMs: FIXED_NOW });
      const discBefore = JSON.stringify(ti.getDiscoveryResults());

      const ingest = ti.ingestDiscoveryResults(null, { nowMs: FIXED_NOW });
      assert.equal(ingest.inserted, 2);
      assert.equal(ingest.deduplicated, 0);

      const discAfter = JSON.stringify(ti.getDiscoveryResults());
      assert.equal(discAfter, discBefore, 'Discovery records must not be mutated during ingestion');
      assert.equal(ti.getDiscoveryResults()[0].status, 'discovered');

      const kbRec = ti.getKnowledge('github:9001');
      assert.ok(kbRec);
      assert.equal(kbRec.discoveryRef.discoveryId, 'github:9001');
      assert.equal(kbRec.discoveryRef.discoveryStatus, 'discovered');
      assert.equal(kbRec.license.verificationStatus, 'verified_spdx');
      assert.equal(kbRec.license.permissionGranted, false);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('4. Re-ingestion deduplicates by ID and URL without creating duplicates', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 9010 })] },
        }),
      });

      await ti.discoverByCategory('databases_and_storage', { nowMs: FIXED_NOW });
      const first = ti.ingestDiscoveryResults(null, { nowMs: FIXED_NOW });
      assert.equal(first.inserted, 1);

      const second = ti.ingestDiscoveryResults(null, { nowMs: FIXED_NOW + 1000 });
      assert.equal(second.inserted, 0);
      assert.equal(second.deduplicated, 1);
      assert.equal(ti.getKnowledgeStatus().store.totalEntries, 1);

      // URL duplicate via manual add
      const urlDup = ti.addKnowledge({
        source: 'manual',
        externalId: 'alias-9010',
        name: 'org/deterministic-wal-db',
        url: 'https://github.com/org/deterministic-wal-db',
        categories: ['distributed_systems'],
      }, { nowMs: FIXED_NOW + 2000 });
      assert.equal(urlDup.action, 'deduplicated');
      assert.equal(ti.getKnowledgeStatus().store.totalEntries, 1);
      assert.ok(urlDup.record.categories.includes('databases_and_storage'));
      assert.ok(urlDup.record.categories.includes('distributed_systems'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('5. Update knowledge record and track change history', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 'upd-1',
        name: 'Agent Sandbox',
        url: 'https://github.com/org/agent-sandbox',
        categories: ['developer_tooling'],
      }, { nowMs: FIXED_NOW });

      const updated = ti.updateKnowledge('manual:upd-1', {
        purpose: 'Isolated execution sandbox for tool calls',
        capabilities: ['seccomp', 'timeout-guard'],
        knownLimitations: ['linux-only'],
        platforms: ['linux'],
        dependencies: ['libseccomp'],
      }, { nowMs: FIXED_NOW + 5000, note: 'verified from release docs' });

      assert.equal(updated.purpose, 'Isolated execution sandbox for tool calls');
      assert.deepEqual(updated.capabilities, ['seccomp', 'timeout-guard']);
      assert.deepEqual(updated.knownLimitations, ['linux-only']);
      assert.deepEqual(updated.confirmedFacts.dependencies, ['libseccomp']);

      const hist = ti.getKnowledgeHistory('manual:upd-1');
      assert.equal(hist.length, 2);
      assert.equal(hist[0].action, 'created');
      assert.equal(hist[1].action, 'updated');
      assert.equal(hist[1].note, 'verified from release docs');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('6. Search knowledge by name and keywords offline', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 's1',
        name: 'Raft Consensus Core',
        description: 'Deterministic Raft replication library',
        url: 'https://github.com/org/raft-core',
        categories: ['distributed_systems'],
        tags: ['consensus', 'raft'],
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 's2',
        name: 'Semantic Memory Graph',
        description: 'Episodic retrieval for autonomous agents',
        url: 'https://github.com/org/semantic-memory',
        categories: ['knowledge_graphs_and_memory'],
        tags: ['memory', 'episodic'],
      });

      const byName = ti.searchKnowledge('Raft');
      assert.equal(byName.length, 1);
      assert.equal(byName[0].id, 'manual:s1');

      const byKeyword = ti.searchKnowledge('episodic retrieval');
      assert.equal(byKeyword.length, 1);
      assert.equal(byKeyword[0].id, 'manual:s2');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('7. Filter knowledge by category', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 'c1',
        name: 'P2P Gossip',
        url: 'https://github.com/org/p2p-gossip',
        categories: ['peer_to_peer_networking'],
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 'c2',
        name: 'LLM Quantizer',
        url: 'https://github.com/org/llm-quant',
        categories: ['llm_and_inference'],
      });

      const p2p = ti.getKnowledgeByCategory('peer_to_peer_networking');
      assert.equal(p2p.length, 1);
      assert.equal(p2p[0].id, 'manual:c1');
      assert.deepEqual(ti.getKnowledgeByCategory('robotics_and_automation'), []);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('8. Persistence & reload from disk in offline mode', async () => {
    const dir = mkTmp();
    try {
      const kPath = path.join(dir, 'knowledge.json');
      const ti1 = createTechnologyIntelligence({ knowledgeStorePath: kPath, networkEnabled: false });
      ti1.addKnowledge({
        source: 'manual',
        externalId: 'p1',
        name: 'Persistent Tech',
        description: 'Stored safely on disk',
        url: 'https://github.com/org/persistent-tech',
        categories: ['databases_and_storage'],
      }, { nowMs: FIXED_NOW });

      const ti2 = createTechnologyIntelligence({ knowledgeStorePath: kPath, networkEnabled: false });
      const loaded = ti2.getKnowledge('manual:p1');
      assert.ok(loaded);
      assert.equal(loaded.name, 'Persistent Tech');
      assert.equal(ti2.searchKnowledge('Stored safely').length, 1);
      assert.equal(ti2.getKnowledgeByCategory('databases_and_storage').length, 1);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('9. Corrupted knowledge store & invalid records recovery', async () => {
    const dir = mkTmp();
    try {
      const corruptPath = path.join(dir, 'corrupt-k.json');
      fs.writeFileSync(corruptPath, '{broken-json', 'utf8');
      const store1 = new KnowledgeStore(corruptPath, 50);
      const r1 = store1.load();
      assert.equal(r1.loaded, 0);
      assert.equal(r1.corrupted, 1);

      const partialPath = path.join(dir, 'partial-k.json');
      const tiValid = createTechnologyIntelligence({ knowledgeStorePath: partialPath, networkEnabled: false });
      const created = tiValid.addKnowledge({
        source: 'manual',
        externalId: 'ok1',
        name: 'Valid Entry',
        url: 'https://github.com/org/valid-entry',
      }).record;

      fs.writeFileSync(partialPath, JSON.stringify({
        version: 1,
        records: [{ id: 'bad-record', url: 'http://bad' }, created],
      }), 'utf8');

      const store2 = new KnowledgeStore(partialPath, 50);
      const r2 = store2.load();
      assert.equal(r2.loaded, 1);
      assert.equal(r2.corrupted, 1);
      assert.ok(store2.get('manual:ok1'));
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10. Field size limits & maxKnowledgeEntries enforcement', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        knowledgeStorePath: path.join(dir, 'lim-k.json'),
        maxKnowledgeEntries: 2,
        networkEnabled: false,
      });

      const r1 = ti.addKnowledge({
        source: 'manual',
        externalId: 'l1',
        name: 'A'.repeat(300),
        description: 'B'.repeat(2000),
        url: 'https://github.com/org/l1',
        tags: Array.from({ length: 40 }, (_, i) => `tag-${i}`),
      }, { nowMs: FIXED_NOW }).record;

      assert.ok(r1.name.length <= FIELD_LIMITS.name);
      assert.ok(r1.description.length <= FIELD_LIMITS.description);
      assert.ok(r1.tags.length <= FIELD_LIMITS.maxArrayItems);

      ti.addKnowledge({ source: 'manual', externalId: 'l2', name: 'L2', url: 'https://github.com/org/l2' }, { nowMs: FIXED_NOW + 1000 });
      ti.addKnowledge({ source: 'manual', externalId: 'l3', name: 'L3', url: 'https://github.com/org/l3' }, { nowMs: FIXED_NOW + 2000 });

      assert.equal(ti.getKnowledgeStatus().store.totalEntries, 2);
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('10b. Save failure cleans up only its temp file and preserves the target', async () => {
    const dir = mkTmp();
    const target = path.join(dir, 'knowledge.json');
    const originalBytes = Buffer.from('existing readable target');
    const expectedError = new Error('injected rename failure');
    fs.writeFileSync(target, originalBytes);
    const store = new KnowledgeStore(target);
    const originalRenameSync = fs.renameSync;
    const ownTemp = `${target}.${process.pid}.tmp`;
    try {
      fs.renameSync = (source, destination) => {
        if (source === ownTemp && destination === target) throw expectedError;
        return originalRenameSync.call(fs, source, destination);
      };
      assert.throws(() => store.save(), error => error === expectedError);
      assert.deepEqual(fs.readFileSync(target), originalBytes);
      assert.equal(fs.existsSync(ownTemp), false);
    } finally {
      fs.renameSync = originalRenameSync;
      rmrf(dir);
    }
  }));

  results.push(await test('11. Provenance preservation & separation of facts, discovery metadata, and analysis', async () => {
    const dir = mkTmp();
    try {
      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        minRequestIntervalMs: 0,
      }, {
        requestImpl: async () => ({
          status: 200,
          headers: {},
          data: { items: [makeGhItem({ id: 9500 })] },
        }),
      });

      await ti.searchTechnologies('deterministic wal', { nowMs: FIXED_NOW });
      ti.ingestDiscoveryResults(null, { nowMs: FIXED_NOW + 500 });

      const rec = ti.getKnowledge('github:9500');
      assert.equal(rec.provenance.source, 'github');
      assert.equal(rec.provenance.originType, 'discovery_import');
      assert.equal(rec.provenance.fetchedAt, new Date(FIXED_NOW).toISOString());
      assert.equal(rec.provenance.ingestedAt, new Date(FIXED_NOW + 500).toISOString());

      assert.equal(rec.confirmedFacts.name, 'org/deterministic-wal-db');
      assert.equal(rec.discoveryMetadata.discoveryId, 'github:9500');
      assert.ok(rec.discoveryMetadata.matchedQueries.includes('deterministic wal'));
      assert.equal(rec.analysis.summary, 'unknown');
      assert.equal(rec.analysis.evaluationStatus, 'pending');
    } finally {
      rmrf(dir);
    }
  }));

  results.push(await test('12. Isolation from SimulationKernel & WorldState', async () => {
    const dir = mkTmp();
    try {
      const kernelDir = path.join(dir, 'kernel');
      const fastFs = { ...fs, fsyncSync: () => {} };
      const k = new SimulationKernel({ dataDir: kernelDir, fsAdapter: fastFs }).init({
        seed: 'phase5b-iso',
        worldId: 'w-5b',
      });
      k.tick(sysAuth());
      const hashBefore = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );

      const ti = createTechnologyIntelligence({
        storePath: path.join(dir, 'd.json'),
        knowledgeStorePath: path.join(dir, 'k.json'),
        networkEnabled: false,
      });
      ti.addKnowledge({
        source: 'manual',
        externalId: 'iso-1',
        name: 'Isolated Knowledge',
        url: 'https://github.com/org/isolated-knowledge',
        categories: ['simulation_and_world_engines'],
      });

      const hashAfter = computeCommitHash(
        computeDomainStateHash(k.getState()),
        computeStorageMetaHash(k.getStorageMeta())
      );
      assert.equal(hashAfter, hashBefore, 'Knowledge Base must not mutate SimulationKernel or WorldState');
      k.close();

      const kbFiles = [
        'knowledgeSchema.js',
        'knowledgeNormalizer.js',
        'knowledgeIndex.js',
        'knowledgeStore.js',
        'knowledgeEngine.js',
      ];
      for (const rel of kbFiles) {
        const src = fs.readFileSync(path.join(__dirname, '..', 'technology-intelligence', 'knowledge', rel), 'utf8');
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
  console.log(`\nPhase 5.0-B Knowledge Base Tests: ${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

run();
