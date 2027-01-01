'use strict';

const { CAPS } = require('./constants');
const { deterministicId, clamp01, shortText } = require('./state');

function _evictLowest(arr, max, scoreFn) {
  while (arr.length > max) {
    let victimIdx = 0;
    let worstScore = Infinity;
    let worstTick = Infinity;
    let worstId = '';
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      const s = scoreFn(item);
      const t = Number.isFinite(item.tick) ? item.tick : 0;
      const id = String(item.id || '');
      if (s < worstScore || (s === worstScore && (t < worstTick || (t === worstTick && id.localeCompare(worstId) < 0)))) {
        worstScore = s;
        worstTick = t;
        worstId = id;
        victimIdx = i;
      }
    }
    arr.splice(victimIdx, 1);
  }
}

function _workingScore(item) {
  return clamp01(item.salience === undefined ? 0.5 : item.salience);
}

function _episodeScore(ep) {
  const successBonus = ep.success ? 0.35 : 0;
  const deltaBonus = Math.min(0.5, Math.abs(Number.isFinite(ep.measuredDelta) ? ep.measuredDelta : 0) * 0.1);
  const noisePenalty = ep.type === 'dev_tick' && !ep.measuredDelta ? -0.25 : 0;
  return Math.round((successBonus + deltaBonus + noisePenalty) * 1000) / 1000;
}

function _semanticScore(item) {
  const conf = clamp01(item.confidence === undefined ? 0.5 : item.confidence);
  const uses = Math.min(10, Math.max(0, Number.isFinite(item.uses) ? item.uses : 0));
  const src = String(item.source || '');
  const verifiedBoost = (src === 'measured_outcomes' || src === 'consolidation' || src === 'dev_analyze') ? 0.2 : 0;
  return Math.round((conf * 0.6 + uses * 0.02 + verifiedBoost) * 1000) / 1000;
}

function _proceduralScore(item) {
  const rate = clamp01(item.successRate === undefined ? 0 : item.successRate);
  const samples = Math.min(20, Math.max(0, Number.isFinite(item.samples) ? item.samples : 1));
  return Math.round((rate * 0.6 + samples * 0.02) * 1000) / 1000;
}

function _knowledgeScore(item, selfId) {
  const conf = clamp01(item.confidence === undefined ? 0.5 : item.confidence);
  const uses = Math.min(10, Math.max(0, Number.isFinite(item.uses) ? item.uses : 0));
  const topic = String(item.topic || '');
  const coreBoost = (topic.startsWith('module:') || topic.startsWith('skill:')) ? 0.25 : 0;
  const provenanceBoost = (item.originAgentId && item.originAgentId !== selfId) ? 0.1 : 0;
  return Math.round((conf * 0.55 + uses * 0.02 + coreBoost + provenanceBoost) * 1000) / 1000;
}

function recalcFocus(working) {
  working.focus = working.items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.salience - a.item.salience) || (b.item.tick - a.item.tick) || (a.index - b.index))
    .slice(0, 4)
    .map(x => x.item.id);
}

function addWorking(record, item, tick) {
  const mem = record.memory;
  const entry = {
    id: item.id || deterministicId('wm', record.id, tick, mem.working.items.length, item.key || item.text || ''),
    key: shortText(String(item.key || item.text || 'note'), 'working.key', 64),
    text: shortText(String(item.text || item.key || 'note'), 'working.text', CAPS.MAX_TEXT_LEN),
    salience: clamp01(item.salience === undefined ? 0.5 : item.salience),
    tick,
    tags: Array.isArray(item.tags) ? item.tags.slice(0, 6).map(t => String(t).slice(0, 32)) : [],
  };
  const existing = mem.working.items.find(x => x.key === entry.key);
  if (existing) {
    existing.text = entry.text;
    existing.salience = Math.max(existing.salience, entry.salience);
    existing.tick = tick;
  } else {
    mem.working.items.push(entry);
    _evictLowest(mem.working.items, CAPS.WORKING_ITEMS, _workingScore);
  }
  recalcFocus(mem.working);
  return entry;
}

function addEpisode(record, episode, tick) {
  const mem = record.memory;
  const entry = {
    id: episode.id || deterministicId('ep', record.id, tick, episode.type || 'event', mem.episodic.length),
    tick,
    type: shortText(String(episode.type || 'action'), 'episode.type', 40),
    summary: shortText(String(episode.summary || 'event'), 'episode.summary', CAPS.MAX_TEXT_LEN),
    actionId: episode.actionId || record.status.lastDecisionId || null,
    success: episode.success === true,
    measuredDelta: Number.isFinite(episode.measuredDelta) ? episode.measuredDelta : 0,
    tags: Array.isArray(episode.tags) ? episode.tags.slice(0, 6).map(t => String(t).slice(0, 32)) : [],
  };
  mem.episodic.push(entry);
  _evictLowest(mem.episodic, CAPS.EPISODIC_EVENTS, _episodeScore);
  return entry;
}

