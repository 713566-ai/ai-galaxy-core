'use strict';

const { PROTECTED_AREAS } = require('../sandbox/sandboxSchema');

function buildImprovementPlan(task, options = {}) {
  const target = String(task.targetSubsystem || '');
  const modulesPotentiallyAffected = Array.isArray(options.modules) && options.modules.length > 0
    ? [...options.modules]
    : [`${target}${target.endsWith('.js') ? '' : '.js'}`];

  const criticalRisks = [];
  for (const area of PROTECTED_AREAS) {
    const areaLower = area.toLowerCase();
    if (
      target.toLowerCase().includes(areaLower) ||
      modulesPotentiallyAffected.some(m => String(m).toLowerCase().includes(areaLower))
    ) {
      criticalRisks.push({
        type: 'critical_architectural_risk',
        area,
        reason: `Proposed improvement touches protected area (${area})`,
      });
    }
  }

  return {
    autoExecute: false,
    whatToImprove: task.goal,
    whyUseful: task.problemDescription,
    modulesPotentiallyAffected,
    contractsToPreserve: [
      'SimulationKernel single-writer determinism',
      'WAL, snapshots, and crash recovery invariants',
      'C1-C20 contracts and existing public APIs',
      `Public interface of ${target}`,
    ],
    potentialDependencies: Array.isArray(options.dependencies) ? [...options.dependencies] : [],
    risks: [
      ...(Array.isArray(task.risks) ? task.risks : []),
      ...criticalRisks,
    ],
    criticalArchitecturalRisk: criticalRisks.length > 0,
    requiredTests: [
      'Syntax check (node --check) on all affected files',
      'Targeted unit & isolation tests with mock data',
      'Regression check on affected subsystem',
    ],
    regressionCheckPlan: [
      'Verify existing phase tests for affected subsystem pass',
      'Verify SimulationKernel commitHash remains deterministic',
    ],
    rollbackPlan: [
      'Revert textual Change Proposal before any adoption',
      'Keep feature behind explicit configuration flag if later adopted in Stage 5.0-F',
    ],
    createdAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
  };
}

module.exports = { buildImprovementPlan };
