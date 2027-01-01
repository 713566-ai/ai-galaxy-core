'use strict';

/**
 * Static, read-only catalog of Galaxy vNext modules available for DevAgent research.
 * No dynamic require(), no code execution, no writes outside the kernel transaction.
 */
const MODULE_CATALOG = Object.freeze([
  { id: 'kernel.commands', path: 'galaxy-vnext/commands/registry.js', layer: 'kernel', purpose: 'Command type registry, validation and role authorization', allowedIntents: ['add_command_type', 'improve_validation'] },
  { id: 'kernel.queue', path: 'galaxy-vnext/commands/commandQueue.js', layer: 'kernel', purpose: 'Deterministic WDRR command scheduling', allowedIntents: ['improve_fairness', 'optimize_queue'] },
  { id: 'kernel.core', path: 'galaxy-vnext/kernel/kernel.js', layer: 'kernel', purpose: 'Single-writer simulation kernel and transaction commit', allowedIntents: ['add_validator', 'improve_invariants'] },
  { id: 'kernel.limits', path: 'galaxy-vnext/kernel/limits.js', layer: 'kernel', purpose: 'Android-safe storage and entity limits', allowedIntents: ['tune_limits', 'add_limit'] },
  { id: 'domain.worldState', path: 'galaxy-vnext/domain/worldState.js', layer: 'domain', purpose: 'Canonical state, hashing and shape validation', allowedIntents: ['add_invariant', 'extend_schema'] },
  { id: 'agents.state', path: 'galaxy-vnext/agents/state.js', layer: 'agents', purpose: 'Agent civilization state container and helpers', allowedIntents: ['extend_schema', 'add_helper'] },
  { id: 'agents.memory', path: 'galaxy-vnext/agents/memory.js', layer: 'agents', purpose: 'Working, episodic, semantic, procedural memory and consolidation', allowedIntents: ['improve_retrieval', 'add_consolidation_rule'] },
  { id: 'agents.communication', path: 'galaxy-vnext/agents/communication.js', layer: 'agents', purpose: 'Agent messaging, delivery guarantees and loop protection', allowedIntents: ['improve_delivery', 'tighten_loop_protection'] },
  { id: 'agents.decisionEngine', path: 'galaxy-vnext/agents/decisionEngine.js', layer: 'agents', purpose: 'Deterministic observe-plan-decide-propose cycle', allowedIntents: ['add_candidate_action', 'improve_scoring'] },
  { id: 'agents.evolution', path: 'galaxy-vnext/agents/evolution.js', layer: 'agents', purpose: 'Measured skill growth, strategies and specialization', allowedIntents: ['add_metric', 'improve_strategy_selection'] },
  { id: 'runtime.supervisor', path: 'galaxy-vnext/runtime/supervisor.js', layer: 'runtime', purpose: 'Runtime lifecycle supervision and graceful shutdown', allowedIntents: ['improve_health_check', 'add_backup_policy'] },
  { id: 'persistence.core', path: 'galaxy-vnext/persistence/persistence.js', layer: 'persistence', purpose: 'WAL journal, atomic snapshot and event log', allowedIntents: ['improve_compaction', 'add_integrity_check'] },
]);

const CATALOG_BY_ID = Object.freeze(Object.fromEntries(MODULE_CATALOG.map(m => [m.id, m])));
const CATALOG_BY_PATH = Object.freeze(Object.fromEntries(MODULE_CATALOG.map(m => [m.path, m])));

module.exports = { MODULE_CATALOG, CATALOG_BY_ID, CATALOG_BY_PATH };
