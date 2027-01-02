'use strict';

const AREA_RULES = Object.freeze([
  { area: 'memory', terms: ['memory', 'episodic', 'semantic', 'knowledge graph', 'retrieval'], subsystem: 'agents/memory' },
  { area: 'agent_autonomy', terms: ['agent', 'autonomous', 'planning', 'decision', 'goal'], subsystem: 'agents/decisionEngine' },
  { area: 'simulation', terms: ['simulation', 'deterministic', 'world', 'ecs', 'abm'], subsystem: 'domain/worldBuilder' },
  { area: 'civilization_economy', terms: ['economy', 'trade', 'resource', 'organization', 'cooperation'], subsystem: 'agents/organizations' },
  { area: 'networking', terms: ['p2p', 'mesh', 'quic', 'rpc', 'protocol', 'websocket'], subsystem: 'api/server' },
  { area: 'distributed_systems', terms: ['distributed', 'consensus', 'raft', 'replication'], subsystem: 'runtime/supervisor' },
  { area: 'security', terms: ['cryptography', 'ed25519', 'sandbox', 'verification', 'audit'], subsystem: 'agents/devVerification' },
  { area: 'developer_tooling', terms: ['ast', 'linter', 'static analysis', 'refactoring', 'testing'], subsystem: 'agents/dev' },
  { area: 'android_termux_resources', terms: ['android', 'termux', 'edge', 'arm64', 'lightweight', 'embedded'], subsystem: 'runtime/healthMonitor' },
  { area: 'performance', terms: ['wal', 'cache', 'latency', 'fast', 'streaming', 'compact'], subsystem: 'runtime/watchdog' },
]);

function analyzeOpportunities({ knowledgeStore, sandboxStore, evaluationEngine, options = {} }) {
  const records = knowledgeStore.values();
  const proposals = sandboxStore ? sandboxStore.list() : [];
  const proposalsByKnowledge = new Map();
  for (const p of proposals) {
    if (!proposalsByKnowledge.has(p.knowledgeId)) proposalsByKnowledge.set(p.knowledgeId, []);
    proposalsByKnowledge.get(p.knowledgeId).push(p);
  }

  const minScore = Number.isFinite(Number(options.minScore)) ? Number(options.minScore) : 50;
  const opportunities = [];

  for (const rec of records) {
    const ev = rec.analysis && rec.analysis.latestEvaluation;
    if (!ev) continue;
    if (ev.recommendation === 'not_recommended' || ev.recommendation === 'insufficient_information') continue;
    if (!Number.isFinite(Number(ev.overallScore)) || Number(ev.overallScore) < minScore) continue;
    const mirroredReport = ev.detailedReport;
    if (!evaluationEngine || typeof evaluationEngine.getEvaluationReport !== 'function' ||
        !mirroredReport || typeof mirroredReport.evaluationId !== 'string' ||
        typeof mirroredReport.inputFingerprint !== 'string') continue;
    const authoritativeReport = evaluationEngine.getEvaluationReport(mirroredReport.evaluationId);
    const latestReport = evaluationEngine.getEvaluationReport(rec.id);
    if (!authoritativeReport || !latestReport ||
        authoritativeReport.technologyId !== rec.id ||
        authoritativeReport.evaluationId !== mirroredReport.evaluationId ||
        latestReport.evaluationId !== mirroredReport.evaluationId ||
        authoritativeReport.inputFingerprint !== mirroredReport.inputFingerprint ||
        !Array.isArray(authoritativeReport.blockReasons) ||
        authoritativeReport.blockReasons.length > 0 ||
        authoritativeReport.recommendation === 'blocked' ||
        authoritativeReport.recommendation === 'not_recommended' ||
        authoritativeReport.grantsAdoptionPermission !== false ||
        authoritativeReport.allowCodeExecution !== false) continue;

    const text = [
      rec.name || '',
      rec.description !== 'unknown' ? rec.description : '',
      rec.purpose !== 'unknown' ? rec.purpose : '',
      ...(rec.categories || []),
      ...(rec.tags || []),
      ...(rec.capabilities || []),
    ].join(' ').toLowerCase();

    const matchedAreas = AREA_RULES.filter(r => r.terms.some(t => text.includes(t)));
    if (matchedAreas.length === 0) continue;

    const relatedProposals = proposalsByKnowledge.get(rec.id) || [];
    const primaryProposal = relatedProposals.find(p => p.status === 'simulated' || p.status === 'awaiting_approval' || p.status === 'validation_passed')
      || relatedProposals[0]
      || null;

    for (const match of matchedAreas.slice(0, 2)) {
      opportunities.push({
        technologyId: rec.id,
        technologyName: rec.name,
        opportunityArea: match.area,
        targetSubsystem: (primaryProposal && primaryProposal.targetSubsystem) || match.subsystem,
        rationale: `Evaluated technology (${ev.recommendation}, score=${ev.overallScore}) aligns with Galaxy ${match.area}`,
        expectedBenefits: rec.capabilities && rec.capabilities.length > 0
          ? [...rec.capabilities]
          : [`Potential ${match.area} capability improvement`],
        knownRisks: ev.knownRisks || [],
        constraints: [
          ...(rec.knownLimitations || []),
          'Must preserve SimulationKernel determinism, WAL, snapshots, recovery, and C1-C20',
          'No automatic code application',
        ],
        confidence: Math.min(Number(ev.confidence) || 0, Number(authoritativeReport.confidence) || 0),
        sourceReferences: {
          knowledgeId: rec.id,
          evaluationId: `${rec.id}@${ev.evaluatedAt}`,
          detailedEvaluationId: authoritativeReport.evaluationId,
          evaluationInputFingerprint: authoritativeReport.inputFingerprint,
          integrationProposalId: primaryProposal ? primaryProposal.id : null,
          url: rec.url,
        },
        engineeringReason: `Requires DevAgent analysis and bounded Change Proposal for ${match.subsystem}`,
        provenance: {
          knowledgeSource: rec.provenance && rec.provenance.source,
          evaluationScore: ev.overallScore,
          evaluationRecommendation: ev.recommendation,
          detailedEvaluationRecommendation: authoritativeReport.recommendation,
          detailedEvaluationId: authoritativeReport.evaluationId,
          evaluationInputFingerprint: authoritativeReport.inputFingerprint,
          sandboxStatus: primaryProposal ? primaryProposal.status : 'none',
        },
      });
    }
  }

  opportunities.sort((a, b) => (b.confidence - a.confidence) || a.technologyId.localeCompare(b.technologyId) || a.opportunityArea.localeCompare(b.opportunityArea));
  const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
    ? Math.floor(Number(options.limit))
    : opportunities.length;
  return opportunities.slice(0, limit);
}

module.exports = {
  AREA_RULES,
  analyzeOpportunities,
};
