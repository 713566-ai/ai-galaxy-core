'use strict';

const { err } = require('../kernel/errors');
const { CAPS, LIFECYCLE_STATE } = require('./constants');
const { boundedPush, deterministicId, shortId, shortText } = require('./state');
const { assignTeamRoles } = require('./cooperation');
const { createTask, openTasksFor } = require('./tasks');
const { addKnowledge, upsertSemantic } = require('./memory');
const { GOAL_STATUS } = require('./constants');

const ORG_SPECIALIZATIONS = Object.freeze(['trade', 'research', 'governance', 'mutual_aid', 'engineering']);
const RELATION_KINDS = Object.freeze(['cooperation', 'trade', 'mutual_aid', 'competition', 'conflict']);
const VOTE_KINDS = Object.freeze(['elect_leader', 'allocate_budget', 'org_treaty', 'resolve_conflict']);
const MAX_ALLIANCES = 8;
const MAX_GEOPOLITICAL_EVENTS = 32;
const GEOPOLITICAL_EVENT_KINDS = Object.freeze([
  'economic_bloc_formed',
  'diplomatic_crisis',
  'alliance_dissolved',
  'trade_relation_shifted',
  'competition_intensified',
]);
const MIN_MEMBERS_FOR_ORG = 2;
const MAX_LEDGER_ENTRIES = 24;
const MAX_PROJECTS = 4;
const MAX_ORG_VOTES = 3;
const MAX_ORG_DIPLOMACY_PROPOSALS = 3;
const ORG_DIPLOMACY_TTL = 6;
const ORG_DIPLOMACY_COOLDOWN = 4;
const MAX_ACTIVE_TRADE_PER_ORG = 3;
const TRADE_PROPOSAL_TTL = 6;
const TRADE_OBLIGATION_TTL = 8;
const TRADE_COOLDOWN = 4;
const TRADE_ASSET_TYPES = Object.freeze(['treasury', 'resources', 'knowledge_service']);
const MAX_ACTIVE_PRODUCTION_PER_ORG = 2;
const MAX_PRODUCTION_PER_WINDOW = 3;
const PRODUCTION_WINDOW_TICKS = 10;
const MAX_ORG_RESOURCES = 500;
const MAX_ORG_TREASURY = 2000;
const MAX_ACTIVE_RESEARCH_PER_ORG = 1;

// Phase 4.2-C19: Civilization Infrastructure & Economic Interdependence
const INFRA_ASSET_TYPES = Object.freeze([
  'extraction_facility',
  'manufacturing_facility',
  'research_center',
  'logistics_hub',
  'energy_infrastructure',
  'storage_facility',
]);
const MAX_INFRA_PER_ORG = 4;
const MAX_INFRA_LEVEL = 3;
const BASE_LOGISTICS_CAPACITY = 10;
const MAX_INFRA_EVENTS = 24;

// Phase 4.2-C20: Emergent Civilization & Autonomous World Evolution
const MAX_ANALYZED_ORGS = 32;
const MAX_ANALYZED_LINKS = 64;
const MAX_EMERGENT_CLUSTERS = 8;
const MAX_ACTIVE_SHOCKS = 6;
const MAX_SHOCKS_TOTAL = 12;
const MAX_EVOLUTION_HISTORY = 32;
const CLUSTER_TYPES = Object.freeze([
  'production_cluster',
  'trade_cluster',
  'technology_cluster',
  'logistics_cluster',
  'mixed_economic_cluster',
]);
const EVOLUTION_EVENT_KINDS = Object.freeze([
  'emergence_of_economic_cluster',
  'dissolution_of_economic_cluster',
  'civilization_crisis_detected',
  'crisis_resolved',
  'industrial_center_established',
  'strategic_economic_shift',
  'technology_driven_influence_shift',
  'major_dependency_change',
  'civilization_resilience_change',
]);

const INFRA_SPECS = Object.freeze({
  extraction_facility:    { buildCost: 20, buildRes: 2, upgradeCost: 16, capacityBase: 12, operatingCost: 2, maintenanceCost: 2, efficiencyBase: 1.0 },
  manufacturing_facility: { buildCost: 24, buildRes: 4, upgradeCost: 18, capacityBase: 14, operatingCost: 3, maintenanceCost: 3, efficiencyBase: 1.0 },
  research_center:        { buildCost: 22, buildRes: 2, upgradeCost: 16, capacityBase: 10, operatingCost: 2, maintenanceCost: 2, efficiencyBase: 1.0 },
  logistics_hub:          { buildCost: 18, buildRes: 3, upgradeCost: 14, capacityBase: 18, operatingCost: 2, maintenanceCost: 2, efficiencyBase: 1.0 },
  energy_infrastructure:  { buildCost: 22, buildRes: 3, upgradeCost: 16, capacityBase: 16, operatingCost: 2, maintenanceCost: 2, efficiencyBase: 1.0 },
  storage_facility:       { buildCost: 16, buildRes: 2, upgradeCost: 12, capacityBase: 20, operatingCost: 1, maintenanceCost: 1, efficiencyBase: 1.0 },
});

const PRODUCTION_CHAINS = Object.freeze({
  chain_extraction: {
    id: 'chain_extraction',
    title: 'Base Resource Extraction',
    stage: 'extraction',
    requiredInfra: 'extraction_facility',
    requiredTech: null,
    inputBudget: 8,
    inputResources: 0,
    stages: 2,
    outputKind: 'resources',
    outputAmount: 10,
    operatingCost: 2,
  },
  chain_processing: {
    id: 'chain_processing',
    title: 'Material Processing',
    stage: 'processing',
    requiredInfra: 'manufacturing_facility',
    requiredTech: null,
    inputBudget: 6,
    inputResources: 4,
    stages: 2,
    outputKind: 'resources',
    outputAmount: 12,
    operatingCost: 2,
  },
  chain_intermediate: {
    id: 'chain_intermediate',
    title: 'Intermediate Materials',
    stage: 'intermediate_materials',
    requiredInfra: 'manufacturing_facility',
    requiredTech: 'resource_efficiency',
    inputBudget: 8,
    inputResources: 6,
    stages: 2,
    outputKind: 'resources',
    outputAmount: 16,
    operatingCost: 3,
  },
  chain_finished: {
    id: 'chain_finished',
    title: 'Finished Goods Manufacturing',
    stage: 'finished_goods',
    requiredInfra: 'manufacturing_facility',
    requiredTech: 'tech_industrial_assembly',
    inputBudget: 10,
    inputResources: 6,
    stages: 2,
    outputKind: 'treasury',
    outputAmount: 22,
    operatingCost: 3,
  },
  chain_services: {
    id: 'chain_services',
    title: 'Industrial & Research Services',
    stage: 'industrial_services',
    requiredInfra: 'research_center',
    requiredTech: 'tech_empirical_method',
    inputBudget: 8,
    inputResources: 2,
    stages: 2,
    outputKind: 'knowledge',
    outputAmount: 8,
    operatingCost: 2,
  },
});
const STRATEGIC_GOALS = Object.freeze([
  'economic_growth',
  'technological_advancement',
  'production_independence',
  'trade_expansion',
  'diplomatic_cooperation',
]);
const MAX_STRATEGIC_PLAN_STEPS = 4;
const MAX_STRATEGIC_HISTORY = 12;
const STRATEGIC_HORIZON_TICKS = 12;

const ORG_TECH_TREE = Object.freeze({
  tech_basic_tooling: {
    id: 'tech_basic_tooling',
    name: 'Basic Tooling',
    category: 'production',
    level: 1,
    requires: [],
    costBudget: 6,
    costResources: 2,
    stages: 2,
    preferredSpecs: ['engineering', 'mutual_aid'],
    effects: { resourceOutputBonus: 2 },
  },
  tech_trade_logistics: {
    id: 'tech_trade_logistics',
    name: 'Trade Logistics',
    category: 'logistics',
    level: 1,
    requires: [],
    costBudget: 6,
    costResources: 2,
    stages: 2,
    preferredSpecs: ['trade', 'mutual_aid'],
    effects: { treasuryOutputBonus: 2, maxActiveTradesBonus: 1 },
  },
  tech_empirical_method: {
    id: 'tech_empirical_method',
    name: 'Empirical Method',
    category: 'research',
    level: 1,
    requires: [],
    costBudget: 6,
    costResources: 1,
    stages: 2,
    preferredSpecs: ['research', 'governance'],
    effects: { researchCostDiscount: 2, knowledgeOutputBonus: 1 },
  },
  tech_civic_coordination: {
    id: 'tech_civic_coordination',
    name: 'Civic Coordination',
    category: 'governance',
    level: 1,
    requires: [],
    costBudget: 5,
    costResources: 1,
    stages: 2,
    preferredSpecs: ['governance', 'mutual_aid'],
    effects: { projectCostDiscount: 1 },
  },
  tech_resource_efficiency: {
    id: 'tech_resource_efficiency',
    name: 'Resource Efficiency',
    category: 'efficiency',
    level: 2,
    requires: ['tech_basic_tooling'],
    costBudget: 8,
    costResources: 2,
    stages: 2,
    preferredSpecs: ['engineering', 'trade'],
    effects: { inputResourcesDiscount: 1 },
  },
  tech_industrial_assembly: {
    id: 'tech_industrial_assembly',
    name: 'Industrial Assembly',
    category: 'engineering',
    level: 2,
    requires: ['tech_basic_tooling', 'tech_empirical_method'],
    costBudget: 10,
    costResources: 3,
    stages: 2,
    preferredSpecs: ['engineering'],
    effects: { unlocksTemplate: 'advanced_fabrication' },
  },
  tech_advanced_synthesis: {
    id: 'tech_advanced_synthesis',
    name: 'Advanced Synthesis',
    category: 'research',
    level: 2,
    requires: ['tech_empirical_method'],
    costBudget: 8,
    costResources: 2,
    stages: 2,
    preferredSpecs: ['research'],
    effects: { unlocksTemplate: 'tech_consulting' },
  },
});

const ADVANCED_PRODUCTION_TEMPLATES = Object.freeze({
  advanced_fabrication: { title: 'Advanced Fabrication', budget: 10, inputResources: 4, stages: 2, outputKind: 'resources', outputAmount: 12 },
  tech_consulting: { title: 'Technical Consulting', budget: 6, inputResources: 1, stages: 2, outputKind: 'treasury', outputAmount: 10 },
});

const SPEC_PROJECT_TEMPLATES = Object.freeze({
  trade: { title: 'Trade Expansion', goalType: 'gather_resources', budget: 15, taskKind: 'trade_execution' },
  research: { title: 'Tech Research', goalType: 'research_technology', budget: 15, taskKind: 'research_module' },
  governance: { title: 'Civic Coordination', goalType: 'cooperate_with_peers', budget: 10, taskKind: 'group_coordination' },
  mutual_aid: { title: 'Mutual Aid Fund', goalType: 'strengthen_group', budget: 10, taskKind: 'group_coordination' },
  engineering: { title: 'Module Engineering', goalType: 'propose_improvement', budget: 15, taskKind: 'dev_analysis' },
});

const SPEC_PRODUCTION_TEMPLATES = Object.freeze({
  engineering: { title: 'Resource Processing', budget: 8, inputResources: 4, stages: 2, outputKind: 'resources', outputAmount: 8 },
  trade: { title: 'Trade Arbitrage', budget: 8, inputResources: 4, stages: 2, outputKind: 'treasury', outputAmount: 12 },
  research: { title: 'Applied Knowledge Synthesis', budget: 8, inputResources: 2, stages: 2, outputKind: 'knowledge', outputAmount: 1 },
  governance: { title: 'Civic Administration', budget: 6, inputResources: 2, stages: 2, outputKind: 'knowledge', outputAmount: 1 },
  mutual_aid: { title: 'Resilience Reserve', budget: 6, inputResources: 2, stages: 2, outputKind: 'resources', outputAmount: 4 },
});

function _appendLedger(org, entry) {
  boundedPush(org.ledger, entry, MAX_LEDGER_ENTRIES);
}

function _requireActiveOrg(ac, orgIdRaw) {
  const orgId = shortId(orgIdRaw, 'orgId');
  const group = ac.groups && ac.groups[orgId];
  if (!group || group.status !== 'active' || group.kind !== 'organization' || !group.org) {
    throw err('schema.invalid', `organization not found: ${orgId}`);
  }
  return group;
}

function _hasAuthority(group, actorId) {
  if (group.leaderId === actorId) return true;
  if (group.org && group.org.governance && Array.isArray(group.org.governance.officers)) {
    if (group.org.governance.officers.includes(actorId)) return true;
  }
  const role = group.roles && group.roles[actorId];
  return role === 'leader' || role === 'coordinator';
}

function _syncOfficers(group) {
  if (!group.org || !group.org.governance) return;
  const officers = [];
  for (const [mid, role] of Object.entries(group.roles || {})) {
    if (mid !== group.leaderId && (role === 'coordinator' || role === 'researcher')) {
      officers.push(mid);
      if (officers.length >= 2) break;
    }
  }
  group.org.governance.leaderId = group.leaderId;
  group.org.governance.officers = officers;
}

function upgradeGroupToOrganization(ac, state, groupIdRaw, actorIdRaw, input = {}, tick = 0) {
  const groupId = shortId(groupIdRaw, 'groupId');
  const actorId = shortId(actorIdRaw, 'actorId');
  const group = ac.groups && ac.groups[groupId];
  if (!group || group.status !== 'active') throw err('schema.invalid', 'active group required');
  if (!group.members.includes(actorId)) throw err('auth.forbidden', 'only group member can form organization');
  const activeCount = group.members.filter(id => ac.agents[id] && ac.agents[id].lifecycle.state === LIFECYCLE_STATE.ACTIVE).length;
  if (activeCount < MIN_MEMBERS_FOR_ORG) throw err('conflict.prerequisite', 'at least 2 active members required');
  if (group.kind === 'organization' && group.org) return group;

  const spec = input.specialization && ORG_SPECIALIZATIONS.includes(input.specialization)
    ? input.specialization
    : 'trade';
  group.kind = 'organization';
  if (input.name) group.name = shortText(String(input.name), 'org.name', 80);
  if (input.charter) group.charter = shortText(String(input.charter), 'org.charter', CAPS.MAX_TEXT_LEN);
  group.org = {
    id: group.id,
    specialization: spec,
    reputation: 0.5,
    econReputation: 0.5,
    stats: { completedProjects: 0, cancelledProjects: 0, aidGiven: 0 },
    econStats: { completedTrades: 0, breachedTrades: 0, terminatedTrades: 0, totalVolume: 0 },
    partnerHistory: {},
    lastCycleTick: -1,
    treasury: 0,
    reservedBudget: 0,
    resources: 0,
    reservedResources: 0,
    productionStats: {
      producedResources: 0, producedTreasury: 0, producedKnowledge: 0,
      completedProduction: 0, cancelledProduction: 0, windowTick: tick, windowOutputs: 0,
    },
    spentKeys: [],
    ledger: [],
    projects: {},
    governance: {
      leaderId: group.leaderId,
      officers: [],
      votes: {},
      lastElectionTick: tick,
    },
    relations: {},
    createdTick: tick,
  };
  assignTeamRoles(ac, state, group, tick);
  _syncOfficers(group);
  group.lastUpdatedTick = tick;
  return group;
}

function adaptOrgSpecialization(group, tick = 0) {
  if (!group || !group.org) return { changed: false, reason: 'not_organization' };
  _ensureOrgEconomy(group, tick);
  const org = group.org;
  const evolution = org.specializationEvolution;
  if (evolution.lastReviewTick === tick) return { changed: false, reason: 'already_reviewed' };
  if (evolution.lastReviewTick >= 0 && tick - evolution.lastReviewTick < 12) {
    return { changed: false, reason: 'review_cooldown' };
  }
  evolution.lastReviewTick = tick;
  const specByOutput = { resources: 'engineering', treasury: 'trade', knowledge: 'research' };
  const projects = Object.values(org.projects || {})
    .filter(project => project && project.isProduction &&
      (project.status === 'completed' || project.status === 'cancelled' || project.status === 'failed'))
    .sort((a, b) => (b.updatedTick || b.createdTick || 0) - (a.updatedTick || a.createdTick || 0) ||
      String(a.id).localeCompare(String(b.id)))
    .slice(0, 12);
  if (projects.length < 3) return { changed: false, reason: 'insufficient_evidence', samples: projects.length };
  const evidence = {};
  for (const project of projects) {
    const specialization = specByOutput[project.outputKind];
    if (!specialization) continue;
    if (!evidence[specialization]) evidence[specialization] = { samples: 0, successes: 0, efficiency: 0 };
    const item = evidence[specialization];
    item.samples += 1;
    const success = project.status === 'completed' && project.outputIssued === true && Number.isFinite(project.outputProduced) && project.outputProduced > 0;
    if (success) item.successes += 1;
    const expected = Number.isFinite(project.outputAmount) && project.outputAmount > 0 ? project.outputAmount : 1;
    const actual = success && Number.isFinite(project.outputProduced) ? Math.max(0, project.outputProduced) : 0;
    item.efficiency += Math.min(1, actual / expected);
  }
  const score = item => item && item.samples
    ? (item.successes / item.samples) * 0.7 + (item.efficiency / item.samples) * 0.3
    : 0.5;
  const current = org.specialization;
  const currentEvidence = evidence[current];
  const currentScore = currentEvidence && currentEvidence.samples >= 2 ? score(currentEvidence) : 0.5;
  const candidates = Object.entries(evidence)
    .filter(([specialization, item]) => specialization !== current && item.samples >= 3)
    .map(([specialization, item]) => ({ specialization, samples: item.samples, score: score(item) }))
    .sort((a, b) => b.score - a.score || a.specialization.localeCompare(b.specialization));
  const best = candidates[0];
  if (!best || best.score < 0.72 || best.score < currentScore + 0.15) {
    return { changed: false, reason: 'no_supported_advantage', current, currentScore, candidate: best || null };
  }
  org.specialization = best.specialization;
  const change = {
    tick, from: current, to: best.specialization,
    samples: best.samples, score: Math.round(best.score * 1000) / 1000,
    previousScore: Math.round(currentScore * 1000) / 1000,
  };
  boundedPush(evolution.history, change, 12);
  _appendLedger(org, {
    id: deterministicId('led', group.id, 'spec', tick, org.ledger.length),
    tick, kind: 'specialization_adapted', actorId: group.leaderId || 'system',
    amount: best.samples, balanceAfter: org.treasury,
    note: `${current}->${best.specialization}:score=${change.score}:samples=${best.samples}`,
  });
  group.lastUpdatedTick = tick;
  return { changed: true, ...change };
}

function _ensureOrgEconomy(group, tick = 0) {
  if (!group || !group.org) return;
  if (!Number.isFinite(group.org.resources)) group.org.resources = 0;
  if (!Number.isFinite(group.org.reservedResources)) group.org.reservedResources = 0;
  if (!group.org.productionStats) {
    group.org.productionStats = {
      producedResources: 0, producedTreasury: 0, producedKnowledge: 0,
      completedProduction: 0, cancelledProduction: 0, windowTick: tick, windowOutputs: 0,
    };
  }
  if (!group.org.tech || typeof group.org.tech !== 'object') {
    group.org.tech = { unlocked: {}, techProfile: {}, lastResearchTick: -1 };
  }
  if (!group.org.tech.unlocked) group.org.tech.unlocked = {};
  if (!group.org.tech.techProfile) group.org.tech.techProfile = {};
  if (!group.org.specializationEvolution || typeof group.org.specializationEvolution !== 'object') {
    group.org.specializationEvolution = { lastReviewTick: -1, history: [] };
  }
  if (!Array.isArray(group.org.specializationEvolution.history)) group.org.specializationEvolution.history = [];
  if (!group.org.strategy || typeof group.org.strategy !== 'object') {
    group.org.strategy = { activeGoal: null, plan: [], history: [], lastAssessTick: -1, lastDecisionTick: -1 };
  }
  if (!Array.isArray(group.org.strategy.plan)) group.org.strategy.plan = [];
  if (!Array.isArray(group.org.strategy.history)) group.org.strategy.history = [];
  if (!Number.isFinite(group.org.politicalInfluence)) group.org.politicalInfluence = 0.1;
  if (!Array.isArray(group.org.allianceIds)) group.org.allianceIds = [];
  if (!group.org.infrastructure || typeof group.org.infrastructure !== 'object') {
    group.org.infrastructure = {
      assets: {},
      events: [],
      lastMaintenanceTick: -1,
      logisticsUsedThisTick: 0,
      lastLogisticsTick: -1,
    };
  }
  if (!group.org.infrastructure.assets) group.org.infrastructure.assets = {};
  if (!Array.isArray(group.org.infrastructure.events)) group.org.infrastructure.events = [];
  if (!group.org.supplyMetrics || typeof group.org.supplyMetrics !== 'object') {
    group.org.supplyMetrics = {
      suppliers: {},
      totalInbound: 0,
      criticalDependencies: [],
      disruptedSuppliers: {},
      lastEvaluatedTick: -1,
    };
  }
  if (!group.org.supplyMetrics.suppliers) group.org.supplyMetrics.suppliers = {};
  if (!Array.isArray(group.org.supplyMetrics.criticalDependencies)) group.org.supplyMetrics.criticalDependencies = [];
  if (!group.org.supplyMetrics.disruptedSuppliers) group.org.supplyMetrics.disruptedSuppliers = {};
}

function _ensureGeopoliticalEvents(ac) {
  if (!Array.isArray(ac.geopoliticalEvents)) ac.geopoliticalEvents = [];
  return ac.geopoliticalEvents;
}

function emitGeopoliticalEvent(ac, kind, payload = {}, tick = 0) {
  if (!GEOPOLITICAL_EVENT_KINDS.includes(kind)) throw err('schema.invalid', `unknown geopolitical event: ${kind}`);
  const store = _ensureGeopoliticalEvents(ac);
  const ev = {
    ...payload,
    id: deterministicId('geo', kind, tick, store.length, payload.orgId || payload.allianceId || ''),
    kind,
    tick,
  };
  boundedPush(store, ev, MAX_GEOPOLITICAL_EVENTS);
  return ev;
}

function _ensureAllianceStore(ac) {
  if (!ac.orgAlliances || typeof ac.orgAlliances !== 'object') ac.orgAlliances = {};
  return ac.orgAlliances;
}

function recomputeOrgInfluence(ac, group) {
  if (!group || !group.org) return 0;
  _ensureOrgEconomy(group);
  const ps = group.org.productionStats || {};
  const es = group.org.econStats || {};
  const st = group.org.stats || {};
  const techCount = Object.keys((group.org.tech && group.org.tech.unlocked) || {}).length;
  const coopRels = Object.values(group.org.relations || {})
    .filter(r => r && r.status === 'active' && (r.kind === 'cooperation' || r.kind === 'trade' || r.kind === 'mutual_aid')).length;
  const alliances = _ensureAllianceStore(ac);
  const activeAlliances = (group.org.allianceIds || []).filter(id => alliances[id] && alliances[id].status === 'active').length;

  const raw = 0.05
    + (ps.completedProduction || 0) * 0.04
    + Math.min(0.2, (es.totalVolume || 0) * 0.002)
    + (es.completedTrades || 0) * 0.04
    - (es.breachedTrades || 0) * 0.06
    + techCount * 0.05
    + coopRels * 0.03
    + (st.aidGiven || 0) * 0.04
    + activeAlliances * 0.05;

  group.org.politicalInfluence = Math.max(0, Math.min(1, Math.round(raw * 1000) / 1000));
  return group.org.politicalInfluence;
}

