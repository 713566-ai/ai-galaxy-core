'use strict';

const GALAXY_DIRECTIONS = Object.freeze([
  { id: 'autonomous_agents', terms: ['agent', 'autonomous', 'planning', 'tool'] },
  { id: 'multi_agent_systems', terms: ['multi-agent', 'swarm', 'coordination', 'organization'] },
  { id: 'civilization_simulation', terms: ['simulation', 'civilization', 'world', 'abm', 'ecs'] },
  { id: 'deterministic_kernel', terms: ['deterministic', 'replay', 'seed', 'state machine', 'immutable'] },
  { id: 'distributed_systems', terms: ['distributed', 'consensus', 'raft', 'replication'] },
  { id: 'p2p_networking', terms: ['p2p', 'peer-to-peer', 'dht', 'gossip', 'mesh'] },
  { id: 'privacy_and_cryptography', terms: ['cryptography', 'ed25519', 'encryption', 'privacy', 'zk', 'signature'] },
  { id: 'memory_and_knowledge_graph', terms: ['memory', 'knowledge graph', 'semantic', 'episodic', 'retrieval'] },
  { id: 'data_storage', terms: ['wal', 'storage', 'database', 'snapshot', 'sqlite', 'kv', 'append-only'] },
  { id: 'developer_tooling', terms: ['ast', 'linter', 'static analysis', 'sandbox', 'compiler', 'testing'] },
  { id: 'android_and_edge', terms: ['android', 'termux', 'edge', 'arm64', 'mobile', 'lightweight', 'embedded'] },
  { id: 'safe_evolution', terms: ['verification', 'audit', 'rollback', 'guardrail', 'isolation'] },
]);

const RUNTIME_AFFINITY = Object.freeze({
  javascript: { score: 25, note: 'native_nodejs_runtime_match' },
  typescript: { score: 20, note: 'nodejs_compatible_with_build_step' },
  rust: { score: 15, note: 'native_or_wasm_bridge_possible' },
  c: { score: 12, note: 'native_addon_possible' },
  'c++': { score: 10, note: 'native_addon_possible' },
  python: { score: 8, note: 'separate_process_bridge_required' },
  go: { score: 10, note: 'separate_process_bridge_required' },
});

function analyzeCompatibility(record) {
  const facts = record.confirmedFacts || {};
  const text = [
    record.name || '',
    facts.description !== 'unknown' ? facts.description : '',
    record.purpose !== 'unknown' ? record.purpose : '',
    ...(record.categories || []),
    ...(record.tags || []),
    ...(record.capabilities || []),
  ].join(' ').toLowerCase();

  const matchedDirections = [];
  for (const dir of GALAXY_DIRECTIONS) {
    const hits = dir.terms.filter(t => text.includes(t));
    if (hits.length > 0) {
      matchedDirections.push({ direction: dir.id, matchedTerms: hits });
    }
  }

  const lang = String(facts.language || record.language || 'unknown').toLowerCase();
  const runtimeMatch = RUNTIME_AFFINITY[lang] || null;
  const platforms = Array.isArray(facts.platforms) ? facts.platforms : (record.platforms || []);
  const limitations = Array.isArray(record.knownLimitations) ? record.knownLimitations : [];

  let directionScore = Math.min(55, matchedDirections.length * 15);
  let runtimeScore = runtimeMatch ? runtimeMatch.score : (lang === 'unknown' ? 5 : 8);
  let platformScore = 0;
  const notes = [];

  if (platforms.includes('android') || platforms.includes('termux') || platforms.includes('linux') || platforms.includes('cross-platform')) {
    platformScore += 15;
    notes.push('compatible_target_platform');
  } else if (platforms.length === 0) {
    platformScore += 5;
    notes.push('target_platforms_unknown');
  } else if (platforms.includes('windows-only') || platforms.includes('macos-only') || platforms.includes('ios-only')) {
    platformScore -= 15;
    notes.push('platform_incompatible_with_linux_android');
  }

  if (limitations.some(l => /non-deterministic|gpu-required|cluster-only/i.test(l))) {
    directionScore = Math.max(0, directionScore - 15);
    notes.push('limitation_conflicts_with_deterministic_or_edge_constraints');
  }

  if (runtimeMatch) notes.push(runtimeMatch.note);
  else if (lang === 'unknown') notes.push('language_unknown');

  const score = Math.max(0, Math.min(100, directionScore + runtimeScore + platformScore));

  return {
    score,
    matchedDirections,
    language: facts.language || record.language || 'unknown',
    platforms,
    integrationAssumed: false,
    notes,
  };
}

function analyzeDetailedCompatibility(profile) {
  const rec = (profile && profile.record) || profile || {};
  const base = analyzeCompatibility(rec);
  const platforms = (base.platforms || []).map(p => String(p).toLowerCase());
  const lang = String(base.language || 'unknown').toLowerCase();
  const limitations = Array.isArray(rec.knownLimitations) ? rec.knownLimitations.join(' ').toLowerCase() : '';

  let status = 'unknown';
  if (
    platforms.includes('windows-only') ||
    platforms.includes('macos-only') ||
    platforms.includes('ios-only') ||
    /incompatible_with_arm64|incompatible_with_android|x86_only/.test(limitations)
  ) {
    status = 'incompatible';
  } else if (
    (lang === 'javascript' || lang === 'typescript') &&
    (platforms.includes('android') || platforms.includes('termux') || platforms.includes('linux') || platforms.includes('cross-platform') || platforms.includes('arm64'))
  ) {
    status = 'compatible';
  } else if (lang === 'rust' || lang === 'c' || lang === 'c++' || lang === 'python' || lang === 'go') {
    status = platforms.length > 0 ? 'requires_adapter' : 'partially_compatible';
  } else if (platforms.length > 0 && lang !== 'unknown') {
    status = 'partially_compatible';
  }

  return {
    ...base,
    status,
    targets: {
      nodejs: lang === 'javascript' || lang === 'typescript' ? 'compatible' : (lang === 'unknown' ? 'unknown' : 'requires_adapter'),
      androidTermux: status === 'incompatible' ? 'incompatible' : (platforms.includes('android') || platforms.includes('termux') ? 'compatible' : 'unknown'),
      arm64: /x86_only|incompatible_with_arm64/.test(limitations) ? 'incompatible' : (platforms.includes('arm64') || platforms.includes('cross-platform') ? 'compatible' : 'unknown'),
    },
  };
}

module.exports = {
  GALAXY_DIRECTIONS,
  analyzeCompatibility,
  analyzeDetailedCompatibility,
};
