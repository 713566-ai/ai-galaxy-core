'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CANONICAL_FILES = Object.freeze([
  'docs/GLOBAL_MASTER_PLAN.md',
  'docs/MASTER_DEVELOPMENT_DIRECTIVE.md',
  'docs/SUBSYSTEM_SPECIFICATIONS.md',
  'docs/SUBSYSTEM_CATALOG.md',
  'docs/FEATURE_REGISTRY.md',
  'docs/DEVELOPMENT_ROADMAP.md',
  'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md',
  'docs/DEPENDENCY_GRAPH.md',
  'docs/INTERACTION_AND_INTEGRATION_MAP.md',
  'docs/IMPLEMENTATION_STATUS.md',
  'docs/HISTORICAL_SPECIFICATION_RECONCILIATION.md',
  'docs/ENGINEERING_RUNTIME.md',
  'docs/PROJECT_TIMELINE.md',
  'docs/DATA_OWNERSHIP.md',
  'docs/EVENT_CONTRACTS.md',
  'docs/STORAGE_AND_RECOVERY.md',
  'docs/TESTING_STRATEGY.md',
]);
const MASTER_CANDIDATES = Object.freeze([
  'GLOBAL_MASTER_PLAN.md',
  'docs/GLOBAL_MASTER_PLAN.md',
]);
const MASTER_PLAN_CANDIDATES = new Set(['GLOBAL_MASTER_PLAN.md', 'docs/GLOBAL_MASTER_PLAN.md']);
const REQUIRED_CANONICAL_FILES = Object.freeze([
  'docs/GLOBAL_MASTER_PLAN.md',
  'docs/MASTER_DEVELOPMENT_DIRECTIVE.md',
  'docs/SUBSYSTEM_SPECIFICATIONS.md',
  'docs/SUBSYSTEM_CATALOG.md',
  'docs/FEATURE_REGISTRY.md',
  'docs/DEVELOPMENT_ROADMAP.md',
  'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md',
  'docs/DEPENDENCY_GRAPH.md',
  'docs/INTERACTION_AND_INTEGRATION_MAP.md',
  'docs/IMPLEMENTATION_STATUS.md',
  'docs/HISTORICAL_SPECIFICATION_RECONCILIATION.md',
]);
const CAPABILITY_LIFECYCLE = Object.freeze([
  'SPECIFIED',
  'PLANNED',
  'IMPLEMENTED',
  'VERIFIED_BOUNDED',
  'INTEGRATED',
  'OPERATIONALLY_QUALIFIED',
]);
const EXPECTED_SUBSYSTEM_IDS = Object.freeze([
  'GAL-CORE', 'AI-INTEL', 'AI-PROVIDER', 'AGENT-CIV', 'AGENT-FACTORY',
  'UNIVERSE', 'GAME-FACTORY', 'PRODUCT-FACTORY', 'ECON', 'FIN-PLATFORM',
  'GAL-NET', 'HUMAN-AI', 'TECH-INTEL', 'SWARM', 'META-EVOL', 'SELF-DEV',
  'PLATFORM', 'SHARED-INFRA', 'GALAXY-ECON-EXT',
]);
const EXPECTED_FEATURE_IDS = Object.freeze([
  'F-CORE-001', 'F-CORE-002', 'F-CORE-003', 'F-CORE-004', 'F-CORE-005',
  'F-AI-001', 'F-AI-002', 'F-AI-003',
  'F-PROV-001', 'F-PROV-002', 'F-PROV-003',
  'F-AGENT-001', 'F-AGENT-002', 'F-AGENT-003',
  'F-AFACT-001', 'F-AFACT-002', 'F-AFACT-003', 'F-AFACT-004',
  'F-UNIV-001', 'F-UNIV-002', 'F-UNIV-003', 'F-UNIV-004',
  'F-GAME-001', 'F-GAME-002', 'F-GAME-003', 'F-GAME-004',
  'F-PROD-001', 'F-PROD-002', 'F-PROD-003',
  'F-ECON-001', 'F-ECON-002', 'F-ECON-003', 'F-ECON-004',
  'F-FIN-001', 'F-FIN-002', 'F-FIN-003',
  'F-NET-001', 'F-NET-002', 'F-NET-003', 'F-NET-004',
  'F-NODE-001', 'F-NODE-002', 'F-NODE-003', 'F-NODE-004', 'F-NODE-005',
  'F-HUMAN-001', 'F-HUMAN-002', 'F-HUMAN-003',
  'F-TI-001', 'F-TI-002', 'F-TI-003',
  'F-SWARM-001', 'F-SWARM-002', 'F-META-001', 'F-META-002',
  'F-SELF-001', 'F-SELF-002', 'F-SELF-003', 'F-SELF-004', 'F-SELF-005',
  'F-PLAT-001', 'F-PLAT-002', 'F-PLAT-003',
  'F-INFRA-001', 'F-INFRA-002', 'F-INFRA-003',
  'F-EXT-001', 'F-EXT-002', 'F-EXT-003', 'F-EXT-004', 'F-EXT-005',
  'F-EXT-006', 'F-EXT-007', 'F-EXT-METRIC-001',
]);
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DOCUMENT_ROLES = Object.freeze({
  'docs/DEVELOPMENT_ROADMAP.md': {
    authority: 'authoritative_roadmap',
    governs: ['priority gates', 'development order'],
  },
  'docs/GLOBAL_MASTER_PLAN.md': {
    authority: 'master_plan',
    governs: ['whole-ecosystem mission, scope, authority and architecture'],
  },
  'docs/MASTER_DEVELOPMENT_DIRECTIVE.md': {
    authority: 'development_policy',
    governs: ['capability lifecycle, development and authorization boundaries'],
  },
  'docs/SUBSYSTEM_CATALOG.md': {
    authority: 'subsystem_registry',
    governs: ['subsystem identities, owners and declared dependencies'],
  },
  'docs/SUBSYSTEM_SPECIFICATIONS.md': {
    authority: 'subsystem_contracts',
    governs: ['subsystem requirements, ownership, interfaces and acceptance'],
  },
  'docs/FEATURE_REGISTRY.md': {
    authority: 'feature_registry',
    governs: ['stable feature identifiers and canonical capability lifecycle'],
  },
  'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md': {
    authority: 'acceptance_registry',
    governs: ['milestone prerequisites, acceptance and blockers'],
  },
  'docs/INTERACTION_AND_INTEGRATION_MAP.md': {
    authority: 'interaction_contract',
    governs: ['cross-subsystem interaction and integration boundaries'],
  },
  'docs/HISTORICAL_SPECIFICATION_RECONCILIATION.md': {
    authority: 'historical_evidence_reconciliation',
    governs: ['historical evidence classifications and unresolved questions'],
  },
  'docs/PROJECT_TIMELINE.md': {
    authority: 'planning_inventory',
    governs: ['workstream inventory', 'dependency and effort planning'],
  },
  'docs/IMPLEMENTATION_STATUS.md': {
    authority: 'historical_status_report',
    governs: ['reported implementation evidence and blockers'],
  },
  'docs/DEPENDENCY_GRAPH.md': {
    authority: 'architecture_and_dependency_contract',
    governs: ['subsystem ownership and prerequisite architecture'],
  },
  'docs/DATA_OWNERSHIP.md': {
    authority: 'architecture_contract',
    governs: ['state ownership'],
  },
  'docs/EVENT_CONTRACTS.md': {
    authority: 'architecture_contract',
    governs: ['event and command boundaries'],
  },
  'docs/STORAGE_AND_RECOVERY.md': {
    authority: 'architecture_contract',
    governs: ['persistence and recovery'],
  },
  'docs/TESTING_STRATEGY.md': {
    authority: 'verification_policy',
    governs: ['verification and test policy'],
  },
  'docs/ENGINEERING_RUNTIME.md': {
    authority: 'engineering_runtime_contract',
    governs: ['engineering control-plane operation'],
  },
});

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function markdownCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function tableAfterHeading(markdown, headingText) {
  const lines = markdown.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => line.trim().toLowerCase() === headingText.toLowerCase());
  if (headingIndex < 0) return [];
  let index = headingIndex + 1;
  while (index < lines.length && !lines[index].trim().startsWith('|')) index += 1;
  if (index >= lines.length) return [];
  const headers = markdownCells(lines[index]).map((value) => slug(value));
  index += 1;
  if (index < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[index])) index += 1;
  const rows = [];
  for (; index < lines.length && lines[index].trim().startsWith('|'); index += 1) {
    const cells = markdownCells(lines[index]);
    if (cells.length !== headers.length) continue;
    rows.push({
      ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex]])),
      sourceLine: index + 1,
    });
  }
  return rows;
}

function tableAfterHeadingWithIntegrity(markdown, headingText) {
  const lines = markdown.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) =>
    line.trim().toLowerCase() === headingText.toLowerCase());
  if (headingIndex < 0) return { rows: [], malformedRows: [], found: false };
  let index = headingIndex + 1;
  while (index < lines.length && !lines[index].trim().startsWith('|')) index += 1;
  if (index >= lines.length) return { rows: [], malformedRows: [], found: true };
  const headers = markdownCells(lines[index]).map((value) => slug(value));
  index += 1;
  if (index < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[index])) index += 1;
  const rows = [];
  const malformedRows = [];
  for (; index < lines.length && lines[index].trim().startsWith('|'); index += 1) {
    const cells = markdownCells(lines[index]);
    if (cells.length === headers.length) {
      rows.push({
        ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex]])),
        sourceLine: index + 1,
      });
    } else malformedRows.push({
      sourceLine: index + 1,
      expectedCellCount: headers.length,
      actualCellCount: cells.length,
      raw: lines[index],
    });
  }
  return { rows, malformedRows, found: true };
}

function tables(markdown) {
  const lines = markdown.split(/\r?\n/);
  const result = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim().startsWith('|') || index + 1 >= lines.length ||
        !/^\s*\|[\s:|-]+\|\s*$/.test(lines[index + 1])) continue;
    const headers = markdownCells(lines[index]).map((value) => slug(value));
    const rows = [];
    const malformedRows = [];
    let cursor = index + 2;
    for (; cursor < lines.length && lines[cursor].trim().startsWith('|'); cursor += 1) {
      const cells = markdownCells(lines[cursor]);
      if (cells.length === headers.length) {
        rows.push({
          ...Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex]])),
          sourceLine: cursor + 1,
        });
      } else {
        malformedRows.push({
          sourceLine: cursor + 1,
          expectedCellCount: headers.length,
          actualCellCount: cells.length,
          raw: lines[cursor],
        });
      }
    }
    result.push({ sourceLine: index + 1, headers, rows, malformedRows });
    index = cursor - 1;
  }
  return result;
}

function firstTable(markdown) {
  const found = tables(markdown)[0];
  return found ? found.rows : [];
}