function getOrgTechModifiers(group) {
  const mods = {
    resourceOutputBonus: 0,
    treasuryOutputBonus: 0,
    knowledgeOutputBonus: 0,
    inputResourcesDiscount: 0,
    projectCostDiscount: 0,
    researchCostDiscount: 0,
    maxActiveTrades: MAX_ACTIVE_TRADE_PER_ORG,
    unlockedTemplates: [],
  };
  const unlocked = (group && group.org && group.org.tech && group.org.tech.unlocked) || {};
  for (const tid of Object.keys(unlocked).sort()) {
    const def = ORG_TECH_TREE[tid];
    if (!def || !def.effects) continue;
    const fx = def.effects;
    if (fx.resourceOutputBonus) mods.resourceOutputBonus += fx.resourceOutputBonus;
    if (fx.treasuryOutputBonus) mods.treasuryOutputBonus += fx.treasuryOutputBonus;
    if (fx.knowledgeOutputBonus) mods.knowledgeOutputBonus += fx.knowledgeOutputBonus;
    if (fx.inputResourcesDiscount) mods.inputResourcesDiscount += fx.inputResourcesDiscount;
    if (fx.projectCostDiscount) mods.projectCostDiscount += fx.projectCostDiscount;
    if (fx.researchCostDiscount) mods.researchCostDiscount += fx.researchCostDiscount;
    if (fx.maxActiveTradesBonus) mods.maxActiveTrades += fx.maxActiveTradesBonus;
    if (fx.unlocksTemplate && !mods.unlockedTemplates.includes(fx.unlocksTemplate)) {
      mods.unlockedTemplates.push(fx.unlocksTemplate);
    }
  }
  return mods;
}

function availableTreasury(group) {
  if (!group || !group.org) return 0;
  return Math.max(0, Math.round((group.org.treasury - group.org.reservedBudget) * 1000) / 1000);
}

function minimumOperatingReserve(group) {
  if (!group || !group.org) return 0;
  _ensureOrgEconomy(group);
  const assets = Object.values((group.org.infrastructure && group.org.infrastructure.assets) || {});
  const recurringMaintenance = assets
    .filter(asset => asset && asset.status !== 'offline')
    .reduce((total, asset) => total + Math.max(0, Number(asset.maintenanceCost) || 0), 0);
  return Math.min(MAX_ORG_TREASURY, Math.max(4, Math.ceil(recurringMaintenance * 2)));
}

function availableDiscretionaryTreasury(group) {
  return Math.max(0, availableTreasury(group) - minimumOperatingReserve(group));
}

function availableResources(group) {
  if (!group || !group.org) return 0;
  const res = Number.isFinite(group.org.resources) ? group.org.resources : 0;
  const rsv = Number.isFinite(group.org.reservedResources) ? group.org.reservedResources : 0;
  return Math.max(0, Math.round((res - rsv) * 1000) / 1000);
}

function contributeResourcesToOrganization(ac, state, orgIdRaw, agentIdRaw, amountRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const agentId = shortId(agentIdRaw, 'agentId');
  if (!group.members.includes(agentId)) throw err('auth.forbidden', 'only members can contribute');
  const amount = Math.floor(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 500) throw err('schema.invalid', 'invalid resource contribution amount');
  if (group.org.resources + amount > MAX_ORG_RESOURCES) throw err('limit.exceeded', 'organization resource cap reached');

  const rec = ac.agents[agentId];
  if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'agent not active');
  const empire = rec.identity.empireId ? state.empires[rec.identity.empireId] : null;
  if (!empire || (empire.resources || 0) < amount) throw err('limit.exceeded', 'insufficient empire resources');

  empire.resources -= amount;
  group.org.resources += amount;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'rcontrib', agentId, tick, group.org.ledger.length),
    tick,
    kind: 'resource_contribution',
    actorId: agentId,
    amount,
    balanceAfter: group.org.resources,
    note: `from:${empire.id}`,
  });
  return { resources: group.org.resources, availableResources: availableResources(group) };
}

function contributeToOrganization(ac, state, orgIdRaw, agentIdRaw, amountRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const agentId = shortId(agentIdRaw, 'agentId');
  if (!group.members.includes(agentId)) throw err('auth.forbidden', 'only members can contribute');
  const amount = Math.floor(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000) throw err('schema.invalid', 'invalid contribution amount');
  if (group.org.treasury + amount > MAX_ORG_TREASURY) {
    throw err('limit.exceeded', 'organization treasury cap reached');
  }

  const rec = ac.agents[agentId];
  if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) throw err('schema.invalid', 'agent not active');
  const empire = rec.identity.empireId ? state.empires[rec.identity.empireId] : null;
  if (!empire || (empire.treasury || 0) < amount) throw err('limit.exceeded', 'insufficient empire treasury');

  empire.treasury -= amount;
  group.org.treasury += amount;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'contrib', agentId, tick, group.org.ledger.length),
    tick,
    kind: 'contribution',
    actorId: agentId,
    amount,
    balanceAfter: group.org.treasury,
    note: `from:${empire.id}`,
  });
  return { treasury: group.org.treasury, available: availableTreasury(group) };
}

function allocateProjectBudget(ac, orgIdRaw, actorIdRaw, input = {}, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const budget = Math.floor(Number(input.budget));
  if (!Number.isFinite(budget) || budget <= 0) throw err('schema.invalid', 'invalid project budget');
  if (availableDiscretionaryTreasury(group) < budget) throw err('limit.exceeded', 'insufficient discretionary organization treasury');

  const projects = group.org.projects;
  const activeProjects = Object.values(projects).filter(p => p.status === 'active');
  if (activeProjects.length >= MAX_PROJECTS) throw err('limit.exceeded', 'active projects cap reached');

  const id = deterministicId('prj', group.id, actorId, tick, Object.keys(projects).length);
  let taskId = null;
  const assigneeId = input.assigneeId && group.members.includes(input.assigneeId) ? input.assigneeId : group.leaderId;
  if (input.taskKind && ac.agents[group.leaderId] && ac.agents[assigneeId]) {
    try {
      const t = createTask(ac, {
        creatorId: group.leaderId,
        assigneeId,
        kind: input.taskKind,
        title: shortText(String(input.title || `Org Project`), 'task.title', 120),
        priority: 0.6,
      }, tick);
      taskId = t.id;
    } catch (_) { /* task cap must not block project */ }
  }
  const proj = {
    id,
    title: shortText(String(input.title || `Project ${Object.keys(projects).length + 1}`), 'project.title', 80),
    goalType: input.goalType || null,
    decisionId: input.decisionId ? shortId(input.decisionId, 'decisionId') : null,
    assigneeId,
    taskId,
    budget,
    spent: 0,
    status: 'active',
    createdTick: tick,
    updatedTick: tick,
  };
  group.org.reservedBudget += budget;
  projects[id] = proj;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'reserve', id, tick),
    tick,
    kind: 'budget_reserve',
    actorId,
    amount: budget,
    balanceAfter: group.org.treasury,
    note: `project:${id}`,
  });
  return proj;
}

function spendProjectBudget(ac, orgIdRaw, projectIdRaw, actorIdRaw, amountRaw, txKey = null, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projectId = shortId(projectIdRaw, 'projectId');
  const proj = group.org.projects[projectId];
  if (!proj || proj.status !== 'active') throw err('conflict.invalid_state', 'active project required');

  const amount = Math.floor(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0) throw err('schema.invalid', 'invalid spend amount');

  // Double-spend protection via idempotent txKey + remaining budget check
  if (txKey) {
    if (group.org.spentKeys.includes(txKey)) throw err('conflict.duplicate', 'duplicate project spend txKey');
  }
  if ((proj.budget - proj.spent) < amount) throw err('limit.exceeded', 'exceeds remaining project budget');
  if (group.org.treasury < amount || group.org.reservedBudget < amount) {
    throw err('limit.exceeded', 'insufficient reserved treasury');
  }

  if (txKey) boundedPush(group.org.spentKeys, txKey, 32);
  proj.spent += amount;
  proj.updatedTick = tick;
  if (proj.spent >= proj.budget) proj.status = 'completed';
  group.org.reservedBudget -= amount;
  group.org.treasury -= amount;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'spend', projectId, tick, group.org.ledger.length),
    tick,
    kind: 'project_spend',
    actorId,
    amount: -amount,
    balanceAfter: group.org.treasury,
    note: `project:${projectId}`,
  });
  return { project: proj, treasury: group.org.treasury, available: availableTreasury(group) };
}

function proposeOrgDecision(ac, orgIdRaw, proposerIdRaw, input = {}, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  const proposerId = shortId(proposerIdRaw, 'proposerId');
  if (!group.members.includes(proposerId)) throw err('auth.forbidden', 'only member can propose');
  const kind = shortText(String(input.kind || 'elect_leader'), 'vote.kind', 32);
  if (!VOTE_KINDS.includes(kind)) throw err('schema.invalid', `unknown vote kind: ${kind}`);

  const votes = group.org.governance.votes;
  const activeVotes = Object.values(votes).filter(v => v.status === 'open');
  if (activeVotes.length >= MAX_ORG_VOTES) throw err('limit.exceeded', 'open votes limit reached');

  const id = deterministicId('vote', group.id, proposerId, kind, tick, Object.keys(votes).length);
  const vote = {
    id,
    kind,
    proposerId,
    payload: input.payload && typeof input.payload === 'object' ? { ...input.payload } : {},
    ballots: { [proposerId]: 'yes' },
    status: 'open',
    createdTick: tick,
    resolvedTick: null,
  };
  votes[id] = vote;
  return _resolveVoteIfDecided(ac, null, group, vote, tick);
}

function _resolveVoteIfDecided(ac, state, group, vote, tick) {
  if (vote.status !== 'open') return vote;
  const yes = Object.values(vote.ballots).filter(b => b === 'yes').length;
  const no = Object.values(vote.ballots).filter(b => b === 'no').length;
  const majority = Math.floor(group.members.length / 2) + 1;

  if (yes >= majority) {
    vote.status = 'passed';
    vote.resolvedTick = tick;
    if (vote.kind === 'elect_leader' && vote.payload.candidateId && group.members.includes(vote.payload.candidateId)) {
      group.leaderId = vote.payload.candidateId;
      assignTeamRoles(ac, state, group, tick);
      _syncOfficers(group);
      group.org.governance.lastElectionTick = tick;
    } else if (vote.kind === 'resolve_conflict') {
      assignTeamRoles(ac, state, group, tick);
      _syncOfficers(group);
    }
    group.lastUpdatedTick = tick;
  } else if (no >= majority) {
    vote.status = 'rejected';
    vote.resolvedTick = tick;
  }
  return vote;
}

function voteOrgDecision(ac, state, orgIdRaw, voteIdRaw, voterIdRaw, support = true, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  const voterId = shortId(voterIdRaw, 'voterId');
  if (!group.members.includes(voterId)) throw err('auth.forbidden', 'only member can vote');
  const voteId = shortId(voteIdRaw, 'voteId');
  const vote = group.org.governance.votes[voteId];
  if (!vote) throw err('schema.invalid', 'vote not found');
  if (vote.status !== 'open') throw err('conflict.invalid_state', `vote already ${vote.status}`);
  if (vote.ballots[voterId]) throw err('conflict.duplicate', 'member already voted');
  vote.ballots[voterId] = support ? 'yes' : 'no';
  return _resolveVoteIfDecided(ac, state, group, vote, tick);
}

function setOrgRelation(ac, orgIdARaw, orgIdBRaw, actorIdRaw, kindRaw, tick = 0) {
  const orgA = _requireActiveOrg(ac, orgIdARaw);
  const orgB = _requireActiveOrg(ac, orgIdBRaw);
  if (orgA.id === orgB.id) throw err('schema.invalid', 'self relation not allowed');
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(orgA, actorId)) throw err('auth.forbidden', 'governance authority required');
  const kind = shortText(String(kindRaw || 'cooperation'), 'relation.kind', 24);
  if (!RELATION_KINDS.includes(kind)) throw err('schema.invalid', `unknown relation kind: ${kind}`);

  const prevA = orgA.org.relations[orgB.id];
  const prevB = orgB.org.relations[orgA.id];
  const baseTrust = kind === 'conflict' ? 0.15 : (kind === 'competition' ? 0.35 : 0.55);
  const baseTension = kind === 'conflict' ? 0.8 : (kind === 'competition' ? 0.45 : 0.1);
  orgA.org.relations[orgB.id] = {
    otherOrgId: orgB.id, kind, status: 'active',
    trust: prevA && Number.isFinite(prevA.trust) ? prevA.trust : baseTrust,
    tension: prevA && Number.isFinite(prevA.tension) ? prevA.tension : baseTension,
    updatedTick: tick,
  };
  orgB.org.relations[orgA.id] = {
    otherOrgId: orgA.id, kind, status: 'active',
    trust: prevB && Number.isFinite(prevB.trust) ? prevB.trust : baseTrust,
    tension: prevB && Number.isFinite(prevB.tension) ? prevB.tension : baseTension,
    updatedTick: tick,
  };
  orgA.lastUpdatedTick = tick;
  orgB.lastUpdatedTick = tick;
  recomputeOrgInfluence(ac, orgA);
  recomputeOrgInfluence(ac, orgB);
  return orgA.org.relations[orgB.id];
}

function _adjustOrgRelation(ac, orgA, orgB, { trustDelta = 0, tensionDelta = 0, shiftKind = null } = {}, tick = 0) {
  if (!orgA || !orgB || !orgA.org || !orgB.org || orgA.id === orgB.id) return null;
  const ensureRel = (owner, other) => {
    if (!owner.org.relations[other.id]) {
      owner.org.relations[other.id] = { otherOrgId: other.id, kind: 'cooperation', status: 'active', trust: 0.5, tension: 0.1, updatedTick: tick };
    }
    const r = owner.org.relations[other.id];
    r.trust = Math.max(0, Math.min(1, Math.round(((Number.isFinite(r.trust) ? r.trust : 0.5) + trustDelta) * 1000) / 1000));
    r.tension = Math.max(0, Math.min(1, Math.round(((Number.isFinite(r.tension) ? r.tension : 0.1) + tensionDelta) * 1000) / 1000));
    if (shiftKind && RELATION_KINDS.includes(shiftKind)) r.kind = shiftKind;
    r.status = 'active';
    r.updatedTick = tick;
    return r;
  };
  const rA = ensureRel(orgA, orgB);
  ensureRel(orgB, orgA);
  return rA;
}

