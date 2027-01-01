'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

const MEMBER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_MEMBERS = 256;

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createSwarmIntelligence(options = {}) {
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }
  const members = new Map();

  function registerMember(member) {
    if (!member || typeof member !== 'object' || Array.isArray(member) ||
        typeof member.id !== 'string' || !MEMBER_ID.test(member.id) ||
        typeof member.role !== 'string' || !member.role.trim() ||
        !Array.isArray(member.capabilities) ||
        member.capabilities.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new TypeError('swarm member identity, role, and capabilities are required');
    }
    if (!members.has(member.id) && members.size >= MAX_MEMBERS) {
      throw new RangeError('swarm membership limit reached');
    }
    const entry = Object.freeze({
      id: member.id,
      role: member.role.slice(0, 64),
      capabilities: Array.from(new Set(member.capabilities)).slice(0, 64),
      trust: typeof member.trust === 'string' ? member.trust.slice(0, 64) : 'unverified',
    });
    members.set(entry.id, entry);
    return entry;
  }

  function listMembers() {
    return Array.from(members.values()).map((member) => clone(member));
  }

  async function coordinate(input = {}) {
    if (!inferenceGateway) {
      throw Object.assign(new TypeError('inferenceGateway is required for swarm coordination'), {
        code: 'swarm.inference_unavailable',
      });
    }
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        typeof input.objective !== 'string' || !input.objective.trim()) {
      throw new TypeError('swarm objective is required');
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'swarm-coordination';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const roster = listMembers();
    const prompt = [
      'Coordinate the following bounded collective task using only the registered members.',
      `Objective: ${input.objective.slice(0, 2048)}`,
      `Members: ${JSON.stringify(roster.length ? roster : [{ id: 'local-coordinator', role: 'coordinator', capabilities: ['completion'] }])}`,
      'Return a bounded coordination plan; do not claim distributed consensus or authority.',
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'galaxy-swarm-coordinator',
        title: String(input.title || 'Swarm coordination').slice(0, 256),
        prompt,
        contextRef: input.objective.slice(0, 8192),
        allowedFileScope: [],
        acceptanceCriteria: ['Return a bounded local coordination plan.'],
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('swarm.inference_failed', error);
    }
    assertGatewayResult(result, 'swarm.inference_failed');
    return Object.freeze({
      taskId,
      objective: input.objective,
      memberIds: roster.map((member) => member.id),
      distributedConsensus: false,
      inference: gatewayInferenceView(result, inferenceResultStore),
    });
  }

  return Object.freeze({
    registerMember,
    listMembers,
    coordinate,
  });
}

module.exports = { createSwarmIntelligence };
