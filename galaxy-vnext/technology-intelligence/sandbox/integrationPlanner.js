'use strict';

function buildIntegrationPlan(proposal, knowledgeRecord, evaluation) {
  const affectedComponents = Array.isArray(proposal.affectedComponents) ? [...proposal.affectedComponents] : [];
  const requiredDependencies = Array.isArray(proposal.proposedDependencies) ? [...proposal.proposedDependencies] : [];
  const risks = Array.isArray(proposal.knownRisks) ? [...proposal.knownRisks] : [];

  const affectedContracts = [];
  if (affectedComponents.some(c => /kernel|worldstate|persistence|wal|snapshot|recovery/i.test(c))) {
    affectedContracts.push('SimulationKernel / WAL / Snapshot / C1-C20 invariants');
  }
  if (proposal.targetSubsystem) {
    affectedContracts.push(`Public interface of ${proposal.targetSubsystem}`);
  }

  const potentialConflicts = [];
  if (evaluation && evaluation.compatibilityReport && Array.isArray(evaluation.compatibilityReport.notes)) {
    for (const n of evaluation.compatibilityReport.notes) {
      if (/incompatible|conflict|unknown/i.test(n)) potentialConflicts.push(n);
    }
  }
  for (const r of risks) {
    if (r && r.detail) potentialConflicts.push(`${r.area || 'risk'}: ${r.detail}`);
  }

  const requiredChecks = [
    'Verify architectural compatibility with Node.js and Android/Termux',
    'Verify zero impact on SimulationKernel determinism, WAL, snapshots, and recovery',
    'Verify license compatibility before any prototype work',
    'Run isolated mock simulation scenarios in Sandbox',
  ];

  const successCriteria = Array.isArray(proposal.successCriteria) && proposal.successCriteria.length > 0
    ? [...proposal.successCriteria]
    : [
        'No critical architectural risk on protected kernel/persistence areas',
        'Policy Guard reports zero security violations',
        'All mock simulation scenarios pass within resource limits',
      ];

  const rejectionConditions = [
    'Any Policy Guard security violation',
    'Unmitigated modification of kernel/kernel.js, domain/worldState.js, persistence/, WAL, snapshots, recovery, or C1-C20',
    'Copyleft or missing license when proprietary/core isolation is required',
    'Determinism violation or excessive resource footprint for Android/Termux',
  ];

  return {
    isPlanOnly: true,
    permissionGranted: false,
    goal: proposal.goal,
    targetSubsystem: proposal.targetSubsystem,
    affectedComponents,
    requiredDependencies,
    affectedContracts,
    potentialConflicts,
    requiredChecks,
    successCriteria,
    rejectionConditions,
    knowledgeLanguage: (knowledgeRecord && knowledgeRecord.language) || 'unknown',
    createdAt: new Date().toISOString(),
  };
}

module.exports = { buildIntegrationPlan };