function createOrgAlliance(ac, orgIdRaw, actorIdRaw, input = {}, tick = 0) {
  const founder = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(founder, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(founder, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureAllianceStore(ac);
  const activeAll = Object.values(store).filter(a => a && a.status === 'active');
  if (activeAll.length >= MAX_ALLIANCES) {
    for (const [id, a] of Object.entries(store)) {
      if (a && a.status === 'dissolved') delete store[id];
    }
    if (Object.values(store).filter(a => a && a.status === 'active').length >= MAX_ALLIANCES) {
      throw err('limit.exceeded', 'active alliances limit reached');
    }
  }
  const minRep = Math.max(0.1, Math.min(0.9, Number(input.minReputation ?? 0.4)));
  if ((founder.org.reputation || 0.5) < minRep) throw err('conflict.prerequisite', 'founder reputation below minimum');

  const sharedGoalKind = STRATEGIC_GOALS.includes(input.sharedGoalKind) ? input.sharedGoalKind : 'economic_growth';
  const id = deterministicId('ally', founder.id, sharedGoalKind, tick, Object.keys(store).length);
  const alliance = {
    id,
    name: shortText(String(input.name || `${founder.name}-Alliance`), 'alliance.name', 80),
    founderOrgId: founder.id,
    memberOrgIds: [founder.id],
    sharedGoalKind,
    minReputation: minRep,
    status: 'active',
    createdTick: tick,
    updatedTick: tick,
  };
  store[id] = alliance;
  founder.org.allianceIds = Array.from(new Set([...(founder.org.allianceIds || []), id])).slice(0, 4);
  recomputeOrgInfluence(ac, founder);
  return alliance;
}

function joinOrgAlliance(ac, allianceIdRaw, orgIdRaw, actorIdRaw, tick = 0) {
  const org = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(org, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(org, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureAllianceStore(ac);
  const alliance = store[shortId(allianceIdRaw, 'allianceId')];
  if (!alliance || alliance.status !== 'active') throw err('schema.invalid', 'active alliance required');
  if (alliance.memberOrgIds.includes(org.id)) return alliance;
  if ((org.reputation || 0.5) < alliance.minReputation) throw err('conflict.prerequisite', 'reputation below alliance minimum');

  for (const mid of alliance.memberOrgIds) {
    const rel = org.org.relations[mid];
    if (rel && rel.status === 'active' && rel.kind === 'conflict') {
      throw err('conflict.invalid_state', 'cannot join alliance with conflicting member');
    }
  }

  alliance.memberOrgIds.push(org.id);
  alliance.updatedTick = tick;
  org.org.allianceIds = Array.from(new Set([...(org.org.allianceIds || []), alliance.id])).slice(0, 4);

  for (const mid of alliance.memberOrgIds) {
    if (mid === org.id) continue;
    const other = ac.groups[mid];
    if (other && other.org) {
      _adjustOrgRelation(ac, org, other, { trustDelta: 0.05, tensionDelta: -0.05, shiftKind: 'cooperation' }, tick);
      recomputeOrgInfluence(ac, other);
    }
  }
  recomputeOrgInfluence(ac, org);
  if (alliance.memberOrgIds.length >= 2) {
    emitGeopoliticalEvent(ac, 'economic_bloc_formed', {
      allianceId: alliance.id, memberOrgIds: alliance.memberOrgIds.slice(), sharedGoalKind: alliance.sharedGoalKind,
    }, tick);
  }
  return alliance;
}

function leaveOrgAlliance(ac, allianceIdRaw, orgIdRaw, actorIdRaw, tick = 0) {
  const org = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(org, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(org, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureAllianceStore(ac);
  const alliance = store[shortId(allianceIdRaw, 'allianceId')];
  if (!alliance || !alliance.memberOrgIds.includes(org.id)) throw err('schema.invalid', 'organization not in alliance');

  alliance.memberOrgIds = alliance.memberOrgIds.filter(id => id !== org.id);
  alliance.updatedTick = tick;
  org.org.allianceIds = (org.org.allianceIds || []).filter(id => id !== alliance.id);
  // Reputation cost for leaving an active alliance
  org.org.reputation = Math.max(0.1, Math.round(((org.org.reputation || 0.5) - 0.06) * 1000) / 1000);
  recomputeOrgInfluence(ac, org);

  if (alliance.status === 'active' && alliance.memberOrgIds.length < 2) {
    alliance.status = 'dissolved';
    emitGeopoliticalEvent(ac, 'alliance_dissolved', { allianceId: alliance.id, lastLeaverId: org.id }, tick);
  }
  return alliance;
}

function terminateOrgRelation(ac, orgIdARaw, orgIdBRaw, actorIdRaw, tick = 0) {
  const orgA = _requireActiveOrg(ac, orgIdARaw);
  const orgB = _requireActiveOrg(ac, orgIdBRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(orgA, actorId)) throw err('auth.forbidden', 'governance authority required');
  if (orgA.org.relations[orgB.id]) {
    orgA.org.relations[orgB.id].status = 'terminated';
    orgA.org.relations[orgB.id].updatedTick = tick;
  }
  if (orgB.org.relations[orgA.id]) {
    orgB.org.relations[orgA.id].status = 'terminated';
    orgB.org.relations[orgA.id].updatedTick = tick;
  }
  return { terminated: true };
}

function executeOrgMutualAid(ac, fromOrgIdRaw, toOrgIdRaw, actorIdRaw, amountRaw, tick = 0) {
  const fromOrg = _requireActiveOrg(ac, fromOrgIdRaw);
  const toOrg = _requireActiveOrg(ac, toOrgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(fromOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const rel = fromOrg.org.relations[toOrg.id];
  if (!rel || rel.status !== 'active' || (rel.kind !== 'mutual_aid' && rel.kind !== 'trade' && rel.kind !== 'cooperation')) {
    throw err('conflict.prerequisite', 'active cooperative/trade/mutual_aid relation required');
  }
  const amount = Math.floor(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0) throw err('schema.invalid', 'invalid transfer amount');
  if (availableTreasury(fromOrg) < amount) throw err('limit.exceeded', 'insufficient available organization treasury');

  fromOrg.org.treasury -= amount;
  toOrg.org.treasury += amount;
  _appendLedger(fromOrg.org, {
    id: deterministicId('led', fromOrg.id, 'aid_out', toOrg.id, tick, fromOrg.org.ledger.length),
    tick, kind: 'mutual_aid_out', actorId, amount: -amount, balanceAfter: fromOrg.org.treasury, note: `to:${toOrg.id}`,
  });
  _appendLedger(toOrg.org, {
    id: deterministicId('led', toOrg.id, 'aid_in', fromOrg.id, tick, toOrg.org.ledger.length),
    tick, kind: 'mutual_aid_in', actorId, amount, balanceAfter: toOrg.org.treasury, note: `from:${fromOrg.id}`,
  });
  _adjustOrgRelation(ac, fromOrg, toOrg, { trustDelta: 0.04, tensionDelta: -0.04 }, tick);
  applyOrganizationFeedback(ac, fromOrg, { kind: 'mutual_aid' }, tick);
  recomputeOrgInfluence(ac, fromOrg);
  recomputeOrgInfluence(ac, toOrg);
  return { fromTreasury: fromOrg.org.treasury, toTreasury: toOrg.org.treasury };
}

function mergeOrganizations(ac, state, orgIdARaw, orgIdBRaw, actorIdRaw, tick = 0) {
  const orgA = _requireActiveOrg(ac, orgIdARaw);
  const orgB = _requireActiveOrg(ac, orgIdBRaw);
  if (orgA.id === orgB.id) throw err('schema.invalid', 'cannot merge same organization');
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(orgA, actorId)) throw err('auth.forbidden', 'governance authority required');

  const transfer = availableTreasury(orgB);
  orgB.org.treasury = Math.max(0, orgB.org.treasury - transfer);
  orgA.org.treasury += transfer;
  if (transfer > 0) {
    _appendLedger(orgA.org, {
      id: deterministicId('led', orgA.id, 'merge', orgB.id, tick),
      tick, kind: 'merge_in', actorId, amount: transfer, balanceAfter: orgA.org.treasury, note: `from:${orgB.id}`,
    });
  }

  for (const mid of [...orgB.members]) {
    if (!orgA.members.includes(mid) && orgA.members.length < CAPS.AGENT_COUNT) {
      orgA.members.push(mid);
    }
    const rec = ac.agents[mid];
    if (rec) {
      rec.groupIds = Array.from(new Set([...(rec.groupIds || []).filter(id => id !== orgB.id), orgA.id])).slice(0, 8);
    }
  }
  orgB.status = 'dissolved';
  orgB.members = [];
  delete ac.groups[orgB.id];

  assignTeamRoles(ac, state, orgA, tick);
  _syncOfficers(orgA);
  orgA.lastUpdatedTick = tick;
  return orgA;
}

function splitOrganization(ac, state, orgIdRaw, newLeaderIdRaw, splitMemberIds, input = {}, tick = 0, createGroupFn, joinGroupFn) {
  const orgA = _requireActiveOrg(ac, orgIdRaw);
  const newLeaderId = shortId(newLeaderIdRaw, 'newLeaderId');
  if (!orgA.members.includes(newLeaderId) || newLeaderId === orgA.leaderId) {
    throw err('schema.invalid', 'newLeaderId must be a non-leader member');
  }
  if (Object.keys(ac.groups).length >= CAPS.GROUPS) throw err('limit.exceeded', 'groups limit');

  const moving = Array.from(new Set([newLeaderId, ...(splitMemberIds || [])]))
    .filter(id => id !== orgA.leaderId && orgA.members.includes(id));
  if (!moving.length) throw err('schema.invalid', 'no members to split');

  const orgB = createGroupFn(ac, {
    leaderId: newLeaderId,
    kind: 'organization',
    name: input.name || `${orgA.name}-branch`,
  }, tick);
  for (const mid of moving) {
    orgA.members = orgA.members.filter(id => id !== mid);
    delete orgA.roles[mid];
    const rec = ac.agents[mid];
    if (rec) rec.groupIds = (rec.groupIds || []).filter(id => id !== orgA.id);
    if (mid !== newLeaderId) joinGroupFn(ac, orgB.id, mid, tick);
  }

  upgradeGroupToOrganization(ac, state, orgB.id, newLeaderId, {
    specialization: input.specialization || orgA.org.specialization,
  }, tick);

  // Proportional share of available treasury (atomic deduction first)
  const share = Math.floor(availableTreasury(orgA) * (moving.length / (orgA.members.length + moving.length)));
  if (share > 0) {
    orgA.org.treasury -= share;
    orgB.org.treasury += share;
    _appendLedger(orgA.org, {
      id: deterministicId('led', orgA.id, 'split_out', orgB.id, tick),
      tick, kind: 'split_out', actorId: newLeaderId, amount: -share, balanceAfter: orgA.org.treasury, note: `to:${orgB.id}`,
    });
    _appendLedger(orgB.org, {
      id: deterministicId('led', orgB.id, 'split_in', orgA.id, tick),
      tick, kind: 'split_in', actorId: newLeaderId, amount: share, balanceAfter: orgB.org.treasury, note: `from:${orgA.id}`,
    });
  }

  assignTeamRoles(ac, state, orgA, tick);
  _syncOfficers(orgA);
  return { orgA, orgB };
}

function completeOrCancelProject(ac, orgIdRaw, projectIdRaw, actorIdRaw, finalStatus = 'completed', tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projectId = shortId(projectIdRaw, 'projectId');
  const proj = group.org.projects[projectId];
  if (!proj || proj.status !== 'active') throw err('conflict.invalid_state', 'active project required');
  const status = finalStatus === 'cancelled' ? 'cancelled' : 'completed';

  const unused = Math.max(0, proj.budget - proj.spent);
  if (unused > 0) {
    group.org.reservedBudget = Math.max(0, group.org.reservedBudget - unused);
    _appendLedger(group.org, {
      id: deterministicId('led', group.id, 'release', projectId, tick, group.org.ledger.length),
      tick,
      kind: 'budget_release',
      actorId,
      amount: unused,
      balanceAfter: group.org.treasury,
      note: `project:${projectId}:${status}`,
    });
  }
  let unusedRes = 0;
  if (proj.isProduction || proj.isResearch || proj.isInvestment) {
    unusedRes = Math.max(0, (proj.inputResources || 0) - (proj.resourcesSpent || 0));
    if (unusedRes > 0) {
      group.org.reservedResources = Math.max(0, group.org.reservedResources - unusedRes);
      _appendLedger(group.org, {
        id: deterministicId('led', group.id, 'prel', projectId, tick, group.org.ledger.length),
        tick,
        kind: proj.isResearch ? 'res_release' : proj.isInvestment ? 'inv_release' : 'prod_release',
        actorId,
        amount: unusedRes,
        balanceAfter: group.org.resources,
        note: `project:${projectId}:${status}`,
      });
    }
    if (proj.isProduction && status === 'cancelled') group.org.productionStats.cancelledProduction += 1;
  }
  proj.status = status;
  proj.updatedTick = tick;
  group.lastUpdatedTick = tick;
  applyOrganizationFeedback(ac, group, { kind: status === 'completed' ? 'project_completed' : 'project_cancelled', project: proj }, tick);
  return { project: proj, released: unused, releasedResources: unusedRes, available: availableTreasury(group), availableResources: availableResources(group) };
}

function applyOrganizationFeedback(ac, group, outcome, tick = 0) {
  if (!group || !group.org) return;
  if (!group.org.stats) group.org.stats = { completedProjects: 0, cancelledProjects: 0, aidGiven: 0 };
  const rep = Number.isFinite(group.org.reputation) ? group.org.reputation : 0.5;
  if (outcome.kind === 'project_completed') {
    group.org.reputation = Math.min(1, Math.round((rep + 0.05) * 1000) / 1000);
    group.org.stats.completedProjects += 1;
    if (group.collectiveGoal && group.collectiveGoal.status === GOAL_STATUS.ACTIVE) {
      group.collectiveGoal.progress = Math.min(group.collectiveGoal.target, group.collectiveGoal.progress + 1);
      group.collectiveGoal.updatedTick = tick;
      if (group.collectiveGoal.progress >= group.collectiveGoal.target) {
        group.collectiveGoal.status = GOAL_STATUS.COMPLETED;
        group.collectiveGoal.completedTick = tick;
      }
    }
  } else if (outcome.kind === 'project_cancelled') {
    group.org.reputation = Math.max(0.1, Math.round((rep - 0.05) * 1000) / 1000);
    group.org.stats.cancelledProjects += 1;
  } else if (outcome.kind === 'mutual_aid') {
    group.org.reputation = Math.min(1, Math.round((rep + 0.03) * 1000) / 1000);
    group.org.stats.aidGiven += 1;
  }

  // Record collective experience into members' semantic/knowledge memory
  for (const mid of group.members.slice(0, 4)) {
    const rec = ac.agents[mid];
    if (!rec || rec.lifecycle.state !== LIFECYCLE_STATE.ACTIVE) continue;
    try {
      upsertSemantic(rec, {
        key: `org.${group.org.specialization}`,
        value: `${outcome.kind};rep=${group.org.reputation}`,
        confidence: group.org.reputation,
        source: 'organization',
      }, tick);
      if (outcome.kind === 'project_completed') {
        addKnowledge(rec, {
          topic: `org:${group.org.specialization}`,
          content: `completed ${outcome.project ? outcome.project.title : 'project'} (rep=${group.org.reputation})`,
          confidence: group.org.reputation,
        }, tick);
      }
    } catch (_) { /* memory cap safe */ }
  }
}

function _ensureDiplomacyStore(ac) {
  if (!ac.orgDiplomacy || typeof ac.orgDiplomacy !== 'object') ac.orgDiplomacy = {};
  return ac.orgDiplomacy;
}

function pruneOrgDiplomacy(ac, tick) {
  const store = _ensureDiplomacyStore(ac);
  for (const [id, p] of Object.entries(store)) {
    if (!p) { delete store[id]; continue; }
    if (p.status === 'pending' && (tick - p.createdTick) > ORG_DIPLOMACY_TTL) {
      p.status = 'expired';
      p.updatedTick = tick;
    }
  }
  const maxStore = CAPS.GROUPS * 4;
  if (Object.keys(store).length <= maxStore) return 0;
  const terminal = Object.values(store)
    .filter(p => p.status !== 'pending')
    .sort((a, b) => (a.updatedTick - b.updatedTick) || a.id.localeCompare(b.id));
  let removed = 0;
  for (const p of terminal) {
    if (Object.keys(store).length <= maxStore) break;
    delete store[p.id];
    removed += 1;
  }
  return removed;
}

function _hasOrgDiplomacyBlock(ac, orgAId, orgBId, tick) {
  const store = _ensureDiplomacyStore(ac);
  for (const p of Object.values(store)) {
    if (!p) continue;
    const same = (p.fromOrgId === orgAId && p.toOrgId === orgBId) || (p.fromOrgId === orgBId && p.toOrgId === orgAId);
    if (!same) continue;
    if (p.status === 'pending') return true;
    if ((p.status === 'rejected' || p.status === 'expired') && (tick - p.updatedTick) < ORG_DIPLOMACY_COOLDOWN) return true;
  }
  return false;
}

function proposeOrgDiplomacy(ac, fromOrgIdRaw, toOrgIdRaw, actorIdRaw, kindRaw, tick = 0) {
  const fromOrg = _requireActiveOrg(ac, fromOrgIdRaw);
  const toOrg = _requireActiveOrg(ac, toOrgIdRaw);
  if (fromOrg.id === toOrg.id) throw err('schema.invalid', 'self diplomacy not allowed');
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(fromOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const kind = shortText(String(kindRaw || 'cooperation'), 'diplomacy.kind', 24);
  if (!RELATION_KINDS.includes(kind)) throw err('schema.invalid', `unknown relation kind: ${kind}`);

  pruneOrgDiplomacy(ac, tick);
  const store = _ensureDiplomacyStore(ac);
  const activeFrom = Object.values(store).filter(p => p.fromOrgId === fromOrg.id && p.status === 'pending');
  if (activeFrom.length >= MAX_ORG_DIPLOMACY_PROPOSALS) throw err('limit.exceeded', 'diplomacy proposals limit reached');
  if (_hasOrgDiplomacyBlock(ac, fromOrg.id, toOrg.id, tick)) throw err('conflict.duplicate', 'diplomacy pending or on cooldown');

  const id = deterministicId('odip', fromOrg.id, toOrg.id, kind, tick);
  const proposal = { id, fromOrgId: fromOrg.id, toOrgId: toOrg.id, kind, status: 'pending', createdTick: tick, updatedTick: tick };
  store[id] = proposal;
  return proposal;
}

function respondOrgDiplomacy(ac, proposalIdRaw, responderOrgIdRaw, actorIdRaw, accept, tick = 0) {
  const proposalId = shortId(proposalIdRaw, 'proposalId');
  const toOrg = _requireActiveOrg(ac, responderOrgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(toOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureDiplomacyStore(ac);
  const prop = store[proposalId];
  if (!prop || prop.toOrgId !== toOrg.id) throw err('schema.invalid', 'diplomacy proposal not found');
  if (prop.status !== 'pending') throw err('conflict.invalid_state', `proposal already ${prop.status}`);

  if (!accept) {
    prop.status = 'rejected';
    prop.updatedTick = tick;
    return { proposal: prop, relation: null };
  }
  const fromOrg = _requireActiveOrg(ac, prop.fromOrgId);
  prop.status = 'accepted';
  prop.updatedTick = tick;
  const rel = setOrgRelation(ac, fromOrg.id, toOrg.id, fromOrg.leaderId, prop.kind, tick);
  return { proposal: prop, relation: rel };
}

function _chooseDiplomacyKind(orgA, orgB) {
  const sa = orgA.org.specialization;
  const sb = orgB.org.specialization;
  if (sa === 'mutual_aid' || sb === 'mutual_aid') return 'mutual_aid';
  if ((sa === 'trade' && sb === 'research') || (sa === 'research' && sb === 'trade')) return 'trade';
  if (sa === sb) return 'cooperation';
  return 'trade';
}

function _ensureTradeStore(ac) {
  if (!ac.orgTradeAgreements || typeof ac.orgTradeAgreements !== 'object') ac.orgTradeAgreements = {};
  return ac.orgTradeAgreements;
}

function _updateEconReputation(group, otherOrgId, kind, volume = 0, onTime = false) {
  if (!group || !group.org) return;
  if (!group.org.econStats) group.org.econStats = { completedTrades: 0, breachedTrades: 0, terminatedTrades: 0, totalVolume: 0 };
  if (!group.org.partnerHistory) group.org.partnerHistory = {};
  let rep = Number.isFinite(group.org.econReputation) ? group.org.econReputation : 0.5;
  if (kind === 'completed') {
    const repeats = group.org.partnerHistory[otherOrgId] || 0;
    const repeatBonus = repeats > 0 ? 0.03 : 0;
    const timelinessBonus = onTime ? 0.02 : 0;
    rep = Math.min(1, rep + 0.06 + repeatBonus + timelinessBonus);
    group.org.econStats.completedTrades += 1;
    group.org.econStats.totalVolume += volume;
    group.org.partnerHistory[otherOrgId] = Math.min(100, repeats + 1);
    const partnerKeys = Object.keys(group.org.partnerHistory);
    if (partnerKeys.length > CAPS.GROUPS * 2) {
      partnerKeys.sort((a, b) => (group.org.partnerHistory[a] - group.org.partnerHistory[b]) || a.localeCompare(b));
      delete group.org.partnerHistory[partnerKeys[0]];
    }
  } else if (kind === 'breached') {
    rep = Math.max(0.1, rep - 0.1);
    group.org.econStats.breachedTrades += 1;
  } else if (kind === 'terminated') {
    rep = Math.max(0.1, rep - 0.04);
    group.org.econStats.terminatedTrades += 1;
  }
  group.org.econReputation = Math.round(rep * 1000) / 1000;
}

function _releaseTradeReserves(ac, agreement, tick, note) {
  const fromOrg = ac.groups[agreement.fromOrgId];
  const toOrg = ac.groups[agreement.toOrgId];
  if (fromOrg && fromOrg.org) _ensureOrgEconomy(fromOrg, tick);
  if (toOrg && toOrg.org) _ensureOrgEconomy(toOrg, tick);
  if (fromOrg && fromOrg.org && agreement.obligations.fromReserved > 0) {
    const rel = Math.min(fromOrg.org.reservedBudget, agreement.obligations.fromReserved);
    fromOrg.org.reservedBudget -= rel;
    agreement.obligations.fromReserved = 0;
    if (rel > 0) {
      _appendLedger(fromOrg.org, {
        id: deterministicId('led', fromOrg.id, 'trel', agreement.id, tick, fromOrg.org.ledger.length),
        tick, kind: 'budget_release', actorId: fromOrg.leaderId || 'system', amount: rel,
        balanceAfter: fromOrg.org.treasury, note: `trade:${agreement.id}:${note}`,
      });
    }
  }
  if (toOrg && toOrg.org && agreement.obligations.toReserved > 0) {
    const rel = Math.min(toOrg.org.reservedBudget, agreement.obligations.toReserved);
    toOrg.org.reservedBudget -= rel;
    agreement.obligations.toReserved = 0;
    if (rel > 0) {
      _appendLedger(toOrg.org, {
        id: deterministicId('led', toOrg.id, 'trel', agreement.id, tick, toOrg.org.ledger.length),
        tick, kind: 'budget_release', actorId: toOrg.leaderId || 'system', amount: rel,
        balanceAfter: toOrg.org.treasury, note: `trade:${agreement.id}:${note}`,
      });
    }
  }
  if (fromOrg && fromOrg.org && (agreement.obligations.fromResReserved || 0) > 0) {
    const rel = Math.min(fromOrg.org.reservedResources, agreement.obligations.fromResReserved);
    fromOrg.org.reservedResources -= rel;
    agreement.obligations.fromResReserved = 0;
    if (rel > 0) {
      _appendLedger(fromOrg.org, {
        id: deterministicId('led', fromOrg.id, 'trrel', agreement.id, tick, fromOrg.org.ledger.length),
        tick, kind: 'resource_release', actorId: fromOrg.leaderId || 'system', amount: rel,
        balanceAfter: fromOrg.org.resources, note: `trade:${agreement.id}:${note}`,
      });
    }
  }
  if (toOrg && toOrg.org && (agreement.obligations.toResReserved || 0) > 0) {
    const rel = Math.min(toOrg.org.reservedResources, agreement.obligations.toResReserved);
    toOrg.org.reservedResources -= rel;
    agreement.obligations.toResReserved = 0;
    if (rel > 0) {
      _appendLedger(toOrg.org, {
        id: deterministicId('led', toOrg.id, 'trrel', agreement.id, tick, toOrg.org.ledger.length),
        tick, kind: 'resource_release', actorId: toOrg.leaderId || 'system', amount: rel,
        balanceAfter: toOrg.org.resources, note: `trade:${agreement.id}:${note}`,
      });
    }
  }
}

function maintainOrgTrades(ac, state, tick = 0) {
  const store = _ensureTradeStore(ac);
  for (const ag of Object.values(store)) {
    if (!ag) continue;
    const fromAlive = ac.groups[ag.fromOrgId] && ac.groups[ag.fromOrgId].status === 'active';
    const toAlive = ac.groups[ag.toOrgId] && ac.groups[ag.toOrgId].status === 'active';
    if ((ag.status === 'proposed' || ag.status === 'active') && (!fromAlive || !toAlive)) {
      ag.status = 'terminated';
      ag.updatedTick = tick;
      _releaseTradeReserves(ac, ag, tick, 'org_inactive');
      continue;
    }
    if (ag.status === 'proposed' && (tick - ag.createdTick) > TRADE_PROPOSAL_TTL) {
      ag.status = 'expired';
      ag.updatedTick = tick;
      boundedPush(ag.history, { tick, actorOrgId: ag.fromOrgId, kind: 'expired', amount: 0, note: 'ttl' }, 8);
    } else if (ag.status === 'active' && ag.obligations && tick > ag.obligations.dueTick) {
      const fromDefaulted = ag.obligations.fromRemaining > 0;
      const toDefaulted = ag.obligations.toRemaining > 0;
      if (fromDefaulted || toDefaulted) {
        ag.status = 'breached';
        ag.updatedTick = tick;
        _releaseTradeReserves(ac, ag, tick, 'breached');
        if (fromDefaulted && ac.groups[ag.fromOrgId]) _updateEconReputation(ac.groups[ag.fromOrgId], ag.toOrgId, 'breached');
        if (toDefaulted && ac.groups[ag.toOrgId]) _updateEconReputation(ac.groups[ag.toOrgId], ag.fromOrgId, 'breached');
        const fOrg = ac.groups[ag.fromOrgId];
        const tOrg = ac.groups[ag.toOrgId];
        const shifted = _adjustOrgRelation(ac, fOrg, tOrg, { trustDelta: -0.15, tensionDelta: 0.2, shiftKind: 'competition' }, tick);
        if (shifted && shifted.tension >= 0.65) {
          _adjustOrgRelation(ac, fOrg, tOrg, { shiftKind: 'conflict' }, tick);
          emitGeopoliticalEvent(ac, 'diplomatic_crisis', { orgAId: ag.fromOrgId, orgBId: ag.toOrgId, reason: 'trade_breach' }, tick);
        } else {
          emitGeopoliticalEvent(ac, 'trade_relation_shifted', { orgAId: ag.fromOrgId, orgBId: ag.toOrgId, kind: 'competition', reason: 'trade_breach' }, tick);
        }
        recomputeOrgInfluence(ac, fOrg);
        recomputeOrgInfluence(ac, tOrg);
        boundedPush(ag.history, { tick, actorOrgId: fromDefaulted ? ag.fromOrgId : ag.toOrgId, kind: 'breached', amount: 0, note: 'overdue' }, 8);
      }
    }
  }
  const maxStore = CAPS.GROUPS * 4;
  if (Object.keys(store).length > maxStore) {
    const terminal = Object.values(store)
      .filter(a => a.status !== 'proposed' && a.status !== 'active')
      .sort((a, b) => (a.updatedTick - b.updatedTick) || a.id.localeCompare(b.id));
    for (const a of terminal) {
      if (Object.keys(store).length <= maxStore) break;
      delete store[a.id];
    }
  }
}

function _hasTradeBlock(ac, orgAId, orgBId, tick) {
  const store = _ensureTradeStore(ac);
  for (const a of Object.values(store)) {
    if (!a) continue;
    const same = (a.fromOrgId === orgAId && a.toOrgId === orgBId) || (a.fromOrgId === orgBId && a.toOrgId === orgAId);
    if (!same) continue;
    if (a.status === 'proposed' || a.status === 'active') return true;
    if ((a.status === 'breached' || a.status === 'terminated' || a.status === 'expired') && (tick - a.updatedTick) < TRADE_COOLDOWN) {
      return true;
    }
  }
  return false;
}

function _orgEmpireResources(ac, state, org) {
  if (!state || !state.empires || !org || !org.leaderId) return 0;
  const rec = ac.agents && ac.agents[org.leaderId];
  const emp = rec && rec.identity && rec.identity.empireId ? state.empires[rec.identity.empireId] : null;
  return emp ? (emp.resources || 0) : 0;
}

function proposeOrgTrade(ac, state, fromOrgIdRaw, toOrgIdRaw, actorIdRaw, termsInput = {}, tick = 0) {
  const fromOrg = _requireActiveOrg(ac, fromOrgIdRaw);
  const toOrg = _requireActiveOrg(ac, toOrgIdRaw);
  if (fromOrg.id === toOrg.id) throw err('schema.invalid', 'self trade not allowed');
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(fromOrg, actorId)) throw err('auth.forbidden', 'governance authority required');

  maintainOrgTrades(ac, state, tick);
  const store = _ensureTradeStore(ac);
  const mods = getOrgTechModifiers(fromOrg);
  const activeFrom = Object.values(store).filter(a => (a.fromOrgId === fromOrg.id || a.toOrgId === fromOrg.id) && (a.status === 'proposed' || a.status === 'active'));
  if (activeFrom.length >= mods.maxActiveTrades) throw err('limit.exceeded', 'active trade agreements limit reached');
  if (_hasTradeBlock(ac, fromOrg.id, toOrg.id, tick)) throw err('conflict.duplicate', 'trade agreement exists or on cooldown');

  const offerKind = TRADE_ASSET_TYPES.includes(termsInput.offerKind) ? termsInput.offerKind : 'treasury';
  const requestKind = TRADE_ASSET_TYPES.includes(termsInput.requestKind) ? termsInput.requestKind : 'knowledge_service';
  const offerAmount = offerKind === 'knowledge_service' ? 1 : Math.max(1, Math.min(500, Math.floor(Number(termsInput.offerAmount || 10))));
  const requestAmount = requestKind === 'knowledge_service' ? 1 : Math.max(1, Math.min(500, Math.floor(Number(termsInput.requestAmount || 10))));
  const installments = Math.max(1, Math.min(3, Math.floor(Number(termsInput.installments || 1))));

  if (offerKind === 'treasury' && availableDiscretionaryTreasury(fromOrg) < offerAmount) {
    throw err('limit.exceeded', 'insufficient available treasury for trade offer');
  }
  if (offerKind === 'resources' && availableResources(fromOrg) < offerAmount) {
    throw err('limit.exceeded', 'insufficient available organization resources for trade offer');
  }

  const id = deterministicId('otrd', fromOrg.id, toOrg.id, offerKind, requestKind, tick);
  const agreement = {
    id,
    fromOrgId: fromOrg.id,
    toOrgId: toOrg.id,
    status: 'proposed',
    terms: { offerKind, offerAmount, requestKind, requestAmount, installments },
    obligations: {
      fromRemaining: offerAmount,
      toRemaining: requestAmount,
      fromReserved: 0,
      toReserved: 0,
      fromResReserved: 0,
      toResReserved: 0,
      dueTick: tick + TRADE_OBLIGATION_TTL,
    },
    history: [{ tick, actorOrgId: fromOrg.id, kind: 'proposed', amount: offerAmount, note: `${offerKind}->${requestKind}` }],
    createdTick: tick,
    updatedTick: tick,
  };
  store[id] = agreement;
  return agreement;
}

function respondOrgTrade(ac, state, agreementIdRaw, responderOrgIdRaw, actorIdRaw, accept, tick = 0) {
  const id = shortId(agreementIdRaw, 'agreementId');
  const toOrg = _requireActiveOrg(ac, responderOrgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(toOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureTradeStore(ac);
  const ag = store[id];
  if (!ag || ag.toOrgId !== toOrg.id) throw err('schema.invalid', 'trade agreement not found');
  if (ag.status !== 'proposed') throw err('conflict.invalid_state', `trade agreement already ${ag.status}`);

  const fromOrg = _requireActiveOrg(ac, ag.fromOrgId);
  if (!accept) {
    ag.status = 'terminated';
    ag.updatedTick = tick;
    boundedPush(ag.history, { tick, actorOrgId: toOrg.id, kind: 'rejected', amount: 0, note: 'declined' }, 8);
    return ag;
  }

  _ensureOrgEconomy(fromOrg, tick);
  _ensureOrgEconomy(toOrg, tick);

  if (ag.terms.offerKind === 'treasury' && availableDiscretionaryTreasury(fromOrg) < ag.terms.offerAmount) {
    throw err('limit.exceeded', 'proposer insufficient available treasury');
  }
  if (ag.terms.requestKind === 'treasury' && availableDiscretionaryTreasury(toOrg) < ag.terms.requestAmount) {
    throw err('limit.exceeded', 'responder insufficient available treasury');
  }
  if (ag.terms.offerKind === 'resources' && availableResources(fromOrg) < ag.terms.offerAmount) {
    throw err('limit.exceeded', 'proposer insufficient available resources');
  }
  if (ag.terms.requestKind === 'resources' && availableResources(toOrg) < ag.terms.requestAmount) {
    throw err('limit.exceeded', 'responder insufficient available resources');
  }

  if (ag.terms.offerKind === 'treasury') {
    fromOrg.org.reservedBudget += ag.terms.offerAmount;
    ag.obligations.fromReserved = ag.terms.offerAmount;
    _appendLedger(fromOrg.org, {
      id: deterministicId('led', fromOrg.id, 'tres', ag.id, tick, fromOrg.org.ledger.length),
      tick, kind: 'budget_reserve', actorId: fromOrg.leaderId || actorId, amount: ag.terms.offerAmount,
      balanceAfter: fromOrg.org.treasury, note: `trade:${ag.id}`,
    });
  } else if (ag.terms.offerKind === 'resources') {
    fromOrg.org.reservedResources += ag.terms.offerAmount;
    ag.obligations.fromResReserved = ag.terms.offerAmount;
    _appendLedger(fromOrg.org, {
      id: deterministicId('led', fromOrg.id, 'rres', ag.id, tick, fromOrg.org.ledger.length),
      tick, kind: 'resource_reserve', actorId: fromOrg.leaderId || actorId, amount: ag.terms.offerAmount,
      balanceAfter: fromOrg.org.resources, note: `trade:${ag.id}`,
    });
  }
  if (ag.terms.requestKind === 'treasury') {
    toOrg.org.reservedBudget += ag.terms.requestAmount;
    ag.obligations.toReserved = ag.terms.requestAmount;
    _appendLedger(toOrg.org, {
      id: deterministicId('led', toOrg.id, 'tres', ag.id, tick, toOrg.org.ledger.length),
      tick, kind: 'budget_reserve', actorId, amount: ag.terms.requestAmount,
      balanceAfter: toOrg.org.treasury, note: `trade:${ag.id}`,
    });
  } else if (ag.terms.requestKind === 'resources') {
    toOrg.org.reservedResources += ag.terms.requestAmount;
    ag.obligations.toResReserved = ag.terms.requestAmount;
    _appendLedger(toOrg.org, {
      id: deterministicId('led', toOrg.id, 'rres', ag.id, tick, toOrg.org.ledger.length),
      tick, kind: 'resource_reserve', actorId, amount: ag.terms.requestAmount,
      balanceAfter: toOrg.org.resources, note: `trade:${ag.id}`,
    });
  }

  ag.status = 'active';
  ag.obligations.dueTick = tick + TRADE_OBLIGATION_TTL;
  ag.updatedTick = tick;
  boundedPush(ag.history, { tick, actorOrgId: toOrg.id, kind: 'accepted', amount: ag.terms.offerAmount, note: 'reserved' }, 8);
  return ag;
}

function executeTradeInstallment(ac, state, agreementIdRaw, actorOrgIdRaw, actorIdRaw, tick = 0) {
  const id = shortId(agreementIdRaw, 'agreementId');
  const actorOrg = _requireActiveOrg(ac, actorOrgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(actorOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureTradeStore(ac);
  const ag = store[id];
  if (!ag || ag.status !== 'active') throw err('conflict.invalid_state', 'active trade agreement required');

  const isFrom = ag.fromOrgId === actorOrg.id;
  const isTo = ag.toOrgId === actorOrg.id;
  if (!isFrom && !isTo) throw err('auth.forbidden', 'organization not party to agreement');

  const counterOrg = _requireActiveOrg(ac, isFrom ? ag.toOrgId : ag.fromOrgId);
  const kind = isFrom ? ag.terms.offerKind : ag.terms.requestKind;
  const total = isFrom ? ag.terms.offerAmount : ag.terms.requestAmount;
  const rem = isFrom ? ag.obligations.fromRemaining : ag.obligations.toRemaining;
  if (rem <= 0) throw err('conflict.invalid_state', 'party obligation already fulfilled');

  const txKey = `trd_${ag.id}_${actorOrg.id}_${tick}`;
  if (actorOrg.org.spentKeys.includes(txKey)) throw err('conflict.duplicate', 'duplicate trade installment txKey');
  let step = Math.min(rem, Math.max(1, Math.ceil(total / ag.terms.installments)));

  if (kind === 'treasury') {
    if (actorOrg.org.treasury < step || actorOrg.org.reservedBudget < step) {
      throw err('limit.exceeded', 'insufficient reserved treasury');
    }
    actorOrg.org.reservedBudget -= step;
    actorOrg.org.treasury -= step;
    counterOrg.org.treasury += step;
    if (isFrom) ag.obligations.fromReserved = Math.max(0, ag.obligations.fromReserved - step);
    else ag.obligations.toReserved = Math.max(0, ag.obligations.toReserved - step);
    _appendLedger(actorOrg.org, {
      id: deterministicId('led', actorOrg.id, 'trd_out', ag.id, tick, actorOrg.org.ledger.length),
      tick, kind: 'trade_out', actorId, amount: -step, balanceAfter: actorOrg.org.treasury, note: `to:${counterOrg.id}`,
    });
    _appendLedger(counterOrg.org, {
      id: deterministicId('led', counterOrg.id, 'trd_in', ag.id, tick, counterOrg.org.ledger.length),
      tick, kind: 'trade_in', actorId, amount: step, balanceAfter: counterOrg.org.treasury, note: `from:${actorOrg.id}`,
    });
  } else if (kind === 'resources') {
    _ensureOrgEconomy(actorOrg, tick);
    _ensureOrgEconomy(counterOrg, tick);
    const logCap = evaluateLogisticsCapacity(actorOrg, tick);
    if (logCap.remaining <= 0) {
      _emitInfraEvent(actorOrg, 'logistics_bottleneck', {
        agreementId: ag.id,
        capacity: logCap.capacity,
        used: logCap.used,
        reason: 'logistics_capacity_exhausted',
      }, tick);
      throw err('limit.exceeded', 'insufficient logistics capacity');
    }
    if (step > logCap.remaining) {
      step = logCap.remaining;
    }
    if (actorOrg.org.resources < step || actorOrg.org.reservedResources < step) {
      throw err('limit.exceeded', 'insufficient reserved organization resources');
    }
    actorOrg.org.reservedResources -= step;
    actorOrg.org.resources -= step;
    counterOrg.org.resources = Math.min(MAX_ORG_RESOURCES, counterOrg.org.resources + step);
    actorOrg.org.infrastructure.logisticsUsedThisTick += step;
    counterOrg.org.supplyMetrics.suppliers[actorOrg.id] = (counterOrg.org.supplyMetrics.suppliers[actorOrg.id] || 0) + step;
    counterOrg.org.supplyMetrics.totalInbound = (counterOrg.org.supplyMetrics.totalInbound || 0) + step;
    if (isFrom) ag.obligations.fromResReserved = Math.max(0, (ag.obligations.fromResReserved || 0) - step);
    else ag.obligations.toResReserved = Math.max(0, (ag.obligations.toResReserved || 0) - step);
    _appendLedger(actorOrg.org, {
      id: deterministicId('led', actorOrg.id, 'trd_rout', ag.id, tick, actorOrg.org.ledger.length),
      tick, kind: 'trade_res_out', actorId, amount: -step, balanceAfter: actorOrg.org.resources, note: `to:${counterOrg.id}`,
    });
    _appendLedger(counterOrg.org, {
      id: deterministicId('led', counterOrg.id, 'trd_rin', ag.id, tick, counterOrg.org.ledger.length),
      tick, kind: 'trade_res_in', actorId, amount: step, balanceAfter: counterOrg.org.resources, note: `from:${actorOrg.id}`,
    });
  } else if (kind === 'knowledge_service') {
    _ensureOrgEconomy(actorOrg, tick);
    _ensureOrgEconomy(counterOrg, tick);
    const dstRec = ac.agents[counterOrg.leaderId];
    if (dstRec) {
      addKnowledge(dstRec, {
        topic: `trade:${actorOrg.org.specialization}`,
        content: `service from ${actorOrg.name} (${ag.id.slice(-6)})`,
        confidence: actorOrg.org.econReputation || 0.5,
      }, tick);
    }
    // Controlled tech diffusion via knowledge_service (max 1 eligible tech per service)
    const srcUnlocked = Object.keys(actorOrg.org.tech.unlocked || {}).sort();
    for (const tid of srcUnlocked) {
      const def = ORG_TECH_TREE[tid];
      if (!def || counterOrg.org.tech.unlocked[tid]) continue;
      if (def.requires.every(req => !!counterOrg.org.tech.unlocked[req])) {
        _unlockOrgTech(ac, state, counterOrg, tid, 'trade', tick);
        break;
      }
    }
  }

  boundedPush(actorOrg.org.spentKeys, txKey, 32);
  if (isFrom) ag.obligations.fromRemaining -= step;
  else ag.obligations.toRemaining -= step;
  ag.updatedTick = tick;
  boundedPush(ag.history, { tick, actorOrgId: actorOrg.id, kind: 'fulfilled', amount: step, note: kind }, 8);

  if (ag.obligations.fromRemaining === 0 && ag.obligations.toRemaining === 0) {
    _releaseTradeReserves(ac, ag, tick, 'completed');
    ag.status = 'completed';
    const fromOrg = ac.groups[ag.fromOrgId];
    const toOrg = ac.groups[ag.toOrgId];
    const vol = ag.terms.offerAmount + ag.terms.requestAmount;
    const onTime = tick <= ag.obligations.dueTick;
    _updateEconReputation(fromOrg, ag.toOrgId, 'completed', vol, onTime);
    _updateEconReputation(toOrg, ag.fromOrgId, 'completed', vol, onTime);
    const prevRel = fromOrg && fromOrg.org && fromOrg.org.relations[ag.toOrgId];
    const relRes = _adjustOrgRelation(ac, fromOrg, toOrg, {
      trustDelta: 0.05,
      tensionDelta: -0.05,
      shiftKind: (!prevRel || prevRel.kind === 'competition') ? 'trade' : null,
    }, tick);
    if (prevRel && prevRel.kind === 'competition' && relRes && relRes.kind === 'trade') {
      emitGeopoliticalEvent(ac, 'trade_relation_shifted', { orgAId: ag.fromOrgId, orgBId: ag.toOrgId, kind: 'trade', reason: 'trade_completed' }, tick);
    }
    recomputeOrgInfluence(ac, fromOrg);
    recomputeOrgInfluence(ac, toOrg);
  }
  return ag;
}

function terminateOrgTrade(ac, agreementIdRaw, actorOrgIdRaw, actorIdRaw, tick = 0) {
  const id = shortId(agreementIdRaw, 'agreementId');
  const actorOrg = _requireActiveOrg(ac, actorOrgIdRaw);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(actorOrg, actorId)) throw err('auth.forbidden', 'governance authority required');
  const store = _ensureTradeStore(ac);
  const ag = store[id];
  if (!ag || (ag.fromOrgId !== actorOrg.id && ag.toOrgId !== actorOrg.id)) throw err('schema.invalid', 'trade agreement not found');
  if (ag.status !== 'active' && ag.status !== 'proposed') throw err('conflict.invalid_state', `cannot terminate ${ag.status}`);
  ag.status = 'terminated';
  ag.updatedTick = tick;
  _releaseTradeReserves(ac, ag, tick, 'terminated');
  _updateEconReputation(actorOrg, actorOrg.id === ag.fromOrgId ? ag.toOrgId : ag.fromOrgId, 'terminated');
  boundedPush(ag.history, { tick, actorOrgId: actorOrg.id, kind: 'terminated', amount: 0, note: 'cancelled' }, 8);
  return ag;
}

function selectAutonomousProductionChain(group, needs = {}) {
  if (!group || !group.org) return null;
  _ensureOrgEconomy(group);
  const tech = group.org.tech.unlocked || {};
  const infra = getInfraModifiers(group);
  const mods = getOrgTechModifiers(group);
  const energyDiscount = infra.hasOperationalInfra('energy_infrastructure') ? 1 : 0;
  const candidates = Object.values(PRODUCTION_CHAINS).filter(chain => {
    if (chain.requiredTech && !tech[chain.requiredTech]) return false;
    if (chain.requiredInfra && !infra.hasOperationalInfra(chain.requiredInfra)) return false;
    const budget = Math.max(1, chain.inputBudget + Math.max(1, chain.operatingCost - energyDiscount) - mods.projectCostDiscount);
    const resources = chain.inputResources > 0 ? Math.max(1, chain.inputResources - mods.inputResourcesDiscount) : 0;
    return availableDiscretionaryTreasury(group) >= budget && availableResources(group) >= resources;
  }).map(chain => {
    let score = 0;
    if (needs.resourceShortage && chain.outputKind === 'resources') score += 5;
    if (needs.fundingShortage && chain.outputKind === 'treasury') score += 5;
    if (needs.knowledgeNeed && chain.outputKind === 'knowledge') score += 5;
    if (group.org.specialization === 'engineering' && chain.stage === 'intermediate_materials') score += 2;
    if (group.org.specialization === 'trade' && chain.outputKind === 'treasury') score += 2;
    if (group.org.specialization === 'research' && chain.outputKind === 'knowledge') score += 2;
    return { chainId: chain.id, score, level: chain.requiredTech ? 1 : 0 };
  }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.level - b.level || a.chainId.localeCompare(b.chainId));
  return candidates.length ? candidates[0].chainId : null;
}

function startProductionProject(ac, state, orgIdRaw, actorIdRaw, input = {}, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');

  const ps = group.org.productionStats;
  if ((tick - (ps.windowTick || 0)) >= PRODUCTION_WINDOW_TICKS) {
    ps.windowTick = tick;
    ps.windowOutputs = 0;
  }
  if (ps.windowOutputs >= MAX_PRODUCTION_PER_WINDOW) {
    throw err('limit.exceeded', 'production window limit reached');
  }

  const projects = group.org.projects;
  const activeAll = Object.values(projects).filter(p => p.status === 'active');
  if (activeAll.length >= MAX_PROJECTS) throw err('limit.exceeded', 'active projects cap reached');
  const activeProd = activeAll.filter(p => p.isProduction);
  if (activeProd.length >= MAX_ACTIVE_PRODUCTION_PER_ORG) throw err('limit.exceeded', 'active production projects cap reached');

  const mods = getOrgTechModifiers(group);
  const infraMods = getInfraModifiers(group);
  let tpl = SPEC_PRODUCTION_TEMPLATES[group.org.specialization] || SPEC_PRODUCTION_TEMPLATES.engineering;
  let chainDef = null;
  if (input.chainId && PRODUCTION_CHAINS[input.chainId]) {
    chainDef = PRODUCTION_CHAINS[input.chainId];
    if (chainDef.requiredTech && !group.org.tech.unlocked[chainDef.requiredTech]) {
      throw err('conflict.prerequisite', `technology ${chainDef.requiredTech} required for chain ${chainDef.id}`);
    }
    if (chainDef.requiredInfra && !infraMods.hasOperationalInfra(chainDef.requiredInfra)) {
      throw err('conflict.invalid_state', `operational ${chainDef.requiredInfra} required for chain ${chainDef.id}`);
    }
    const energyDiscount = infraMods.hasOperationalInfra('energy_infrastructure') ? 1 : 0;
    const opCost = Math.max(1, chainDef.operatingCost - energyDiscount);
    tpl = {
      title: chainDef.title,
      budget: chainDef.inputBudget + opCost,
      inputResources: chainDef.inputResources,
      stages: chainDef.stages,
      outputKind: chainDef.outputKind,
      outputAmount: chainDef.outputAmount,
    };
  } else if (input.templateId && ADVANCED_PRODUCTION_TEMPLATES[input.templateId]) {
    if (!mods.unlockedTemplates.includes(input.templateId)) {
      throw err('conflict.prerequisite', `technology required for template ${input.templateId}`);
    }
    tpl = ADVANCED_PRODUCTION_TEMPLATES[input.templateId];
  } else if (!input.outputKind && mods.unlockedTemplates.length) {
    const matchingAdv = mods.unlockedTemplates
      .map(id => ADVANCED_PRODUCTION_TEMPLATES[id])
      .find(t => t && t.outputKind === tpl.outputKind);
    if (matchingAdv && availableDiscretionaryTreasury(group) >= matchingAdv.budget && availableResources(group) >= matchingAdv.inputResources) {
      tpl = matchingAdv;
    }
  }

  const rawBudget = Math.max(1, Math.min(100, Math.floor(Number(input.budget ?? tpl.budget))));
  const budget = Math.max(1, rawBudget - mods.projectCostDiscount);
  const rawInputRes = Math.max(0, Math.min(100, Math.floor(Number(input.inputResources ?? tpl.inputResources))));
  const inputResources = rawInputRes > 0 ? Math.max(1, rawInputRes - mods.inputResourcesDiscount) : 0;
  const stagesTotal = Math.max(1, Math.min(4, Math.floor(Number(input.stages ?? tpl.stages))));
  const outputKind = ['resources', 'treasury', 'knowledge'].includes(input.outputKind) ? input.outputKind : tpl.outputKind;
  const baseOut = Math.max(1, Math.min(50, Math.floor(Number(input.outputAmount ?? tpl.outputAmount))));
  const bonusOut = outputKind === 'resources' ? mods.resourceOutputBonus
    : (outputKind === 'treasury' ? mods.treasuryOutputBonus : mods.knowledgeOutputBonus);
  const infraMult = outputKind === 'knowledge' ? infraMods.researchMultiplier : infraMods.productionMultiplier;
  const outputAmount = Math.max(1, Math.round((baseOut + bonusOut) * infraMult));

  if (availableDiscretionaryTreasury(group) < budget) throw err('limit.exceeded', 'insufficient discretionary organization treasury');
  if (availableResources(group) < inputResources) throw err('limit.exceeded', 'insufficient available organization resources');

  const id = deterministicId('prod', group.id, actorId, tick, Object.keys(projects).length);
  const proj = {
    id,
    title: shortText(String(input.title || tpl.title), 'project.title', 80),
    isProduction: true,
    chainId: chainDef ? chainDef.id : null,
    requiredInfra: chainDef ? chainDef.requiredInfra : null,
    specialization: group.org.specialization,
    decisionId: input.decisionId ? shortId(input.decisionId, 'decisionId') : null,
    jointProjectId: input.jointProjectId ? shortId(input.jointProjectId, 'jointProjectId') : null,
    assigneeId: input.assigneeId && group.members.includes(input.assigneeId) ? input.assigneeId : group.leaderId,
    taskId: null,
    budget,
    spent: 0,
    inputResources,
    resourcesSpent: 0,
    stagesTotal,
    stagesDone: 0,
    outputKind,
    outputAmount,
    outputProduced: 0,
    outputIssued: false,
    status: 'active',
    createdTick: tick,
    updatedTick: tick,
  };
  group.org.reservedBudget += budget;
  group.org.reservedResources += inputResources;
  projects[id] = proj;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'pres', id, tick, group.org.ledger.length),
    tick, kind: 'prod_reserve', actorId, amount: budget, balanceAfter: group.org.treasury,
    note: `prod:${id}:res=${inputResources}`,
  });
  return proj;
}

function stepProductionProject(ac, state, orgIdRaw, projectIdRaw, actorIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projectId = shortId(projectIdRaw, 'projectId');
  const proj = group.org.projects[projectId];
  if (!proj || !proj.isProduction || proj.status !== 'active') throw err('conflict.invalid_state', 'active production project required');

  if (proj.requiredInfra) {
    const infraMods = getInfraModifiers(group);
    if (!infraMods.hasOperationalInfra(proj.requiredInfra)) {
      _emitInfraEvent(group, 'production_halted', {
        projectId: proj.id,
        requiredInfra: proj.requiredInfra,
        reason: 'required_infrastructure_offline',
      }, tick);
      throw err('conflict.invalid_state', `required infrastructure ${proj.requiredInfra} is offline`);
    }
  }

  const txKey = `pstep_${proj.id}_${tick}`;
  if (group.org.spentKeys.includes(txKey)) throw err('conflict.duplicate', 'duplicate production step txKey');

  const remBudget = Math.max(0, proj.budget - proj.spent);
  const remRes = Math.max(0, proj.inputResources - proj.resourcesSpent);
  const stagesLeft = Math.max(1, proj.stagesTotal - proj.stagesDone);
  const stepBudget = Math.min(remBudget, Math.ceil(remBudget / stagesLeft));
  const stepRes = Math.min(remRes, Math.ceil(remRes / stagesLeft));

  if (group.org.treasury < stepBudget || group.org.reservedBudget < stepBudget) {
    throw err('limit.exceeded', 'insufficient reserved treasury for production step');
  }
  if (group.org.resources < stepRes || group.org.reservedResources < stepRes) {
    throw err('limit.exceeded', 'insufficient reserved resources for production step');
  }

  boundedPush(group.org.spentKeys, txKey, 32);
  if (stepBudget > 0) {
    group.org.reservedBudget -= stepBudget;
    group.org.treasury -= stepBudget;
    if (state && state.world && state.world.economy) {
      state.world.economy.credits = (state.world.economy.credits || 0) + stepBudget;
    }
  }
  if (stepRes > 0) {
    group.org.reservedResources -= stepRes;
    group.org.resources -= stepRes;
    if (state && state.world && state.world.economy) {
      state.world.economy.resources = (state.world.economy.resources || 0) + stepRes;
    }
  }
  proj.spent += stepBudget;
  proj.resourcesSpent += stepRes;
  proj.stagesDone += 1;
  proj.updatedTick = tick;
  group.lastUpdatedTick = tick;

  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'pstep', proj.id, tick, group.org.ledger.length),
    tick, kind: 'prod_step', actorId, amount: -stepBudget, balanceAfter: group.org.treasury,
    note: `prod:${proj.id}:s${proj.stagesDone}/${proj.stagesTotal}:res=-${stepRes}`,
  });

  let produced = 0;
  if (proj.stagesDone >= proj.stagesTotal && !proj.outputIssued) {
    proj.outputIssued = true;
    proj.status = 'completed';
    const ps = group.org.productionStats;
    if ((tick - (ps.windowTick || 0)) >= PRODUCTION_WINDOW_TICKS) {
      ps.windowTick = tick;
      ps.windowOutputs = 0;
    }
    if (proj.outputKind === 'resources') {
      const worldPool = state && state.world && state.world.economy ? Math.max(0, state.world.economy.resources || 0) : proj.outputAmount;
      const room = Math.max(0, MAX_ORG_RESOURCES - group.org.resources);
      produced = Math.min(proj.outputAmount, worldPool, room);
      if (state && state.world && state.world.economy) state.world.economy.resources -= produced;
      group.org.resources += produced;
      ps.producedResources += produced;
      _appendLedger(group.org, {
        id: deterministicId('led', group.id, 'pout', proj.id, tick, group.org.ledger.length),
        tick, kind: 'prod_output', actorId, amount: produced, balanceAfter: group.org.resources,
        note: `prod:${proj.id}:resources`,
      });
    } else if (proj.outputKind === 'treasury') {
      const worldPool = state && state.world && state.world.economy ? Math.max(0, state.world.economy.credits || 0) : proj.outputAmount;
      const room = Math.max(0, MAX_ORG_TREASURY - group.org.treasury);
      produced = Math.min(proj.outputAmount, worldPool, room);
      if (state && state.world && state.world.economy) state.world.economy.credits -= produced;
      group.org.treasury += produced;
      ps.producedTreasury += produced;
      _appendLedger(group.org, {
        id: deterministicId('led', group.id, 'pout', proj.id, tick, group.org.ledger.length),
        tick, kind: 'prod_output', actorId, amount: produced, balanceAfter: group.org.treasury,
        note: `prod:${proj.id}:treasury`,
      });
    } else if (proj.outputKind === 'knowledge') {
      produced = proj.outputAmount;
      ps.producedKnowledge += produced;
      for (const mid of group.members.slice(0, 4)) {
        const rec = ac.agents[mid];
        if (rec && rec.lifecycle.state === LIFECYCLE_STATE.ACTIVE) {
          try {
            addKnowledge(rec, {
              topic: `prod:${group.org.specialization}`,
              content: `completed ${proj.title} (t=${tick})`,
              confidence: group.org.reputation || 0.6,
            }, tick);
          } catch (_) {}
        }
      }
      _appendLedger(group.org, {
        id: deterministicId('led', group.id, 'pout', proj.id, tick, group.org.ledger.length),
        tick, kind: 'prod_output', actorId, amount: produced, balanceAfter: group.org.treasury,
        note: `prod:${proj.id}:knowledge`,
      });
    }
    proj.outputProduced = produced;
    if (produced > 0) {
      ps.windowOutputs += 1;
      ps.completedProduction += 1;
      applyOrganizationFeedback(ac, group, { kind: 'project_completed', project: proj }, tick);
    } else {
      proj.status = 'failed';
      ps.cancelledProduction += 1;
      _appendLedger(group.org, {
        id: deterministicId('led', group.id, 'pfail', proj.id, tick, group.org.ledger.length),
        tick, kind: 'prod_failed', actorId, amount: 0, balanceAfter: group.org.treasury,
        note: `prod:${proj.id}:no_output_available`,
      });
      applyOrganizationFeedback(ac, group, { kind: 'project_cancelled', project: proj }, tick);
    }
  }
  return { project: proj, produced, treasury: group.org.treasury, resources: group.org.resources };
}

function _unlockOrgTech(ac, state, group, techId, source = 'research', tick = 0) {
  _ensureOrgEconomy(group, tick);
  const def = ORG_TECH_TREE[techId];
  if (!def) throw err('schema.invalid', `unknown technology: ${techId}`);
  if (group.org.tech.unlocked[techId]) return false;

  group.org.tech.unlocked[techId] = {
    id: techId,
    level: def.level,
    category: def.category,
    source,
    unlockedTick: tick,
  };
  group.org.tech.techProfile[def.category] = (group.org.tech.techProfile[def.category] || 0) + 1;
  group.org.tech.lastResearchTick = tick;

  const rep = Number.isFinite(group.org.reputation) ? group.org.reputation : 0.5;
  group.org.reputation = Math.min(1, Math.round((rep + 0.05) * 1000) / 1000);
  if (group.org.specialization === 'research') {
    const econRep = Number.isFinite(group.org.econReputation) ? group.org.econReputation : 0.5;
    group.org.econReputation = Math.min(1, Math.round((econRep + 0.03) * 1000) / 1000);
  }

  // Gradual specialization evolution when techProfile strongly shifts to another domain
  const catToSpec = { production: 'engineering', engineering: 'engineering', logistics: 'trade', research: 'research', governance: 'governance' };
  const topCat = Object.entries(group.org.tech.techProfile)
    .filter(([c]) => catToSpec[c])
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))[0];
  if (topCat && topCat[1] >= 2) {
    const targetSpec = catToSpec[topCat[0]];
    if (targetSpec && targetSpec !== group.org.specialization && (group.org.tech.techProfile[group.org.specialization] || 0) < topCat[1]) {
      group.org.specialization = targetSpec;
    }
  }

  if (state && state.world) {
    state.world.techLevel = Math.max(state.world.techLevel || 0, def.level);
    if (state.eventsSummary) state.eventsSummary.discoveries += 1;
  }

  for (const mid of group.members.slice(0, 4)) {
    const rec = ac.agents[mid];
    if (rec && rec.lifecycle.state === LIFECYCLE_STATE.ACTIVE) {
      try {
        addKnowledge(rec, {
          topic: `tech:${techId}`,
          content: `${def.name} (${def.category}, L${def.level}) via ${source}`,
          confidence: group.org.reputation,
        }, tick);
      } catch (_) {}
    }
  }

  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'tech', techId, tick, group.org.ledger.length),
    tick, kind: 'tech_unlocked', actorId: group.leaderId || 'system', amount: def.level,
    balanceAfter: group.org.treasury, note: `${techId}:${source}`,
  });
  return true;
}

function availableTechsForOrg(group) {
  _ensureOrgEconomy(group);
  const unlocked = group.org.tech.unlocked || {};
  const spec = group.org.specialization;
  return Object.values(ORG_TECH_TREE)
    .filter(def => !unlocked[def.id] && def.requires.every(req => !!unlocked[req]))
    .sort((a, b) => {
      const aPref = a.preferredSpecs.includes(spec) ? 1 : 0;
      const bPref = b.preferredSpecs.includes(spec) ? 1 : 0;
      return (bPref - aPref) || (a.level - b.level) || (a.costBudget - b.costBudget) || a.id.localeCompare(b.id);
    });
}

function startResearchProject(ac, state, orgIdRaw, actorIdRaw, input = {}, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');

  const projects = group.org.projects;
  const activeAll = Object.values(projects).filter(p => p.status === 'active');
  if (activeAll.length >= MAX_PROJECTS) throw err('limit.exceeded', 'active projects cap reached');
  if (activeAll.filter(p => p.isResearch).length >= MAX_ACTIVE_RESEARCH_PER_ORG) {
    throw err('limit.exceeded', 'active research projects cap reached');
  }

  const candidates = availableTechsForOrg(group);
  const def = input.techId ? candidates.find(c => c.id === input.techId) : candidates[0];
  if (!def) throw err('conflict.prerequisite', 'no eligible technology to research');

  const mods = getOrgTechModifiers(group);
  const budget = Math.max(4, def.costBudget - mods.researchCostDiscount);
  const inputResources = Math.max(0, def.costResources);
  if (availableDiscretionaryTreasury(group) < budget) throw err('limit.exceeded', 'insufficient discretionary organization treasury');
  if (availableResources(group) < inputResources) throw err('limit.exceeded', 'insufficient available organization resources');

  const assigneeId = group.members
    .filter(id => ac.agents[id] && ac.agents[id].lifecycle.state === LIFECYCLE_STATE.ACTIVE)
    .sort((a, b) => (openTasksFor(ac, a).length - openTasksFor(ac, b).length) || a.localeCompare(b))[0] || group.leaderId;

  const id = deterministicId('rsch', group.id, def.id, tick, Object.keys(projects).length);
  const proj = {
    id,
    title: shortText(`Research: ${def.name}`, 'project.title', 80),
    isResearch: true,
    techId: def.id,
    decisionId: input.decisionId ? shortId(input.decisionId, 'decisionId') : null,
    assigneeId,
    taskId: null,
    budget,
    spent: 0,
    inputResources,
    resourcesSpent: 0,
    stagesTotal: def.stages,
    stagesDone: 0,
    outputIssued: false,
    status: 'active',
    createdTick: tick,
    updatedTick: tick,
  };
  group.org.reservedBudget += budget;
  group.org.reservedResources += inputResources;
  projects[id] = proj;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'rres', id, tick, group.org.ledger.length),
    tick, kind: 'res_reserve', actorId, amount: budget, balanceAfter: group.org.treasury,
    note: `tech:${def.id}:res=${inputResources}`,
  });
  return proj;
}

