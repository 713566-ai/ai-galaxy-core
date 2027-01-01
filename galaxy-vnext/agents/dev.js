'use strict';

const { err } = require('../kernel/errors');
const { hashObject } = require('../kernel/canonical');
const { CAPS, LIFECYCLE_STATE, RNG_STREAM } = require('./constants');
const { boundedPush, deterministicId, shortId, shortText } = require('./state');
const { MODULE_CATALOG, CATALOG_BY_ID } = require('./moduleCatalog');
const { verifyProposal, pruneTestReports } = require('./devVerification');
const { activeGoals, applyMeasuredProgress, createGoal } = require('./goals');
const { addWorking, addKnowledge, addEpisode, upsertSemantic, consolidateMemory } = require('./memory');
const { sendMessage, publishSharedKnowledge } = require('./communication');
const { choosePeer } = require('./world');

const MIN_APPROVALS = 2;
const TOOL_CHECKS = Object.freeze(['acceptance_criteria']);

function devMetrics(ac) { return ac.dev.metrics; }

function isTerminalProposal(p) {
  return !!p && (p.status === 'approved' || p.status === 'rejected');
}

function isTerminalSpec(s) {
  return !!s && (s.status === 'done' || s.status === 'closed');
}

function _syncSpecStatus(ac, specId, tick) {
  const spec = ac.dev.specs && ac.dev.specs[specId];
  if (!spec || isTerminalSpec(spec)) return;
  const related = Object.values(ac.dev.proposals || {}).filter(p => p.specId === specId);
  if (!related.length || related.some(p => !isTerminalProposal(p))) return;
  spec.status = related.some(p => p.status === 'approved') ? 'done' : 'closed';
  spec.completedTick = tick;
}

function pruneDevProposals(ac, keepTerminal = Math.floor(CAPS.DEV_PROPOSALS / 2)) {
  if (!ac || !ac.dev || !ac.dev.proposals) return 0;
  const terminal = Object.values(ac.dev.proposals)
    .filter(isTerminalProposal)
    .sort((a, b) =>
      ((a.confirmedTick ?? a.createdTick ?? 0) - (b.confirmedTick ?? b.createdTick ?? 0))
      || (a.createdTick - b.createdTick)
      || a.id.localeCompare(b.id)
    );
  const toRemove = terminal.length - Math.max(0, keepTerminal);
  if (toRemove <= 0) return 0;
  for (let i = 0; i < toRemove; i++) {
    delete ac.dev.proposals[terminal[i].id];
  }
  return toRemove;
}

function pruneDevSpecs(ac, keepTerminal = Math.floor(CAPS.DEV_SPECS / 2)) {
  if (!ac || !ac.dev || !ac.dev.specs) return 0;
  const referenced = new Set(Object.values(ac.dev.proposals || {}).map(p => p.specId).filter(Boolean));
  const terminal = Object.values(ac.dev.specs)
    .filter(isTerminalSpec)
    .sort((a, b) =>
      ((a.completedTick ?? a.createdTick ?? 0) - (b.completedTick ?? b.createdTick ?? 0))
      || (a.createdTick - b.createdTick)
      || a.id.localeCompare(b.id)
    );
  const excess = terminal.length - Math.max(0, keepTerminal);
  if (excess <= 0) return 0;
  let removed = 0;
  for (let i = 0; i < terminal.length && removed < excess; i++) {
    if (referenced.has(terminal[i].id)) continue;
    delete ac.dev.specs[terminal[i].id];
    removed += 1;
  }
  return removed;
}

function pruneDevTools(ac, maxTools = CAPS.DEV_TOOLS) {
  if (!ac || !ac.dev || !ac.dev.tools) return 0;
  const total = Object.keys(ac.dev.tools).length;
  if (total < maxTools) return 0;
  const inactive = Object.values(ac.dev.tools)
    .filter(t => t.status !== 'active')
    .sort((a, b) => (a.createdTick - b.createdTick) || a.id.localeCompare(b.id));
  let removed = 0;
  const need = total - maxTools + 1;
  for (let i = 0; i < inactive.length && removed < need; i++) {
    delete ac.dev.tools[inactive[i].id];
    removed += 1;
  }
  return removed;
}

function pruneDevState(ac) {
  pruneDevProposals(ac);
  pruneDevSpecs(ac);
  pruneDevTools(ac, CAPS.DEV_TOOLS + 1);
  pruneTestReports(ac, CAPS.DEV_TEST_REPORTS);
}