function upsertSemantic(record, fact, tick) {
  const mem = record.memory;
  const key = shortText(String(fact.key), 'semantic.key', 80);
  const entry = {
    id: deterministicId('sem', record.id, key),
    key,
    value: shortText(String(fact.value), 'semantic.value', CAPS.MAX_TEXT_LEN),
    confidence: clamp01(fact.confidence === undefined ? 0.6 : fact.confidence),
    source: shortText(String(fact.source || 'observation'), 'semantic.source', 40),
    tick,
    uses: 0,
  };
  const existing = mem.semantic.find(x => x.key === key);
  if (existing) {
    if (existing.value === entry.value) {
      existing.uses = (existing.uses || 0) + 1;
      existing.confidence = clamp01(Math.max(existing.confidence, entry.confidence));
      existing.tick = tick;
      if (entry.confidence >= existing.confidence) existing.source = entry.source;
    } else if (entry.confidence >= existing.confidence) {
      // Only higher-or-equal confidence confirmation may overwrite an existing fact value.
      existing.value = entry.value;
      existing.confidence = entry.confidence;
      existing.source = entry.source;
      existing.tick = tick;
    }
    return existing;
  }
  mem.semantic.push(entry);
  _evictLowest(mem.semantic, CAPS.SEMANTIC_FACTS, _semanticScore);
  return entry;
}

function upsertProcedural(record, pattern, tick) {
  const mem = record.memory;
  const key = `${shortText(String(pattern.actionType), 'procedure.actionType', 48)}:${shortText(String(pattern.condition || 'default'), 'procedure.condition', 48)}`;
  const samples = Math.max(0, Math.min(100000, Math.floor(Number(pattern.samples) || 1)));
  const successes = Math.max(0, Math.min(samples, Math.floor(Number(pattern.successes) || 0)));
  const entry = {
    id: deterministicId('proc', record.id, key),
    key,
    actionType: String(pattern.actionType).slice(0, 48),
    condition: String(pattern.condition || 'default').slice(0, 48),
    successRate: Math.round((successes / samples) * 100) / 100,
    samples,
    tick,
  };
  const existing = mem.procedural.find(x => x.key === key);
  if (existing) {
    const prevSamples = Math.max(0, Number.isFinite(existing.samples) ? existing.samples : 0);
    const prevRate = clamp01(Number.isFinite(existing.successRate) ? existing.successRate : 0);
    const totalSamples = prevSamples + samples;
    existing.samples = Math.min(100000, totalSamples);
    existing.successRate = totalSamples > 0
      ? clamp01(Math.round(((prevRate * prevSamples + successes) / totalSamples) * 100) / 100)
      : 0;
    existing.tick = tick;
    return existing;
  }
  mem.procedural.push(entry);
  _evictLowest(mem.procedural, CAPS.PROCEDURAL_PATTERNS, _proceduralScore);
  return entry;
}

function addKnowledge(record, item, tick) {
  const mem = record.memory;
  const topic = shortText(String(item.topic), 'knowledge.topic', 80);
  const content = shortText(String(item.content), 'knowledge.content', CAPS.MAX_TEXT_LEN);
  const originAgentId = item.originAgentId || record.id;
  const entry = {
    id: item.id || deterministicId('kn', record.id, topic, tick, content),
    topic,
    content,
    confidence: clamp01(item.confidence === undefined ? 0.7 : item.confidence),
    originAgentId,
    tick,
    uses: 1,
  };
  const exact = mem.knowledge.find(x => x.topic === topic && x.content === content);
  if (exact) {
    exact.uses = (exact.uses || 0) + 1;
    exact.confidence = clamp01(Math.max(exact.confidence, entry.confidence));
    exact.tick = tick;
    return exact;
  }
  // Update existing topic from the same provenance if the new confirmation is at least as reliable.
  const sameOrigin = mem.knowledge.find(x => x.topic === topic && x.originAgentId === originAgentId);
  if (sameOrigin) {
    if (entry.confidence >= sameOrigin.confidence) {
      sameOrigin.content = entry.content;
      sameOrigin.confidence = entry.confidence;
      sameOrigin.tick = tick;
      sameOrigin.uses = (sameOrigin.uses || 0) + 1;
    }
    return sameOrigin;
  }
  mem.knowledge.push(entry);
  _evictLowest(mem.knowledge, CAPS.KNOWLEDGE_ITEMS, (k) => _knowledgeScore(k, record.id));
  return entry;
}