function stepResearchProject(ac, state, orgIdRaw, projectIdRaw, actorIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projectId = shortId(projectIdRaw, 'projectId');
  const proj = group.org.projects[projectId];
  if (!proj || !proj.isResearch || proj.status !== 'active') throw err('conflict.invalid_state', 'active research project required');

  const txKey = `rstep_${proj.id}_${tick}`;
  if (group.org.spentKeys.includes(txKey)) throw err('conflict.duplicate', 'duplicate research step txKey');

  const remBudget = Math.max(0, proj.budget - proj.spent);
  const remRes = Math.max(0, proj.inputResources - proj.resourcesSpent);
  const stagesLeft = Math.max(1, proj.stagesTotal - proj.stagesDone);
  const stepBudget = Math.min(remBudget, Math.ceil(remBudget / stagesLeft));
  const stepRes = Math.min(remRes, Math.ceil(remRes / stagesLeft));

  if (group.org.treasury < stepBudget || group.org.reservedBudget < stepBudget) {
    throw err('limit.exceeded', 'insufficient reserved treasury for research step');
  }
  if (group.org.resources < stepRes || group.org.reservedResources < stepRes) {
    throw err('limit.exceeded', 'insufficient reserved resources for research step');
  }

  boundedPush(group.org.spentKeys, txKey, 32);
  if (stepBudget > 0) {
    group.org.reservedBudget -= stepBudget;
    group.org.treasury -= stepBudget;
    if (state && state.world && state.world.economy) {
      state.world.economy.credits = (state.world.economy.credits || 0) + stepBudget;
    }
  }
  if (stepRes > 0) {
    group.org.reservedResources -= stepRes;
    group.org.resources -= stepRes;
    if (state && state.world && state.world.economy) {
      state.world.economy.resources = (state.world.economy.resources || 0) + stepRes;
    }
  }
  proj.spent += stepBudget;
  proj.resourcesSpent += stepRes;
  proj.stagesDone += 1;
  proj.updatedTick = tick;
  group.lastUpdatedTick = tick;

  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'rstep', proj.id, tick, group.org.ledger.length),
    tick, kind: 'res_step', actorId, amount: -stepBudget, balanceAfter: group.org.treasury,
    note: `tech:${proj.techId}:s${proj.stagesDone}/${proj.stagesTotal}`,
  });

  let unlocked = false;
  if (proj.stagesDone >= proj.stagesTotal && !proj.outputIssued) {
    proj.outputIssued = true;
    proj.status = 'completed';
    unlocked = _unlockOrgTech(ac, state, group, proj.techId, 'research', tick);
  }
  return { project: proj, unlocked, techId: proj.techId };
}

