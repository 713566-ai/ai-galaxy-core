'use strict';

const { createRepositoryAnalyzer } = require('./repositoryAnalyzer');
const { createRepositoryAnalystAgent } = require('./repositoryAnalystAgent');
const { createArchitectAgent } = require('./architectAgent');
const { createDeveloperAgent } = require('./developerAgent');
const { createTesterAgent } = require('./testerAgent');
const { createReviewerAgent } = require('./reviewerAgent');
const { createAgentMessageBus } = require('./agentMessageBus');
const { createEngineeringOrchestrator } = require('./engineeringOrchestrator');
const { createSelfDevelopmentEngine } = require('./selfDevelopmentEngine');
const path = require('node:path');
const { createPersistentTaskLedger } = require('./persistentTaskLedger');
const { createOpenCodeAgentAdapter } = require('./openCodeAgentAdapter');
const { createMasterSpecIngestor } = require('./masterSpecIngestor');
const { createRoadmapEngine } = require('./roadmapEngine');
const {
  createOpenCodeArchitecturePlanner,
  createLedgerBoundOpenCodeWorker,
  createOpenCodeIndependentReviewer,
} = require('./openCodeTeamAdapters');

function createInternalEngineeringTeam(options = {}) {
  const analyzer = options.analyzer || createRepositoryAnalyzer(
    options.repositoryRoot,
    options.analyzerOptions,
  );
  let ledger = options.ledger;
  let ownsLedger = false;
  if (!ledger && typeof options.ledgerPath === 'string' && path.isAbsolute(options.ledgerPath)) {
    ledger = createPersistentTaskLedger(options.ledgerPath);
    ownsLedger = true;
  }
  if (!ledger) throw new TypeError('persistent ledger or explicit absolute ledgerPath is required');
  const analyst = createRepositoryAnalystAgent({ analyzer });

  let openCodeAgent = options.openCodeAgent;
  const needsOpenCode = !options.architecturePlanner || !options.independentReview ||
    !options.developerExecutors;
  if (!openCodeAgent && needsOpenCode) {
    openCodeAgent = createOpenCodeAgentAdapter({
      workspaceManager: options.workspaceManager,
      ...(options.openCodeOptions || {}),
    });
  }
  const architecturePlanner = options.architecturePlanner ||
    createOpenCodeArchitecturePlanner({
      adapter: openCodeAgent,
      model: options.architectureModel,
    });
  const architect = createArchitectAgent({ planner: architecturePlanner });
  const developerExecutors = options.developerExecutors || [createLedgerBoundOpenCodeWorker({
    adapter: openCodeAgent,
    ledger,
  })];
  if (!Array.isArray(developerExecutors) || !developerExecutors.length) {
    throw new TypeError('developerExecutors must contain actual supervised worker adapters');
  }
  const developers = developerExecutors.map((executor, index) =>
    createDeveloperAgent({
      id: options.developerIds && options.developerIds[index] || `developer-${index + 1}`,
      executor,
      executionContour: options.developerContours && options.developerContours[index] ||
        executor.executionContour || null,
      workspaceManager: options.workspaceManager,
    }));
  const testerCount = Math.max(1, options.testerCount || 1);
  const testers = Array.from({ length: testerCount }, (_, index) =>
    createTesterAgent({
      id: options.testerIds && options.testerIds[index] || `tester-${index + 1}`,
      verificationPipeline: options.verificationPipeline,
    }));
  const independentReview = options.independentReview ||
    createOpenCodeIndependentReviewer({
      adapter: openCodeAgent,
      model: options.reviewerModel,
    });
  const reviewer = createReviewerAgent({
    id: options.reviewerId || 'independent-reviewer',
    review: independentReview,
  });
  const messageBus = options.messageBus || createAgentMessageBus();
  const orchestrator = createEngineeringOrchestrator({
    messageBus,
    analyst,
    architect,
    developers,
    testers,
    reviewer,
    workspaceManager: options.workspaceManager,
    verificationPipeline: options.verificationPipeline,
    integrationManager: options.integrationManager,
    ledger,
    checkpoints: options.checkpoints,
  });
  const selfDevelopment = createSelfDevelopmentEngine({
    analyst,
    orchestrator,
    safeScopes: options.selfDevelopmentScopes,
  });
  const masterSpec = options.masterSpec || createMasterSpecIngestor(
    options.repositoryRoot || analyzer.root,
    options.masterSpecOptions,
  );
  const projectControlPlane = createRoadmapEngine({
    masterSpec,
    ledger,
    orchestrator,
    analyzer,
    integrationManager: options.integrationManager,
    repositoryRoot: options.repositoryRoot || analyzer.root,
    taskGenerationPolicy: options.taskGenerationPolicy,
  });

  return Object.freeze({
    roles: Object.freeze({
      analyst,
      architect,
      developers: Object.freeze(developers),
      testers: Object.freeze(testers),
      reviewer,
      orchestrator,
    }),
    messageBus,
    orchestrator,
    selfDevelopment,
    projectControlPlane,
    runControlPlaneCycle(input = {}) {
      return projectControlPlane.step(input);
    },
    ledger,
    close() {
      orchestrator.close();
      if (ownsLedger) ledger.close();
    },
  });
}

module.exports = { createInternalEngineeringTeam };