function _scoreText(haystack, terms) {
  if (!terms.length) return 0.2;
  let hits = 0;
  const lower = haystack.toLowerCase();
  for (const term of terms) {
    if (term && lower.includes(term)) hits += 1;
  }
  return hits / terms.length;
}

function retrieveMemory(record, query = {}, options = {}) {
  const mem = record.memory;
  const terms = String(query.terms || query.text || '')
    .toLowerCase().split(/[^a-z0-9_:.-]+/).filter(Boolean).slice(0, 8);
  const limit = Math.max(1, Math.min(16, Math.floor(options.limit || 8)));
  const sortLimit = (arr, base, trackUses = false) => {
    const ranked = arr
      .map(item => {
        const text = `${item.key || item.topic || item.type || ''} ${item.text || item.value || item.content || item.summary || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
        const match = _scoreText(text, terms);
        const confidence = item.confidence === undefined ? (item.salience === undefined ? 0.5 : item.salience) : item.confidence;
        return {
          item,
          match,
          score: Math.round((base * 0.3 + match * 0.5 + confidence * 0.2) * 1000) / 1000,
        };
      })
      .sort((a, b) => (b.score - a.score) || (b.item.tick - a.item.tick) || String(a.item.id).localeCompare(String(b.item.id)))
      .slice(0, limit);
    if (trackUses && terms.length) {
      for (const r of ranked) {
        if (r.match > 0) r.item.uses = (r.item.uses || 0) + 1;
      }
    }
    return ranked.map(({ item, score }) => ({ item, score }));
  };
  mem.stats.retrievalCount += 1;
  return {
    working: sortLimit(mem.working.items, 0.5),
    episodic: sortLimit(mem.episodic, 0.3),
    semantic: sortLimit(mem.semantic, 0.6, true),
    procedural: sortLimit(mem.procedural, 0.7),
    knowledge: sortLimit(mem.knowledge, 0.6, true),
  };
}

/**
 * Deterministic memory consolidation: repeated measured episodes become semantic
 * facts / procedural patterns, weak working items decay, and all collections stay
 * inside Android-safe caps.
 */
function consolidateMemory(record, ac, tick) {
  const mem = record.memory;
  const before = {
    working: mem.working.items.length,
    episodic: mem.episodic.length,
    semantic: mem.semantic.length,
    procedural: mem.procedural.length,
    knowledge: mem.knowledge.length,
  };
  // Working memory decay: retain salient / recent items.
  const keptWorking = mem.working.items
    .filter(item => item.salience >= 0.25 || (tick - item.tick) <= 4)
    .sort((a, b) => (b.salience - a.salience) || (b.tick - a.tick));
  mem.working.items = keptWorking.slice(0, CAPS.WORKING_ITEMS);
  recalcFocus(mem.working);

  // Group episodes by type to derive measured semantic facts.
  const groups = new Map();
  for (const ep of mem.episodic) {
    const g = groups.get(ep.type) || { count: 0, success: 0, delta: 0 };
    g.count += 1;
    if (ep.success) g.success += 1;
    g.delta += ep.measuredDelta || 0;
    groups.set(ep.type, g);
  }
  let consolidated = 0;
  for (const [type, g] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (g.count < 2) continue;
    const rate = Math.round((g.success / g.count) * 100) / 100;
    upsertSemantic(record, {
      key: `outcome.${type}`,
      value: `success_rate=${rate};samples=${g.count};delta=${Math.round(g.delta * 1000) / 1000}`,
      confidence: Math.min(0.95, 0.4 + g.count * 0.05),
      source: 'consolidation',
    }, tick);
    upsertProcedural(record, {
      actionType: type,
      condition: rate >= 0.6 ? 'favorable' : 'cautious',
      successes: g.success,
      samples: g.count,
    }, tick);
    consolidated += 1;
  }
  // Prune stale low-value episodes (e.g., dev_tick or zero-delta failures) after consolidation.
  mem.episodic = mem.episodic.filter(ep =>
    (tick - ep.tick) <= 4 || (ep.measuredDelta || 0) !== 0 || (ep.success && ep.type !== 'dev_tick')
  );
  mem.stats.consolidationCount += 1;
  mem.stats.lastConsolidationTick = tick;
  if (ac && ac.metrics) ac.metrics.consolidations += 1;
  return {
    consolidatedFacts: consolidated,
    before,
    after: {
      working: mem.working.items.length,
      episodic: mem.episodic.length,
      semantic: mem.semantic.length,
      procedural: mem.procedural.length,
      knowledge: mem.knowledge.length,
    },
  };
}

module.exports = {
  addWorking, addEpisode, upsertSemantic, upsertProcedural, addKnowledge,
  retrieveMemory, consolidateMemory, recalcFocus,
};