function shareTechBetweenOrgs(ac, state, fromOrgIdRaw, toOrgIdRaw, actorIdRaw, techIdRaw, tick = 0, decisionIdRaw = null) {
  const fromOrg = _requireActiveOrg(ac, fromOrgIdRaw);
  const toOrg = _requireActiveOrg(ac, toOrgIdRaw);
  if (fromOrg.id === toOrg.id) throw err('schema.invalid', 'cannot share tech with self');
  _ensureOrgEconomy(fromOrg, tick);
  _ensureOrgEconomy(toOrg, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(fromOrg, actorId)) throw err('auth.forbidden', 'governance authority required');

  const rel = fromOrg.org.relations[toOrg.id];
  if (!rel || rel.status !== 'active' || rel.kind === 'competition') {
    throw err('conflict.prerequisite', 'active cooperative or trade relation required');
  }
  const techId = shortId(techIdRaw, 'techId');
  const def = ORG_TECH_TREE[techId];
  if (!def) throw err('schema.invalid', `unknown technology: ${techId}`);
  if (!fromOrg.org.tech.unlocked[techId]) throw err('conflict.prerequisite', 'source organization lacks technology');
  if (toOrg.org.tech.unlocked[techId]) {
    const prior = toOrg.org.tech.unlocked[techId];
    const decisionId = decisionIdRaw ? shortId(decisionIdRaw, 'decisionId') : null;
    if (decisionId && prior.decisionId === decisionId) return { shared: true, duplicate: true, techId, toOrgId: toOrg.id };
    throw err('conflict.duplicate', 'target organization already has technology');
  }
  if (!def.requires.every(req => !!toOrg.org.tech.unlocked[req])) {
    throw err('conflict.prerequisite', 'target organization missing prerequisites');
  }

  _unlockOrgTech(ac, state, toOrg, techId, 'shared', tick);
  if (decisionIdRaw) toOrg.org.tech.unlocked[techId].decisionId = shortId(decisionIdRaw, 'decisionId');
  fromOrg.org.econReputation = Math.min(1, Math.round(((fromOrg.org.econReputation || 0.5) + 0.02) * 1000) / 1000);
  return { shared: true, techId, toOrgId: toOrg.id };
}

function evaluateOrgEconomicNeeds(ac, state, group, tick = 0) {
  _ensureOrgEconomy(group, tick);
  const availT = availableTreasury(group);
  const availR = availableResources(group);
  const tpl = SPEC_PRODUCTION_TEMPLATES[group.org.specialization] || SPEC_PRODUCTION_TEMPLATES.engineering;
  const activeProd = Object.values(group.org.projects || {}).filter(p => p.status === 'active' && p.isProduction).length;
  const ps = group.org.productionStats;
  const windowRemaining = (tick - (ps.windowTick || 0)) >= PRODUCTION_WINDOW_TICKS
    ? MAX_PRODUCTION_PER_WINDOW
    : Math.max(0, MAX_PRODUCTION_PER_WINDOW - (ps.windowOutputs || 0));

  const resourceShortage = availR < tpl.inputResources;
  const resourceSurplus = availR >= 20;
  const fundingShortage = availT < tpl.budget;
  const knowledgeNeed = (ps.producedKnowledge || 0) < 2 && (group.org.specialization === 'research' || group.org.specialization === 'governance');
  const canProduce = !resourceShortage && !fundingShortage && activeProd < MAX_ACTIVE_PRODUCTION_PER_ORG && windowRemaining > 0;

  let preferredAction = 'balanced';
  if (resourceSurplus && (fundingShortage || group.org.specialization === 'trade' || tpl.outputKind === 'resources')) {
    preferredAction = 'sell_surplus';
  } else if (canProduce && (group.org.specialization === 'engineering' || group.org.specialization === 'research' || !resourceSurplus)) {
    preferredAction = 'produce';
  } else if (resourceShortage && availT >= 8) {
    preferredAction = 'buy_resources';
  } else if (fundingShortage && (group.org.specialization === 'research' || group.org.specialization === 'engineering')) {
    preferredAction = 'seek_funding';
  }

  return { resourceShortage, resourceSurplus, fundingShortage, knowledgeNeed, canProduce, preferredAction };
}

function assessOrgSituation(ac, state, group, tick = 0) {
  _ensureOrgEconomy(group, tick);
  const availT = availableTreasury(group);
  const availR = availableResources(group);
  const needs = evaluateOrgEconomicNeeds(ac, state, group, tick);
  const mods = getOrgTechModifiers(group);
  const projects = Object.values(group.org.projects || {});
  const activeProjects = projects.filter(p => p.status === 'active');
  const eligibleTechs = availableTechsForOrg(group);
  const affordableTechs = eligibleTechs.filter(t => {
    const cost = Math.max(4, t.costBudget - mods.researchCostDiscount);
    return availT >= cost && availR >= t.costResources;
  });
  const tradeStore = _ensureTradeStore(ac);
  const activeTrades = Object.values(tradeStore).filter(a => a && (a.fromOrgId === group.id || a.toOrgId === group.id) && (a.status === 'proposed' || a.status === 'active')).length;
  const activeRelations = Object.values(group.org.relations || {}).filter(r => r && r.status === 'active').length;
  const otherActiveOrgs = Object.values(ac.groups || {}).filter(g => g && g.id !== group.id && g.status === 'active' && g.kind === 'organization' && g.org);
  const tradePartners = otherActiveOrgs.filter(g => !_hasTradeBlock(ac, group.id, g.id, tick)).length;
  const unrelatedOrgs = otherActiveOrgs.filter(g => !(group.org.relations[g.id] && group.org.relations[g.id].status === 'active')).length;

  return {
    tick,
    specialization: group.org.specialization,
    treasury: group.org.treasury,
    availableTreasury: availT,
    resources: group.org.resources,
    availableResources: availR,
    needs,
    mods,
    activeProjectsCount: activeProjects.length,
    completedProjectsCount: (group.org.stats && group.org.stats.completedProjects) || 0,
    completedProductionCount: (group.org.productionStats && group.org.productionStats.completedProduction) || 0,
    unlockedTechCount: Object.keys(group.org.tech.unlocked || {}).length,
    eligibleTechs,
    affordableTechs,
    activeTrades,
    completedTradesCount: (group.org.econStats && group.org.econStats.completedTrades) || 0,
    econReputation: group.org.econReputation || 0.5,
    reputation: group.org.reputation || 0.5,
    activeRelations,
    tradePartners,
    unrelatedOrgs,
  };
}

function _recordStrategicMemory(ac, group, entry, tick) {
  const strat = group.org.strategy;
  boundedPush(strat.history, entry, MAX_STRATEGIC_HISTORY);
  for (const mid of group.members.slice(0, 2)) {
    const rec = ac.agents[mid];
    if (rec && rec.lifecycle.state === LIFECYCLE_STATE.ACTIVE) {
      try {
        upsertSemantic(rec, {
          key: `org.strategy.${group.id}`,
          value: `${entry.goalKind}:${entry.outcome} (${entry.reason})`,
          confidence: group.org.reputation || 0.5,
          source: 'org_strategy',
        }, tick);
      } catch (_) {}
    }
  }
}

function _strategicGoalValue(sit, kind) {
  switch (kind) {
    case 'economic_growth': return sit.treasury;
    case 'technological_advancement': return sit.unlockedTechCount;
    case 'production_independence': return sit.completedProductionCount;
    case 'trade_expansion': return sit.completedTradesCount;
    case 'diplomatic_cooperation': return sit.activeRelations;
    default: return 0;
  }
}

function _isStrategicGoalFeasible(sit, kind) {
  switch (kind) {
    case 'technological_advancement':
      return sit.eligibleTechs.length > 0 && (sit.affordableTechs.length > 0 || (sit.availableTreasury >= 4 && sit.tradePartners > 0));
    case 'production_independence':
      return sit.needs.canProduce || (sit.availableTreasury >= 8 && sit.tradePartners > 0);
    case 'trade_expansion':
      return sit.tradePartners > 0 && (sit.availableTreasury >= 8 || sit.availableResources >= 8 || ((sit.specialization === 'research' || sit.specialization === 'engineering') && sit.unlockedTechCount > 0));
    case 'diplomatic_cooperation':
      return sit.unrelatedOrgs > 0;
    case 'economic_growth':
      return sit.needs.canProduce || sit.availableTreasury >= 10 ||
        (sit.tradePartners > 0 && (sit.availableResources >= 8 || ((sit.specialization === 'research' || sit.specialization === 'engineering') && sit.unlockedTechCount > 0)));
    default:
      return false;
  }
}

function planOrgStrategy(ac, state, group, tick = 0) {
  const sit = assessOrgSituation(ac, state, group, tick);
  const strat = group.org.strategy;
  strat.lastAssessTick = tick;
  const cem = ac && ac.civilizationEmergence ? ac.civilizationEmergence : null;
  const sysMetrics = cem && cem.metrics ? cem.metrics : null;
  const activeShocks = cem && cem.shocks
    ? Object.values(cem.shocks).filter(s => s && s.status === 'active')
    : [];
  const hasSupplyShock = activeShocks.some(s => s.type === 'critical_supply_cessation' || s.type === 'logistics_bottleneck_crisis');
  const hasTechGapShock = activeShocks.some(s => s.type === 'tech_dependency_gap');
  const hasDipShock = activeShocks.some(s => s.type === 'diplomatic_block_collapse');

  const scored = [];
  for (const kind of STRATEGIC_GOALS) {
    if (!_isStrategicGoalFeasible(sit, kind)) continue;
    let priority = 0.3;
    if (kind === 'technological_advancement') {
      priority += (sit.specialization === 'research' ? 0.45 : 0.15) + (sit.affordableTechs.length > 0 ? 0.2 : 0);
      if (hasTechGapShock || (sysMetrics && sysMetrics.technologyDiffusion > 0.2 && sit.unlockedTechCount === 0)) {
        priority += 0.35;
      }
    } else if (kind === 'production_independence') {
      priority += (sit.specialization === 'engineering' ? 0.45 : 0.15) + (sit.needs.canProduce ? 0.2 : 0);
      if (hasSupplyShock || (sysMetrics && (sysMetrics.supplierDependencyRisk >= 0.4 || sysMetrics.industrialConcentration >= 0.55))) {
        priority += 0.22;
      }
    } else if (kind === 'trade_expansion') {
      priority += (sit.specialization === 'trade' ? 0.4 : 0.15) + (sit.needs.resourceSurplus ? 0.25 : 0);
      if (sysMetrics && sysMetrics.supplierDependencyRisk >= 0.4 && sit.tradePartners > 0) {
        priority += 0.2;
      }
    } else if (kind === 'economic_growth') {
      priority += (sit.needs.fundingShortage ? 0.35 : 0.15) + (sit.specialization === 'trade' || sit.specialization === 'engineering' ? 0.15 : 0);
    } else if (kind === 'diplomatic_cooperation') {
      priority += (sit.specialization === 'governance' || sit.specialization === 'mutual_aid' ? 0.4 : 0.1) + (sit.activeRelations === 0 ? 0.2 : 0);
      if (hasDipShock || (sysMetrics && sysMetrics.diplomaticFragmentation >= 0.4)) {
        priority += 0.25;
      }
    }
    scored.push({ kind, priority: Math.round(priority * 1000) / 1000 });
  }
  scored.sort((a, b) => (b.priority - a.priority) || a.kind.localeCompare(b.kind));

  if (!scored.length) {
    strat.activeGoal = null;
    strat.plan = [];
    return null;
  }

  const chosen = scored[0];
  const startValue = _strategicGoalValue(sit, chosen.kind);
  const targetDelta = chosen.kind === 'economic_growth' ? 8 : 1;
  const goal = {
    id: deterministicId('sgoal', group.id, chosen.kind, tick),
    kind: chosen.kind,
    priority: chosen.priority,
    status: 'active',
    startValue,
    targetValue: startValue + targetDelta,
    deadlineTick: tick + STRATEGIC_HORIZON_TICKS,
    createdTick: tick,
    updatedTick: tick,
  };

  const plan = [];
  if (chosen.kind === 'technological_advancement') {
    const tech = sit.affordableTechs[0] || sit.eligibleTechs[0];
    if (tech) {
      if (sit.affordableTechs.length === 0 && sit.needs.resourceShortage) {
        plan.push({ stepType: 'trade_buy_resources', status: 'pending', reason: `acquire resources for ${tech.id}` });
      }
      plan.push({ stepType: 'research_tech', techId: tech.id, status: 'pending', reason: `unlock ${tech.id}` });
    }
  } else if (chosen.kind === 'production_independence') {
    if (sit.needs.resourceShortage) {
      plan.push({ stepType: 'trade_buy_resources', status: 'pending', reason: 'cover production input shortage' });
    }
    plan.push({ stepType: 'run_production', status: 'pending', reason: 'complete production project' });
  } else if (chosen.kind === 'trade_expansion' || chosen.kind === 'economic_growth') {
    if (sit.needs.resourceSurplus) {
      plan.push({ stepType: 'trade_sell_surplus', status: 'pending', reason: 'monetize resource surplus' });
    } else if (sit.needs.canProduce) {
      plan.push({ stepType: 'run_production', status: 'pending', reason: 'generate economic output' });
    } else {
      plan.push({ stepType: 'propose_trade', status: 'pending', reason: 'expand trade network' });
    }
  } else if (chosen.kind === 'diplomatic_cooperation') {
    plan.push({ stepType: 'propose_diplomacy', status: 'pending', reason: 'establish active relation' });
  }

  strat.activeGoal = goal;
  strat.plan = plan.slice(0, MAX_STRATEGIC_PLAN_STEPS);
  return strat;
}