function analyzeGalaxy(state, ac, record, tick) {
  const modules = Object.values(ac.dev.modules);
  const empires = Object.keys(state.empires).length;
  const agents = Object.keys(state.agents).length;
  const summary = `tick=${tick};empires=${empires};agents=${agents};modules=${modules.length};proposals=${Object.keys(ac.dev.proposals).length}`;
  addWorking(record, { key: 'galaxy.analysis', text: summary, salience: 0.7, tags: ['analysis'] }, tick);
  upsertSemantic(record, { key: 'galaxy.snapshot', value: summary, confidence: 0.8, source: 'dev_analyze' }, tick);
  devMetrics(ac).analyses += 1;
  const delta = 1;
  applyMeasuredProgress(record, 'analyses', delta, tick);
  return { success: true, measuredDelta: delta, summary };
}

function researchModule(ac, record, tick, rng, requestedId = null) {
  const known = new Set(ac.dev.modules.map(m => m.id));
  if (requestedId) {
    const exact = CATALOG_BY_ID[shortId(requestedId, 'moduleId')];
    if (!exact) throw err('schema.invalid', 'module not in dev catalog');
    if (known.has(exact.id)) return { success: false, measuredDelta: 0, summary: `module ${exact.id} already researched` };
    const m = exact;
    return _recordModule(ac, record, tick, m);
  }
  const candidates = MODULE_CATALOG.filter(m => !known.has(m.id));
  if (!candidates.length) return { success: false, measuredDelta: 0, summary: 'all catalog modules researched' };
  const idx = rng.nextInt(RNG_STREAM, 0, candidates.length - 1);
  return _recordModule(ac, record, tick, candidates[idx]);
}

function _recordModule(ac, record, tick, m) {
  const entry = {
    id: m.id, path: m.path, layer: m.layer, purpose: m.purpose,
    allowedIntents: m.allowedIntents.slice(), researchedTick: tick, researchedBy: record.id,
  };
  ac.dev.modules.push(entry);
  ac.dev.modules.sort((a, b) => a.id.localeCompare(b.id));
  devMetrics(ac).moduleResearch += 1;
  addKnowledge(record, { topic: `module:${m.id}`, content: `${m.path}: ${m.purpose}`, confidence: 0.85 }, tick);
  return { success: true, measuredDelta: 1, summary: `researched ${m.id}`, moduleId: m.id };
}

function createSpec(ac, record, input, tick) {
  const moduleId = shortId(String(input.moduleId || ''), 'moduleId');
  const moduleDef = CATALOG_BY_ID[moduleId];
  if (!moduleDef) throw err('schema.invalid', 'module not in dev catalog');
  if (!ac.dev.modules.some(m => m.id === moduleId)) throw err('conflict.prerequisite', 'module not researched yet');
  if (Object.keys(ac.dev.specs).length >= CAPS.DEV_SPECS) {
    pruneDevProposals(ac);
    const activeCount = Object.values(ac.dev.specs).filter(s => !isTerminalSpec(s)).length;
    pruneDevSpecs(ac, Math.min(Math.floor(CAPS.DEV_SPECS / 2), Math.max(0, CAPS.DEV_SPECS - 1 - activeCount)));
    if (Object.keys(ac.dev.specs).length >= CAPS.DEV_SPECS) throw err('limit.exceeded', 'dev specs limit');
  }
  let seq = Object.keys(ac.dev.specs).length;
  let id = deterministicId('spec', record.id, moduleId, tick, seq);
  while (ac.dev.specs[id]) {
    id = deterministicId('spec', record.id, moduleId, tick, ++seq);
  }
  const spec = {
    id,
    moduleId,
    targetPath: moduleDef.path,
    title: shortText(String(input.title || `Improve ${moduleId}`), 'spec.title', 120),
    rationale: shortText(String(input.rationale || `Measured improvement opportunity in ${moduleDef.layer}`), 'spec.rationale', CAPS.MAX_TEXT_LEN),
    acceptanceCriteria: [
      'static-readonly-verification passes with zero failures',
      'no SimulationKernel bypass or unrestricted state mutation',
      `${moduleDef.allowedIntents[0]} stays within module contract`,
    ],
    createdBy: record.id,
    status: 'open',
    createdTick: tick,
  };
  ac.dev.specs[id] = spec;
  devMetrics(ac).specsCreated += 1;
  return spec;
}

