'use strict';

const crypto = require('node:crypto');

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Deterministically consolidates measured outcomes from distinct agents.
 * Only civilization-visible memory is queried; Kernel state supplies current
 * membership and the memory service enforces per-agent read visibility.
 */
const BASE_EVIDENCE_FIELDS = Object.freeze(['agent', 'decision', 'action', 'success', 'measuredDelta']);
const EVIDENCE_SCHEMAS = Object.freeze({
  kernel_committed_learning: Object.freeze([...BASE_EVIDENCE_FIELDS, 'skill']),
  kernel_measured_collective_goal_outcome: BASE_EVIDENCE_FIELDS,
  kernel_measured_collective_task_outcome: BASE_EVIDENCE_FIELDS,
  kernel_measured_organization_project_outcome: Object.freeze([
    ...BASE_EVIDENCE_FIELDS, 'organization', 'specialization', 'techId', 'outputKind',
    'outputAmount', 'outputProduced', 'budget', 'joint',
  ]),
});
const TRUSTED_EVIDENCE_SOURCES = new Set(Object.keys(EVIDENCE_SCHEMAS));

function parseMeasuredEvidence(entry, agentId) {
  if (!entry || typeof entry.content !== 'string') return null;
  const fields = Object.create(null);
  for (const token of entry.content.split(' ')) {
    const separator = token.indexOf('=');
    if (separator < 1) return null;
    const key = token.slice(0, separator);
    const value = token.slice(separator + 1);
    if (!value || Object.prototype.hasOwnProperty.call(fields, key)) return null;
    fields[key] = value;
  }
  const required = EVIDENCE_SCHEMAS[entry.source];
  if (!required || Object.keys(fields).length !== required.length ||
      required.some(key => !Object.prototype.hasOwnProperty.call(fields, key)) ||
      fields.agent !== agentId ||
      !/^[a-zA-Z0-9_.:-]{1,128}$/.test(fields.decision) ||
      !/^[a-zA-Z0-9_.:-]{1,96}$/.test(fields.action) ||
      !['true', 'false'].includes(fields.success) ||
      !/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(fields.measuredDelta) ||
      !Number.isFinite(Number(fields.measuredDelta))) return null;
  if (entry.source === 'kernel_committed_learning' &&
      !/^[a-zA-Z0-9_.:-]{1,96}$/.test(fields.skill)) return null;
  if (entry.source === 'kernel_measured_organization_project_outcome' &&
      (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(fields.organization) ||
       !/^[a-zA-Z0-9_.:-]{1,64}$/.test(fields.specialization) ||
       !/^[a-zA-Z0-9_.:-]{1,96}$/.test(fields.techId) ||
       !/^[a-zA-Z0-9_.:-]{1,64}$/.test(fields.outputKind) ||
       !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(fields.outputAmount) ||
       !Number.isFinite(Number(fields.outputAmount)) ||
       !/^(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$/.test(fields.outputProduced) ||
       !Number.isFinite(Number(fields.outputProduced)) ||
       !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(fields.budget) ||
       !Number.isFinite(Number(fields.budget)) ||
       !['true', 'false'].includes(fields.joint))) return null;
  return { action: fields.action, success: fields.success === 'true', delta: Number(fields.measuredDelta) };
}

function createCollectiveKnowledge(options = {}) {
  const kernel = options.kernel;
  const memory = options.memory;
  if (!kernel || typeof kernel.getState !== 'function') throw new TypeError('SimulationKernel is required');
  if (!memory || typeof memory.query !== 'function' || typeof memory.append !== 'function' ||
      typeof memory.get !== 'function') throw new TypeError('persistent civilization memory is required');

  function consolidate(input = {}) {
    const state = kernel.getState();
    const agents = state.agentCivilization && state.agentCivilization.agents || {};
    const civilizations = new Map();
    for (const agent of Object.values(agents)) {
      if (!agent || agent.lifecycle.state !== 'active' || !agent.identity.empireId) continue;
      const empire = state.empires[agent.identity.empireId];
      if (!empire || !empire.civilizationId) continue;
      const list = civilizations.get(empire.civilizationId) || [];
      list.push(agent.id);
      civilizations.set(empire.civilizationId, list);
    }

    const report = { civilizations: 0, consolidated: 0, skippedInsufficientEvidence: 0, skippedExisting: 0, rejectedUntrustedEvidence: 0, rejectedMalformedEvidence: 0 };
    for (const [civilizationId, memberIds] of [...civilizations.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      if (input.civilizationId && input.civilizationId !== civilizationId) continue;
      report.civilizations += 1;
      const evidence = new Map();
      for (const agentId of memberIds.sort()) {
        const entries = memory.query({ civilizationId, kind: 'measured_learning', limit: 100 }, {
          agentId, civilizationId,
        });
        for (const entry of entries) {
          // Civilization-visible queries return peer entries too; only the
          // authenticated owner is evaluated in this agent's evidence pass.
          if (entry.ownerAgentId !== agentId) continue;
          if (!TRUSTED_EVIDENCE_SOURCES.has(entry.source)) {
            report.rejectedUntrustedEvidence += 1;
            continue;
          }
          const parsed = parseMeasuredEvidence(entry, agentId);
          if (!parsed || !Number.isSafeInteger(entry.tick) || entry.tick < 0) {
            report.rejectedMalformedEvidence += 1;
            continue;
          }
          const key = parsed.action;
          const group = evidence.get(key) || new Map();
          if (!group.has(agentId)) {
            group.set(agentId, { success: parsed.success, delta: parsed.delta, tick: entry.tick });
          }
          evidence.set(key, group);
        }
      }
      const publisherId = memberIds[0];
      for (const [actionType, byAgent] of [...evidence.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
        if (byAgent.size < 2) { report.skippedInsufficientEvidence += 1; continue; }
        if (!actionType || !/^[a-zA-Z0-9_.:-]{1,96}$/.test(actionType)) {
          report.skippedInvalidEvidence = (report.skippedInvalidEvidence || 0) + 1;
          continue;
        }
        const observations = [...byAgent.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
        const successes = observations.filter(([,x])=>x.success).length;
        const successRate = successes / observations.length;
        const meanDelta = observations.reduce((sum,[,x])=>sum+x.delta,0) / observations.length;
        const sourceIds = observations.map(([id])=>id);
        const id = 'collective_' + hash(JSON.stringify({ civilizationId, actionType, sourceIds })).slice(0,24);
        if (memory.get(id, { agentId: publisherId, civilizationId })) {
          report.skippedExisting += 1;
          continue;
        }
        memory.append({
          id, civilizationId, kind: 'collective_knowledge', visibility: 'civilization',
          content: `action=${actionType} samples=${observations.length} success_rate=${successRate.toFixed(4)} mean_delta=${meanDelta.toFixed(4)} contributors=${sourceIds.join(',')}`,
          source: 'deterministic_multi_agent_consolidation',
          confidence: Math.min(0.95, 0.55 + observations.length * 0.1),
          tick: Math.max(...observations.map(([,x])=>x.tick)),
          tags: ['collective-learning', actionType],
        }, { agentId: publisherId, civilizationId });
        report.consolidated += 1;
      }
    }
    return Object.freeze(report);
  }

  return Object.freeze({ consolidate });
}

module.exports = { createCollectiveKnowledge };