function stepOrgStrategy(ac, state, group, tick = 0) {
  const strat = group.org.strategy;
  const sit = assessOrgSituation(ac, state, group, tick);
  strat.lastAssessTick = tick;

  if (strat.activeGoal && strat.activeGoal.status === 'active') {
    const g = strat.activeGoal;
    const currentVal = _strategicGoalValue(sit, g.kind);
    if (currentVal >= g.targetValue) {
      g.status = 'completed';
      g.updatedTick = tick;
      _recordStrategicMemory(ac, group, {
        tick, goalKind: g.kind, outcome: 'completed', reason: 'target_reached', scoreDelta: currentVal - g.startValue,
      }, tick);
      strat.activeGoal = null;
      strat.plan = [];
    } else if (tick > g.deadlineTick) {
      g.status = 'expired';
      g.updatedTick = tick;
      _recordStrategicMemory(ac, group, {
        tick, goalKind: g.kind, outcome: 'expired', reason: 'horizon_exceeded', scoreDelta: currentVal - g.startValue,
      }, tick);
      strat.activeGoal = null;
      strat.plan = [];
    } else if (!_isStrategicGoalFeasible(sit, g.kind)) {
      g.status = 'abandoned';
      g.updatedTick = tick;
      _recordStrategicMemory(ac, group, {
        tick, goalKind: g.kind, outcome: 'abandoned', reason: 'conditions_changed_unfeasible', scoreDelta: currentVal - g.startValue,
      }, tick);
      strat.activeGoal = null;
      strat.plan = [];
    }
  }

  if (!strat.activeGoal) {
    planOrgStrategy(ac, state, group, tick);
  }
  return strat;
}

function evaluateDiplomaticStance(ac, state, orgA, orgB, tick = 0) {
  _ensureOrgEconomy(orgA, tick);
  _ensureOrgEconomy(orgB, tick);
  const rel = orgA.org.relations[orgB.id];
  const reliability = ((orgB.org.econReputation || 0.5) * 0.5 + (orgB.org.reputation || 0.5) * 0.5);
  const historyCount = (orgA.org.partnerHistory && orgA.org.partnerHistory[orgB.id]) || 0;
  const historyBonus = Math.min(0.2, historyCount * 0.05);
  const specDiff = orgA.org.specialization !== orgB.org.specialization;
  const econBenefit = (specDiff ? 0.15 : 0.05) + (availableTreasury(orgB) >= 10 || availableResources(orgB) >= 8 ? 0.1 : 0);

  const gA = orgA.org.strategy && orgA.org.strategy.activeGoal ? orgA.org.strategy.activeGoal.kind : null;
  const gB = orgB.org.strategy && orgB.org.strategy.activeGoal ? orgB.org.strategy.activeGoal.kind : null;
  const strategyCompat = (gA && gB && (
    (gA === 'trade_expansion' && gB === 'production_independence') ||
    (gA === 'diplomatic_cooperation') ||
    (gA === 'technological_advancement' && gB === 'technological_advancement')
  )) ? 0.15 : 0;

  const sameSpecScarcity = (!specDiff && availableResources(orgA) < 10 && availableResources(orgB) < 10) ? 0.2 : 0;
  const tensionPenalty = (rel && Number.isFinite(rel.tension) ? rel.tension * 0.35 : 0) + sameSpecScarcity;
  const score = Math.max(0, Math.min(1, Math.round((reliability * 0.45 + econBenefit + historyBonus + strategyCompat - tensionPenalty) * 1000) / 1000));
  const conflictOfInterest = sameSpecScarcity > 0 || (rel && (rel.kind === 'conflict' || (rel.tension || 0) >= 0.65));
  return { score, reliability, econBenefit, strategyCompat, historyCount, conflictOfInterest };
}

function evaluateEconomicCompetition(ac, state, orgA, orgB, tick = 0) {
  _ensureOrgEconomy(orgA, tick);
  _ensureOrgEconomy(orgB, tick);
  const alliances = _ensureAllianceStore(ac);
  const allied = (orgA.org.allianceIds || []).some(aid => alliances[aid] && alliances[aid].status === 'active' && alliances[aid].memberOrgIds.includes(orgB.id));
  if (allied) return { competing: false, reason: 'allied' };

  const sameSpec = orgA.org.specialization === orgB.org.specialization;
  const scarceMarket = availableResources(orgA) < 12 && availableResources(orgB) < 12;
  const techGap = Math.abs(Object.keys(orgA.org.tech.unlocked || {}).length - Object.keys(orgB.org.tech.unlocked || {}).length);
  const influenceGap = Math.abs((orgA.org.politicalInfluence || 0.1) - (orgB.org.politicalInfluence || 0.1));

  const intensity = (sameSpec ? 0.35 : 0.1) + (scarceMarket ? 0.25 : 0) + Math.min(0.2, techGap * 0.08) + Math.min(0.2, influenceGap * 0.4);
  if (intensity < 0.5) return { competing: false, intensity };

  const rel = _adjustOrgRelation(ac, orgA, orgB, {
    trustDelta: -0.05,
    tensionDelta: 0.12,
    shiftKind: 'competition',
  }, tick);
  emitGeopoliticalEvent(ac, 'competition_intensified', {
    orgAId: orgA.id, orgBId: orgB.id, specialization: orgA.org.specialization, intensity: Math.round(intensity * 1000) / 1000,
  }, tick);
  if (rel && rel.tension >= 0.75) {
    _adjustOrgRelation(ac, orgA, orgB, { shiftKind: 'conflict' }, tick);
    emitGeopoliticalEvent(ac, 'diplomatic_crisis', { orgAId: orgA.id, orgBId: orgB.id, reason: 'resource_competition' }, tick);
  }
  recomputeOrgInfluence(ac, orgA);
  recomputeOrgInfluence(ac, orgB);
  return { competing: true, intensity: Math.round(intensity * 1000) / 1000, relationKind: rel ? rel.kind : 'competition' };
}

function coordinateOrgStrategies(ac, state, group, tick = 0) {
  _ensureOrgEconomy(group, tick);
  const myUnlocked = Object.keys(group.org.tech.unlocked || {}).sort();
  if (!myUnlocked.length || !group.leaderId) return { coordinated: false };
  const partnerIds = Object.keys(group.org.relations || {})
    .filter(id => group.org.relations[id] && group.org.relations[id].status === 'active' && group.org.relations[id].kind !== 'competition' && group.org.relations[id].kind !== 'conflict')
    .sort();
  for (const pid of partnerIds) {
    const partner = ac.groups[pid];
    if (!partner || partner.status !== 'active' || !partner.org) continue;
    _ensureOrgEconomy(partner, tick);
    const pGoal = partner.org.strategy && partner.org.strategy.activeGoal;
    if (pGoal && pGoal.kind === 'technological_advancement') {
      for (const tid of myUnlocked) {
        const def = ORG_TECH_TREE[tid];
        if (def && !partner.org.tech.unlocked[tid] && def.requires.every(req => !!partner.org.tech.unlocked[req])) {
          shareTechBetweenOrgs(ac, state, group.id, partner.id, group.leaderId, tid, tick);
          return { coordinated: true, kind: 'shared_tech', partnerId: partner.id, techId: tid };
        }
      }
    }
  }
  return { coordinated: false };
}

function _selectTradePartnerAndTerms(ac, state, group) {
  const needs = evaluateOrgEconomicNeeds(ac, state, group, group.org.lastCycleTick || 0);
  const myGoal = group.org.strategy && group.org.strategy.activeGoal ? group.org.strategy.activeGoal.kind : null;
  const others = Object.values(ac.groups)
    .filter(g => g && g.id !== group.id && g.status === 'active' && g.kind === 'organization' && g.org)
    .filter(g => !_hasTradeBlock(ac, group.id, g.id, group.org.lastCycleTick || 0))
    .map(g => {
      _ensureOrgEconomy(g, group.org.lastCycleTick || 0);
      const rel = group.org.relations[g.id];
      const relBonus = rel && rel.status === 'active' ? (rel.kind === 'trade' ? 0.25 : (rel.kind === 'cooperation' || rel.kind === 'mutual_aid' ? 0.15 : -0.1)) : 0;
      const repScore = (g.org.econReputation || 0.5) * 0.5;
      const repeatBonus = Math.min(0.15, ((group.org.partnerHistory && group.org.partnerHistory[g.id]) || 0) * 0.05);
      const specSynergy = group.org.specialization !== g.org.specialization ? 0.15 : 0.05;
      const compBonus = (needs.resourceShortage && availableResources(g) >= 6) || (needs.resourceSurplus && availableTreasury(g) >= 8) ? 0.15 : 0;
      const pGoal = g.org.strategy && g.org.strategy.activeGoal ? g.org.strategy.activeGoal.kind : null;
      const stratBonus = (myGoal === 'trade_expansion' && pGoal === 'production_independence' && needs.resourceSurplus) ? 0.15 : 0;
      return { org: g, score: repScore + relBonus + repeatBonus + specSynergy + compBonus + stratBonus };
    })
    .filter(x => x.score >= 0.35)
    .sort((a, b) => (b.score - a.score) || a.org.id.localeCompare(b.org.id));

  if (!others.length) return null;
  const partner = others[0].org;
  const availT = availableDiscretionaryTreasury(group);
  const availR = availableResources(group);
  const partnerAvailT = availableDiscretionaryTreasury(partner);
  const partnerAvailR = availableResources(partner);
  const mySpec = group.org.specialization;
  const pSpec = partner.org.specialization;

  if (needs.resourceSurplus && partnerAvailT >= 8 && availR >= 8) {
    return {
      partner,
      terms: { offerKind: 'resources', offerAmount: 8, requestKind: 'treasury', requestAmount: 8, installments: 1 },
    };
  }
  if (needs.resourceShortage && availT >= 8 && partnerAvailR >= 6) {
    return {
      partner,
      terms: { offerKind: 'treasury', offerAmount: 8, requestKind: 'resources', requestAmount: 6, installments: 1 },
    };
  }
  if ((mySpec === 'research' || mySpec === 'engineering') && availT < 10 && partnerAvailT >= 10) {
    return {
      partner,
      terms: { offerKind: 'knowledge_service', offerAmount: 1, requestKind: 'treasury', requestAmount: 10, installments: 1 },
    };
  }
  if (availT >= 10) {
    if (pSpec === 'research' || pSpec === 'engineering') {
      return {
        partner,
        terms: { offerKind: 'treasury', offerAmount: 10, requestKind: 'knowledge_service', requestAmount: 1, installments: 1 },
      };
    }
    if (partnerAvailR >= 8) {
      return {
        partner,
        terms: { offerKind: 'treasury', offerAmount: 10, requestKind: 'resources', requestAmount: 8, installments: 1 },
      };
    }
    if (partnerAvailT >= 5) {
      return {
        partner,
        terms: { offerKind: 'treasury', offerAmount: 10, requestKind: 'treasury', requestAmount: mySpec === 'mutual_aid' ? 5 : 10, installments: 1 },
      };
    }
  }
  return null;
}

// --- Phase 4.2-C19: Infrastructure Assets, Investment, Production Chains, Supply & Resilience ---

function _emitInfraEvent(group, kind, payload = {}, tick = 0) {
  if (!group || !group.org) return null;
  _ensureOrgEconomy(group, tick);
  const evt = {
    ...payload,
    id: deterministicId('inf_evt', group.id, kind, tick, group.org.infrastructure.events.length),
    kind,
    tick,
  };
  boundedPush(group.org.infrastructure.events, evt, MAX_INFRA_EVENTS);
  return evt;
}

function getInfraModifiers(group) {
  const byType = {};
  for (const t of INFRA_ASSET_TYPES) {
    byType[t] = { operationalCount: 0, degradedCount: 0, offlineCount: 0, maxLevel: 0, totalCapacity: 0, efficiency: 0 };
  }
  if (!group || !group.org || !group.org.infrastructure || !group.org.infrastructure.assets) {
    return {
      byType,
      productionMultiplier: 1,
      researchMultiplier: 1,
      logisticsCapacity: BASE_LOGISTICS_CAPACITY,
      storageBonus: 0,
      totalMaintenanceCost: 0,
      hasOperationalInfra: () => false,
    };
  }
  const assets = Object.values(group.org.infrastructure.assets).sort((a, b) => a.id.localeCompare(b.id));
  let totalMaintenanceCost = 0;
  for (const asset of assets) {
    if (!asset || !byType[asset.type]) continue;
    totalMaintenanceCost += asset.maintenanceCost || 0;
    const bucket = byType[asset.type];
    if (asset.status === 'offline') {
      bucket.offlineCount += 1;
      continue;
    }
    const effFactor = asset.status === 'degraded' ? 0.65 : 1;
    if (asset.status === 'degraded') bucket.degradedCount += 1;
    else bucket.operationalCount += 1;
    bucket.maxLevel = Math.max(bucket.maxLevel, asset.level || 1);
    bucket.totalCapacity += Math.floor((asset.capacity || 0) * effFactor);
    bucket.efficiency = Math.max(bucket.efficiency, (asset.efficiency || 1) * effFactor);
  }

  const ext = byType.extraction_facility;
  const mfg = byType.manufacturing_facility;
  const res = byType.research_center;
  const log = byType.logistics_hub;
  const eng = byType.energy_infrastructure;
  const sto = byType.storage_facility;

  const prodBonus = Math.min(0.8,
    (ext.operationalCount > 0 ? 0.2 * ext.maxLevel : ext.degradedCount > 0 ? 0.08 : 0) +
    (mfg.operationalCount > 0 ? 0.25 * mfg.maxLevel : mfg.degradedCount > 0 ? 0.1 : 0) +
    (eng.operationalCount > 0 ? 0.15 * eng.maxLevel : 0)
  );
  const resBonus = Math.min(0.75, (res.operationalCount > 0 ? 0.25 * res.maxLevel : res.degradedCount > 0 ? 0.1 : 0));

  let logisticsCapacity = BASE_LOGISTICS_CAPACITY + log.totalCapacity;
  if (log.offlineCount > 0 && log.operationalCount === 0 && log.degradedCount === 0) {
    logisticsCapacity = Math.max(4, Math.floor(BASE_LOGISTICS_CAPACITY * 0.4));
  }

  return {
    byType,
    productionMultiplier: Math.round((1 + prodBonus) * 100) / 100,
    researchMultiplier: Math.round((1 + resBonus) * 100) / 100,
    logisticsCapacity,
    storageBonus: sto.totalCapacity * 5,
    totalMaintenanceCost,
    hasOperationalInfra: (type) => {
      const b = byType[type];
      return !!(b && (b.operationalCount > 0 || b.degradedCount > 0));
    },
  };
}

function evaluateLogisticsCapacity(group, tick = 0) {
  _ensureOrgEconomy(group, tick);
  const inf = group.org.infrastructure;
  if (inf.lastLogisticsTick !== tick) {
    inf.logisticsUsedThisTick = 0;
    inf.lastLogisticsTick = tick;
  }
  const mods = getInfraModifiers(group);
  const capacity = mods.logisticsCapacity;
  const used = inf.logisticsUsedThisTick || 0;
  return { capacity, used, remaining: Math.max(0, capacity - used) };
}

function createInfraAsset(ac, state, orgIdRaw, actorIdRaw, assetType, tick = 0, opts = {}) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  if (!INFRA_ASSET_TYPES.includes(assetType)) throw err('validation.invalid', `unknown infrastructure type: ${assetType}`);

  const assets = group.org.infrastructure.assets;
  if (Object.keys(assets).length >= MAX_INFRA_PER_ORG) {
    throw err('limit.exceeded', 'maximum infrastructure assets per organization reached');
  }
  const spec = INFRA_SPECS[assetType];
  if (!opts.fromInvestment) {
    if (availableTreasury(group) < spec.buildCost) throw err('limit.exceeded', 'insufficient available organization treasury');
    if (availableResources(group) < spec.buildRes) throw err('limit.exceeded', 'insufficient available organization resources');
    group.org.treasury -= spec.buildCost;
    group.org.resources -= spec.buildRes;
    if (state && state.world && state.world.economy) {
      state.world.economy.credits = (state.world.economy.credits || 0) + spec.buildCost;
      state.world.economy.resources = (state.world.economy.resources || 0) + spec.buildRes;
    }
    _appendLedger(group.org, {
      id: deterministicId('led', group.id, 'inf_bld', assetType, tick, group.org.ledger.length),
      tick, kind: 'infra_build', actorId, amount: -spec.buildCost, balanceAfter: group.org.treasury,
      note: `type:${assetType}:res=-${spec.buildRes}`,
    });
  }

  const id = deterministicId('inf', group.id, assetType, tick, Object.keys(assets).length);
  const asset = {
    id,
    type: assetType,
    owner: group.id,
    level: 1,
    capacity: spec.capacityBase,
    operatingCost: spec.operatingCost,
    maintenanceCost: spec.maintenanceCost,
    efficiency: spec.efficiencyBase,
    createdTick: tick,
    updatedTick: tick,
    status: 'operational',
    failureReason: null,
  };
  assets[id] = asset;
  group.lastUpdatedTick = tick;
  _emitInfraEvent(group, 'infrastructure_created', { assetId: id, assetType, level: 1 }, tick);
  return asset;
}

function upgradeInfraAsset(ac, state, orgIdRaw, actorIdRaw, assetIdRaw, tick = 0, opts = {}) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const assetId = shortId(assetIdRaw, 'assetId');
  const asset = group.org.infrastructure.assets[assetId];
  if (!asset) throw err('not_found', 'infrastructure asset not found');
  if (asset.status === 'offline') throw err('conflict.invalid_state', 'cannot upgrade offline infrastructure asset');
  if (asset.level >= MAX_INFRA_LEVEL) throw err('limit.exceeded', 'infrastructure asset already at maximum level');

  const spec = INFRA_SPECS[asset.type];
  if (!opts.fromInvestment) {
    if (availableTreasury(group) < spec.upgradeCost) throw err('limit.exceeded', 'insufficient available organization treasury');
    group.org.treasury -= spec.upgradeCost;
    if (state && state.world && state.world.economy) {
      state.world.economy.credits = (state.world.economy.credits || 0) + spec.upgradeCost;
    }
    _appendLedger(group.org, {
      id: deterministicId('led', group.id, 'inf_upg', asset.id, tick, group.org.ledger.length),
      tick, kind: 'infra_upgrade', actorId, amount: -spec.upgradeCost, balanceAfter: group.org.treasury,
      note: `asset:${asset.id}:lvl=${asset.level + 1}`,
    });
  }

  asset.level += 1;
  asset.capacity += Math.round(spec.capacityBase * 0.5);
  asset.operatingCost += 1;
  asset.maintenanceCost += 1;
  asset.efficiency = Math.round((spec.efficiencyBase + (asset.level - 1) * 0.15) * 100) / 100;
  asset.updatedTick = tick;
  group.lastUpdatedTick = tick;
  _emitInfraEvent(group, 'infrastructure_upgraded', { assetId: asset.id, assetType: asset.type, level: asset.level }, tick);
  return asset;
}

function startInfraInvestment(ac, state, orgIdRaw, actorIdRaw, input = {}, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projects = group.org.projects;
  const activeCount = Object.values(projects).filter(p => p.status === 'active').length;
  if (activeCount >= MAX_PROJECTS) throw err('limit.exceeded', 'active projects cap reached');

  const mode = input.mode === 'upgrade' ? 'upgrade' : 'build';
  let assetType = input.assetType || 'extraction_facility';
  let targetAssetId = null;
  if (mode === 'upgrade') {
    targetAssetId = shortId(input.assetId, 'assetId');
    const asset = group.org.infrastructure.assets[targetAssetId];
    if (!asset) throw err('not_found', 'infrastructure asset not found');
    if (asset.status === 'offline') throw err('conflict.invalid_state', 'cannot invest in offline asset upgrade');
    if (asset.level >= MAX_INFRA_LEVEL) throw err('limit.exceeded', 'infrastructure asset at max level');
    assetType = asset.type;
  } else {
    if (!INFRA_ASSET_TYPES.includes(assetType)) throw err('validation.invalid', `unknown infrastructure type: ${assetType}`);
    if (Object.keys(group.org.infrastructure.assets).length >= MAX_INFRA_PER_ORG) {
      throw err('limit.exceeded', 'maximum infrastructure assets per organization reached');
    }
  }

  const spec = INFRA_SPECS[assetType];
  const budget = mode === 'upgrade' ? spec.upgradeCost : spec.buildCost;
  const inputResources = mode === 'upgrade' ? 1 : spec.buildRes;
  if (availableDiscretionaryTreasury(group) < budget) throw err('limit.exceeded', 'insufficient discretionary organization treasury');
  if (availableResources(group) < inputResources) throw err('limit.exceeded', 'insufficient available organization resources');

  const id = deterministicId('inv', group.id, assetType, mode, tick, Object.keys(projects).length);
  const proj = {
    id,
    title: shortText(String(input.title || `${mode === 'upgrade' ? 'Upgrade' : 'Build'} ${assetType}`), 'project.title', 80),
    isInvestment: true,
    investMode: mode,
    targetAssetType: assetType,
    targetAssetId,
    assigneeId: group.leaderId,
    taskId: null,
    budget,
    spent: 0,
    inputResources,
    resourcesSpent: 0,
    stagesTotal: 2,
    stagesDone: 0,
    outputIssued: false,
    createdAssetId: null,
    status: 'active',
    createdTick: tick,
    updatedTick: tick,
  };
  group.org.reservedBudget += budget;
  group.org.reservedResources += inputResources;
  projects[id] = proj;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'ires', id, tick, group.org.ledger.length),
    tick, kind: 'inv_reserve', actorId, amount: budget, balanceAfter: group.org.treasury,
    note: `inv:${id}:${assetType}:${mode}`,
  });
  return proj;
}

function stepInfraInvestment(ac, state, orgIdRaw, projectIdRaw, actorIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const projectId = shortId(projectIdRaw, 'projectId');
  const proj = group.org.projects[projectId];
  if (!proj || !proj.isInvestment || proj.status !== 'active') throw err('conflict.invalid_state', 'active investment project required');

  const txKey = `istep_${proj.id}_${tick}`;
  if (group.org.spentKeys.includes(txKey)) throw err('conflict.duplicate', 'duplicate investment step txKey');

  const remBudget = Math.max(0, proj.budget - proj.spent);
  const remRes = Math.max(0, proj.inputResources - proj.resourcesSpent);
  const stagesLeft = Math.max(1, proj.stagesTotal - proj.stagesDone);
  const stepBudget = Math.min(remBudget, Math.ceil(remBudget / stagesLeft));
  const stepRes = Math.min(remRes, Math.ceil(remRes / stagesLeft));

  if (group.org.treasury < stepBudget || group.org.reservedBudget < stepBudget) {
    throw err('limit.exceeded', 'insufficient reserved treasury for investment step');
  }
  if (group.org.resources < stepRes || group.org.reservedResources < stepRes) {
    throw err('limit.exceeded', 'insufficient reserved resources for investment step');
  }

  boundedPush(group.org.spentKeys, txKey, 32);
  if (stepBudget > 0) {
    group.org.reservedBudget -= stepBudget;
    group.org.treasury -= stepBudget;
    if (state && state.world && state.world.economy) {
      state.world.economy.credits = (state.world.economy.credits || 0) + stepBudget;
    }
  }
  if (stepRes > 0) {
    group.org.reservedResources -= stepRes;
    group.org.resources -= stepRes;
    if (state && state.world && state.world.economy) {
      state.world.economy.resources = (state.world.economy.resources || 0) + stepRes;
    }
  }
  proj.spent += stepBudget;
  proj.resourcesSpent += stepRes;
  proj.stagesDone += 1;
  proj.updatedTick = tick;
  group.lastUpdatedTick = tick;

  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'istep', proj.id, tick, group.org.ledger.length),
    tick, kind: 'inv_step', actorId, amount: -stepBudget, balanceAfter: group.org.treasury,
    note: `inv:${proj.id}:s${proj.stagesDone}/${proj.stagesTotal}:res=-${stepRes}`,
  });

  let asset = null;
  if (proj.stagesDone >= proj.stagesTotal && !proj.outputIssued) {
    proj.outputIssued = true;
    proj.status = 'completed';
    if (proj.investMode === 'upgrade') {
      asset = upgradeInfraAsset(ac, state, group.id, actorId, proj.targetAssetId, tick, { fromInvestment: true });
    } else {
      asset = createInfraAsset(ac, state, group.id, actorId, proj.targetAssetType, tick, { fromInvestment: true });
    }
    proj.createdAssetId = asset.id;
    applyOrganizationFeedback(ac, group, { kind: 'project_completed', project: proj }, tick);
  }
  return { project: proj, asset, stepBudget, stepRes };
}

