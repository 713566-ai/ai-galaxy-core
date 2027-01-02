'use strict';

const { err } = require('../../kernel/errors');
const { AGENT_KIND, LIFECYCLE_STATE } = require('../../agents/constants');
const { analyzeOpportunities } = require('./technologyAdvisor');
const { createTaskFromOpportunity } = require('./engineeringTaskFactory');
const { buildImprovementPlan } = require('./improvementPlanner');
const { buildChangeProposal } = require('./changeProposalManager');

class DevAgentBridge {
  constructor({ config, devAgentStore, knowledgeStore, sandboxStore, evaluationEngine, devAgentAdapter = null }) {
    this.config = config;
    this.devAgentStore = devAgentStore;
    this.knowledgeStore = knowledgeStore;
    this.sandboxStore = sandboxStore;
    this.evaluationEngine = evaluationEngine || null;
    this.devAgentAdapter = devAgentAdapter;
    this._lastOpportunities = [];
  }

  analyzeTechnologyOpportunities(options = {}) {
    const opportunities = analyzeOpportunities({
      knowledgeStore: this.knowledgeStore,
      sandboxStore: this.sandboxStore,
      evaluationEngine: this.evaluationEngine,
      options,
    });
    this._lastOpportunities = opportunities;
    return {
      count: opportunities.length,
      opportunities,
    };
  }

  createEngineeringTasks(options = {}) {
    const opportunities = Array.isArray(options.opportunities)
      ? options.opportunities
      : analyzeOpportunities({
          knowledgeStore: this.knowledgeStore,
          sandboxStore: this.sandboxStore,
          evaluationEngine: this.evaluationEngine,
          options,
        });

    let created = 0;
    let deduplicated = 0;
    let rejectedStale = 0;
    const tasks = [];
    const maxHistory = this.config.maxDevAgentHistory || 30;

    for (const opp of opportunities) {
      if (!this._resolveCurrentEvaluation(opp.technologyId, opp.sourceReferences)) {
        rejectedStale += 1;
        continue;
      }
      const candidate = createTaskFromOpportunity(opp, options, maxHistory);
      const existing = this.devAgentStore.getTask(candidate.taskId);
      if (existing) {
        if (!this._resolveCurrentEvaluation(existing.knowledgeId, existing)) {
          rejectedStale += 1;
        } else {
          deduplicated += 1;
        }
        tasks.push(existing);
      } else {
        this.devAgentStore.setTask(candidate);
        created += 1;
        tasks.push(candidate);
      }
    }

    this.devAgentStore.save();
    return {
      created,
      deduplicated,
      rejectedStale,
      total: this.devAgentStore.stats().totalTasks,
      tasks,
    };
  }

  getEngineeringTasks(options = {}) {
    return this.devAgentStore.listTasks(options);
  }

  getEngineeringTask(id) {
    return this.devAgentStore.getTask(id);
  }

  _resolveCurrentEvaluation(knowledgeId, references = {}) {
    const record = this.knowledgeStore.get(knowledgeId);
    const evaluation = record && record.analysis ? record.analysis.latestEvaluation : null;
    if (!record || !evaluation || !this.evaluationEngine ||
        typeof this.evaluationEngine.getEvaluationReport !== 'function' ||
        evaluation.recommendation === 'not_recommended' ||
        evaluation.recommendation === 'insufficient_information' ||
        !Number.isFinite(Number(evaluation.confidence)) ||
        Number(evaluation.confidence) < 40) return null;

    const expectedEvaluationId = record.id + '@' + evaluation.evaluatedAt;
    if (references.evaluationId !== expectedEvaluationId) return null;

    const mirrored = evaluation.detailedReport;
    if (!mirrored || references.detailedEvaluationId !== mirrored.evaluationId ||
        references.evaluationInputFingerprint !== mirrored.inputFingerprint) return null;

    const latest = this.evaluationEngine.getEvaluationReport(record.id);
    const exact = this.evaluationEngine.getEvaluationReport(references.detailedEvaluationId);
    if (!latest || !exact ||
        latest.evaluationId !== references.detailedEvaluationId ||
        exact.evaluationId !== references.detailedEvaluationId ||
        exact.technologyId !== record.id ||
        exact.inputFingerprint !== references.evaluationInputFingerprint ||
        !Array.isArray(exact.blockReasons) || exact.blockReasons.length > 0 ||
        exact.recommendation === 'blocked' || exact.recommendation === 'not_recommended' ||
        exact.grantsAdoptionPermission !== false || exact.allowCodeExecution !== false) {
      return null;
    }
    return { record, evaluation, detailedReport: exact };
  }

  _assertTaskEvaluationCurrent(task) {
    if (!this._resolveCurrentEvaluation(task.knowledgeId, task)) {
      throw err('validation.invalid', 'engineering task evaluation evidence is missing, stale or policy-blocked', {
        taskId: task.taskId,
      });
    }
  }

  _resolveActiveDevAgents(options = {}) {
    if (options.devAgentAdapter && typeof options.devAgentAdapter.listAgents === 'function') {
      return options.devAgentAdapter.listAgents();
    }
    if (this.devAgentAdapter && typeof this.devAgentAdapter.listAgents === 'function') {
      return this.devAgentAdapter.listAgents();
    }
    if (Array.isArray(options.agents)) {
      return options.agents;
    }
    return [];
  }

