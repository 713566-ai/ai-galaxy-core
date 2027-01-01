'use strict';

class RequirementsAnalyzer {
  analyze(product, input = {}) {
    const customFunc = Array.isArray(input.functionalRequirements) ? input.functionalRequirements : [];
    const functionalRequirements = customFunc.length > 0 ? customFunc : [
      {
        id: 'FR-1',
        title: 'Core Deterministic Processing',
        description: `Provide core ${product.productType} functionality for ${product.name}`,
        verifiableBy: 'unit_test',
      },
      {
        id: 'FR-2',
        title: 'Input Validation & Error Handling',
        description: 'Reject malformed or empty inputs deterministically with explicit errors',
        verifiableBy: 'unit_test',
      },
      {
        id: 'FR-3',
        title: 'Structured Output & Status Reporting',
        description: 'Return structured deterministic JSON-serializable results',
        verifiableBy: 'unit_test',
      },
    ];

    const nonFunctionalRequirements = Array.isArray(input.nonFunctionalRequirements) && input.nonFunctionalRequirements.length > 0
      ? input.nonFunctionalRequirements
      : [
          { id: 'NFR-1', metric: 'runtime_compatibility', target: 'Node.js >= 18 on Linux/ARM64 (Android/Termux)' },
          { id: 'NFR-2', metric: 'external_dependencies', target: 'zero_external_npm_dependencies' },
          { id: 'NFR-3', metric: 'determinism', target: 'identical inputs produce identical outputs' },
        ];

    const securityRequirements = Array.isArray(input.securityRequirements) && input.securityRequirements.length > 0
      ? input.securityRequirements
      : [
          { id: 'SEC-1', rule: 'no_arbitrary_shell_execution' },
          { id: 'SEC-2', rule: 'no_eval_or_dynamic_code_execution' },
          { id: 'SEC-3', rule: 'no_hardcoded_secrets_or_network_exfiltration' },
        ];

    const acceptanceCriteria = Array.isArray(input.acceptanceCriteria) && input.acceptanceCriteria.length > 0
      ? input.acceptanceCriteria
      : [
          { id: 'AC-1', check: 'node --check passes on all generated JS modules' },
          { id: 'AC-2', check: 'local automated tests pass with exit code 0' },
          { id: 'AC-3', check: 'security scan finds zero forbidden patterns' },
          { id: 'AC-4', check: 'README, ARCHITECTURE, and CHANGELOG artifacts exist and pass integrity hash check' },
        ];

    return {
      functionalRequirements,
      nonFunctionalRequirements,
      securityRequirements,
      acceptanceCriteria,
    };
  }
}

module.exports = { RequirementsAnalyzer };