function maintainOrgInfrastructure(ac, state, orgIdRaw, actorIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  const inf = group.org.infrastructure;
  if (inf.lastMaintenanceTick === tick) return { skipped: true, paid: 0, degraded: 0, offline: 0 };
  inf.lastMaintenanceTick = tick;

  const assets = Object.values(inf.assets).sort((a, b) => a.id.localeCompare(b.id));
  if (!assets.length) return { skipped: false, paid: 0, degraded: 0, offline: 0 };

  let paid = 0;
  let degraded = 0;
  let offline = 0;
  for (const asset of assets) {
    if (!asset) continue;
    const cost = asset.maintenanceCost || 1;
    if (availableTreasury(group) >= cost) {
      group.org.treasury -= cost;
      if (state && state.world && state.world.economy) {
        state.world.economy.credits = (state.world.economy.credits || 0) + cost;
      }
      paid += cost;
      if (asset.status === 'degraded') {
        const spec = INFRA_SPECS[asset.type];
        asset.status = 'operational';
        asset.efficiency = Math.round((spec.efficiencyBase + (asset.level - 1) * 0.15) * 100) / 100;
        asset.failureReason = null;
        asset.updatedTick = tick;
        _emitInfraEvent(group, 'infrastructure_recovered', { assetId: asset.id, assetType: asset.type }, tick);
      }
    } else if (asset.status === 'operational') {
      asset.status = 'degraded';
      asset.efficiency = Math.round(asset.efficiency * 0.65 * 100) / 100;
      asset.failureReason = 'insufficient_treasury_for_maintenance';
      asset.updatedTick = tick;
      degraded += 1;
      _emitInfraEvent(group, 'infrastructure_degraded', { assetId: asset.id, assetType: asset.type, reason: asset.failureReason }, tick);
    } else if (asset.status === 'degraded') {
      asset.status = 'offline';
      asset.efficiency = 0;
      asset.failureReason = 'unpaid_maintenance';
      asset.updatedTick = tick;
      offline += 1;
      _emitInfraEvent(group, 'infrastructure_offline', { assetId: asset.id, assetType: asset.type, reason: asset.failureReason }, tick);
    }
  }
  if (paid > 0) {
    _appendLedger(group.org, {
      id: deterministicId('led', group.id, 'inf_mnt', tick, group.org.ledger.length),
      tick, kind: 'infra_maintenance', actorId, amount: -paid, balanceAfter: group.org.treasury,
      note: `assets:${assets.length}`,
    });
  }
  return { skipped: false, paid, degraded, offline };
}

function repairInfraAsset(ac, state, orgIdRaw, actorIdRaw, assetIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  const actorId = shortId(actorIdRaw, 'actorId');
  if (!_hasAuthority(group, actorId)) throw err('auth.forbidden', 'governance authority required');
  const assetId = shortId(assetIdRaw, 'assetId');
  const asset = group.org.infrastructure.assets[assetId];
  if (!asset) throw err('not_found', 'infrastructure asset not found');
  if (asset.status === 'operational') return { asset, repaired: false, cost: 0 };

  const spec = INFRA_SPECS[asset.type];
  const repairCost = (asset.maintenanceCost || spec.maintenanceCost) * 2;
  if (availableTreasury(group) < repairCost) throw err('limit.exceeded', 'insufficient available treasury for repair');

  group.org.treasury -= repairCost;
  if (state && state.world && state.world.economy) {
    state.world.economy.credits = (state.world.economy.credits || 0) + repairCost;
  }
  asset.status = 'operational';
  asset.efficiency = Math.round((spec.efficiencyBase + (asset.level - 1) * 0.15) * 100) / 100;
  asset.failureReason = null;
  asset.updatedTick = tick;
  group.lastUpdatedTick = tick;
  _appendLedger(group.org, {
    id: deterministicId('led', group.id, 'inf_rep', asset.id, tick, group.org.ledger.length),
    tick, kind: 'infra_repair', actorId, amount: -repairCost, balanceAfter: group.org.treasury,
    note: `asset:${asset.id}`,
  });
  _emitInfraEvent(group, 'infrastructure_recovered', { assetId: asset.id, assetType: asset.type, repaired: true }, tick);
  return { asset, repaired: true, cost: repairCost };
}

function evaluateEconomicInterdependence(ac, state, group, tick = 0) {
  _ensureOrgEconomy(group, tick);
  const sm = group.org.supplyMetrics;
  const totalInbound = sm.totalInbound || 0;
  const critical = [];

  for (const supId of Object.keys(sm.suppliers).sort()) {
    const vol = sm.suppliers[supId] || 0;
    const share = totalInbound > 0 ? Math.round((vol / totalInbound) * 1000) / 1000 : 0;
    if (share >= 0.5 && vol > 0) {
      const supOrg = ac.groups[supId];
      const rel = group.org.relations[supId];
      const supInfraOffline = supOrg && supOrg.org && supOrg.org.infrastructure && supOrg.org.infrastructure.assets
        ? Object.values(supOrg.org.infrastructure.assets).some(a => a.status === 'offline')
        : false;
      const disrupted = !supOrg || supOrg.status !== 'active' || (rel && rel.kind === 'conflict') || supInfraOffline;
      const dep = { supplierOrgId: supId, volume: vol, share, disrupted };
      critical.push(dep);
      if (disrupted && !sm.disruptedSuppliers[supId]) {
        sm.disruptedSuppliers[supId] = tick;
        _emitInfraEvent(group, 'supply_disruption', {
          supplierOrgId: supId,
          share,
          reason: !supOrg || supOrg.status !== 'active' ? 'supplier_inactive'
            : (rel && rel.kind === 'conflict') ? 'diplomatic_conflict' : 'supplier_infrastructure_offline',
        }, tick);
      } else if (!disrupted && sm.disruptedSuppliers[supId] !== undefined) {
        delete sm.disruptedSuppliers[supId];
      }
    }
  }
  sm.criticalDependencies = critical;
  sm.lastEvaluatedTick = tick;
  return { totalInbound, criticalDependencies: critical };
}

function findSupplyPartners(ac, state, group, neededKind = 'resources', tick = 0) {
  _ensureOrgEconomy(group, tick);
  const criticalSet = new Set((group.org.supplyMetrics.criticalDependencies || []).map(d => d.supplierOrgId));
  const candidates = Object.values(ac.groups)
    .filter(g => g && g.id !== group.id && g.status === 'active' && g.kind === 'organization' && g.org)
    .filter(g => {
      const rel = group.org.relations[g.id];
      if (rel && rel.kind === 'conflict') return false;
      if (group.org.supplyMetrics.disruptedSuppliers && group.org.supplyMetrics.disruptedSuppliers[g.id] !== undefined) return false;
      _ensureOrgEconomy(g, tick);
      return neededKind === 'resources' ? availableResources(g) >= 2 : availableTreasury(g) >= 8;
    })
    .map(g => {
      const mods = getInfraModifiers(g);
      const rep = g.org.econReputation || 0.5;
      const supplyAmt = neededKind === 'resources' ? availableResources(g) : availableTreasury(g);
      const logBonus = Math.min(0.2, (mods.logisticsCapacity - BASE_LOGISTICS_CAPACITY) * 0.01);
      const specBonus = (g.org.specialization === 'trade' || g.org.specialization === 'engineering') ? 0.15 : 0;
      const altBonus = !criticalSet.has(g.id) && criticalSet.size > 0 ? 0.2 : 0;
      const score = Math.round((rep + Math.min(0.4, supplyAmt / 50) + logBonus + specBonus + altBonus) * 1000) / 1000;
      return { partner: g, score, available: supplyAmt, logisticsCapacity: mods.logisticsCapacity };
    })
    .sort((a, b) => b.score - a.score || a.partner.id.localeCompare(b.partner.id));
  return candidates;
}

// --- Phase 4.2-C20: Emergent Civilization & Autonomous World Evolution ---

function _ensureCivilizationEmergence(ac) {
  if (!ac.civilizationEmergence || typeof ac.civilizationEmergence !== 'object') {
    ac.civilizationEmergence = {
      lastEvaluatedTick: -1,
      metrics: {
        activeOrgCount: 0,
        economicDiversity: 0,
        productionDiversity: 0,
        industrialConcentration: 0,
        technologyDiffusion: 0,
        cooperationLevel: 0,
        tradeInterdependence: 0,
        infrastructureResilience: 1,
        supplierDependencyRisk: 0,
        diplomaticFragmentation: 0,
        geopoliticalInfluenceDistribution: 0,
      },
      clusters: {},
      shocks: {},
      history: [],
      emittedKeys: [],
      previousSnapshot: null,
    };
  }
  const cem = ac.civilizationEmergence;
  if (!cem.clusters) cem.clusters = {};
  if (!cem.shocks) cem.shocks = {};
  if (!Array.isArray(cem.history)) cem.history = [];
  if (!Array.isArray(cem.emittedKeys)) cem.emittedKeys = [];
  return cem;
}

function _recordEvolutionEvent(ac, kind, payload = {}, tick = 0) {
  const cem = _ensureCivilizationEmergence(ac);
  const dedupKey = payload.dedupKey || `${kind}:${payload.causeRef || 'sys'}:${Math.floor(tick / 10)}`;
  if (cem.emittedKeys.includes(dedupKey)) return null;
  boundedPush(cem.emittedKeys, dedupKey, 64);

  const evt = {
    id: deterministicId('evo', kind, tick, cem.history.length),
    kind,
    tick,
    cause: payload.cause || kind,
    causeRef: payload.causeRef || null,
    affectedOrgIds: Array.isArray(payload.affectedOrgIds) ? payload.affectedOrgIds.slice(0, 8) : [],
    details: payload.details || {},
  };
  boundedPush(cem.history, evt, MAX_EVOLUTION_HISTORY);
  return evt;
}

function _activeOrgsSorted(ac) {
  return Object.values(ac.groups || {})
    .filter(g => g && g.status === 'active' && g.kind === 'organization' && g.org)
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, MAX_ANALYZED_ORGS);
}

function computeCivilizationMetrics(ac, state, tick = 0) {
  const orgs = _activeOrgsSorted(ac);
  const n = orgs.length;
  if (n === 0) {
    return {
      activeOrgCount: 0,
      economicDiversity: 0,
      productionDiversity: 0,
      industrialConcentration: 0,
      technologyDiffusion: 0,
      cooperationLevel: 0,
      tradeInterdependence: 0,
      infrastructureResilience: 1,
      supplierDependencyRisk: 0,
      diplomaticFragmentation: 0,
      geopoliticalInfluenceDistribution: 0,
    };
  }

  const specSet = new Set();
  const prodTypes = new Set();
  const totalTechCount = Math.max(1, Object.keys(ORG_TECH_TREE).length);
  let totalUnlockedTechs = 0;
  let totalTreasury = 0;
  let totalInfluence = 0;
  let depRiskCount = 0;
  let totalInfraAssets = 0;
  let operationalInfraAssets = 0;
  let friendlyPairs = 0;
  let hostilePairs = 0;
  let totalRelPairs = 0;

  for (const g of orgs) {
    _ensureOrgEconomy(g, tick);
    if (g.org.specialization) specSet.add(g.org.specialization);
    const unlocked = Object.keys(g.org.tech.unlocked || {}).length;
    totalUnlockedTechs += unlocked;
    totalTreasury += Math.max(0, g.org.treasury || 0);
    totalInfluence += Math.max(0, g.org.politicalInfluence || 0);

    const ps = g.org.productionStats || {};
    if ((ps.producedResources || 0) > 0) prodTypes.add('resources');
    if ((ps.producedTreasury || 0) > 0) prodTypes.add('treasury');
    if ((ps.producedKnowledge || 0) > 0) prodTypes.add('knowledge');

    const assets = Object.values((g.org.infrastructure && g.org.infrastructure.assets) || {});
    for (const a of assets) {
      if (!a) continue;
      totalInfraAssets += 1;
      if (a.status === 'operational') operationalInfraAssets += 1;
      prodTypes.add(a.type);
    }

    const sm = g.org.supplyMetrics || {};
    if (Array.isArray(sm.criticalDependencies) && sm.criticalDependencies.length > 0) {
      depRiskCount += 1;
    }

    for (const otherId of Object.keys(g.org.relations || {}).sort()) {
      if (g.id >= otherId) continue;
      const rel = g.org.relations[otherId];
      if (!rel || rel.status !== 'active') continue;
      totalRelPairs += 1;
      if (rel.kind === 'competition' || rel.kind === 'conflict') hostilePairs += 1;
      else friendlyPairs += 1;
    }
  }

  const tradeStore = _ensureTradeStore(ac);
  const combinedInterdependent = new Set();
  for (const ag of Object.values(tradeStore)) {
    if (!ag || (ag.status !== 'active' && ag.status !== 'completed')) continue;
    combinedInterdependent.add(ag.fromOrgId);
    combinedInterdependent.add(ag.toOrgId);
  }
  for (const g of orgs) {
    if (g.org.supplyMetrics && (g.org.supplyMetrics.totalInbound || 0) > 0) {
      combinedInterdependent.add(g.id);
    }
  }

  let treasHhi = 0;
  let infHhi = 0;
  for (const g of orgs) {
    if (totalTreasury > 0) {
      const s = Math.max(0, g.org.treasury || 0) / totalTreasury;
      treasHhi += s * s;
    }
    if (totalInfluence > 0) {
      const s = Math.max(0, g.org.politicalInfluence || 0) / totalInfluence;
      infHhi += s * s;
    }
  }

  const maxPairs = Math.max(1, (n * (n - 1)) / 2);
  const r3 = v => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;

  return {
    activeOrgCount: n,
    economicDiversity: r3(specSet.size / Math.min(n, ORG_SPECIALIZATIONS.length)),
    productionDiversity: r3(prodTypes.size / 9),
    industrialConcentration: r3(totalTreasury > 0 ? treasHhi : 0),
    technologyDiffusion: r3(totalUnlockedTechs / (n * totalTechCount)),
    cooperationLevel: r3(n > 1 ? friendlyPairs / maxPairs : 0),
    tradeInterdependence: r3(combinedInterdependent.size / n),
    infrastructureResilience: r3(totalInfraAssets > 0 ? operationalInfraAssets / totalInfraAssets : 1),
    supplierDependencyRisk: r3(depRiskCount / n),
    diplomaticFragmentation: r3(totalRelPairs > 0 ? hostilePairs / totalRelPairs : 0),
    geopoliticalInfluenceDistribution: r3(totalInfluence > 0 ? (1 - infHhi) : 0),
  };
}

function updateEmergentClusters(ac, state, tick = 0) {
  const cem = _ensureCivilizationEmergence(ac);
  const orgs = _activeOrgsSorted(ac);
  const orgMap = Object.fromEntries(orgs.map(g => [g.id, g]));
  const adj = {};
  const edgeMeta = {};
  for (const g of orgs) adj[g.id] = new Set();

  let linkCount = 0;
  const addLink = (u, v, reason) => {
    if (!orgMap[u] || !orgMap[v] || u === v || linkCount >= MAX_ANALYZED_LINKS) return;
    if (!adj[u].has(v)) {
      adj[u].add(v);
      adj[v].add(u);
      linkCount += 1;
    }
    const key = u < v ? `${u}|${v}` : `${v}|${u}`;
    if (!edgeMeta[key]) edgeMeta[key] = new Set();
    edgeMeta[key].add(reason);
  };

  const tradeStore = _ensureTradeStore(ac);
  for (const ag of Object.values(tradeStore).sort((a, b) => a.id.localeCompare(b.id))) {
    if (!ag || (ag.status !== 'active' && ag.status !== 'completed')) continue;
    addLink(ag.fromOrgId, ag.toOrgId, 'trade');
  }
  for (const g of orgs) {
    for (const otherId of Object.keys(g.org.relations || {}).sort()) {
      const rel = g.org.relations[otherId];
      if (rel && rel.status === 'active' && rel.kind !== 'competition' && rel.kind !== 'conflict') {
        addLink(g.id, otherId, rel.kind);
      }
    }
    for (const supId of Object.keys((g.org.supplyMetrics && g.org.supplyMetrics.suppliers) || {}).sort()) {
      if ((g.org.supplyMetrics.suppliers[supId] || 0) > 0) addLink(g.id, supId, 'supply');
    }
  }
  const alliances = _ensureAllianceStore(ac);
  for (const al of Object.values(alliances).sort((a, b) => a.id.localeCompare(b.id))) {
    if (!al || al.status !== 'active' || !Array.isArray(al.memberOrgIds)) continue;
    const ms = al.memberOrgIds.slice().sort();
    for (let i = 1; i < ms.length; i++) addLink(ms[0], ms[i], 'alliance');
  }

  const visited = new Set();
  const nextClusters = {};
  for (const g of orgs) {
    if (visited.has(g.id)) continue;
    const queue = [g.id];
    const comp = [];
    visited.add(g.id);
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const nb of Array.from(adj[cur]).sort()) {
        if (!visited.has(nb)) {
          visited.add(nb);
          queue.push(nb);
        }
      }
    }
    if (comp.length < 2) continue;
    if (Object.keys(nextClusters).length >= MAX_EMERGENT_CLUSTERS) break;
    comp.sort();

    let hasLogistics = false;
    let hasProdInfra = false;
    let hasResearch = false;
    let hasTradeLink = false;
    let totalTech = 0;
    let totalProd = 0;
    for (const id of comp) {
      const og = orgMap[id];
      const assets = Object.values((og.org.infrastructure && og.org.infrastructure.assets) || {});
      if (assets.some(a => a && a.type === 'logistics_hub' && a.status !== 'offline')) hasLogistics = true;
      if (assets.some(a => a && (a.type === 'extraction_facility' || a.type === 'manufacturing_facility') && a.status !== 'offline')) hasProdInfra = true;
      if (assets.some(a => a && a.type === 'research_center' && a.status !== 'offline') || og.org.specialization === 'research') hasResearch = true;
      totalTech += Object.keys(og.org.tech.unlocked || {}).length;
      totalProd += (og.org.productionStats && og.org.productionStats.completedProduction) || 0;
    }
    for (let i = 0; i < comp.length; i++) {
      for (let j = i + 1; j < comp.length; j++) {
        const em = edgeMeta[`${comp[i]}|${comp[j]}`];
        if (em && (em.has('trade') || em.has('supply'))) hasTradeLink = true;
      }
    }

    let type = 'mixed_economic_cluster';
    if (hasLogistics && hasTradeLink) type = 'logistics_cluster';
    else if (hasProdInfra && totalProd > 0) type = 'production_cluster';
    else if (hasResearch && totalTech >= comp.length) type = 'technology_cluster';
    else if (hasTradeLink) type = 'trade_cluster';

    const id = deterministicId('clus', comp[0], comp.join(','));
    const prev = cem.clusters[id];
    nextClusters[id] = {
      id,
      type,
      memberOrgIds: comp,
      createdTick: prev ? prev.createdTick : tick,
      updatedTick: tick,
    };
    if (!prev) {
      _recordEvolutionEvent(ac, 'emergence_of_economic_cluster', {
        cause: `emergent ${type} formed from active org links`,
        causeRef: id,
        affectedOrgIds: comp,
        details: { type, size: comp.length },
        dedupKey: `clus_emerge:${id}`,
      }, tick);
    }
  }

  for (const oldId of Object.keys(cem.clusters).sort()) {
    if (!nextClusters[oldId]) {
      const old = cem.clusters[oldId];
      _recordEvolutionEvent(ac, 'dissolution_of_economic_cluster', {
        cause: `${old.type} dissolved after loss of active links`,
        causeRef: oldId,
        affectedOrgIds: old.memberOrgIds || [],
        details: { type: old.type },
        dedupKey: `clus_dissolve:${oldId}:${tick}`,
      }, tick);
    }
  }
  cem.clusters = nextClusters;
  return nextClusters;
}

function detectAndResolveCivilizationShocks(ac, state, metrics, tick = 0) {
  const cem = _ensureCivilizationEmergence(ac);
  const orgs = _activeOrgsSorted(ac);
  const detected = [];

  const supplyAffected = orgs
    .filter(g => g.org.supplyMetrics && Array.isArray(g.org.supplyMetrics.criticalDependencies) &&
      g.org.supplyMetrics.criticalDependencies.some(d => d.disrupted))
    .map(g => g.id);
  if (supplyAffected.length > 0) {
    detected.push({
      type: 'critical_supply_cessation',
      cause: 'disrupted_critical_supplier',
      affectedOrgIds: supplyAffected,
      severity: Math.min(1, 0.4 + supplyAffected.length * 0.2),
    });
  }

  const infraAffected = orgs
    .filter(g => Object.values((g.org.infrastructure && g.org.infrastructure.assets) || {}).some(a => a && a.status === 'offline'))
    .map(g => g.id);
  if (infraAffected.length > 0 || metrics.infrastructureResilience < 0.6) {
    detected.push({
      type: 'infrastructure_failure',
      cause: 'offline_or_degraded_infrastructure',
      affectedOrgIds: infraAffected,
      severity: Math.round((1 - metrics.infrastructureResilience + 0.3) * 100) / 100,
    });
  }

  const logAffected = orgs
    .filter(g => g.org.infrastructure && Array.isArray(g.org.infrastructure.events) &&
      g.org.infrastructure.events.some(e => e.kind === 'logistics_bottleneck' && (tick - e.tick) <= 4))
    .map(g => g.id);
  if (logAffected.length > 0) {
    detected.push({
      type: 'logistics_bottleneck_crisis',
      cause: 'exhausted_logistics_capacity',
      affectedOrgIds: logAffected,
      severity: 0.5,
    });
  }

  if (orgs.length >= 2) {
    const scarceOrgs = orgs.filter(g => availableResources(g) < 3).map(g => g.id);
    if (scarceOrgs.length > Math.floor(orgs.length / 2)) {
      detected.push({
        type: 'resource_scarcity',
        cause: 'widespread_low_available_resources',
        affectedOrgIds: scarceOrgs,
        severity: Math.round((scarceOrgs.length / orgs.length) * 100) / 100,
      });
    }
  }

  if (metrics.diplomaticFragmentation >= 0.5) {
    const fragOrgs = orgs
      .filter(g => Object.values(g.org.relations || {}).some(r => r && r.status === 'active' && (r.kind === 'conflict' || r.kind === 'competition')))
      .map(g => g.id);
    detected.push({
      type: 'diplomatic_block_collapse',
      cause: 'high_diplomatic_fragmentation',
      affectedOrgIds: fragOrgs,
      severity: metrics.diplomaticFragmentation,
    });
  }

  if (orgs.length >= 2) {
    const techCounts = orgs.map(g => Object.keys(g.org.tech.unlocked || {}).length);
    const maxT = Math.max(...techCounts);
    const minT = Math.min(...techCounts);
    if ((maxT - minT) >= 3 && metrics.technologyDiffusion < 0.4) {
      const lagging = orgs.filter(g => Object.keys(g.org.tech.unlocked || {}).length === minT).map(g => g.id);
      detected.push({
        type: 'tech_dependency_gap',
        cause: 'severe_technological_asymmetry',
        affectedOrgIds: lagging,
        severity: 0.55,
      });
    }
  }

  const detectedTypes = new Set(detected.map(d => d.type));
  for (const shock of Object.values(cem.shocks).sort((a, b) => a.id.localeCompare(b.id))) {
    if (shock && shock.status === 'active' && !detectedTypes.has(shock.type)) {
      shock.status = 'resolved';
      shock.resolvedTick = tick;
      shock.updatedTick = tick;
      _recordEvolutionEvent(ac, 'crisis_resolved', {
        cause: `${shock.type} cause resolved`,
        causeRef: shock.id,
        affectedOrgIds: shock.affectedOrgIds,
        details: { type: shock.type },
        dedupKey: `shock_res:${shock.id}`,
      }, tick);
    }
  }

  let activeCount = Object.values(cem.shocks).filter(s => s && s.status === 'active').length;
  for (const d of detected) {
    const existingActive = Object.values(cem.shocks).find(s => s && s.status === 'active' && s.type === d.type);
    if (existingActive) {
      existingActive.affectedOrgIds = d.affectedOrgIds;
      existingActive.severity = d.severity;
      existingActive.updatedTick = tick;
      continue;
    }
    if (activeCount >= MAX_ACTIVE_SHOCKS) break;
    const id = deterministicId('shk', d.type, tick, Object.keys(cem.shocks).length);
    cem.shocks[id] = {
      id,
      type: d.type,
      cause: d.cause,
      affectedOrgIds: d.affectedOrgIds,
      severity: d.severity,
      createdTick: tick,
      updatedTick: tick,
      status: 'active',
      resolvedTick: null,
    };
    activeCount += 1;
    _recordEvolutionEvent(ac, 'civilization_crisis_detected', {
      cause: d.cause,
      causeRef: id,
      affectedOrgIds: d.affectedOrgIds,
      details: { type: d.type, severity: d.severity },
      dedupKey: `shock_det:${id}`,
    }, tick);
  }

  const allShockIds = Object.keys(cem.shocks);
  if (allShockIds.length > MAX_SHOCKS_TOTAL) {
    const resolved = Object.values(cem.shocks)
      .filter(s => s && s.status === 'resolved')
      .sort((a, b) => (a.resolvedTick || 0) - (b.resolvedTick || 0) || a.id.localeCompare(b.id));
    while (Object.keys(cem.shocks).length > MAX_SHOCKS_TOTAL && resolved.length > 0) {
      const drop = resolved.shift();
      delete cem.shocks[drop.id];
    }
  }
  return cem.shocks;
}