function createProposal(ac, record, input, tick) {
  const specs = Object.values(ac.dev.specs).filter(s => s.status === 'open' || s.status === 'in_progress')
    .sort((a, b) => a.id.localeCompare(b.id));
  const spec = input.specId ? ac.dev.specs[shortId(input.specId, 'specId')] : specs[0];
  if (!spec) throw err('conflict.prerequisite', 'no open technical spec');
  if (Object.keys(ac.dev.proposals).length >= CAPS.DEV_PROPOSALS) {
    const activeCount = Object.values(ac.dev.proposals).filter(p => !isTerminalProposal(p)).length;
    pruneDevProposals(ac, Math.min(Math.floor(CAPS.DEV_PROPOSALS / 2), Math.max(0, CAPS.DEV_PROPOSALS - 1 - activeCount)));
    if (Object.keys(ac.dev.proposals).length >= CAPS.DEV_PROPOSALS) throw err('limit.exceeded', 'dev proposals limit');
  }
  const moduleDef = CATALOG_BY_ID[spec.moduleId];
  const intent = shortText(String(input.intent || moduleDef.allowedIntents[0]), 'proposal.intent', 48);
  if (!moduleDef.allowedIntents.includes(intent)) throw err('schema.invalid', 'intent not allowed for module');
  const title = shortText(String(input.title || `${intent}: ${spec.moduleId}`), 'proposal.title', 120);
  let seq = Object.keys(ac.dev.proposals).length;
  let id = deterministicId('prop', record.id, spec.id, tick, seq);
  while (ac.dev.proposals[id]) {
    id = deterministicId('prop', record.id, spec.id, tick, ++seq);
  }
  const diffHash = hashObject({ targetPath: spec.targetPath, specId: spec.id, intent, title });
  const proposal = {
    id,
    specId: spec.id,
    moduleId: spec.moduleId,
    targetPath: spec.targetPath,
    intent,
    title,
    diffHash,
    changeRequest: {
      targetPath: spec.targetPath,
      intent,
      rationale: spec.rationale,
      acceptanceCriteria: spec.acceptanceCriteria.slice(),
      diffHash,
      appliesSourceWrite: false,
    },
    status: 'draft',
    createdBy: record.id,
    createdTick: tick,
    approvals: [],
    rejections: [],
    testReportId: null,
    confirmedBy: null,
    confirmedTick: null,
  };
  ac.dev.proposals[id] = proposal;
  spec.status = 'in_progress';
  devMetrics(ac).proposalsCreated += 1;
  return proposal;
}

function runTest(ac, record, input, tick) {
  const proposal = input.proposalId
    ? ac.dev.proposals[shortId(input.proposalId, 'proposalId')]
    : Object.values(ac.dev.proposals).filter(p => p.status === 'draft' || p.status === 'testing')
      .sort((a, b) => a.id.localeCompare(b.id))[0];
  if (!proposal) throw err('conflict.prerequisite', 'no testable proposal');
  const report = verifyProposal({ agentCivilization: ac }, ac, proposal.id, tick);
  proposal.testReportId = report.id;
  proposal.status = report.ok ? 'testing' : 'rejected';
  if (!report.ok) {
    devMetrics(ac).rejections += 1;
    _syncSpecStatus(ac, proposal.specId, tick);
  }
  devMetrics(ac).testsRun += 1;
  return { proposal, report };
}

function reviewProposal(ac, record, input, tick) {
  const proposal = input.proposalId
    ? ac.dev.proposals[shortId(input.proposalId, 'proposalId')]
    : Object.values(ac.dev.proposals).filter(p => p.status === 'testing')
      .sort((a, b) => a.id.localeCompare(b.id))[0];
  if (!proposal) throw err('conflict.prerequisite', 'no proposal in testing');
  if (proposal.createdBy === record.id) throw err('auth.forbidden', 'author cannot review own proposal');
  const report = proposal.testReportId ? ac.dev.testReports[proposal.testReportId] : null;
  if (!report || !report.ok) {
    if (!proposal.rejections.includes(record.id)) proposal.rejections.push(record.id);
    proposal.status = 'rejected';
    devMetrics(ac).rejections += 1;
    _syncSpecStatus(ac, proposal.specId, tick);
    return { proposal, decision: 'reject', measuredDelta: 0 };
  }
  if (!proposal.approvals.includes(record.id)) proposal.approvals.push(record.id);
  if (proposal.rejections.length > 0) {
    proposal.status = 'rejected';
    _syncSpecStatus(ac, proposal.specId, tick);
  } else if (proposal.approvals.length >= MIN_APPROVALS) proposal.status = 'approved_pending_confirmation';
  devMetrics(ac).approvals += 1;
  return { proposal, decision: 'approve', measuredDelta: 1 };
}