function cleanCell(value) {
  return String(value || '').replace(/`/g, '').replace(/\*\*/g, '').trim();
}

function identifiers(value, pattern = /`([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)`/g) {
  const found = [];
  for (const match of String(value || '').matchAll(pattern)) found.push(match[1]);
  return Array.from(new Set(found));
}

function headingIndex(markdown) {
  const result = [];
  markdown.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
    if (match) result.push({ level: match[1].length, heading: match[2], line: index + 1 });
  });
  return result;
}

function exactReferences(markdown, ids) {
  const wanted = new Set(ids);
  const refs = new Map(Array.from(wanted, (id) => [id, []]));
  markdown.split(/\r?\n/).forEach((line, index) => {
    const row = line.match(/^\s*\|\s*`(F-[A-Z0-9]+(?:-[A-Z0-9]+)+)`\s*\|\s*(.+)$/);
    if (row && wanted.has(row[1]) && row[2].trim() && row[2].trim() !== '—') {
      refs.get(row[1]).push(index + 1);
    }
  });
  return refs;
}

function classifyFeatureReferences(markdown, ids) {
  const lines = markdown.split(/\r?\n/);
  const exact = exactReferences(markdown, ids);
  const results = new Map();
  for (const id of ids) {
    const exactLines = exact.get(id) || [];
    const mentions = [];
    const grouped = [];
    lines.forEach((line, index) => {
      if (!line.includes(id)) return;
      if (exactLines.includes(index + 1)) return;
      const rangePattern = /`(F-[A-Z0-9]+-\d+)`[–-]`(F-[A-Z0-9]+-\d+)`/;
      if (rangePattern.test(line)) grouped.push(index + 1);
      else mentions.push(index + 1);
    });
    results.set(id, { exactLines, groupedLines: grouped, contextualLines: mentions });
  }
  return results;
}

function parseDependencyGraph(markdown, knownSubsystemIds, sourceRef) {
  const lines = markdown.split(/\r?\n/);
  const relevantHeadings = new Set([
    '## Whole-ecosystem dependency graph',
    '## GALAXY-ECON-EXT dependency edges',
  ]);
  const sections = lines.map((line, index) => ({ line, index }))
    .filter((item) => relevantHeadings.has(item.line.trim()))
    .map((item) => ({
      heading: item.line.trim().slice(3),
      start: item.index + 1,
      end: lines.findIndex((line, index) => index > item.index && /^##\s+/.test(line)) < 0
        ? lines.length
        : lines.findIndex((line, index) => index > item.index && /^##\s+/.test(line)),
    }));
  if (!sections.some((item) => item.heading === 'Whole-ecosystem dependency graph')) {
    return { edges: [], entries: [], findings: [{
      id: 'dependency.graph_section_missing',
      severity: 'blocking_for_dependency_integrity',
      status: 'unresolved',
      evidence: [{ document: sourceRef.document, digest: sourceRef.digest }],
      conclusion: 'The authoritative whole-ecosystem dependency graph section or fenced graph is missing.',
    }] };
  }
  const known = new Set(knownSubsystemIds);
  const edges = [];
  const entries = new Set();
  const visualDeclarations = [];
  const findings = [];
  const addFinding = (id, lineIndex, declaration, sectionName, conclusion, evidence = {}) => {
    findings.push({
      id: `${id}.line-${lineIndex + 1}`,
      severity: 'blocking_for_dependency_integrity',
      status: 'unresolved',
      evidence: [{
        document: sourceRef.document, section: sectionName,
        line: lineIndex + 1, originalDeclaration: declaration,
        digest: sourceRef.digest, ...evidence,
      }],
      conclusion,
    });
  };
  for (const section of sections) for (let index = section.start; index < section.end; index += 1) {
    const rawLine = lines[index];
    const declaration = rawLine.trim();
    if (!declaration) continue;
    const isTypedDeclaration = /^(DEPENDS_ON|DEPENDENT_OF|OWNS|CREATES|ASSOCIATED_WITH)\s*:/.test(declaration);
    if (!isTypedDeclaration) for (const subsystemId of known) {
      if (!new RegExp('(^|[^A-Z0-9-])' + subsystemId + '($|[^A-Z0-9-])').test(rawLine)) continue;
      entries.add(subsystemId);
      visualDeclarations.push({
        subsystemId,
        section: section.heading,
        line: index + 1,
        indentation: rawLine.length - rawLine.trimStart().length,
        marker: (rawLine.match(/[├└│]/) || [null])[0],
        originalDeclaration: declaration,
        sourceRef: {
          document: sourceRef.document, section: section.heading,
          line: index + 1, digest: sourceRef.digest,
        },
        classification: 'VISUAL_NODE_ONLY_NOT_A_TYPED_DEPENDENCY_EDGE',
      });
    }
    const explicit = declaration.match(
      /^(DEPENDS_ON|DEPENDENT_OF|OWNS|CREATES|ASSOCIATED_WITH)\s*:\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)\s*->\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*)\s*$/);
    if (explicit) {
      const [, relationshipType, left, right] = explicit;
      if (!known.has(left) || !known.has(right)) {
        addFinding('dependency.graph_unknown_subsystem', index, declaration, section.heading,
          'A structured graph declaration references a subsystem absent from the canonical catalog.',
          { ids: [left, right].filter((id) => !known.has(id)) });
        continue;
      }
      entries.add(left);
      entries.add(right);
      if (relationshipType === 'DEPENDS_ON' || relationshipType === 'DEPENDENT_OF') {
        const prerequisiteId = relationshipType === 'DEPENDS_ON' ? right : left;
        const dependentId = relationshipType === 'DEPENDS_ON' ? left : right;
        edges.push({
          prerequisiteId, dependentId, relationshipType,
          sourceRef: { document: sourceRef.document, section: section.heading,
            line: index + 1, digest: sourceRef.digest },
          originalDeclaration: declaration,
        });
      }
      continue;
    }
    if (/\b(?:DEPENDS_ON|DEPENDENT_OF|OWNS|CREATES|ASSOCIATED_WITH)\b/.test(declaration)) {
      addFinding('dependency.graph_malformed_declaration', index, declaration, section.heading,
        'A typed graph declaration is malformed and was not converted into an edge.');
    } else if (/[├└│]|→|↔/.test(declaration)) {
      addFinding('dependency.graph_ambiguous_declaration', index, declaration, section.heading,
        'Graph prose or visual structure does not explicitly establish dependency direction; operator reconciliation is required.');
    }
  }
  const unique = new Map();
  for (const edge of edges) {
    unique.set(`${edge.prerequisiteId}->${edge.dependentId}:${edge.relationshipType}`, edge);
  }
  const normalizedEdges = Array.from(unique.values()).sort((a, b) =>
    `${a.prerequisiteId}->${a.dependentId}:${a.relationshipType}`.localeCompare(
      `${b.prerequisiteId}->${b.dependentId}:${b.relationshipType}`));
  const cycleFindings = dependencyCycles(normalizedEdges, sourceRef);
  return {
    edges: normalizedEdges,
    entries: Array.from(entries).sort(),
    visualDeclarations: visualDeclarations.sort((a, b) =>
      a.line - b.line || a.subsystemId.localeCompare(b.subsystemId)),
    findings: [...findings, ...cycleFindings].sort((a, b) => a.id.localeCompare(b.id)),
  };
}

function dependencyCycles(edges, sourceRef) {
  const adjacency = new Map();
  for (const edge of edges) {
    if (!adjacency.has(edge.prerequisiteId)) adjacency.set(edge.prerequisiteId, []);
    adjacency.get(edge.prerequisiteId).push(edge);
  }
  for (const list of adjacency.values()) {
    list.sort((a, b) => a.dependentId.localeCompare(b.dependentId));
  }
  const cycles = [];
  const visited = new Set();
  const active = [];
  const activeIndex = new Map();
  function visit(node) {
    visited.add(node);
    activeIndex.set(node, active.length);
    active.push(node);
    for (const edge of adjacency.get(node) || []) {
      const next = edge.dependentId;
      if (!visited.has(next)) visit(next);
      else if (activeIndex.has(next)) {
        const nodes = active.slice(activeIndex.get(next)).concat(next);
        const cycleEdges = [];
        for (let i = 0; i < nodes.length - 1; i += 1) {
          const match = (adjacency.get(nodes[i]) || []).find((item) => item.dependentId === nodes[i + 1]);
          if (match) cycleEdges.push(match);
        }
        cycles.push({
          id: `dependency.graph_cycle.${nodes.map(slug).join('.')}`,
          severity: 'blocking_for_dependency_integrity',
          status: 'unresolved',
          evidence: [{
            document: sourceRef.document,
            cyclePath: nodes,
            edges: cycleEdges.map((item) => ({
              prerequisiteId: item.prerequisiteId, dependentId: item.dependentId,
              relationshipType: item.relationshipType, sourceRef: item.sourceRef,
              originalDeclaration: item.originalDeclaration,
            })),
          }],
          conclusion: 'The explicitly declared prerequisite graph contains a directed cycle.',
        });
      }
    }
    active.pop();
    activeIndex.delete(node);
  }
  const nodes = Array.from(new Set(edges.flatMap((edge) =>
    [edge.prerequisiteId, edge.dependentId]))).sort();
  for (const node of nodes) if (!visited.has(node)) visit(node);
  return cycles.sort((a, b) => a.id.localeCompare(b.id));
}

function parseCatalogDependencies(text, ownerId, subsystemRows, sourceRef) {
  const byName = new Map();
  const documentedAliases = {
    'GAL-CORE': ['core', 'kernel', 'simulationkernel'],
    'AI-INTEL': ['intelligence'],
    'AI-PROVIDER': ['ai provider', 'provider', 'providers'],
    'AGENT-CIV': ['agent civilization', 'agents'],
    'AGENT-FACTORY': ['agent factory'],
    UNIVERSE: ['universe'],
    'GAME-FACTORY': ['game factory'],
    'PRODUCT-FACTORY': ['product factory', 'product'],
    ECON: ['economic civilization', 'economy'],
    'FIN-PLATFORM': ['financial platform'],
    'GAL-NET': ['galaxy network', 'network'],
    'HUMAN-AI': ['human ecosystem'],
    'TECH-INTEL': ['technology intelligence', 'ti'],
    SWARM: ['swarm'],
    'META-EVOL': ['meta evolution'],
    'SELF-DEV': ['self-development', 'self-dev'],
    PLATFORM: ['platform'],
    'SHARED-INFRA': [
      'shared infrastructure', 'shared security', 'shared identity security',
      'shared identity', 'security',
    ],
    'GALAXY-ECON-EXT': ['external economy', 'external economic activity'],
  };
  for (const row of subsystemRows) {
    const id = cleanCell(row.id);
    for (const alias of [id, cleanCell(row.subsystem), ...(documentedAliases[id] || [])]) {
      const normalized = normalize(alias);
      if (!normalized) continue;
      if (!byName.has(normalized)) byName.set(normalized, new Set());
      byName.get(normalized).add(id);
    }
  }
  const negative = [];
  let residual = String(text || '');
  const aliases = Array.from(byName.entries()).sort((a, b) =>
    b[0].length - a[0].length || a[0].localeCompare(b[0]));
  for (const [phrase, ids] of aliases) {
    const escaped = phrase.split(/\s+/).map((part) =>
      part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`[\s_-]+`);
    const negativePattern = new RegExp(
      String.raw`\b(?:no\s+(?:dependency|dependence)\s+(?:on|upon)|does\s+not\s+depend\s+(?:on|upon)|doesn['’]?t\s+depend\s+(?:on|upon)|(?:is\s+)?not\s+dependent\s+on|independent\s+(?:of|from))\s+${escaped}\b|\bno\s+${escaped}\s+dependency\b`,
      'gi');
    for (const match of residual.matchAll(negativePattern)) {
      if (ids.size === 1) negative.push({ subsystemId: Array.from(ids)[0], declaration: match[0] });
      else negative.push({ subsystemIds: Array.from(ids).sort(), declaration: match[0], ambiguous: true });
    }
    residual = residual.replace(negativePattern, ' ');
  }

  const dependencies = new Set();
  const declarations = [];
  const unresolved = [];
  const declarationKeys = new Set();
  const unresolvedKeys = new Set();
  const knownIds = new Set(subsystemRows.map((row) => cleanCell(row.id)).filter(Boolean));
  const ignoredTerms = new Set([
    'a', 'an', 'after', 'all', 'also', 'and', 'are', 'build', 'by', 'does',
    'for', 'from', 'including', 'infrastructure', 'is', 'key', 'management',
    'must', 'no', 'of', 'on', 'only', 'or', 'plus', 'resources', 'resource', 'require', 'requires',
    'runtime', 'scenarios', 'service', 'services', 'should', 'the', 'to',
    'upon', 'via', 'with', 'not', 'dependency', 'dependencies', 'depend',
    'depends', 'dependent', 'distributed',
  ]);
  for (const fragment of residual.split(/[;,]/).map((part) => part.trim()).filter(Boolean)) {
    let remaining = normalize(fragment);
    if (!remaining) continue;
    for (const id of identifiers(fragment).filter((candidate) => knownIds.has(candidate))) {
      if (id !== ownerId) {
        dependencies.add(id);
        const key = `${id}:explicit subsystem ID:${fragment}`;
        if (!declarationKeys.has(key)) {
          declarationKeys.add(key);
          declarations.push({ subsystemId: id, originalDeclaration: fragment, method: 'explicit subsystem ID' });
        }
      }
      remaining = remaining.replace(new RegExp(`(^| )${id.toLowerCase()}(?= |$)`, 'g'), ' ');
    }
    for (const [phrase, ids] of aliases) {
      const pattern = new RegExp(`(^| )${phrase.split(' ').map((part) =>
        part.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')).join(' ')}(?= |$)`, 'g');
      if (!pattern.test(remaining)) continue;
      pattern.lastIndex = 0;
      remaining = remaining.replace(pattern, (_match, prefix) => {
        if (ids.size !== 1) {
          const key = `ambiguous:${phrase}:${fragment}`;
          if (!unresolvedKeys.has(key)) {
            unresolvedKeys.add(key);
            unresolved.push({ originalDeclaration: fragment, reason: `alias "${phrase}" maps to multiple subsystem IDs` });
          }
          return `${prefix} `;
        }
        const subsystemId = Array.from(ids)[0];
        if (subsystemId !== ownerId) {
          dependencies.add(subsystemId);
          const key = `${subsystemId}:${phrase}:${fragment}`;
          if (!declarationKeys.has(key)) {
            declarationKeys.add(key);
            declarations.push({ subsystemId, originalDeclaration: fragment, method: `documented alias: ${phrase}` });
          }
        }
        return `${prefix} `;
      });
    }
    const unknownTerms = remaining.split(/\s+/).filter((term) =>
      term && !ignoredTerms.has(term));
    if (unknownTerms.length) {
      const key = `${fragment}:${unknownTerms.join(' ')}`;
      if (!unresolvedKeys.has(key)) {
        unresolvedKeys.add(key);
        unresolved.push({
          originalDeclaration: fragment,
          reason: `unresolved dependency terms: ${unknownTerms.join(' ')}`,
        });
      }
    }
  }
  return {
    dependencies: Array.from(dependencies).sort(),
    declarations: declarations.sort((a, b) =>
      `${a.subsystemId}:${a.originalDeclaration}`.localeCompare(`${b.subsystemId}:${b.originalDeclaration}`)),
    negativeDeclarations: negative.sort((a, b) =>
      `${a.subsystemId || a.subsystemIds.join(',')}:${a.declaration}`
        .localeCompare(`${b.subsystemId || b.subsystemIds.join(',')}:${b.declaration}`)),
    unresolved: unresolved.sort((a, b) => a.originalDeclaration.localeCompare(b.originalDeclaration)),
    sourceRef,
  };
}

function normalizeLifecycle(value) {
  const state = cleanCell(value).toUpperCase();
  return CAPABILITY_LIFECYCLE.includes(state) ? state : null;
}

function documentVersion(markdown, wantedLabel) {
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^\*\*([^*]+)\*\*\s*(?:`([^`]+)`|([^\s]+))/);
    if (match && match[1].replace(/:$/, '').trim().toLowerCase() === wantedLabel.toLowerCase()) {
      const version = line.match(/\b\d+\.\d+\.\d+\b/);
      return version ? version[0] : match[2] || match[3] || null;
    }
  }
  return null;
}

function parseCanonicalArchitecture(sourceText, sourceDocuments) {
  const catalogPath = 'docs/SUBSYSTEM_CATALOG.md';
  const specsPath = 'docs/SUBSYSTEM_SPECIFICATIONS.md';
  const registryPath = 'docs/FEATURE_REGISTRY.md';
  const roadmapPath = 'docs/DEVELOPMENT_ROADMAP.md';
  const matrixPath = 'docs/MILESTONE_AND_ACCEPTANCE_MATRIX.md';
  const interactionPath = 'docs/INTERACTION_AND_INTEGRATION_MAP.md';
  const statusPath = 'docs/IMPLEMENTATION_STATUS.md';
  const historyPath = 'docs/HISTORICAL_SPECIFICATION_RECONCILIATION.md';
  const catalog = sourceText[catalogPath] || '';
  const specs = sourceText[specsPath] || '';
  const registry = sourceText[registryPath] || '';
  const roadmap = sourceText[roadmapPath] || '';
  const matrix = sourceText[matrixPath] || '';
  const interaction = sourceText[interactionPath] || '';
  const implementation = sourceText[statusPath] || '';
  const historical = sourceText[historyPath] || '';
  const findings = [];
  const roadmapWorkstreamTable = tableAfterHeadingWithIntegrity(
    roadmap, '## Whole-ecosystem workstream registry');
  const roadmapMilestoneTable = tableAfterHeadingWithIntegrity(roadmap, '## Program milestones');
  for (const [sectionId, parsed] of [
    ['workstreams', roadmapWorkstreamTable],
    ['milestones', roadmapMilestoneTable],
  ]) {
    for (const row of parsed.malformedRows) findings.push({
      id: `roadmap.${sectionId}_malformed_row.line-${row.sourceLine}`,
      severity: 'blocking_for_canonical_import',
      status: 'unresolved',
      evidence: [{
        document: roadmapPath, line: row.sourceLine,
        expectedCellCount: row.expectedCellCount, actualCellCount: row.actualCellCount,
        raw: row.raw, digest: sourceDocuments[roadmapPath],
      }],
      conclusion: `Canonical roadmap ${sectionId} row is malformed and was not interpreted.`,
    });
  }
  const roadmapWorkstreamRows = roadmapWorkstreamTable.rows;
  const wholeEcosystemWorkstreams = roadmapWorkstreamRows.map((row) => ({
    subsystemId: cleanCell(row['subsystem-id']),
    objective: cleanCell(row['workstream-next-acceptance']),
    dependencyAnchor: cleanCell(row['dependency-anchor']),
    statusText: cleanCell(row['current-status']),
    sourceRef: { document: roadmapPath, line: row.sourceLine, digest: sourceDocuments[roadmapPath] },
  })).filter((item) => item.subsystemId);
  const roadmapProgramMilestones = roadmapMilestoneTable.rows.map((row) => ({
      id: cleanCell(row.id),
      objective: cleanCell(row['objective-and-scope']),
      prerequisites: cleanCell(row['prerequisites-dependencies']),
      deliverables: cleanCell(row.deliverables),
      acceptanceCriteria: cleanCell(row['acceptance-and-evidence']),
      blockers: cleanCell(row['blockers-status']),
      next: cleanCell(row.next),
      sourceRef: { document: roadmapPath, line: row.sourceLine, digest: sourceDocuments[roadmapPath] },
    })).filter((item) => item.id);

  const subsystemRows = firstTable(catalog);
  const specHeadings = headingIndex(specs);
  const specLines = specs.split(/\r?\n/);
  const dncSectionHeading = specHeadings.find((item) =>
    item.level === 3 && /^DNC-01\b/.test(item.heading));
  const dncSectionEndHeading = dncSectionHeading
    ? specHeadings.find((item) => item.line > dncSectionHeading.line && item.level <= 3)
    : null;
  const rawSubsystemIds = subsystemRows.map((row) => cleanCell(row.id)).filter(Boolean);
  const duplicateSubsystemIds = rawSubsystemIds.filter((id, index) =>
    rawSubsystemIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateSubsystemIds)).sort()) findings.push({
    id: `subsystem.duplicate_id.${slug(id)}`,
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{ document: catalogPath, ids: rawSubsystemIds.filter((item) => item === id),
      digest: sourceDocuments[catalogPath] }],
    conclusion: `Canonical subsystem ID ${id} occurs more than once.`,
  });
  const subsystems = subsystemRows.map((row) => {
    const id = cleanCell(row.id);
    const section = specHeadings.find((item) =>
      item.level === 2 && item.heading.startsWith(`\`${id}\``));
    const nextSection = section && specHeadings.find((item) =>
      item.level === 2 && item.line > section.line);
    return {
      id,
      name: cleanCell(row.subsystem),
      purpose: cleanCell(row.purpose),
      owner: cleanCell(row['primary-state-owner']),
      dependencyText: cleanCell(row.dependencies),
      evidencePosture: cleanCell(row['current-evidence-posture']),
      specificationRef: section ? {
        document: specsPath, line: section.line, heading: section.heading,
        endLine: nextSection ? nextSection.line - 1 : specLines.length,
        digest: sourceDocuments[specsPath],
      } : null,
      specificationText: section
        ? specLines.slice(section.line - 1, nextSection ? nextSection.line - 1 : undefined).join('\n')
        : null,
      sourceRef: {
        document: catalogPath, line: row.sourceLine,
        digest: sourceDocuments[catalogPath],
      },
    };
  }).filter((item) => item.id);
  const subsystemSet = new Set(rawSubsystemIds);
  const missingSubsystemIds = EXPECTED_SUBSYSTEM_IDS.filter((id) => !subsystemSet.has(id));
  const unexpectedSubsystemIds = Array.from(subsystemSet)
    .filter((id) => !EXPECTED_SUBSYSTEM_IDS.includes(id)).sort();
  if (missingSubsystemIds.length || unexpectedSubsystemIds.length) findings.push({
    id: 'architecture.subsystem_id_set_mismatch',
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{
      document: catalogPath, missingSubsystemIds, unexpectedSubsystemIds,
      digest: sourceDocuments[catalogPath],
    }],
    conclusion: 'Canonical subsystem IDs do not exactly match the v1.2.0 subsystem set.',
  });
  const subsystemIds = new Set(subsystems.map((item) => item.id));
  for (const item of subsystems) {
    const parsedCatalog = parseCatalogDependencies(item.dependencyText, item.id, subsystemRows, {
      document: catalogPath, line: item.sourceRef.line, column: 'Dependencies',
      digest: sourceDocuments[catalogPath],
    });
    item.dependencies = parsedCatalog.dependencies;
    item.catalogDependencyDeclarations = parsedCatalog.declarations;
    item.catalogDependencyNegations = parsedCatalog.negativeDeclarations;
    item.unresolvedCatalogDependencies = parsedCatalog.unresolved;
    item.dependencyEvidence = {
      document: catalogPath, line: item.sourceRef.line, column: 'Dependencies',
      digest: sourceDocuments[catalogPath],
      method: 'explicit subsystem IDs or exact documented aliases only; no substring inference',
      declarations: parsedCatalog.declarations,
      negativeDeclarations: parsedCatalog.negativeDeclarations,
      unresolvedDeclarations: parsedCatalog.unresolved,
    };
    item.catalogDerivedDependencies = item.dependencies.slice();
  }
  const graphPath = 'docs/DEPENDENCY_GRAPH.md';
  const parsedDependencyGraph = parseDependencyGraph(
    sourceText[graphPath] || '',
    Array.from(subsystemIds),
    { document: graphPath, digest: sourceDocuments[graphPath] },
  );
  findings.push(...parsedDependencyGraph.findings);
  const graphDependencies = new Map(Array.from(subsystemIds, (id) => [id, []]));
  for (const edge of parsedDependencyGraph.edges) {
    graphDependencies.get(edge.dependentId).push(edge.prerequisiteId);
  }
  const graphEntrySet = new Set(parsedDependencyGraph.entries || []);
  for (const edge of parsedDependencyGraph.edges) {
    graphEntrySet.add(edge.dependentId);
    graphEntrySet.add(edge.prerequisiteId);
  }
  const missingGraphSubsystems = Array.from(subsystemIds)
    .filter((id) => !graphEntrySet.has(id));
  if (missingGraphSubsystems.length) findings.push({
    id: 'dependency.graph_subsystem_entry_missing',
    severity: 'blocking_for_dependency_integrity',
    status: 'unresolved',
    evidence: [{
      document: graphPath, subsystemIds: missingGraphSubsystems.sort(),
      digest: sourceDocuments[graphPath],
    }],
    conclusion: 'One or more canonical subsystems have no dependency entry in the authoritative graph.',
  });
  const dependencyMismatches = [];
  const dependencyComparisons = [];
  for (const item of subsystems) {
    const authoritative = Array.from(new Set(graphDependencies.get(item.id) || [])).sort();
    const catalogDeclared = item.catalogDerivedDependencies.slice().sort();
    const graphEntryPresent = graphEntrySet.has(item.id);
    item.dependencies = authoritative;
    item.dependencyEvidence = {
      document: graphPath,
      digest: sourceDocuments[graphPath],
      method: 'explicit DEPENDS_ON / DEPENDENT_OF declarations; direction normalized prerequisite -> dependent',
      graphEntryPresent,
      catalogDeclaredDependencies: catalogDeclared,
      graphDependencies: authoritative,
    };
    const comparison = {
      subsystemId: item.id,
      graphDeclared: authoritative,
      catalogDeclared,
      graphOnly: authoritative.filter((id) => !catalogDeclared.includes(id)),
      catalogOnly: catalogDeclared.filter((id) => !authoritative.includes(id)),
      graphDeclarationPresent: graphEntryPresent,
      ambiguousGraphDeclarations: parsedDependencyGraph.findings.filter((finding) =>
        finding.id.startsWith('dependency.graph_ambiguous_declaration')).map((finding) => finding.evidence[0]),
      unresolvedCatalogDeclarations: item.unresolvedCatalogDependencies,
      catalogSourceRef: item.sourceRef,
      graphSourceRefs: [
        ...parsedDependencyGraph.edges.filter((edge) => edge.dependentId === item.id)
          .map((edge) => edge.sourceRef),
        ...(parsedDependencyGraph.visualDeclarations || [])
          .filter((entry) => entry.subsystemId === item.id)
          .map((entry) => entry.sourceRef),
      ].filter((source, index, all) => all.findIndex((candidate) =>
        candidate.line === source.line && candidate.document === source.document) === index)
        .sort((a, b) => a.line - b.line),
    };
    dependencyComparisons.push(comparison);
    if (graphEntryPresent && JSON.stringify(catalogDeclared) !== JSON.stringify(authoritative)) {
      dependencyMismatches.push(comparison);
    }
  }
  if (dependencyMismatches.length) findings.push({
    id: 'dependency.catalog_graph_mismatch',
    severity: 'blocking_for_dependency_integrity',
    status: 'unresolved',
    evidence: dependencyMismatches,
    conclusion: 'Catalog-derived dependency declarations disagree with the authoritative dependency graph; the mismatch is not silently reconciled.',
  });

  const registryRows = firstTable(registry);
  const featureIds = registryRows.map((row) => cleanCell(row['feature-id'])).filter(Boolean);
  const duplicateFeatureIds = featureIds.filter((id, index) => featureIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateFeatureIds)).sort()) findings.push({
    id: `feature.duplicate_id.${slug(id)}`,
    severity: 'blocking_for_feature_registry_integrity',
    status: 'unresolved',
    evidence: [{ document: registryPath, ids: featureIds.filter((item) => item === id),
      digest: sourceDocuments[registryPath] }],
    conclusion: `Canonical feature ID ${id} occurs more than once.`,
  });
  const featureSet = new Set(featureIds);
  const missingFeatureIds = EXPECTED_FEATURE_IDS.filter((id) => !featureSet.has(id));
  const unexpectedFeatureIds = Array.from(featureSet)
    .filter((id) => !EXPECTED_FEATURE_IDS.includes(id)).sort();
  if (missingFeatureIds.length || unexpectedFeatureIds.length) findings.push({
    id: 'feature.registry_id_set_mismatch',
    severity: 'blocking_for_feature_registry_integrity',
    status: 'unresolved',
    evidence: [{
      document: registryPath, missingFeatureIds, unexpectedFeatureIds,
      digest: sourceDocuments[registryPath],
    }],
    conclusion: 'Canonical feature IDs do not exactly match the v1.2.0 required feature set.',
  });
  const allSpecificationFeatureIds = Array.from(new Set(
    Array.from(specs.matchAll(/`(F-[A-Z0-9]+(?:-[A-Z0-9]+)+)`/g), (match) => match[1])));
  const unregisteredFeatureIds = allSpecificationFeatureIds.filter((id) => !featureIds.includes(id));
  const featureReferenceClasses = classifyFeatureReferences(specs, featureIds);
  const specFeatureRefs = new Map(Array.from(featureReferenceClasses, ([id, item]) =>
    [id, item.exactLines]));
  const registryFeatureRefs = exactReferences(registry, featureIds);
  const features = registryRows.map((row) => {
    const id = cleanCell(row['feature-id']);
    const subsystemIdsForFeature = identifiers(row.subsystem)
      .filter((subsystemId) => subsystemIds.has(subsystemId));
    const lifecycleRaw = cleanCell(row['lifecycle-state'] || row.status);
    const lifecycleUpper = lifecycleRaw.toUpperCase();
    const decisionState = ['ACCEPTED', 'AUTHORIZED', 'BLOCKED', 'DEFERRED']
      .includes(lifecycleUpper) ? lifecycleUpper : null;
    const lifecycleState = normalizeLifecycle(lifecycleRaw);
    const referenceClass = featureReferenceClasses.get(id) || {
      exactLines: [], groupedLines: [], contextualLines: [],
    };
    const specificLines = referenceClass.exactLines;
    const registryLines = registryFeatureRefs.get(id) || [];
    if (!lifecycleState) findings.push({
      id: `feature.invalid_lifecycle.${slug(id)}`,
      severity: 'blocking_for_capability_reconciliation',
      status: 'unresolved',
      evidence: [{ document: registryPath, line: row.sourceLine,
        value: lifecycleRaw || null, decisionState,
        digest: sourceDocuments[registryPath] }],
      conclusion: `Feature ${id} does not use a defined v1.2.0 capability lifecycle state.`,
    });
    if (id === 'F-CORE-001' && lifecycleState === 'VERIFIED_BOUNDED' &&
        (!specificLines.length || !Array.isArray(row.evidence) || !row.evidence.length)) {
      findings.push({
        id: 'feature.lifecycle_evidence_unbound.f-core-001',
        severity: 'blocking_for_capability_reconciliation',
        status: 'unresolved',
        evidence: [{
          document: registryPath, line: row.sourceLine, featureId: id,
          lifecycleState, specificationContractLines: specificLines,
          implementationEvidence: 'not established by this registry row',
          digest: sourceDocuments[registryPath],
        }],
        conclusion: 'F-CORE-001 declares VERIFIED_BOUNDED, but the registry row does not bind feature-scoped verification evidence and no exact feature contract was found.',
      });
    }
    if (!specificLines.length) findings.push({
      id: `feature.specification_reference_missing.${slug(id)}`,
      severity: 'blocking_for_feature_traceability',
      status: 'unresolved',
      evidence: [{ document: registryPath, line: row.sourceLine, featureId: id,
        registryDigest: sourceDocuments[registryPath], specificationDigest: sourceDocuments[specsPath] }],
      conclusion: `Feature ${id} has no exact feature-level reference in SUBSYSTEM_SPECIFICATIONS.md.`,
    });
    const unknownSubsystems = identifiers(row.subsystem).filter((subsystemId) =>
      !subsystemIds.has(subsystemId));
    if (unknownSubsystems.length) findings.push({
      id: `feature.unknown_subsystem.${slug(id)}`,
      severity: 'needs_reconciliation',
      status: 'unresolved',
      evidence: [{ document: registryPath, line: row.sourceLine, subsystemIds: unknownSubsystems }],
      conclusion: `Feature ${id} names subsystem IDs absent from the canonical catalog.`,
    });
    const specificationRefsByKey = new Map();
    for (const line of specificLines) {
      const section = specHeadings.filter((item) => item.level === 2 && item.line <= line)
        .sort((a, b) => b.line - a.line)[0];
      const subsection = specHeadings.filter((item) => item.level === 3 && item.line <= line)
        .sort((a, b) => b.line - a.line)[0] || null;
      const isWithinDncSection = Boolean(dncSectionHeading && subsection &&
        subsection.line === dncSectionHeading.line &&
        (!dncSectionEndHeading || line < dncSectionEndHeading.line));
      const isDistributedContract = Boolean(section && section.heading.includes('GAL-NET') &&
        isWithinDncSection);
      const mappedSubsystemIds = isDistributedContract
        ? subsystemIdsForFeature : subsystemIdsForFeature.filter((subsystemId) =>
          section && section.heading.startsWith(`\`${subsystemId}\``));
      if (!mappedSubsystemIds.length) continue;
      const key = `${section.heading}:${mappedSubsystemIds.join(',')}`;
      if (!specificationRefsByKey.has(key)) specificationRefsByKey.set(key, {
        subsystemIds: mappedSubsystemIds,
        document: specsPath, line, contractLines: [], heading: section.heading,
        sectionLine: section.line,
        subsectionHeading: subsection ? subsection.heading : null,
        subsectionLine: subsection ? subsection.line : null,
        contractKind: isDistributedContract ? 'explicit cross-subsystem DNC-01 requirement rows'
          : 'feature-specific normative requirement rows',
        digest: sourceDocuments[specsPath],
      });
      specificationRefsByKey.get(key).contractLines.push(line);
    }
    const specificationRefs = Array.from(specificationRefsByKey.values())
      .map((item) => ({ ...item, contractLines: item.contractLines.sort((a, b) => a - b) }))
      .sort((a, b) => a.line - b.line);
    const subsystemSectionCandidates = subsystemIdsForFeature.map((subsystemId) => {
      const section = specHeadings.find((item) => item.level === 2 &&
        item.heading.startsWith(`\`${subsystemId}\``));
      return section ? {
        subsystemId,
        document: specsPath,
        line: section.line,
        heading: section.heading,
        digest: sourceDocuments[specsPath],
        candidateClass: 'SUBSYSTEM_SECTION_ONLY_NOT_FEATURE_CONTRACT',
      } : null;
    }).filter(Boolean);
    if (!specificationRefs.length) findings.push({
      id: `feature.spec_section_missing.${slug(id)}`,
      severity: 'needs_reconciliation',
      status: 'unresolved',
      evidence: [{ document: registryPath, line: row.sourceLine }],
      conclusion: `Feature ${id} has no exact reference located in the subsystem specification document.`,
    });
    return {
      id,
      subsystemIds: subsystemIdsForFeature,
      requirement: cleanCell(row['feature-normative-requirement']),
      lifecycleState,
      declaredLifecycleState: lifecycleUpper || null,
      decisionState,
      invalidLifecycleState: lifecycleState ? null : lifecycleUpper || null,
      traceability: {
        registry: { document: registryPath, line: row.sourceLine, digest: sourceDocuments[registryPath] },
        subsystemSpecifications: specificationRefs,
        subsystemSectionCandidates,
        allCanonicalReferenceLines: specificLines,
        mappingStatus: specificationRefs.length > 1 ? 'AMBIGUOUS_MAPPING'
          : specificationRefs.length === 1 ? 'EXACT_FEATURE_CONTRACT'
            : specificLines.length ? 'WRONG_SUBSYSTEM'
              : referenceClass.groupedLines.length ? 'GROUPED_REFERENCE'
                : referenceClass.contextualLines.length ? 'CONTEXTUAL_MENTION'
                  : 'MISSING_SPECIFICATION',
        referenceClassification: {
          exactFeatureContractLines: specificLines,
          groupedReferenceLines: referenceClass.groupedLines,
          contextualMentionLines: referenceClass.contextualLines,
          wrongSubsystemLines: specificLines.filter((line) => !specificationRefs.some((ref) => ref.contractLines.includes(line))),
        },
        registryReferenceLines: registryLines,
      },
      implementationEvidence: {
        state: 'NOT_ESTABLISHED',
        reason: 'Canonical specification and source-file presence do not establish implementation; no explicitly linked, feature-scoped evidence record was found during import.',
        repositoryCandidateFiles: [],
      },
    };
  }).filter((item) => item.id);

  // The metric requirement is normative in prose but is not an actual feature
  // row. Preserve the discrepancy as a blocker; never fabricate a registry row.
  const metricLine = registry.split(/\r?\n/).findIndex((line) => line.includes('`F-EXT-METRIC-001`')) + 1;
  if (metricLine > 0 && !features.some((item) => item.id === 'F-EXT-METRIC-001')) {
    findings.push({
      id: 'feature.registry_entry_missing.f-ext-metric-001',
      severity: 'blocking_for_feature_registry_integrity',
      status: 'unresolved',
      evidence: [{ document: registryPath, line: metricLine, featureId: 'F-EXT-METRIC-001' }],
      conclusion: 'F-EXT-METRIC-001 is described normatively but is not a row in the canonical feature table.',
    });
  }

  const matrixTables = tables(matrix);
  const milestones = matrixTables.flatMap((table) => table.rows.flatMap((row) => {
    const id = cleanCell(row.milestone || row['stage-id']);
    if (!id || !/^[A-Z][A-Z0-9-]+-\d{2,3}$/.test(id)) return [];
    const stage = Boolean(row['stage-id']);
    return [{
      id,
      objective: cleanCell(stage ? row['objective-scope'] : row['objective-scope']),
      prerequisites: cleanCell(stage
        ? row['prerequisites-deliverables'] : row['prerequisites-and-dependencies']),
      deliverables: cleanCell(stage ? row['prerequisites-deliverables'] : row.deliverables),
      acceptanceCriteria: cleanCell(stage ? row['acceptance-and-evidence'] : row['acceptance-criteria']),
      requiredEvidence: cleanCell(stage ? row['acceptance-and-evidence'] : row['required-evidence']),
      blockers: cleanCell(stage ? row['authorization-boundary'] : row['blocking-conditions']),
      statusText: cleanCell(stage ? row['status-next'] : row['status-next']),
      next: cleanCell(row.next),
      kind: stage ? 'external_economy_stage' : 'milestone',
      sourceRef: { document: matrixPath, line: row.sourceLine, digest: sourceDocuments[matrixPath] },
    }];
  }));
  const malformedAcceptanceRows = matrixTables.flatMap((table) =>
    table.malformedRows.map((row) => ({
      ...row,
      document: matrixPath,
      digest: sourceDocuments[matrixPath],
    })));
  for (const row of malformedAcceptanceRows) {
    const cells = markdownCells(row.raw).map(cleanCell);
    const nodeCivRow = cells[0] === 'NODE-CIV-01' && cells.length === 7;
    if (nodeCivRow) {
      milestones.push({
        id: cells[0],
        objective: cells[1],
        prerequisites: cells[2],
        deliverables: cells[3],
        acceptanceCriteria: cells[4],
        requiredEvidence: '',
        blockers: cells[5],
        statusText: cells[6],
        next: '',
        kind: 'milestone',
        matrixParseState: 'MISSING_REQUIRED_EVIDENCE_COLUMN',
        sourceRef: { document: matrixPath, line: row.sourceLine, digest: sourceDocuments[matrixPath] },
      });
      findings.push({
        id: 'milestone.required_evidence_missing.node-civ-01',
        severity: 'blocking_for_milestone_acceptance',
        status: 'unresolved',
        evidence: [{
          document: matrixPath, line: row.sourceLine, milestoneId: 'NODE-CIV-01',
          missingColumn: 'Required evidence', digest: sourceDocuments[matrixPath],
        }],
        conclusion: 'NODE-CIV-01 is preserved, but its required-evidence cell is missing; no acceptance evidence was invented.',
      });
      continue;
    }
    findings.push({
    id: `milestone.malformed_acceptance_row.line-${row.sourceLine}`,
    severity: 'blocking_for_milestone_acceptance',
    status: 'unresolved',
    evidence: [{
      document: matrixPath,
      line: row.sourceLine,
      expectedCellCount: row.expectedCellCount,
      actualCellCount: row.actualCellCount,
      raw: row.raw,
      digest: row.digest,
    }],
    conclusion: 'Acceptance-matrix row has a different number of cells than its header; no acceptance fields were inferred.',
    });
  }
  const matrixIds = milestones.map((item) => item.id);
  const duplicateMilestoneIds = matrixIds.filter((id, index) => matrixIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateMilestoneIds)).sort()) findings.push({
    id: `milestone.duplicate_id.${slug(id)}`,
    severity: 'blocking_for_milestone_acceptance',
    status: 'unresolved',
    evidence: [{ document: matrixPath, milestoneId: id, digest: sourceDocuments[matrixPath] }],
    conclusion: `Acceptance matrix milestone ID ${id} occurs more than once.`,
  });
  const roadmapIds = roadmapProgramMilestones.map((item) => item.id);
  const duplicateRoadmapMilestoneIds = roadmapIds.filter((id, index) => roadmapIds.indexOf(id) !== index);
  for (const id of Array.from(new Set(duplicateRoadmapMilestoneIds)).sort()) findings.push({
    id: `milestone.duplicate_roadmap_id.${slug(id)}`,
    severity: 'blocking_for_milestone_acceptance',
    status: 'unresolved',
    evidence: [{ document: roadmapPath, milestoneId: id, digest: sourceDocuments[roadmapPath] }],
    conclusion: `Development Roadmap milestone ID ${id} occurs more than once.`,
  });
  const roadmapMilestoneById = new Map(roadmapProgramMilestones.map((item) => [item.id, item]));
  for (const milestone of milestones) {
    const roadmapRecord = roadmapMilestoneById.get(milestone.id);
    if (roadmapRecord) {
      milestone.roadmapRef = roadmapRecord.sourceRef;
      milestone.roadmapPrerequisites = roadmapRecord.prerequisites;
    }
  }
  const roadmapMilestoneReconciliation = roadmapProgramMilestones.map((item) => {
    const matrixRecord = milestones.find((milestone) => milestone.id === item.id);
    return {
      milestoneId: item.id,
      roadmapRef: item.sourceRef,
      acceptanceMatrixRef: matrixRecord ? matrixRecord.sourceRef : null,
      acceptanceMatrixPresent: Boolean(matrixRecord),
      matrixParseState: matrixRecord && matrixRecord.matrixParseState || null,
      reconciliation: !matrixRecord
        ? 'MISSING_ACCEPTANCE_MATRIX_ENTRY'
        : matrixRecord.matrixParseState
          ? 'MATRIX_RECORD_INCOMPLETE'
          : 'RECONCILED',
      roadmapPrerequisites: item.prerequisites,
    };
  });
  const matrixMilestoneIds = new Set(milestones.map((item) => item.id));
  for (const roadmapMilestone of roadmapProgramMilestones) {
    if (!matrixMilestoneIds.has(roadmapMilestone.id)) findings.push({
      id: `milestone.acceptance_entry_missing.${slug(roadmapMilestone.id)}`,
      severity: 'blocking_for_milestone_acceptance',
      status: 'unresolved',
      evidence: [{
        document: roadmapPath,
        line: roadmapMilestone.sourceRef.line,
        milestoneId: roadmapMilestone.id,
      }],
      conclusion: `Roadmap milestone ${roadmapMilestone.id} has no corresponding acceptance-matrix record.`,
    });
  }
  const roadmapMilestoneIds = new Set(roadmapProgramMilestones.map((item) => item.id));
  for (const milestone of milestones.filter((item) =>
    item.kind === 'milestone' && !roadmapMilestoneIds.has(item.id))) findings.push({
    id: `milestone.roadmap_entry_missing.${slug(milestone.id)}`,
    severity: 'blocking_for_milestone_acceptance',
    status: 'unresolved',
    evidence: [{
      document: matrixPath,
      line: milestone.sourceRef.line,
      milestoneId: milestone.id,
    }],
    conclusion: `Acceptance milestone ${milestone.id} has no corresponding Development Roadmap entry.`,
  });
  for (const milestone of milestones) {
    if (!milestone.requiredEvidence &&
        !findings.some((finding) => finding.id === `milestone.required_evidence_missing.${slug(milestone.id)}`)) findings.push({
      id: `milestone.required_evidence_missing.${slug(milestone.id)}`,
      severity: 'blocking_for_milestone_acceptance',
      status: 'unresolved',
      evidence: [{ document: matrixPath, line: milestone.sourceRef.line,
        milestoneId: milestone.id, digest: sourceDocuments[matrixPath] }],
      conclusion: `Milestone ${milestone.id} has no parsed required-evidence condition.`,
    });
  }

  const interactionTables = tables(interaction).filter((table) =>
    table.headers.includes('producer') && table.headers.includes('consumer'));
  if (!interactionTables.length) findings.push({
    id: 'interaction.table_missing',
    severity: 'blocking_for_interaction_integrity',
    status: 'unresolved',
    evidence: [{ document: interactionPath, digest: sourceDocuments[interactionPath] }],
    conclusion: 'The canonical Interaction Map has no table with producer and consumer columns.',
  });
  for (const table of interactionTables) {
    for (const row of table.malformedRows) findings.push({
      id: `interaction.malformed_row.line-${row.sourceLine}`,
      severity: 'blocking_for_interaction_integrity',
      status: 'unresolved',
      evidence: [{
        document: interactionPath, line: row.sourceLine,
        expectedCellCount: row.expectedCellCount, actualCellCount: row.actualCellCount,
        raw: row.raw, digest: sourceDocuments[interactionPath],
      }],
      conclusion: 'A canonical Interaction Map row has a malformed cell count and was not interpreted.',
    });
  }
  const allInteractionRows = interactionTables.flatMap((table) => table.rows);
  for (const row of allInteractionRows.filter((item) =>
    !cleanCell(item.producer) || !cleanCell(item.consumer))) findings.push({
    id: `interaction.endpoint_missing.line-${row.sourceLine}`,
    severity: 'blocking_for_interaction_integrity',
    status: 'unresolved',
    evidence: [{
      document: interactionPath, line: row.sourceLine,
      producer: cleanCell(row.producer) || null,
      consumer: cleanCell(row.consumer) || null,
      digest: sourceDocuments[interactionPath],
    }],
    conclusion: 'A canonical Interaction Map row is missing a producer or consumer endpoint.',
  });
  const interactionRows = allInteractionRows
    .filter((row) => cleanCell(row.producer) && cleanCell(row.consumer))
    .map((row) => ({
      producer: cleanCell(row.producer),
      contract: cleanCell(row['contract-data']),
      consumer: cleanCell(row.consumer),
      authorityRule: cleanCell(row['authority-and-evidence-rule']),
      sourceRef: { document: interactionPath, line: row.sourceLine, digest: sourceDocuments[interactionPath] },
    }));
  for (const item of interactionRows) {
    const explicitIds = (text) => Array.from(new Set(
      Array.from(String(text || '').matchAll(/\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/g),
        (match) => match[0])));
    const endpointIds = Array.from(new Set([
      ...explicitIds(item.producer),
      ...explicitIds(item.consumer),
    ]));
    const unknownEndpointIds = endpointIds.filter((id) => !subsystemIds.has(id));
    item.endpointSubsystemIds = endpointIds.filter((id) => subsystemIds.has(id));
    if (unknownEndpointIds.length) findings.push({
      id: `interaction.unknown_endpoint_id.line-${item.sourceRef.line}`,
      severity: 'blocking_for_interaction_integrity',
      status: 'unresolved',
      evidence: [{
        ...item.sourceRef, producer: item.producer, consumer: item.consumer,
        unknownEndpointIds,
      }],
      conclusion: 'A stable subsystem ID in a canonical interaction endpoint is absent from the subsystem catalog.',
    });
  }
  const missingOwners = subsystems.filter((item) => !item.owner).map((item) => item.id);
  const galaxyNetwork = subsystems.find((item) => item.id === 'GAL-NET');
  const sharedInfra = subsystems.find((item) => item.id === 'SHARED-INFRA');
  const boundaryText = `${galaxyNetwork && galaxyNetwork.owner || ''}\n${galaxyNetwork && galaxyNetwork.specificationText || ''}\n${sharedInfra && sharedInfra.owner || ''}\n${sharedInfra && sharedInfra.specificationText || ''}`;
  const networkOwnershipValid = /authoritative.{0,100}identity|identity.{0,100}authoritative/i
    .test(boundaryText) && /not an identity authority|does not own.{0,80}identity/i.test(boundaryText);
  if (missingOwners.length || !networkOwnershipValid) findings.push({
    id: 'architecture.ownership_boundary_invalid',
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{
      document: catalogPath,
      missingOwners,
      galaxyNetworkOwner: galaxyNetwork && galaxyNetwork.owner || null,
      sharedInfrastructureOwner: sharedInfra && sharedInfra.owner || null,
      catalogDigest: sourceDocuments[catalogPath],
      specificationDigest: sourceDocuments[specsPath],
    }],
    conclusion: 'Subsystem ownership is missing or GAL-NET / SHARED-INFRA identity authority boundaries are not explicit.',
  });

  const architectureSlices = specHeadings
    .filter((item) => item.level >= 3 && /\b(?:DNC-01|NET-0[123])\b/.test(item.heading))
    .map((item) => {
      const nextHeading = specHeadings.find((candidate) =>
        candidate.line > item.line && candidate.level <= item.level);
      const match = item.heading.match(/\b(DNC-01|NET-0[123])\b/);
      return {
        id: match[1],
        heading: item.heading,
        line: item.line,
        text: specLines.slice(item.line - 1, nextHeading ? nextHeading.line - 1 : undefined).join('\n'),
        sourceRef: {
          document: specsPath,
          line: item.line,
          endLine: nextHeading ? nextHeading.line - 1 : specLines.length,
          digest: sourceDocuments[specsPath],
        },
      };
    });

  const statusRows = tables(implementation).flatMap((table) => table.rows)
    .filter((row) => row.system && row.status)
    .map((row) => ({
      system: cleanCell(row.system),
      reportedEvidence: cleanCell(row['current-evidence']),
      reportedStatus: cleanCell(row.status),
      exitEvidence: cleanCell(row['exit-evidence-still-required']),
      sourceRef: { document: statusPath, line: row.sourceLine, digest: sourceDocuments[statusPath] },
      evidenceClass: 'canonical_documentary_status_claim_not_direct_feature_verification',
    }));
  for (const feature of features) {
    const matches = statusRows.filter((row) => feature.subsystemIds.some((id) => {
      const subsystem = subsystems.find((item) => item.id === id);
      return subsystem && (normalize(row.system).includes(normalize(subsystem.name)) ||
        normalize(row.system).includes(normalize(id)));
    }));
    feature.implementationEvidence.reportedSubsystemStatus = matches.map((row) => ({
      status: row.reportedStatus, reportedEvidence: row.reportedEvidence,
      exitEvidence: row.exitEvidence, sourceRef: row.sourceRef,
      evidenceClass: row.evidenceClass,
    }));
  }

  const unresolvedHistorical = historical.split(/\r?\n/)
    .map((line, index) => ({ line: index + 1, text: line.trim() }))
    .filter((item) => /UNRESOLVED|unresolved/i.test(item.text))
    .slice(0, 256)
    .map((item) => ({
      ...item,
      sourceRef: { document: historyPath, line: item.line, digest: sourceDocuments[historyPath] },
    }));
  const lifecycleRows = tables(sourceText['docs/MASTER_DEVELOPMENT_DIRECTIVE.md'] || '')
    .flatMap((table) => table.rows)
    .filter((row) => CAPABILITY_LIFECYCLE.includes(cleanCell(row.state).toUpperCase()))
    .map((row) => ({
      state: cleanCell(row.state).toUpperCase(),
      meaning: cleanCell(row.meaning),
      requiredEvidence: cleanCell(row['minimum-evidence-required-to-enter']),
      permittedNextTransition: cleanCell(row['permitted-next-transition']),
      sourceRef: {
        document: 'docs/MASTER_DEVELOPMENT_DIRECTIVE.md',
        line: row.sourceLine,
        digest: sourceDocuments['docs/MASTER_DEVELOPMENT_DIRECTIVE.md'],
      },
    }));
  if (lifecycleRows.length !== CAPABILITY_LIFECYCLE.length) findings.push({
    id: 'lifecycle.definition_incomplete',
    severity: 'blocking_for_capability_reconciliation',
    status: 'unresolved',
    evidence: [{ document: 'docs/MASTER_DEVELOPMENT_DIRECTIVE.md' }],
    conclusion: `Expected ${CAPABILITY_LIFECYCLE.length} canonical lifecycle definitions; found ${lifecycleRows.length}.`,
  });
  const globalText = sourceText['docs/GLOBAL_MASTER_PLAN.md'] || '';
  const domainTable = tableAfterHeadingWithIntegrity(
    globalText, '## 4. Canonical subsystem set');
  const parsedDomainRows = domainTable.rows.map((row) => ({
    id: cleanCell(row.id),
    domainName: cleanCell(row.domain),
    normativeArchitecture: cleanCell(row['normative-architecture']),
    sourceRef: {
      document: 'docs/GLOBAL_MASTER_PLAN.md',
      line: row.sourceLine,
      digest: sourceDocuments['docs/GLOBAL_MASTER_PLAN.md'],
    },
  })).filter((item) => item.id);
  const domainRegister = parsedDomainRows.filter((item) => item.id !== 'GALAXY-ECON-EXT');
  const externalExtensions = parsedDomainRows.filter((item) => item.id === 'GALAXY-ECON-EXT');
  const duplicateDomainIds = parsedDomainRows.map((item) => item.id)
    .filter((id, index, all) => all.indexOf(id) !== index);
  const uniqueDuplicateDomainIds = Array.from(new Set(duplicateDomainIds)).sort();
  if (!domainTable.found || domainTable.malformedRows.length) findings.push({
    id: 'architecture.domain_register_parse_incomplete',
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{
      document: 'docs/GLOBAL_MASTER_PLAN.md',
      tableFound: domainTable.found,
      malformedRows: domainTable.malformedRows,
      digest: sourceDocuments['docs/GLOBAL_MASTER_PLAN.md'],
    }],
    conclusion: 'The explicit Global Master Plan domain register is missing or contains malformed rows.',
  });
  for (const id of uniqueDuplicateDomainIds) findings.push({
    id: `architecture.domain_register_duplicate_id.${slug(id)}`,
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: parsedDomainRows.filter((item) => item.id === id).map((item) => item.sourceRef),
    conclusion: `Global Master Plan domain ID ${id} occurs more than once.`,
  });
  const declaredDomainCount = /eighteen\s+requested\s+domains/i.test(globalText) ? 18 : null;
  if (declaredDomainCount !== null && domainRegister.length !== declaredDomainCount) findings.push({
    id: 'architecture.domain_register_count_mismatch',
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{
      document: 'docs/GLOBAL_MASTER_PLAN.md',
      declaredDomainCount,
      parsedDomainCount: domainRegister.length,
      digest: sourceDocuments['docs/GLOBAL_MASTER_PLAN.md'],
    }],
    conclusion: 'The explicit domain register row count differs from the declared core domain count.',
  });
  const versions = {
    masterPlan: documentVersion(globalText, 'Version'),
    masterDirective: documentVersion(sourceText['docs/MASTER_DEVELOPMENT_DIRECTIVE.md'] || '', 'Version'),
    subsystemSpecifications: documentVersion(specs, 'Specification set'),
    subsystemCatalog: documentVersion(catalog, 'Catalog version'),
    featureRegistry: documentVersion(registry, 'Registry version'),
    roadmap: documentVersion(roadmap, 'Roadmap ID'),
    milestoneMatrix: documentVersion(matrix, 'Version'),
    dependencyGraph: documentVersion(sourceText['docs/DEPENDENCY_GRAPH.md'] || '', 'Graph version'),
    interactionMap: documentVersion(interaction, 'Version'),
  };
  const versionMismatches = Object.entries(versions)
    .filter(([, version]) => version !== versions.masterPlan)
    .map(([documentRole, version]) => ({ documentRole, version, expected: versions.masterPlan }));
  if (versionMismatches.length) findings.push({
    id: 'spec.version_mismatch',
    severity: 'blocking_for_canonical_import',
    status: 'unresolved',
    evidence: versionMismatches.map((item) => ({
      documentRole: item.documentRole, version: item.version, expected: item.expected,
    })),
    conclusion: 'One or more versioned canonical documents do not match the Global Master Plan baseline or have no readable version.',
  });
  const externalSubsystemPresent = subsystems.some((item) => item.id === 'GALAXY-ECON-EXT');
  if (declaredDomainCount !== null && subsystems.filter((item) => item.id !== 'GALAXY-ECON-EXT').length !== declaredDomainCount) {
    findings.push({
      id: 'architecture.domain_count_mismatch',
      severity: 'blocking_for_architecture_completeness',
      status: 'unresolved',
      evidence: [{ document: catalogPath, count: subsystems.filter((item) => item.id !== 'GALAXY-ECON-EXT').length }],
      conclusion: `The Master Plan declares ${declaredDomainCount} domains but the catalog count differs.`,
    });
  }
  if (!externalSubsystemPresent) findings.push({
    id: 'architecture.external_economy_missing',
    severity: 'blocking_for_architecture_completeness',
    status: 'unresolved',
    evidence: [{ document: catalogPath }],
    conclusion: 'GALAXY-ECON-EXT is absent from the canonical subsystem catalog.',
  });
  const unknownFeatureCount = features.filter((item) =>
    item.subsystemIds.some((id) => !subsystemIds.has(id))).length;
  return {
    masterPlanVersion: versions.masterPlan,
    subsystemSpecificationVersion: versions.subsystemSpecifications,
    subsystemCatalogVersion: versions.subsystemCatalog,
    featureRegistryVersion: versions.featureRegistry,
    versions,
    versionMismatches,
    subsystemCount: subsystems.filter((item) => item.id !== 'GALAXY-ECON-EXT').length,
    domainRegister,
    externalExtensions,
    domainRegisterIntegrity: {
      declaredDomainCount,
      parsedCoreDomainCount: domainRegister.length,
      externalExtensionCount: externalExtensions.length,
      duplicateDomainIds: uniqueDuplicateDomainIds,
      malformedRowCount: domainTable.malformedRows.length,
      tableFound: domainTable.found,
      sourceRef: { document: 'docs/GLOBAL_MASTER_PLAN.md', digest: sourceDocuments['docs/GLOBAL_MASTER_PLAN.md'] },
    },
    includesExternalEconomy: externalSubsystemPresent,
    subsystems,
    features,
    milestones,
    dependencyGraph: {
      edges: parsedDependencyGraph.edges,
      entries: parsedDependencyGraph.entries || [],
      visualDeclarations: parsedDependencyGraph.visualDeclarations || [],
      comparisons: dependencyComparisons,
      mismatches: dependencyMismatches,
      sourceRef: { document: graphPath, digest: sourceDocuments[graphPath] },
    },
    roadmapProgramMilestones,
    roadmapMilestoneReconciliation,
    wholeEcosystemWorkstreams,
    interactions: interactionRows,
    architectureSlices,
    networkModes: architectureSlices.filter((item) => /^NET-0[123]$/.test(item.id)),
    distributedNodeCivilization: architectureSlices.find((item) => item.id === 'DNC-01') || null,
    lifecycle: lifecycleRows,
    unresolvedHistorical,
    implementationStatusRows: statusRows,
    findings,
    integrity: {
      unknownFeatureSubsystemCount: unknownFeatureCount,
      unregisteredFeatureIds,
      expectedSubsystemIds: EXPECTED_SUBSYSTEM_IDS,
      expectedFeatureIds: EXPECTED_FEATURE_IDS,
      missingSubsystemIds,
      unexpectedSubsystemIds,
      missingFeatureIds,
      unexpectedFeatureIds,
      featureIdsWithoutExactSpecificationReference: features.filter((item) =>
        !item.traceability.referenceClassification.exactFeatureContractLines.length)
        .map((item) => item.id),
      duplicateSubsystemIds: Array.from(new Set(duplicateSubsystemIds)).sort(),
      duplicateFeatureIds: Array.from(new Set(duplicateFeatureIds)).sort(),
      duplicateMilestoneIds: Array.from(new Set(duplicateMilestoneIds)).sort(),
      missingSubsystemSpecifications: subsystems.filter((item) => !item.specificationRef).map((item) => item.id),
      missingFeatureSpecificationReferences: features.filter((item) =>
        !item.traceability.subsystemSpecifications.length).map((item) => item.id),
      milestoneCount: milestones.length,
      roadmapProgramMilestoneCount: roadmapProgramMilestones.length,
      workstreamCount: wholeEcosystemWorkstreams.length,
      milestoneReferenceMismatchCount: findings.filter((finding) =>
        finding.id.startsWith('milestone.')).length,
      roadmapMilestonesMissingAcceptanceMatrix: roadmapMilestoneReconciliation
        .filter((item) => !item.acceptanceMatrixPresent).map((item) => item.milestoneId),
      roadmapMilestonesIncompleteAcceptanceMatrix: roadmapMilestoneReconciliation
        .filter((item) => item.matrixParseState).map((item) => item.milestoneId),
      malformedAcceptanceRowCount: malformedAcceptanceRows.length,
      interactionCount: interactionRows.length,
      unresolvedHistoricalCount: unresolvedHistorical.length,
    },
  };
}