function runCivilizationEmergence(ac, state, tick = 0) {
  const cem = _ensureCivilizationEmergence(ac);
  if (cem.lastEvaluatedTick === tick) {
    return {
      skipped: true,
      metrics: cem.metrics,
      clusters: cem.clusters,
      shocks: cem.shocks,
      history: cem.history,
    };
  }
  cem.lastEvaluatedTick = tick;

  const metrics = computeCivilizationMetrics(ac, state, tick);
  const prev = cem.previousSnapshot;
  cem.metrics = metrics;
  const clusters = updateEmergentClusters(ac, state, tick);
  const shocks = detectAndResolveCivilizationShocks(ac, state, metrics, tick);

  if (prev) {
    if (Math.abs(metrics.infrastructureResilience - prev.infrastructureResilience) >= 0.25) {
      _recordEvolutionEvent(ac, 'civilization_resilience_change', {
        cause: metrics.infrastructureResilience > prev.infrastructureResilience ? 'infrastructure_recovery' : 'infrastructure_degradation',
        causeRef: `res:${tick}`,
        details: { from: prev.infrastructureResilience, to: metrics.infrastructureResilience },
        dedupKey: `res_chg:${Math.floor(tick / 5)}`,
      }, tick);
    }
    if (Math.abs(metrics.technologyDiffusion - prev.technologyDiffusion) >= 0.15) {
      _recordEvolutionEvent(ac, 'technology_driven_influence_shift', {
        cause: 'technology_diffusion_shift',
        causeRef: `tech:${tick}`,
        details: { from: prev.technologyDiffusion, to: metrics.technologyDiffusion },
        dedupKey: `tech_shift:${Math.floor(tick / 5)}`,
      }, tick);
    }
    if (Math.abs(metrics.supplierDependencyRisk - prev.supplierDependencyRisk) >= 0.25) {
      _recordEvolutionEvent(ac, 'major_dependency_change', {
        cause: 'supplier_concentration_shift',
        causeRef: `dep:${tick}`,
        details: { from: prev.supplierDependencyRisk, to: metrics.supplierDependencyRisk },
        dedupKey: `dep_chg:${Math.floor(tick / 5)}`,
      }, tick);
    }
  }
  cem.previousSnapshot = { ...metrics };

  return { skipped: false, metrics, clusters, shocks, history: cem.history };
}

function getCivilizationEvolutionSummary(ac) {
  const cem = _ensureCivilizationEmergence(ac);
  return {
    lastEvaluatedTick: cem.lastEvaluatedTick,
    metrics: cem.metrics,
    clusterCount: Object.keys(cem.clusters).length,
    clusters: Object.values(cem.clusters),
    activeShocks: Object.values(cem.shocks).filter(s => s && s.status === 'active'),
    historyCount: cem.history.length,
    history: cem.history,
  };
}

function runOrganizationCycle(ac, state, orgIdRaw, tick = 0) {
  const group = _requireActiveOrg(ac, orgIdRaw);
  _ensureOrgEconomy(group, tick);
  if (group.org.lastCycleTick === tick) return { action: 'already_ran' };
  group.org.lastCycleTick = tick;
  pruneOrgDiplomacy(ac, tick);
  maintainOrgTrades(ac, state, tick);
  maintainOrgInfrastructure(ac, state, group.id, group.leaderId || group.members[0] || group.id, tick);
  evaluateEconomicInterdependence(ac, state, group, tick);
  runCivilizationEmergence(ac, state, tick);
  adaptOrgSpecialization(group, tick);
  stepOrgStrategy(ac, state, group, tick);

  // 0a. Respond to 1 pending incoming trade proposal
  const tradeStore = _ensureTradeStore(ac);
  const incomingTrade = Object.values(tradeStore)
    .filter(a => a && a.toOrgId === group.id && a.status === 'proposed')
    .sort((a, b) => a.createdTick - b.createdTick || a.id.localeCompare(b.id));
  if (incomingTrade.length && group.leaderId) {
    const ag = incomingTrade[0];
    const fromOrg = ac.groups[ag.fromOrgId];
    if (fromOrg && fromOrg.org) _ensureOrgEconomy(fromOrg, tick);
    const fromCanAfford = fromOrg && fromOrg.org && (
      (ag.terms.offerKind !== 'treasury' || availableTreasury(fromOrg) >= ag.terms.offerAmount) &&
      (ag.terms.offerKind !== 'resources' || availableResources(fromOrg) >= ag.terms.offerAmount)
    );
    const canAfford = (ag.terms.requestKind !== 'treasury' || availableTreasury(group) >= ag.terms.requestAmount) &&
      (ag.terms.requestKind !== 'resources' || availableResources(group) >= ag.terms.requestAmount);
    const repOk = fromOrg && fromOrg.org && (fromOrg.org.econReputation || 0.5) >= 0.35;
    const accept = !!(fromCanAfford && canAfford && repOk);
    respondOrgTrade(ac, state, ag.id, group.id, group.leaderId, accept, tick);
    return { action: accept ? 'trade_accepted' : 'trade_rejected', agreementId: ag.id };
  }

  // 0b. Execute 1 installment of an active trade agreement
  const myActiveTrade = Object.values(tradeStore)
    .filter(a => a && a.status === 'active' && (
      (a.fromOrgId === group.id && a.obligations.fromRemaining > 0) ||
      (a.toOrgId === group.id && a.obligations.toRemaining > 0)
    ))
    .sort((a, b) => a.obligations.dueTick - b.obligations.dueTick || a.id.localeCompare(b.id));
  if (myActiveTrade.length && group.leaderId) {
    const ag = myActiveTrade[0];
    executeTradeInstallment(ac, state, ag.id, group.id, group.leaderId, tick);
    return { action: 'trade_executed', agreementId: ag.id, status: ag.status };
  }

  // 1. Respond to 1 pending incoming diplomacy proposal using deterministic diplomatic evaluation
  const store = _ensureDiplomacyStore(ac);
  const incoming = Object.values(store)
    .filter(p => p && p.toOrgId === group.id && p.status === 'pending')
    .sort((a, b) => a.createdTick - b.createdTick || a.id.localeCompare(b.id));
  if (incoming.length && group.leaderId) {
    const p = incoming[0];
    const fromOrg = ac.groups[p.fromOrgId];
    let accept = false;
    if (fromOrg && fromOrg.status === 'active' && fromOrg.org && p.kind !== 'competition' && p.kind !== 'conflict') {
      const stance = evaluateDiplomaticStance(ac, state, group, fromOrg, tick);
      accept = !stance.conflictOfInterest && stance.score >= 0.45;
    }
    respondOrgDiplomacy(ac, p.id, group.id, group.leaderId, accept, tick);
    return { action: accept ? 'diplomacy_accepted' : 'diplomacy_rejected', proposalId: p.id };
  }

  // 2. Manage active projects (investment, research, production, then general projects)
  const activeProjects = Object.values(group.org.projects).filter(p => p.status === 'active');
  if (activeProjects.length > 0 && group.leaderId) {
    const proj = activeProjects[0];
    if (proj.isInvestment) {
      const step = stepInfraInvestment(ac, state, group.id, proj.id, group.leaderId, tick);
      return { action: proj.status === 'completed' ? 'investment_completed' : 'investment_step', projectId: proj.id, assetId: step.asset ? step.asset.id : null };
    }
    if (proj.isResearch) {
      const step = stepResearchProject(ac, state, group.id, proj.id, group.leaderId, tick);
      return { action: proj.status === 'completed' ? 'research_completed' : 'research_step', projectId: proj.id, techId: proj.techId, unlocked: step.unlocked };
    }
    if (proj.isProduction) {
      const step = stepProductionProject(ac, state, group.id, proj.id, group.leaderId, tick);
      return { action: proj.status === 'completed' ? 'production_completed' : 'production_step', projectId: proj.id, produced: step.produced };
    }
    const linkedTask = proj.taskId && ac.tasks ? ac.tasks[proj.taskId] : null;
    if (linkedTask && linkedTask.status === 'done') {
      const done = completeOrCancelProject(ac, group.id, proj.id, group.leaderId, 'completed', tick);
      return { action: 'project_completed', projectId: proj.id, released: done.released };
    }
    if (linkedTask && linkedTask.status === 'failed') {
      const cancelled = completeOrCancelProject(ac, group.id, proj.id, group.leaderId, 'cancelled', tick);
      return {
        action: 'project_cancelled',
        projectId: proj.id,
        reason: 'linked_task_failed',
        released: cancelled.released,
        releasedResources: cancelled.releasedResources,
      };
    }
    const remaining = proj.budget - proj.spent;
    if (remaining > 0) {
      const stepSpend = Math.min(5, remaining);
      const txKey = `auto_${proj.id}_${tick}`;
      spendProjectBudget(ac, group.id, proj.id, group.leaderId, stepSpend, txKey, tick);
      if (proj.status === 'completed') {
        applyOrganizationFeedback(ac, group, { kind: 'project_completed', project: proj }, tick);
      }
      return { action: 'project_spend', projectId: proj.id, amount: stepSpend, status: proj.status };
    }
    const done = completeOrCancelProject(ac, group.id, proj.id, group.leaderId, 'completed', tick);
    return { action: 'project_completed', projectId: proj.id, released: done.released };
  }

  // 3. Initiate infrastructure repair/investment, research, production, or template project
  const needs = evaluateOrgEconomicNeeds(ac, state, group, tick);
  const stratGoal = group.org.strategy && group.org.strategy.activeGoal ? group.org.strategy.activeGoal.kind : null;
  if (activeProjects.length === 0 && group.leaderId) {
    const offlineAsset = Object.values(group.org.infrastructure.assets)
      .filter(a => a && (a.status === 'offline' || a.status === 'degraded'))
      .sort((a, b) => a.id.localeCompare(b.id))[0];
    if (offlineAsset) {
      const repCost = (offlineAsset.maintenanceCost || 2) * 2;
      if (availableTreasury(group) >= repCost) {
        const rep = repairInfraAsset(ac, state, group.id, group.leaderId, offlineAsset.id, tick);
        return { action: 'infrastructure_repaired', assetId: offlineAsset.id, cost: rep.cost };
      }
    }
    const disrupted = (group.org.supplyMetrics.criticalDependencies || []).some(d => d.disrupted);
    if (disrupted) {
      const alts = findSupplyPartners(ac, state, group, 'resources', tick);
      if (alts.length && availableDiscretionaryTreasury(group) >= 6 && !_hasTradeBlock(ac, group.id, alts[0].partner.id, tick)) {
        const ag = proposeOrgTrade(ac, state, group.id, alts[0].partner.id, group.leaderId, {
          offerKind: 'treasury', offerAmount: 6, requestKind: 'resources', requestAmount: 4, installments: 2,
        }, tick);
        return { action: 'alternative_supplier_proposed', agreementId: ag.id, toOrgId: alts[0].partner.id };
      }
    }
    const concentrated = (group.org.supplyMetrics.criticalDependencies || [])
      .filter(dependency => !dependency.disrupted && dependency.share >= 0.65)
      .sort((a, b) => b.share - a.share || a.supplierOrgId.localeCompare(b.supplierOrgId))[0];
    if (concentrated && availableDiscretionaryTreasury(group) >= 6) {
      const currentSuppliers = new Set(Object.keys(group.org.supplyMetrics.suppliers || {}));
      const alternatives = findSupplyPartners(ac, state, group, 'resources', tick)
        .filter(candidate => !currentSuppliers.has(candidate.partner.id) &&
          candidate.available >= 4 && !_hasTradeBlock(ac, group.id, candidate.partner.id, tick));
      if (alternatives.length) {
        const alternative = alternatives[0].partner;
        const ag = proposeOrgTrade(ac, state, group.id, alternative.id, group.leaderId, {
          offerKind: 'treasury', offerAmount: 6, requestKind: 'resources', requestAmount: 4, installments: 2,
        }, tick);
        return {
          action: 'supply_diversification_proposed',
          agreementId: ag.id,
          fromSupplierId: concentrated.supplierOrgId,
          toOrgId: alternative.id,
          dependencyShare: concentrated.share,
        };
      }
    }
    const infraCount = Object.keys(group.org.infrastructure.assets).length;
    const preferredInfra = group.org.specialization === 'research' ? 'research_center'
      : group.org.specialization === 'trade' ? 'logistics_hub'
      : group.org.specialization === 'engineering' ? 'manufacturing_facility'
      : 'extraction_facility';
    const spec = INFRA_SPECS[preferredInfra];
    if (infraCount < MAX_INFRA_PER_ORG && !getInfraModifiers(group).hasOperationalInfra(preferredInfra) &&
      availableDiscretionaryTreasury(group) >= spec.buildCost + 18 && availableResources(group) >= spec.buildRes) {
      const inv = startInfraInvestment(ac, state, group.id, group.leaderId, { mode: 'build', assetType: preferredInfra }, tick);
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'investment_started', projectId: inv.id, assetType: preferredInfra };
    }

    const mods = getOrgTechModifiers(group);
    const eligibleTechs = availableTechsForOrg(group).filter(t => {
      const cost = Math.max(4, t.costBudget - mods.researchCostDiscount);
      return availableDiscretionaryTreasury(group) >= cost && availableResources(group) >= t.costResources;
    });
    const shouldResearch = eligibleTechs.length > 0 && (
      stratGoal === 'technological_advancement' ||
      group.org.specialization === 'research' ||
      needs.knowledgeNeed ||
      (!needs.canProduce && needs.preferredAction !== 'sell_surplus' && needs.preferredAction !== 'buy_resources')
    );
    if (shouldResearch) {
      const rproj = startResearchProject(ac, state, group.id, group.leaderId, { techId: eligibleTechs[0].id }, tick);
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'research_started', projectId: rproj.id, techId: rproj.techId };
    }
  }
  if (activeProjects.length === 0 && group.leaderId) {
    const chainId = selectAutonomousProductionChain(group, needs);
    const shouldProduce = !!chainId ||
      (needs.canProduce && (stratGoal === 'production_independence' || needs.preferredAction === 'produce'));
    if (shouldProduce) {
      const prod = startProductionProject(ac, state, group.id, group.leaderId, chainId ? { chainId } : {}, tick);
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'production_started', projectId: prod.id, budget: prod.budget, inputResources: prod.inputResources, chainId: prod.chainId };
    }
  }
  const tpl = SPEC_PROJECT_TEMPLATES[group.org.specialization] || SPEC_PROJECT_TEMPLATES.trade;
  if (activeProjects.length === 0 && needs.preferredAction !== 'sell_surplus' && needs.preferredAction !== 'buy_resources' && availableDiscretionaryTreasury(group) >= tpl.budget && group.leaderId) {
    const assignee = group.members
      .filter(id => ac.agents[id] && ac.agents[id].lifecycle.state === LIFECYCLE_STATE.ACTIVE)
      .sort((a, b) => (openTasksFor(ac, a).length - openTasksFor(ac, b).length) || a.localeCompare(b))[0] || group.leaderId;
    const proj = allocateProjectBudget(ac, group.id, group.leaderId, {
      title: tpl.title,
      goalType: tpl.goalType,
      budget: tpl.budget,
      taskKind: tpl.taskKind,
      assigneeId: assignee,
    }, tick);
    return { action: 'project_started', projectId: proj.id, budget: proj.budget };
  }

  // 4. Coordinate strategies, form/join alliances, propose trade/diplomacy, or evaluate competition
  if (group.leaderId) {
    if (stratGoal === 'diplomatic_cooperation') {
      const coord = coordinateOrgStrategies(ac, state, group, tick);
      if (coord.coordinated) {
        group.org.strategy.lastDecisionTick = tick;
        return { action: 'strategy_coordinated', ...coord };
      }
      // Try joining an existing compatible alliance or forming a new one
      const alliances = _ensureAllianceStore(ac);
      const joinable = Object.values(alliances)
        .filter(a => a && a.status === 'active' && !a.memberOrgIds.includes(group.id) && (group.org.reputation || 0.5) >= a.minReputation)
        .filter(a => a.memberOrgIds.every(mid => {
          const rel = group.org.relations[mid];
          return !rel || (rel.kind !== 'conflict' && rel.kind !== 'competition');
        }))
        .sort((a, b) => b.memberOrgIds.length - a.memberOrgIds.length || a.id.localeCompare(b.id))[0];
      if (joinable) {
        joinOrgAlliance(ac, joinable.id, group.id, group.leaderId, tick);
        group.org.strategy.lastDecisionTick = tick;
        return { action: 'alliance_joined', allianceId: joinable.id };
      }
    }
    const tradePick = _selectTradePartnerAndTerms(ac, state, group);
    if (tradePick) {
      const ag = proposeOrgTrade(ac, state, group.id, tradePick.partner.id, group.leaderId, tradePick.terms, tick);
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'trade_proposed', agreementId: ag.id, toOrgId: tradePick.partner.id };
    }
    const coord = coordinateOrgStrategies(ac, state, group, tick);
    if (coord.coordinated) {
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'strategy_coordinated', ...coord };
    }
    const other = Object.values(ac.groups)
      .filter(g => g && g.id !== group.id && g.status === 'active' && g.kind === 'organization' && g.org)
      .filter(g => !(group.org.relations[g.id] && group.org.relations[g.id].status === 'active'))
      .filter(g => !_hasOrgDiplomacyBlock(ac, group.id, g.id, tick))
      .sort((a, b) => evaluateDiplomaticStance(ac, state, group, b, tick).score - evaluateDiplomaticStance(ac, state, group, a, tick).score || a.id.localeCompare(b.id))[0];
    if (other) {
      const stance = evaluateDiplomaticStance(ac, state, group, other, tick);
      if (stance.conflictOfInterest) {
        const comp = evaluateEconomicCompetition(ac, state, group, other, tick);
        if (comp.competing) {
          group.org.strategy.lastDecisionTick = tick;
          return { action: 'competition_evaluated', otherOrgId: other.id, ...comp };
        }
      }
      const kind = _chooseDiplomacyKind(group, other);
      const prop = proposeOrgDiplomacy(ac, group.id, other.id, group.leaderId, kind, tick);
      group.org.strategy.lastDecisionTick = tick;
      return { action: 'diplomacy_proposed', proposalId: prop.id, toOrgId: other.id, kind };
    }
  }

  return { action: 'idle' };
}

module.exports = {
  ORG_SPECIALIZATIONS,
  RELATION_KINDS,
  VOTE_KINDS,
  SPEC_PROJECT_TEMPLATES,
  SPEC_PRODUCTION_TEMPLATES,
  ADVANCED_PRODUCTION_TEMPLATES,
  ORG_TECH_TREE,
  MIN_MEMBERS_FOR_ORG,
  MAX_ORG_DIPLOMACY_PROPOSALS,
  ORG_DIPLOMACY_TTL,
  ORG_DIPLOMACY_COOLDOWN,
  MAX_ACTIVE_TRADE_PER_ORG,
  TRADE_PROPOSAL_TTL,
  TRADE_OBLIGATION_TTL,
  TRADE_COOLDOWN,
  TRADE_ASSET_TYPES,
  MAX_ACTIVE_PRODUCTION_PER_ORG,
  MAX_PRODUCTION_PER_WINDOW,
  PRODUCTION_WINDOW_TICKS,
  MAX_ORG_RESOURCES,
  MAX_ORG_TREASURY,
  MAX_ACTIVE_RESEARCH_PER_ORG,
  STRATEGIC_GOALS,
  MAX_STRATEGIC_PLAN_STEPS,
  MAX_STRATEGIC_HISTORY,
  STRATEGIC_HORIZON_TICKS,
  MAX_ALLIANCES,
  MAX_GEOPOLITICAL_EVENTS,
  GEOPOLITICAL_EVENT_KINDS,
  INFRA_ASSET_TYPES,
  INFRA_SPECS,
  PRODUCTION_CHAINS,
  MAX_INFRA_PER_ORG,
  MAX_INFRA_LEVEL,
  BASE_LOGISTICS_CAPACITY,
  MAX_INFRA_EVENTS,
  MAX_ANALYZED_ORGS,
  MAX_ANALYZED_LINKS,
  MAX_EMERGENT_CLUSTERS,
  MAX_ACTIVE_SHOCKS,
  MAX_SHOCKS_TOTAL,
  MAX_EVOLUTION_HISTORY,
  CLUSTER_TYPES,
  EVOLUTION_EVENT_KINDS,
  upgradeGroupToOrganization,
  availableTreasury,
  availableDiscretionaryTreasury,
  minimumOperatingReserve,
  availableResources,
  getOrgTechModifiers,
  getInfraModifiers,
  evaluateLogisticsCapacity,
  createInfraAsset,
  upgradeInfraAsset,
  startInfraInvestment,
  stepInfraInvestment,
  maintainOrgInfrastructure,
  repairInfraAsset,
  evaluateEconomicInterdependence,
  findSupplyPartners,
  computeCivilizationMetrics,
  updateEmergentClusters,
  detectAndResolveCivilizationShocks,
  runCivilizationEmergence,
  getCivilizationEvolutionSummary,
  availableTechsForOrg,
  adaptOrgSpecialization,
  assessOrgSituation,
  planOrgStrategy,
  stepOrgStrategy,
  coordinateOrgStrategies,
  recomputeOrgInfluence,
  emitGeopoliticalEvent,
  createOrgAlliance,
  joinOrgAlliance,
  leaveOrgAlliance,
  evaluateDiplomaticStance,
  evaluateEconomicCompetition,
  contributeToOrganization,
  contributeResourcesToOrganization,
  allocateProjectBudget,
  spendProjectBudget,
  completeOrCancelProject,
  startProductionProject,
  selectAutonomousProductionChain,
  stepProductionProject,
  startResearchProject,
  stepResearchProject,
  shareTechBetweenOrgs,
  evaluateOrgEconomicNeeds,
  applyOrganizationFeedback,
  proposeOrgDecision,
  voteOrgDecision,
  setOrgRelation,
  terminateOrgRelation,
  executeOrgMutualAid,
  pruneOrgDiplomacy,
  proposeOrgDiplomacy,
  respondOrgDiplomacy,
  maintainOrgTrades,
  proposeOrgTrade,
  respondOrgTrade,
  executeTradeInstallment,
  terminateOrgTrade,
  runOrganizationCycle,
  mergeOrganizations,
  splitOrganization,
};