function confirmProposal(ac, input, tick, command) {
  const role = command && command.actor && command.actor.role;
  if (!['operator', 'admin'].includes(role)) {
    throw err('auth.forbidden', 'code change confirmation requires operator or admin authorization');
  }
  const proposal = ac.dev.proposals[shortId(input.proposalId, 'proposalId')];
  if (!proposal) throw err('schema.invalid', 'proposal not found');
  if (proposal.status !== 'approved_pending_confirmation') {
    throw err('conflict.invalid_state', 'proposal requires passing tests and peer approvals before confirmation');
  }
  const report = ac.dev.testReports[proposal.testReportId];
  if (!report || !report.ok || proposal.approvals.length < MIN_APPROVALS || proposal.rejections.length > 0) {
    throw err('conflict.invalid_state', 'proposal failed verification or review');
  }
  proposal.status = 'approved';
  proposal.confirmedBy = role;
  proposal.confirmedTick = tick;
  proposal.changeRequest.confirmedBy = role;
  proposal.changeRequest.confirmedTick = tick;
  _syncSpecStatus(ac, proposal.specId, tick);
  return proposal;
}

function registerTool(ac, record, input, tick) {
  const check = shortText(String(input.check || TOOL_CHECKS[0]), 'tool.check', 48);
  if (!TOOL_CHECKS.includes(check)) throw err('schema.invalid', 'tool check not allowed');
  const name = shortText(String(input.name || `tool_${check}`), 'tool.name', 48);
  const existing = Object.values(ac.dev.tools).find(t => t.status === 'active' && t.check === check && t.name === name);
  if (existing) return existing;
  if (Object.keys(ac.dev.tools).length >= CAPS.DEV_TOOLS) {
    pruneDevTools(ac, CAPS.DEV_TOOLS);
    if (Object.keys(ac.dev.tools).length >= CAPS.DEV_TOOLS) throw err('limit.exceeded', 'dev tools limit');
  }
  let seq = Object.keys(ac.dev.tools).length;
  let id = deterministicId('tool', record.id, name, tick, seq);
  while (ac.dev.tools[id]) {
    id = deterministicId('tool', record.id, name, tick, ++seq);
  }
  const tool = {
    id, name, check, description: `Read-only static check: ${check}`,
    createdBy: record.id, createdTick: tick, status: 'active',
  };
  ac.dev.tools[id] = tool;
  devMetrics(ac).toolsRegistered += 1;
  return tool;
}