  async assignEngineeringTask(taskId, options = {}) {
    const task = this.devAgentStore.getTask(taskId);
    if (!task) throw err('not_found', `engineering task not found: ${taskId}`);
    this._assertTaskEvaluationCurrent(task);

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const maxHistory = this.config.maxDevAgentHistory || 30;

    const agents = this._resolveActiveDevAgents(options);
    const activeDevAgents = agents.filter(a =>
      a &&
      (a.kind === AGENT_KIND.DEV || a.kind === 'dev') &&
      (a.lifecycleState === LIFECYCLE_STATE.ACTIVE || a.lifecycleState === 'active')
    );

    let targetAgent = null;
    if (options.agentId) {
      targetAgent = activeDevAgents.find(a => a.id === options.agentId) || null;
      if (!targetAgent) {
        throw err('not_found', `active DevAgent not found: ${options.agentId}`);
      }
    } else {
      targetAgent = activeDevAgents[0] || null;
      if (!targetAgent) {
        throw err('not_found', 'no active DevAgent available for task assignment');
      }
    }

    const adapter = options.devAgentAdapter || this.devAgentAdapter;
    const sanitizedContext = {
      taskId: task.taskId,
      knowledgeId: task.knowledgeId,
      goal: task.goal,
      targetSubsystem: task.targetSubsystem,
      constraints: task.constraints,
      // Explicitly omit any tokens or secrets
    };

    let updated = {
      ...task,
      status: 'assigned',
      assignedDevAgentId: targetAgent.id,
      updatedAt: nowIso,
      history: [
        ...(task.history || []),
        { at: nowIso, action: 'assigned', status: 'assigned', note: `Assigned to ${targetAgent.id}` },
      ].slice(-maxHistory),
    };

    if (adapter && typeof adapter.analyzeTask === 'function') {
      try {
        const analysisRes = await adapter.analyzeTask(targetAgent.id, sanitizedContext);
        updated = {
          ...updated,
          status: 'in_analysis',
          agentAnalysisResult: analysisRes || { summary: 'completed' },
          updatedAt: nowIso,
          history: [
            ...updated.history,
            { at: nowIso, action: 'agent_analysis_completed', status: 'in_analysis', note: `Analyzed by ${targetAgent.id}` },
          ].slice(-maxHistory),
        };
      } catch (e) {
        updated = {
          ...updated,
          status: 'blocked',
          updatedAt: nowIso,
          history: [
            ...updated.history,
            { at: nowIso, action: 'agent_analysis_failed', status: 'blocked', note: e.message || 'adapter error' },
          ].slice(-maxHistory),
        };
        this.devAgentStore.setTask(updated);
        this.devAgentStore.save();
        throw err('integration.failed', `DevAgent analysis failed: ${e.message}`, { taskId });
      }
    }

    this.devAgentStore.setTask(updated);
    this.devAgentStore.save();
    return this.devAgentStore.getTask(taskId);
  }

  planEngineeringTask(id, options = {}) {
    const task = this.devAgentStore.getTask(id);
    if (!task) throw err('not_found', `engineering task not found: ${id}`);
    this._assertTaskEvaluationCurrent(task);

    const nowIso = new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString();
    const maxHistory = this.config.maxDevAgentHistory || 30;
    const plan = buildImprovementPlan(task, options);

    const updated = {
      ...task,
      status: 'planned',
      plan,
      updatedAt: nowIso,
      history: [
        ...(task.history || []),
        { at: nowIso, action: 'planned', status: 'planned', note: '9-part improvement plan generated (autoExecute=false)' },
      ].slice(-maxHistory),
    };

    this.devAgentStore.setTask(updated);
    this.devAgentStore.save();
    return this.devAgentStore.getTask(id);
  }

  createChangeProposal(taskId, options = {}) {
    const task = this.devAgentStore.getTask(taskId);
    if (!task) throw err('not_found', `engineering task not found: ${taskId}`);

    if (options.autoApply === true || options.applyChanges === true) {
      throw err('auth.forbidden', 'automatic code application is strictly prohibited in Stage 5.0-E');
    }
    this._assertTaskEvaluationCurrent(task);

    const maxHistory = this.config.maxDevAgentHistory || 30;
    const proposal = buildChangeProposal(task, options, maxHistory);
    const existing = this.devAgentStore.getProposal(proposal.proposalId);
    if (existing) {
      return { action: 'deduplicated', proposal: existing };
    }

    const nowIso = proposal.createdAt;
    const updatedTask = {
      ...task,
      status: 'proposed',
      updatedAt: nowIso,
      history: [
        ...(task.history || []),
        { at: nowIso, action: 'change_proposal_created', status: 'proposed', note: proposal.proposalId },
      ].slice(-maxHistory),
    };

    this.devAgentStore.setProposal(proposal);
    this.devAgentStore.setTask(updatedTask);
    this.devAgentStore.save();
    return { action: 'created', proposal: this.devAgentStore.getProposal(proposal.proposalId) };
  }

  getChangeProposal(id) {
    return this.devAgentStore.getProposal(id);
  }

  listChangeProposals(options = {}) {
    return this.devAgentStore.listProposals(options);
  }

  getDevAgentIntegrationStatus() {
    return {
      autoApplyAllowed: false,
      autoApprovalEnabled: false,
      protectedKernelIsolation: true,
      adapterConfigured: Boolean(this.devAgentAdapter),
      store: this.devAgentStore.stats(),
      lastOpportunitiesCount: this._lastOpportunities.length,
    };
  }
}

module.exports = { DevAgentBridge };
