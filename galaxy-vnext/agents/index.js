'use strict';

const { AGENT_KIND, LIFECYCLE_STATE, GOAL_STATUS, TASK_STATUS, MESSAGE_STATUS, CAPS, DECISION_PHASES } = require('./constants');
const { emptyAgentCivilization, ensureAgentCivilizationState } = require('./state');
const { createAgentCommandDispatcher } = require('./dispatcher');
const { AgentScheduler } = require('./scheduler');
const { createNoopLlmProvider, createFunctionLlmProvider, createHttpLlmProvider } = require('./llmProvider');
const { runCycle } = require('./decisionEngine');
const { recordOutcome } = require('./evolution');
const { MODULE_CATALOG } = require('./moduleCatalog');
const { verifyProposal } = require('./devVerification');

module.exports = {
  AGENT_KIND, LIFECYCLE_STATE, GOAL_STATUS, TASK_STATUS, MESSAGE_STATUS, CAPS, DECISION_PHASES,
  emptyAgentCivilization, ensureAgentCivilizationState,
  createAgentCommandDispatcher, AgentScheduler,
  createNoopLlmProvider, createFunctionLlmProvider, createHttpLlmProvider,
  runCycle, recordOutcome, MODULE_CATALOG, verifyProposal,
};