function executeAction(state, ac, record, action, tick, rng) {
  const type = shortText(String(action.type), 'dev.action.type', 48);
  const args = action.args && typeof action.args === 'object' ? action.args : {};
  const result = (success, measuredDelta, summary, extra = {}) => ({
    type, success: !!success, measuredDelta: Number.isFinite(measuredDelta) ? measuredDelta : 0,
    summary: String(summary).slice(0, CAPS.MAX_TEXT_LEN), ...extra,
  });

  switch (type) {
    case 'dev_analyze': {
      const r = analyzeGalaxy(state, ac, record, tick);
      return result(true, r.measuredDelta, r.summary);
    }
    case 'dev_research_module': {
      const r = researchModule(ac, record, tick, rng, args.moduleId);
      return result(r.success, r.measuredDelta, r.summary, { moduleId: r.moduleId });
    }
    case 'dev_create_spec': {
      const researched = ac.dev.modules.slice().sort((a, b) => a.id.localeCompare(b.id));
      const specModule = args.moduleId || (researched.find(m => !Object.values(ac.dev.specs).some(s => s.moduleId === m.id)) || researched[0] || {}).id;
      if (!specModule) return result(false, 0, 'no researched module for spec');
      const spec = createSpec(ac, record, { ...args, moduleId: specModule }, tick);
      return result(true, 1, `created spec ${spec.id}`, { specId: spec.id });
    }
    case 'dev_propose_change': {
      const proposal = createProposal(ac, record, args, tick);
      return result(true, 1, `created proposal ${proposal.id}`, { proposalId: proposal.id });
    }
    case 'dev_run_test': {
      const { proposal, report } = runTest(ac, record, args, tick);
      return result(report.ok, report.passed, `test ${report.ok ? 'passed' : 'failed'} (${report.passed}/${report.checks.length})`, { proposalId: proposal.id, reportId: report.id, passed: report.passed, failed: report.failed });
    }
    case 'dev_review': {
      const { proposal, decision, measuredDelta } = reviewProposal(ac, record, args, tick);
      return result(decision === 'approve', measuredDelta, `${decision} ${proposal.id} (${proposal.approvals.length}/${MIN_APPROVALS})`, { proposalId: proposal.id });
    }
    case 'dev_confirm': {
      const proposal = confirmProposal(ac, args, tick, action.command || null);
      return result(true, 1, `confirmed ${proposal.id} by operator`, { proposalId: proposal.id });
    }
    case 'dev_register_tool': {
      const tool = registerTool(ac, record, args, tick);
      return result(true, 1, `registered ${tool.name}`, { toolId: tool.id });
    }
    case 'send_message':
    case 'reply_message': {
      const peer = args.to ? ac.agents[args.to] : choosePeer(ac, record, rng, true);
      if (!peer) return result(false, 0, 'no dev peer available');
      let msg;
      if (type === 'reply_message') {
        const inbox = record.communication.inbox.map(id => ac.messages[id]).filter(m => m && m.status === 'delivered');
        if (!inbox.length) return result(false, 0, 'no dev messages to answer');
        const target = inbox[0];
        msg = sendMessage(state, ac, {
          from: record.id, to: target.from, kind: 'reply', subject: `re:${target.subject}`,
          body: `dev-ack:${target.id.slice(-8)};modules=${ac.dev.modules.length}`,
          priority: target.priority, causationId: target.id, hopCount: (target.hopCount || 0) + 1,
        }, tick);
      } else {
        msg = sendMessage(state, ac, {
          from: record.id, to: peer.id, kind: 'info', subject: `dev-status-${tick}`,
          body: `dev tick=${tick} modules=${ac.dev.modules.length} proposals=${Object.keys(ac.dev.proposals).length}`,
          priority: 'normal', hopCount: args.hopCount || 0,
        }, tick);
      }
      const ok = msg.status === 'delivered';
      return result(ok, ok ? 1 : 0, `dev message ${msg.status}`, { messageId: msg.id });
    }
    case 'share_knowledge': {
      const topic = `dev.${record.status.focus || 'code_analysis'}.${tick}`;
      const item = publishSharedKnowledge(ac, { from: record.id, topic, content: `modules=${ac.dev.modules.length};tests=${devMetrics(ac).testsRun}`, confidence: 0.8 }, tick);
      applyMeasuredProgress(record, 'knowledge_count', 1, tick);
      return result(true, item.uses === 1 ? 1 : 0, `shared dev knowledge ${topic}`);
    }
    case 'goal_adopt': {
      const types = ['analyze_galaxy', 'build_knowledge', 'propose_improvement', 'cooperate_with_peers'];
      const active = new Set(activeGoals(record).map(g => g.type));
      const next = types.find(t => !active.has(t));
      if (!next) return result(false, 0, 'no new dev goal');
      const goal = createGoal(record, { type: next, source: 'autonomous', priority: 0.6 }, tick);
      return result(true, 1, `adopted dev goal ${goal.type}`, { goalId: goal.id });
    }
    case 'memory_consolidate': {
      const s = consolidateMemory(record, ac, tick);
      return result(s.consolidatedFacts > 0, s.consolidatedFacts, `consolidated ${s.consolidatedFacts} dev facts`);
    }
    default:
      throw err('schema.invalid', `unsupported dev action: ${type}`);
  }
}

function onDevTick(ac, tick) {
  pruneDevState(ac);
  for (const rec of Object.values(ac.agents)) {
    if (rec.identity.kind === 'dev' && rec.lifecycle.state === LIFECYCLE_STATE.ACTIVE) {
      addEpisode(rec, { type: 'dev_tick', summary: `tick ${tick}`, success: true, measuredDelta: 0 }, tick);
    }
  }
}

module.exports = {
  MIN_APPROVALS, TOOL_CHECKS,
  isTerminalProposal, isTerminalSpec, pruneDevProposals, pruneDevSpecs, pruneDevTools, pruneDevState,
  analyzeGalaxy, researchModule, createSpec, createProposal, runTest,
  reviewProposal, confirmProposal, registerTool, executeAction, onDevTick,
};
