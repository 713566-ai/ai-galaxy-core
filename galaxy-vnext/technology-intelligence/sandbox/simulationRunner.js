'use strict';

const MAX_SCENARIOS = 10;
const MAX_SIMULATED_LOAD_MS = 60000;
// Invalid or non-number loads use a small, deterministic mock estimate.
const DEFAULT_SIMULATED_LOAD_MS = 10;

function runMockSimulation(proposal, options = {}) {
  const scenariosInput = Array.isArray(options.scenarios) && options.scenarios.length > 0
    ? options.scenarios
    : [
        { id: 'mock-adapter-smoke', name: 'Adapter interface mock check', expectedOutcome: 'clean_boundary_call', simulatedLoadMs: 12 },
        { id: 'mock-resource-budget', name: 'Android/Termux memory & CPU budget check', expectedOutcome: 'within_budget', simulatedLoadMs: 8 },
        { id: 'mock-determinism-guard', name: 'Kernel isolation & determinism boundary check', expectedOutcome: 'zero_kernel_mutation', simulatedLoadMs: 5 },
      ];

  const scenarioResults = [];
  let passedCount = 0;

  for (const sc of scenariosInput.slice(0, MAX_SCENARIOS)) {
    const scId = String(sc.id || `scenario-${scenarioResults.length + 1}`);
    const scName = String(sc.name || scId);
    const shouldFail = Boolean(sc.simulateFailure);

    const passed = !shouldFail;
    if (passed) passedCount += 1;

    const loadMs = typeof sc.simulatedLoadMs === 'number' && Number.isFinite(sc.simulatedLoadMs)
      ? Math.min(MAX_SIMULATED_LOAD_MS, Math.max(0, sc.simulatedLoadMs))
      : DEFAULT_SIMULATED_LOAD_MS;

    scenarioResults.push({
      id: scId,
      name: scName,
      executionMode: 'simulated',
      passed,
      expectedOutcome: sc.expectedOutcome || 'ok',
      simulatedOutcome: shouldFail ? (sc.failureReason || 'simulated_constraint_failure') : (sc.expectedOutcome || 'ok'),
      estimatedLoadMs: loadMs,
    });
  }

  const allPassed = passedCount === scenarioResults.length && scenarioResults.length > 0;
  const totalEstimatedMs = scenarioResults.reduce((acc, s) => acc + s.estimatedLoadMs, 0);

  return {
    executionMode: 'simulated',
    realExecutionPerformed: false,
    externalCodeExecuted: false,
    proposalId: proposal.id,
    scenariosRun: scenarioResults.length,
    scenariosPassed: passedCount,
    scenariosFailed: scenarioResults.length - passedCount,
    allCriteriaMet: allPassed,
    estimatedResourceProfile: {
      tier: proposal.estimatedResources || 'medium',
      simulatedLatencyMs: totalEstimatedMs,
      androidTermuxBudgetOk: proposal.estimatedResources !== 'high',
    },
    constraintsVerified: [
      'no_external_code_executed',
      'no_shell_commands_executed',
      'no_kernel_or_worldstate_mutation',
    ],
    scenarioResults,
    disclaimer: 'mock_simulation_only_not_real_execution_and_not_approval',
    simulatedAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
  };
}

module.exports = { runMockSimulation };