function splitDeliverables(text) {
  return text.split(/;\s*/).map((part) => part.trim().replace(/\s+/g, ' '))
    .filter((part) => part && part !== '—' && part !== 'None');
}

function createMasterSpecIngestor(repositoryRoot, options = {}) {
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot)) {
    throw new TypeError('repositoryRoot must be absolute');
  }
  const root = fs.realpathSync(repositoryRoot);
  const docsRoot = path.join(root, 'docs');
  const maxDocumentBytes = options.maxDocumentBytes || 1024 * 1024;
  if (!Number.isSafeInteger(maxDocumentBytes) || maxDocumentBytes < 1024 ||
      maxDocumentBytes > 4 * 1024 * 1024) throw new TypeError('maxDocumentBytes is invalid');

  function readRelative(relative) {
    const filename = path.join(root, relative);
    let stat;
    try { stat = fs.lstatSync(filename); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxDocumentBytes) {
      throw new Error(`master specification source is unsafe or oversized: ${relative}`);
    }
    const actualRoot = fs.realpathSync(path.dirname(filename));
    const expectedParent = relative.startsWith('docs/')
      ? docsRoot : root;
    if (actualRoot !== expectedParent) throw new Error(`master specification path escaped expected root: ${relative}`);
    return fs.readFileSync(filename, 'utf8');
  }

  function ingest() {
    const sourceDocuments = {};
    const sourceText = {};
    for (const relative of CANONICAL_FILES) {
      const text = readRelative(relative);
      if (text === null) continue;
      sourceDocuments[relative] = sha256(text);
      sourceText[relative] = text;
    }
    const roadmap = sourceText['docs/DEVELOPMENT_ROADMAP.md'] || '';
    const timeline = sourceText['docs/PROJECT_TIMELINE.md'] || '';
    const implementation = sourceText['docs/IMPLEMENTATION_STATUS.md'] || '';
    const dependencyGraph = sourceText['docs/DEPENDENCY_GRAPH.md'] || '';
    const workRows = tableAfterHeading(timeline, '### Full mission work inventory');
    const statusRows = tableAfterHeading(implementation, '### Mission-wide status matrix');
    const statusIndex = statusRows.map((row) => ({
      name: slug(row.system || ''),
      row,
    }));
    const workstreams = workRows.map((row, index) => {
      const title = row.workstream || `unnamed-workstream-${index + 1}`;
      const id = `mission-${slug(title)}`;
      if (!ID.test(slug(title))) throw new Error(`invalid canonical workstream label: ${title}`);
      const deliverables = splitDeliverables(row['remaining-deliverables-exit-evidence'] || '');
      const rankedStatus = statusIndex.map((entry) => ({
        score: overlapScore(slug(title), entry.name),
        row: entry.row,
      })).sort((a, b) => b.score - a.score);
      const statusTie = rankedStatus.length > 1 && rankedStatus[0].score > 0 &&
        rankedStatus[0].score === rankedStatus[1].score;
      const sourceStatus = rankedStatus[0] && rankedStatus[0].score > 0 && !statusTie
        ? rankedStatus[0] : null;
      const tasks = (deliverables.length ? deliverables : [row['evidence-led-starting-point'] || title])
        .map((objective, taskIndex) => ({
          taskId: `roadmap-${slug(title).slice(0, 52)}-${String(taskIndex + 1).padStart(2, '0')}`,
          title: objective.slice(0, 256),
          objective,
          acceptanceCriteria: [objective],
          acceptanceCriteriaReadiness: 'roadmap-exit-evidence_requires_contract_decomposition',
          sourceRequirement: {
            document: 'docs/PROJECT_TIMELINE.md',
            line: row.sourceLine,
            column: 'Remaining deliverables / exit evidence',
            digest: sourceDocuments['docs/PROJECT_TIMELINE.md'] || null,
          },
          scopeRequired: true,
          executionStatus: 'planned',
        }));
      return {
        id,
        title,
        evidenceBaseline: row['evidence-led-starting-point'] || '',
        remainingDeliverables: row['remaining-deliverables-exit-evidence'] || '',
        dependencyText: row.dependencies || '',
        effortBaseline: row['build-test-stabilize-total-person-weeks'] || '',
        documentedStatus: sourceStatus ? sourceStatus.row.status || 'UNKNOWN' : 'UNKNOWN',
        documentedStatusEvidence: sourceStatus
          ? sourceStatus.row['current-evidence'] || '' : '',
        documentedExitEvidence: sourceStatus
          ? sourceStatus.row['exit-evidence-still-required'] || '' : '',
        statusMatch: sourceStatus
          ? {
            document: 'docs/IMPLEMENTATION_STATUS.md',
            line: sourceStatus.row.sourceLine,
            method: 'unique lexical title overlap',
            ambiguous: false,
          }
          : {
            document: 'docs/IMPLEMENTATION_STATUS.md',
            method: 'unique lexical title overlap',
            ambiguous: statusTie,
          },
        tasks,
        priority: priorityFor(title, roadmap, index),
      };
    });

    const objectiveByAlias = new Map();
    for (const objective of workstreams) {
      objectiveByAlias.set(normalize(objective.title), objective.id);
      for (const alias of aliasesFor(objective.title)) objectiveByAlias.set(alias, objective.id);
    }
    for (const objective of workstreams) {
      const found = new Set();
      const dep = normalize(objective.dependencyText);
      for (const [alias, targetId] of objectiveByAlias) {
        if (targetId !== objective.id && alias && containsPhrase(dep, alias)) found.add(targetId);
      }
      objective.dependencies = Array.from(found).sort();
      objective.dependencyEvidence = objective.dependencyText
        ? 'PROJECT_TIMELINE.md full mission work inventory dependency column' : 'none documented';
    }

    const architecture = parseCanonicalArchitecture(sourceText, sourceDocuments);
    const gateLines = roadmap.split(/\r?\n/)
      .filter((line) => /^\s*\d+\.\s+/.test(line))
      .map((line) => line.replace(/^\s*\d+\.\s+/, '').trim());
    const foundMasterSources = MASTER_CANDIDATES.flatMap((relative) => {
      const text = readRelative(relative);
      if (text === null) return [];
      sourceDocuments[relative] = sha256(text);
      return [{ path: relative, digest: sourceDocuments[relative], bytes: Buffer.byteLength(text, 'utf8') }];
    });
    const foundMasterPlanSources = foundMasterSources.filter((source) =>
      MASTER_PLAN_CANDIDATES.has(source.path));
    const missingMasterFiles = Array.from(MASTER_PLAN_CANDIDATES).filter((relative) =>
      !foundMasterSources.some((source) => source.path === relative));
    const missingCanonicalDocuments = REQUIRED_CANONICAL_FILES.filter((relative) =>
      !sourceText[relative]);
    const architectureDocuments = CANONICAL_FILES.filter((relative) =>
      ['docs/DATA_OWNERSHIP.md', 'docs/EVENT_CONTRACTS.md',
        'docs/STORAGE_AND_RECOVERY.md', 'docs/TESTING_STRATEGY.md',
        'docs/DEPENDENCY_GRAPH.md', 'docs/ENGINEERING_RUNTIME.md']
        .includes(relative) && sourceText[relative])
      .map((relative) => ({
        path: relative,
        digest: sourceDocuments[relative],
        content: sourceText[relative],
      }));
    const findings = [...architecture.findings];
    if (missingCanonicalDocuments.length) {
      findings.push({
        id: 'spec.canonical_sources_missing',
        severity: 'blocking_for_canonical_import',
        status: 'unresolved',
        evidence: [{ kind: 'missing_canonical_documents', paths: missingCanonicalDocuments }],
        conclusion: 'The specification snapshot is incomplete because one or more listed canonical documents were not present.',
      });
    }
    const expectedPlanPaths = Array.from(MASTER_PLAN_CANDIDATES);
    if (!foundMasterPlanSources.length) {
      findings.push({
        id: 'spec.master_plan_missing',
        severity: 'blocking_for_master_plan_governance',
        status: 'unresolved',
        evidence: [
          { kind: 'searched_paths', paths: expectedPlanPaths },
        ],
        conclusion: 'The canonical Global Master Plan source was not found. No directive or roadmap was promoted to Master Plan authority.',
      });
    }
    if (/master development directive scope/i.test(implementation) && !foundMasterPlanSources.length) {
      findings.push({
        id: 'spec.status_claim_without_source',
        severity: 'needs_reconciliation',
        status: 'unresolved',
        evidence: [
          {
            document: 'docs/IMPLEMENTATION_STATUS.md',
            excerpt: 'This section adds the full Master Development Directive scope',
          },
          { kind: 'searched_paths', paths: expectedPlanPaths },
        ],
        conclusion: 'The status document refers to a Master Development Directive whose source file is not present in the recognized locations.',
      });
    }
    if (/autonomous cycles remain disabled until gate 1 is pass/i.test(roadmap)) {
      findings.push({
        id: 'policy.autonomous_cycle_gate',
        severity: 'blocking',
        status: 'blocked',
        evidence: [{
          document: 'docs/DEVELOPMENT_ROADMAP.md',
          line: roadmap.split(/\r?\n/).findIndex((line) =>
            /autonomous cycles remain disabled until gate 1 is pass/i.test(line)) + 1,
          excerpt: 'Autonomous cycles remain disabled until Gate 1 is PASS.',
        }],
        conclusion: 'Roadmap-controlled autonomous project execution must remain disabled until the documented gate is accepted.',
      });
    }
    const hierarchy = CANONICAL_FILES.filter((relative) => sourceText[relative]).map((relative) => ({
      path: relative,
      digest: sourceDocuments[relative],
      ...(DOCUMENT_ROLES[relative] || {
        authority: 'supporting_implementation_document',
        governs: ['implementation detail'],
      }),
    })).sort((a, b) => authorityRank(a.authority) - authorityRank(b.authority) ||
      a.path.localeCompare(b.path));
    const specMaterial = JSON.stringify({
      sourceDocuments,
      workstreams,
      gateLines,
    });
    const sourcePaths = Object.keys(sourceDocuments).sort();
    const changedDuringImport = [];
    for (const relative of sourcePaths) {
      const latest = readRelative(relative);
      if (latest === null || sha256(latest) !== sourceDocuments[relative]) {
        changedDuringImport.push(relative);
      }
    }
    if (changedDuringImport.length) {
      throw Object.assign(new Error(
        `canonical documents changed during import: ${changedDuringImport.join(', ')}`,
      ), {
        code: 'master_spec.concurrent_source_change',
        paths: changedDuringImport,
      });
    }
    return Object.freeze({
      schemaVersion: 1,
      specVersion: sha256(specMaterial),
      masterPlanVersion: architecture.masterPlanVersion,
      schemaName: 'galaxy-master-plan-control-plane',
      repositoryRoot: root,
      sourceDocuments,
      hierarchy,
      foundMasterSources,
      foundMasterPlanSources,
      specificationHierarchy: [
        ...foundMasterPlanSources.map((source) => ({
          path: source.path,
          digest: source.digest,
          authority: 'master_plan',
          governs: ['mission scope and acceptance authority'],
        })),
        ...hierarchy,
      ],
      missingCanonicalSources: missingMasterFiles.length
        ? [{
          kind: 'master_task_or_directive',
          candidates: missingMasterFiles,
          finding: 'No canonical Master Task / Master Development Directive file was found at the repository root or docs/ paths listed.',
        }]
        : [],
      missingCanonicalDocuments,
      canonicalImportIntegrity: {
        completeSourceSet: missingCanonicalDocuments.length === 0,
        requiredDocuments: REQUIRED_CANONICAL_FILES,
        sourceDigestCount: Object.keys(sourceDocuments).length,
        versionMismatches: architecture.versionMismatches,
        findingsBlockingImport: findings.filter((finding) =>
          String(finding.severity || '').startsWith('blocking')).map((finding) => finding.id).sort(),
      },
      findings,
      canonicalArchitecture: architecture,
      workstreams,
      priorityGates: gateLines,
      architectureDocuments,
      implementationEvidencePolicy:
        'Documented source presence is a baseline claim only. Verified project progress requires a persistent task with passing verification, accepted independent review, and an APPLIED integration manifest.',
      dependencyGraphEvidence: dependencyGraph ? sourceDocuments['docs/DEPENDENCY_GRAPH.md'] : null,
    });
  }

  function verifySourceSnapshot(expectedDigests = {}) {
    const paths = Object.keys(expectedDigests || {}).sort();
    if (!paths.length) {
      return { ok: false, changedPaths: [], reason: 'empty_source_snapshot' };
    }
    const changedPaths = [];
    for (const relative of paths) {
      const current = readRelative(relative);
      if (current === null || sha256(current) !== expectedDigests[relative]) {
        changedPaths.push(relative);
      }
    }
    return { ok: changedPaths.length === 0, changedPaths };
  }

  return Object.freeze({ ingest, verifySourceSnapshot, repositoryRoot: root });
}

function normalize(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function overlapScore(left, right) {
  const a = normalize(left).split(/\s+/).filter((word) => word.length > 3);
  const b = new Set(normalize(right).split(/\s+/).filter((word) => word.length > 3));
  return a.filter((word) => b.has(word)).length;
}

function containsPhrase(haystack, phrase) {
  return ` ${normalize(haystack)} `.includes(` ${normalize(phrase)} `);
}

function authorityRank(authority) {
  const ranks = {
    master_plan: 0,
    authoritative_roadmap: 1,
    architecture_and_dependency_contract: 2,
    architecture_contract: 2,
    verification_policy: 2,
    planning_inventory: 3,
    engineering_runtime_contract: 3,
    historical_status_report: 4,
    supporting_implementation_document: 5,
  };
  return Object.prototype.hasOwnProperty.call(ranks, authority) ? ranks[authority] : 10;
}

function aliasesFor(title) {
  const normal = normalize(title);
  const first = normalize(title.split(/[,&/]/)[0]);
  const aliases = new Set([first]);
  const known = [
    ['kernel', 'kernel'],
    ['persistent universe', 'universe'],
    ['agent civilization', 'agents'],
    ['economic civilization', 'economy'],
    ['technology intelligence', 'technology'],
    ['game factory', 'world generation'],
    ['controlled meta evolution', 'meta evolution'],
    ['distributed swarm', 'swarm'],
    ['independent galaxy network', 'galaxy network'],
    ['privacy network', 'privacy'],
    ['client multiplayer', 'client'],
    ['security governance', 'security'],
  ];
  for (const [needle, alias] of known) if (normal.includes(needle)) aliases.add(alias);
  return Array.from(aliases).filter(Boolean);
}

function priorityFor(title, roadmap, fallback) {
  const lower = title.toLowerCase();
  const lines = roadmap.split(/\r?\n/).filter((line) => /^\s*\d+\.\s+/.test(line));
  const keywords = lower.split(/[^a-z0-9]+/).filter((word) => word.length > 4);
  const match = lines.findIndex((line) => keywords.some((word) => line.toLowerCase().includes(word)));
  return match < 0 ? 100 + fallback : match + 1;
}

module.exports = {
  createMasterSpecIngestor,
  CANONICAL_FILES,
  REQUIRED_CANONICAL_FILES,
  CAPABILITY_LIFECYCLE,
  EXPECTED_SUBSYSTEM_IDS,
  EXPECTED_FEATURE_IDS,
  DOCUMENT_ROLES,
  parseDependencyGraph,
  parseCatalogDependencies,
  exactReferences,
  classifyFeatureReferences,
};
