'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createPersistentTaskLedger } = require('./persistentTaskLedger');
const { createCheckpointManager } = require('./checkpointManager');
const { createWorkspaceManager } = require('./workspaceManager');
const { createProviderRouter } = require('./providerRouter');
const { createInferenceResultStore } = require('./inferenceResultStore');
const { createProviderAdapterGenerator } = require('./providerAdapterGenerator');
const { createProviderAdapterRegistry } = require('./providerAdapterRegistry');
const { createProviderAdapterLifecycle } = require('./providerAdapterLifecycle');
const { createGalaxyInferenceGateway } = require('./galaxyInferenceGateway');
const { createInternetModelDiscovery } = require('./internetModelDiscovery');
const { createInternetSourceResearcher } = require('./internetSourceResearcher');
const { createOllamaProvider, validateLoopbackUrl } = require('./ollamaProvider');
const { createRunPodProvider } = require('./runpodProvider');
const { createOpenCodeCliProviders } = require('./openCodeCliProvider');
const { createOpenCodeAccountManager } = require('./openCodeAccountManager');
const { createOpenCodeAgentAdapter, resolveOpenCodeService } = require('./openCodeAgentAdapter');
const { createManagedLocalService } = require('./managedLocalService');
const { createRoutedOpenCodeAgentAdapter } = require('./routedOpenCodeAgentAdapter');
const { createVerificationPipeline } = require('./verificationPipeline');
const { createIntegrationManager } = require('./integrationManager');
const { createEngineeringController } = require('./engineeringController');
const { createEngineeringExecutionService } = require('./engineeringExecutionService');
const { createWorkerLifecycleStore } = require('./workerLifecycleStore');
const { createArtifactEvidenceVerifier } = require('./artifactEvidenceVerifier');
const { createApprovedVerificationRunner } = require('./approvedVerificationRunner');
const { createProductionCodeSandbox } = require('./productionCodeSandbox');
const { createArchitectureModel } = require('./architectureModel');
const { createOpenCodeArchitecturePlanner } = require('./openCodeTeamAdapters');
const { createMasterSpecIngestor } = require('./masterSpecIngestor');
const { createRoadmapEngine } = require('./roadmapEngine');
const { createRepositoryAnalyzer } = require('./repositoryAnalyzer');
const { verifyDomain4TeamTaskEvidence } = require('./domain4TeamTaskBridge');
const crypto = require('node:crypto');

const OPENCODE_AGENT_ID = 'external-opencode-worker';
const OLLAMA_PROVIDER_ID = 'ollama-local';
const RUNPOD_PROVIDER_ID = 'runpod';
const DEFAULT_PRIMARY_MODEL = 'openai/gpt-6-luna';
const DEFAULT_GPT_FALLBACK_MODELS = Object.freeze([
  'openai/gpt-6-astra',
  'openai/gpt-6-sol',
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-6.1-sol',
  'openai/gpt-5.6-luna',
  'openai/gpt-6-luna-fast',
  'openai/gpt-6-astra-fast',
  'openai/gpt-6-astra-ultrafast',
  'openai/gpt-6.3-astra-fast',
  'openai/gpt-6.2-astra-fast',
  'openai/gpt-6.2-astra-ultrafast',
  'openai/gpt-6.2-sol-fast',
]);

function analyzeTaskWorkspace(workspacePath, allowedFileScope) {
  if (typeof workspacePath !== 'string' || !path.isAbsolute(workspacePath) ||
      !Array.isArray(allowedFileScope) || !allowedFileScope.length) {
    throw new TypeError('workspace path and approved task scope are required');
  }
  const analyzer = createRepositoryAnalyzer(workspacePath, { maxFiles: 256 });
  const files = analyzer.listSourceFiles()
    .filter((filePath) => allowedFileScope.some((scope) =>
      filePath === scope || filePath.startsWith(`${scope.replace(/\/+$/, '')}/`)))
    .slice(0, 160)
    .map((filePath) => ({
      path: filePath,
      facts: analyzer.analyzeFile(filePath),
    }));
  return {
    analyzedFileCount: files.length,
    files,
    findings: [],
    dependencies: files.flatMap((file) => file.facts.imports.map((item) => ({
      source: file.path,
      target: item.value,
      line: item.line,
      kind: item.type,
    }))),
  };
}
const MODEL_REFERENCE = /^[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*(?:#[A-Za-z0-9._-]+)?$/;
function sha(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function admissionScopeDigest(input) {
  return sha(JSON.stringify({
    taskId: input.taskId,
    objective: input.objective,
    allowedFileScope: input.allowedFileScope,
    acceptanceCriteria: input.acceptanceCriteria,
    requiredTests: input.requiredTests || [],
    prohibitedOperations: input.prohibitedOperations || [],
    executionProvider: input.executionProvider || null,
    executionModel: input.executionModel || null,
    executionContour: input.executionContour || null,
  }));
}

function normalizeModelRef(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const slash = value.indexOf('/');
  if (slash < 1 || slash === value.length - 1) return { providerId: null, modelId: value };
  const provider = value.slice(0, slash);
  return {
    providerId: provider === 'ollama' ? OLLAMA_PROVIDER_ID : provider,
    modelId: value.slice(slash + 1),
  };
}

function resolveModelRoute(task, candidates, policyInput = DEFAULT_PRIMARY_MODEL, at = new Date().toISOString()) {
  if (!task || !Array.isArray(candidates)) throw new TypeError('task and model candidates are required');
  const policy = typeof policyInput === 'string'
    ? { primaryModel: policyInput, gptFallbackModels: DEFAULT_GPT_FALLBACK_MODELS, allowSecondaryProviders: false }
    : policyInput || {};
  const primaryModel = policy.primaryModel || DEFAULT_PRIMARY_MODEL;
  const primary = normalizeModelRef(primaryModel);
  const fallbackModels = Array.isArray(policy.gptFallbackModels)
    ? policy.gptFallbackModels : DEFAULT_GPT_FALLBACK_MODELS;
  const allowSecondaryProviders = policy.allowSecondaryProviders === true;
  const policyModelRefs = new Set([primaryModel, ...fallbackModels]);
  const state = task.workflowState || {};
  const saved = state.modelRoute || null;
  const explicitProvider = task.executionProvider || null;
  const requestedModel = saved ? saved.requestedModel :
    (state.executionModel || primaryModel || null);
  const requestedProviderId = explicitProvider || saved && saved.requestedProviderId || null;
  const available = candidates.filter((item) =>
    Number.isFinite(item.priority)).slice(0, 64);
  if (!available.length) return null;

  let ordered;
  let selectedOrderIndex = 0;
  let selectionReason;
  let fallbackReason = null;
  if (saved) {
    const availableById = new Map(available.map((entry) => [
      `${entry.providerId}\0${entry.modelId}\0${entry.accountRef || ''}\0${entry.serviceProfileId || ''}`, entry,
    ]));
    const savedKeys = new Set(saved.fallbackOrder.map((entry) =>
      `${entry.providerId}\0${entry.modelId}\0${entry.accountRef || ''}\0${entry.serviceProfileId || ''}`));
    const permittedNewCandidates = available.filter((entry) =>
      (entry.providerId === primary.providerId &&
       policyModelRefs.has(`${entry.providerId}/${entry.modelId}`)) ||
      entry.providerId === OLLAMA_PROVIDER_ID ||
      entry.providerId === RUNPOD_PROVIDER_ID ||
      allowSecondaryProviders);
    const savedOrder = [
      ...saved.fallbackOrder,
      ...permittedNewCandidates.filter((entry) =>
        !savedKeys.has(`${entry.providerId}\0${entry.modelId}\0${entry.accountRef || ''}\0${entry.serviceProfileId || ''}`)),
    ];
    ordered = savedOrder.map((entry) => availableById.get(
      `${entry.providerId}\0${entry.modelId}\0${entry.accountRef || ''}\0${entry.serviceProfileId || ''}`,
    ) || null);
    const oldBinding = saved.executionBinding;
    const oldSelected = `${saved.selectedProviderId}\0${saved.selectedModelId}\0${oldBinding && oldBinding.accountRef || ''}\0${oldBinding && oldBinding.serviceProfileId || ''}`;
    let selectedIndex = savedOrder.findIndex((entry) =>
      `${entry.providerId}\0${entry.modelId}\0${entry.accountRef || ''}\0${entry.serviceProfileId || ''}` === oldSelected);
    if (selectedIndex < 0) selectedIndex = Math.max(0, saved.selectedOrderIndex || 0);
    const primaryKey = `${primary.providerId}\0${primary.modelId}\0\0`;
    const mayReturnToPrimary = saved.requestedModel === primaryModel &&
      (!requestedProviderId || requestedProviderId === primary.providerId);
    let index = mayReturnToPrimary && availableById.has(primaryKey)
      ? savedOrder.findIndex((entry) => entry.providerId === primary.providerId && entry.modelId === primary.modelId)
      : ordered[selectedIndex] ? selectedIndex : -1;
    if (index >= 0 && mayReturnToPrimary &&
        savedOrder[index].providerId === primary.providerId && savedOrder[index].modelId === primary.modelId) {
      fallbackReason = null;
      selectionReason = 'recovered_primary_policy';
    }
    if (index < 0) {
      if (saved.executionBinding) return null;
      for (let i = selectedIndex + 1; i < ordered.length; i += 1) {
        if (ordered[i]) { index = i; break; }
      }
      if (index < 0) return null;
      fallbackReason = 'saved_model_unavailable';
    }
    selectedOrderIndex = index;
    const entries = savedOrder.map((entry, i) => ordered[i] || entry);
    ordered = entries;
    if (!selectionReason) selectionReason = fallbackReason ? 'persisted_fallback' : 'persisted_selection';
  } else {
    const explicitTaskModel = !saved && state.executionModel ? state.executionModel : null;
    const policyRefs = explicitTaskModel && policyModelRefs.has(explicitTaskModel)
      ? [explicitTaskModel, primaryModel, ...fallbackModels.filter((model) => model !== explicitTaskModel)]
      : [...policyModelRefs];
    const policyCandidates = policyRefs.flatMap((modelRef) => {
      const parsed = normalizeModelRef(modelRef);
      if (!parsed) return null;
      return available.filter((candidate) =>
        candidate.providerId === parsed.providerId && candidate.modelId === parsed.modelId);
    }).filter(Boolean);
    policyCandidates.push(...available.filter((candidate) =>
      [OLLAMA_PROVIDER_ID, RUNPOD_PROVIDER_ID].includes(candidate.providerId) &&
      !policyCandidates.some((listed) =>
        listed.providerId === candidate.providerId && listed.modelId === candidate.modelId &&
        listed.accountRef === candidate.accountRef)));
    if (allowSecondaryProviders) {
      const listed = new Set(policyRefs);
      policyCandidates.push(...available.filter((candidate) =>
        !listed.has(`${candidate.providerId}/${candidate.modelId}`)));
    }
    const assigned = requestedProviderId
      ? policyCandidates.filter((candidate) => candidate.providerId === requestedProviderId)
      : policyCandidates;
    ordered = assigned;
    if (!ordered.length) return null;
    const primaryAvailable = policyCandidates.some((candidate) =>
      candidate.providerId === primary.providerId && candidate.modelId === primary.modelId);
    if (!primaryAvailable) fallbackReason = 'primary_model_unavailable';
    selectionReason = primaryAvailable ? 'gpt_primary_policy' : 'gpt_fallback_policy';
  }
  const selected = ordered[selectedOrderIndex];
  if (!selected) return null;
  const fallbackOrder = ordered.map((candidate) => ({
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    priority: Number.isFinite(candidate.priority) ? candidate.priority : 10000,
    ...(candidate.accountRef ? {
      accountRef: candidate.accountRef,
      serviceProfileId: candidate.serviceProfileId,
    } : {}),
  }));
  const executionBinding = selected.accountRef ? {
    providerId: selected.providerId,
    modelId: selected.modelId,
    accountRef: selected.accountRef,
    serviceProfileId: selected.serviceProfileId,
  } : null;
  return {
    model: selected.providerId === OLLAMA_PROVIDER_ID
      ? `ollama/${selected.modelId}` : `${selected.providerId}/${selected.modelId}`,
    modelId: selected.modelId,
    providerId: selected.providerId,
    executionBinding,
    agentId: OPENCODE_AGENT_ID,
    routing: {
      version: 1,
      requestedProviderId,
      requestedModel,
      selectedProviderId: selected.providerId,
      selectedModelId: selected.modelId,
      ...(executionBinding ? { executionBinding } : {}),
      fallbackOrder,
      selectedOrderIndex,
      requiredCapabilities: ['completion'],
      selectionReason,
      fallbackReason,
      selectedAt: at,
      policy: {
        primaryModel,
        gptFallbackModels: fallbackModels.slice(),
        allowSecondaryProviders,
      },
    },
  };
}

function parseReviewOutput(output) {
  if (typeof output !== 'string' || output.length > 1024 * 1024) {
    throw Object.assign(new Error('review output is missing or too large'), { code: 'review.invalid_output' });
  }
  let text = output.trim();
  try {
    const records = text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const fragments = records
      .filter((record) => record && record.type === 'text')
      .map((record) => record.part && typeof record.part.text === 'string'
        ? record.part.text : typeof record.text === 'string' ? record.text : '')
      .filter(Boolean);
    if (fragments.length) text = fragments.join('\n').trim();
  } catch (_) {}
  let review;
  try { review = JSON.parse(text); }
  catch (_) {
    throw Object.assign(new Error('reviewer did not return strict JSON'), { code: 'review.invalid_output' });
  }
  const decision = review && review.decision === 'pass' ? 'accept' :
    review && review.decision === 'needs_changes' ? 'reject' :
      review && review.decision;
  if (!review || !['accept', 'reject'].includes(decision) ||
      !Array.isArray(review.findings) || review.findings.length > 64 ||
      review.findings.some((finding) => typeof finding !== 'string' || finding.length > 2048)) {
    throw Object.assign(new Error('reviewer JSON does not match the review contract'), { code: 'review.invalid_output' });
  }
  return {
    decision,
    findings: review.findings,
    summary: typeof review.summary === 'string' ? review.summary.slice(0, 4096) : '',
  };
}

function ensureOutside(sourceRoot, candidate, label) {
  const absolute = path.resolve(candidate);
  if (absolute === sourceRoot || absolute.startsWith(`${sourceRoot}${path.sep}`)) {
    throw new Error(`${label} must be outside sourceRoot`);
  }
  return absolute;
}

async function createEngineeringRuntime(options = {}) {
  const sourceInput = options.sourceRoot;
  const stateInput = options.stateRoot;
  const workspaceInput = options.workspaceRoot;
  if (typeof sourceInput !== 'string' || !path.isAbsolute(sourceInput)) {
    throw new TypeError('sourceRoot must be an absolute path');
  }
  if (typeof stateInput !== 'string' || !path.isAbsolute(stateInput) ||
      typeof workspaceInput !== 'string' || !path.isAbsolute(workspaceInput)) {
    throw new TypeError('stateRoot and workspaceRoot must be absolute paths');
  }
  const sourceRoot = fs.realpathSync(sourceInput);
  const stateRoot = ensureOutside(sourceRoot, stateInput, 'stateRoot');
  const workspaceRoot = ensureOutside(sourceRoot, workspaceInput, 'workspaceRoot');
  if (stateRoot === workspaceRoot || stateRoot.startsWith(`${workspaceRoot}${path.sep}`) ||
      workspaceRoot.startsWith(`${stateRoot}${path.sep}`)) {
    throw new Error('stateRoot and workspaceRoot must be separate directories');
  }
  fs.mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o700 });
  const canonicalStateRoot = fs.realpathSync(stateRoot);
  const canonicalWorkspaceRoot = fs.realpathSync(workspaceRoot);
  ensureOutside(sourceRoot, canonicalStateRoot, 'stateRoot');
  ensureOutside(sourceRoot, canonicalWorkspaceRoot, 'workspaceRoot');
  if (canonicalStateRoot === canonicalWorkspaceRoot ||
      canonicalStateRoot.startsWith(`${canonicalWorkspaceRoot}${path.sep}`) ||
      canonicalWorkspaceRoot.startsWith(`${canonicalStateRoot}${path.sep}`)) {
    throw new Error('stateRoot and workspaceRoot resolve to overlapping directories');
  }
  const routingPolicy = {
    primaryModel: options.primaryModel || DEFAULT_PRIMARY_MODEL,
    gptFallbackModels: options.gptFallbackModels || DEFAULT_GPT_FALLBACK_MODELS,
    allowSecondaryProviders: options.allowSecondaryProviders === true,
  };
  if (typeof routingPolicy.primaryModel !== 'string' ||
      !MODEL_REFERENCE.test(routingPolicy.primaryModel) ||
      !Array.isArray(routingPolicy.gptFallbackModels) ||
      routingPolicy.gptFallbackModels.length > 64 ||
      routingPolicy.gptFallbackModels.some((model) =>
        typeof model !== 'string' || !MODEL_REFERENCE.test(model)) ||
      new Set(routingPolicy.gptFallbackModels).size !== routingPolicy.gptFallbackModels.length ||
      routingPolicy.gptFallbackModels.includes(routingPolicy.primaryModel)) {
    throw new TypeError('Engineering GPT routing policy is invalid');
  }

  if (options.verificationPipeline &&
      typeof options.verificationPipeline.verify !== 'function') {
    throw new TypeError('verificationPipeline is invalid');
  }
  let workspaceManager;
  let ledger;
  let integrationManager;
  let controller;
  let executionService;
  let providerDiscoveryTimer = null;
  let providerRefreshPromise = null;
  let internetModelDiscovery;
  let internetSourceResearcher;
  let workerLifecycle;
  let providerRouter;
  let inferenceResultStore;
  let providerAdapterGenerator;
  let providerAdapterLifecycle;
  let productionCodeSandbox;
  let architectureModel;
  let accountManager;
  let projectControlPlane;
  let boundAgentFactory = null;
  let boundTeamTaskBridge = null;
  const localServices = [];
  function validateDomain4TaskAdmission(task) {
    const integrity = verifyDomain4TeamTaskEvidence(task);
    if (!integrity.valid) return { valid: false, code: 'domain4.team_evidence_integrity', reason: integrity.reason };
    if (!integrity.hasTeamPlan) return { valid: true };
    if (!boundAgentFactory || !boundAgentFactory.registry ||
        !boundAgentFactory.swarmIntelligence) {
      return { valid: false, code: 'domain4.team_factory_unbound', reason: 'agent_factory_not_bound' };
    }
    const plan = integrity.evidence.teamPlan;
    const validation = boundAgentFactory.swarmIntelligence.validateTeamPlan(plan);
    if (!validation.valid || !validation.complete) {
      return { valid: false, code: 'domain4.team_plan_stale', reason: validation.reasons.join(',') };
    }
    for (const assignment of plan.assignments) {
      const entry = boundAgentFactory.registry.find(assignment.agentId);
      const trust = entry && String(entry.trust || 'unverified').toLowerCase();
      if (!entry || ['revoked', 'blocked', 'suspended'].includes(trust) ||
          (entry.lifecycle && entry.lifecycle.state && entry.lifecycle.state !== 'active') ||
          entry.role !== assignment.role ||
          JSON.stringify((entry.capabilities || []).slice().sort()) !== JSON.stringify(assignment.capabilities)) {
        return { valid: false, code: 'domain4.team_member_ineligible', reason: assignment.agentId };
      }
    }
    const worker = plan.assignments.find((assignment) => assignment.role === 'worker');
    if (!worker || task.assignedAgent !== worker.agentId) {
      return { valid: false, code: 'domain4.team_lead_mismatch', reason: 'assigned_agent_differs_from_team_lead' };
    }
    return { valid: true };
  }
  try {
    ledger = createPersistentTaskLedger(path.join(canonicalStateRoot, 'tasks.json'));
    accountManager = createOpenCodeAccountManager({
      root: options.openCodeAccountRoot || path.join(canonicalStateRoot, 'opencode-accounts'),
      executable: options.openCodeExecutable || 'opencode',
      spawn: options.openCodeAuthSpawn,
      spawnSync: options.openCodeSpawnSync,
      lifecycleOptions: options.openCodeLifecycleOptions,
      portBase: options.openCodeAccountPortBase,
    });
    await accountManager.startAll();
    await accountManager.refresh();
    const checkpoints = createCheckpointManager(path.join(canonicalStateRoot, 'checkpoints'));
    workerLifecycle = createWorkerLifecycleStore(path.join(canonicalStateRoot, 'worker-lifecycle.json'));
    workspaceManager = createWorkspaceManager(sourceRoot, canonicalWorkspaceRoot);
    integrationManager = createIntegrationManager(
      sourceRoot, path.join(canonicalStateRoot, 'integration-backups'), { workspaceManager },
    );
    const verificationRunner = options.verificationRunner ||
      createApprovedVerificationRunner({ workspaceManager, integrationManager, sourceRoot });
    productionCodeSandbox = createProductionCodeSandbox({
      workspaceManager,
      fs: options.fs,
      spawnSync: options.codeSandboxSpawnSync,
      timeoutMs: options.codeSandboxTimeoutMs,
      tempRoot: options.codeSandboxTempRoot,
      mockExecution: options.mockExecution === true,
      dryRun: options.dryRun === true,
    });
    architectureModel = createArchitectureModel({
      repositoryAnalyzer: createRepositoryAnalyzer(sourceRoot, {
        maxFiles: 2000, maxEntries: 20000, maxDepth: 48,
      }),
      filePath: path.join(canonicalStateRoot, 'architecture-model.json'),
      fs: options.fs,
    });
    architectureModel.rebuild({
      workspacePath: sourceRoot,
      entryPoints: ['agents/engineering/engineeringRuntimeFactory.js', 'agents/engineering/providerRouter.js'],
    });
    const resolvedVerification = options.verificationPipeline ||
      createVerificationPipeline({ workspaceManager, verificationRunner, productionSandbox: productionCodeSandbox });
    inferenceResultStore = options.inferenceResultStore || createInferenceResultStore(
      path.join(canonicalStateRoot, 'inference-results.json'),
    );
    providerRouter = createProviderRouter({
      timeoutMs: options.providerTimeoutMs || 60000,
      providerTimeouts: {
        runpod: options.runpodTimeoutMs === undefined ? 300000 : options.runpodTimeoutMs,
      },
      maxAttempts: options.providerMaxAttempts || 4,
      statePath: path.join(canonicalStateRoot, 'provider-router.json'),
      inferenceResultStore,
    });
    providerAdapterGenerator = createProviderAdapterGenerator({
      providerRouter,
      outputRoot: path.join(canonicalStateRoot, 'generated-provider-adapters'),
    });
    const providerAdapterRegistry = createProviderAdapterRegistry(
      path.join(canonicalStateRoot, 'provider-adapter-registry.json'),
    );
    providerAdapterLifecycle = createProviderAdapterLifecycle({
      generator: providerAdapterGenerator,
      registry: providerAdapterRegistry,
    });
    internetModelDiscovery = createInternetModelDiscovery({
      filePath: path.join(canonicalStateRoot, 'provider-catalog', 'internet-models.json'),
      fetch: options.internetDiscoveryFetch,
      intervalMs: options.internetDiscoveryIntervalMs,
      timeoutMs: options.internetDiscoveryTimeoutMs,
    });
    internetSourceResearcher = createInternetSourceResearcher({
      statePath: path.join(canonicalStateRoot, 'provider-catalog', 'discovered-sources.json'),
      fetch: options.internetSourceResearchFetch,
      lookup: options.internetSourceResearchLookup,
      intervalMs: options.internetSourceResearchIntervalMs,
      timeoutMs: options.internetSourceResearchTimeoutMs,
    });
    await internetSourceResearcher.research(true);
    await internetModelDiscovery.refresh(true, internetSourceResearcher.snapshot().sources);
    let ollamaLifecycle = null;
    let openCodeLifecycle = null;
    if (options.manageLocalProviderServices !== false) {
      // Local Ollama discovery is independent of a configured cloud-model
      // policy. The managed service probes first and never signals a foreign
      // healthy process; if absent, it may start the installed local service.
      const ollamaUrl = new URL(validateLoopbackUrl(options.ollamaBaseUrl));
      ollamaLifecycle = createManagedLocalService({
        id: 'ollama',
        executable: options.ollamaExecutable || 'ollama',
        args: options.ollamaServeArgs || ['serve'],
        env: { ...process.env, OLLAMA_HOST: ollamaUrl.host },
        healthUrl: `${ollamaUrl.origin}/api/tags`,
        statePath: path.join(canonicalStateRoot, 'local-services', 'ollama.json'),
        ...(options.ollamaLifecycleOptions || {}),
      });
      localServices.push(ollamaLifecycle);
      const resolvedOpenCode = resolveOpenCodeService({
        apiBaseUrl: options.openCodeApiUrl,
        serviceStatePath: options.openCodeServiceStatePath,
        env: options.env,
      });
      const openCodeUrl = new URL(resolvedOpenCode.apiBaseUrl);
      if (!['http:', 'https:'].includes(openCodeUrl.protocol) ||
          !['localhost', '127.0.0.1', '[::1]'].includes(openCodeUrl.hostname) ||
          openCodeUrl.username || openCodeUrl.password) {
        throw new TypeError('OpenCode service lifecycle requires a loopback URL');
      }
      openCodeLifecycle = createManagedLocalService({
        id: 'opencode',
        executable: options.openCodeExecutable || 'opencode',
        args: options.openCodeServeArgs || [
          'serve', '--hostname', openCodeUrl.hostname.replace(/^\[|\]$/g, ''),
          '--port', String(openCodeUrl.port || (openCodeUrl.protocol === 'https:' ? 443 : 80)),
        ],
        // Current OpenCode exposes its authenticated API schema at this URL;
        // /global/health falls through to the web UI in v2.6.x.
        healthUrl: `${openCodeUrl.origin}/openapi.json`,
        healthHeaders: resolvedOpenCode.authorization
          ? { authorization: resolvedOpenCode.authorization } : {},
        statePath: path.join(canonicalStateRoot, 'local-services', 'opencode.json'),
        ...(options.openCodeLifecycleOptions || {}),
      });
      localServices.push(openCodeLifecycle);
      await Promise.all([
        ollamaLifecycle ? ollamaLifecycle.ensureAvailable() : Promise.resolve(null),
        openCodeLifecycle.ensureAvailable(),
      ]);
      for (const service of localServices) {
        service.startMonitor(options.serviceMonitorIntervalMs || 5000);
      }
    }
    if (options.enableSharedOpenCodeCliProviders === true) {
      for (const openCodeProvider of createOpenCodeCliProviders({
        executable: options.openCodeExecutable || 'opencode',
        spawnSync: options.openCodeCliSpawnSync,
        timeoutMs: options.providerTimeoutMs || 60000,
        executeTimeoutMs: options.providerTimeoutMs || 120000,
        executeMaxBufferBytes: options.openCodeExecuteMaxBufferBytes || 1024 * 1024,
        knownProviderIds: options.openCodeKnownProviderIds || [],
        capabilitiesByModel: options.openCodeModelCapabilities || {},
        modelPriorities: options.modelPriorities || {},
      })) {
        providerRouter.register(openCodeProvider, openCodeProvider.id === 'opencode' ? 10 : 20);
      }
    }
    providerRouter.register(createOllamaProvider({
      baseUrl: options.ollamaBaseUrl,
      timeoutMs: options.ollamaTimeoutMs || 5000,
      fetch: options.ollamaFetch,
      modelPriorities: options.modelPriorities || {},
      serviceLifecycle: ollamaLifecycle,
    }), 100);
    // RunPod is opt-in: no endpoint is created and no cloud spend is initiated.
    // A configured Serverless endpoint is only considered usable after a real
    // inference succeeds through the existing Provider Router.
    const runpodEnv = options.env || process.env;
    if (runpodEnv.RUNPOD_ENDPOINT_ID && runpodEnv.RUNPOD_API_KEY && runpodEnv.RUNPOD_MODEL_ID) {
      providerRouter.register(createRunPodProvider({
        endpointId: runpodEnv.RUNPOD_ENDPOINT_ID,
        apiKey: runpodEnv.RUNPOD_API_KEY,
        modelId: runpodEnv.RUNPOD_MODEL_ID,
        fetch: options.runpodFetch,
        timeoutMs: options.runpodTimeoutMs === undefined ? 300000 : options.runpodTimeoutMs,
        pollIntervalMs: options.runpodPollIntervalMs === undefined ? 1000 : options.runpodPollIntervalMs,
        cancelTimeoutMs: options.runpodCancelTimeoutMs === undefined ? 3000 : options.runpodCancelTimeoutMs,
      }), 50);
    }
    const registeredRouterProviders = new Set(
      providerRouter.status().map((entry) => entry.providerId),
    );
    const registerManagedAccountProviders = () => {
      const internetModels = internetModelDiscovery.snapshot().models;
      for (const item of accountManager.list()) {
        const providerId = item.providerId;
        if (!providerId || registeredRouterProviders.has(providerId)) continue;
        providerRouter.register({
          id: providerId,
          async discover() {
            return accountManager.list().filter((account) =>
              account.providerId === providerId &&
              account.authStatus === 'connected' && account.serviceStatus === 'available')
              .flatMap((account) => account.availableModels.map((fullRef) => ({
                id: fullRef.slice(providerId.length + 1),
                ...(() => {
                  const modelId = fullRef.slice(providerId.length + 1);
                  const externalId = providerId === 'openrouter' && modelId.startsWith('openrouter/')
                    ? modelId.slice('openrouter/'.length) : modelId;
                  const catalog = internetModels.find((model) =>
                    model.providerId === providerId && model.modelId === externalId &&
                    model.catalogStatus === 'available');
                  return catalog ? {
                    capabilities: catalog.capabilities,
                    maxContextTokens: catalog.maxContextTokens,
                    costPerMillionTokens: catalog.costPerMillionTokens,
                    catalogSource: catalog.sourceId,
                  } : {
                    capabilities: options.openCodeModelCapabilities &&
                      options.openCodeModelCapabilities[fullRef] || ['completion'],
                  };
                })(),
                accountRef: account.accountRef,
                serviceProfileId: account.serviceProfileId,
                accountStatus: account.quotaStatus === 'exhausted' ? 'quota_exhausted' : 'connected',
                endpointAvailable: true,
                authRequired: true,
                authStatus: 'connected',
                freeStatus: 'unknown',
                quotaStatus: account.quotaStatus,
              })));
          },
          async execute() {
            throw Object.assign(new Error('managed OpenCode profile executes through the bound worker adapter'), {
              code: 'provider.invalid_request',
            });
          },
          routingStatus() {
            return {
              configured: true,
              discoveredModelCount: accountManager.list().filter((account) =>
                account.providerId === providerId).reduce((count, account) => count + account.availableModels.length, 0),
              authenticated: accountManager.list().some((account) =>
                account.providerId === providerId && account.authStatus === 'connected'),
              authMetadataAvailable: true,
            };
          },
        }, 10);
        registeredRouterProviders.add(providerId);
      }
    };
    const refreshProviderInventory = () => {
      if (providerRefreshPromise) return providerRefreshPromise;
      providerRefreshPromise = (async () => {
        const researched = await internetSourceResearcher.research(false);
        await internetModelDiscovery.refresh(false, researched.sources);
        await accountManager.refresh();
        registerManagedAccountProviders();
        return providerRouter.discover();
      })().finally(() => { providerRefreshPromise = null; });
      return providerRefreshPromise;
    };
    registerManagedAccountProviders();
    await providerRouter.discover();
    const discoveryIntervalMs = options.providerDiscoveryIntervalMs === undefined
      ? 60_000 : options.providerDiscoveryIntervalMs;
    if (!Number.isInteger(discoveryIntervalMs) || discoveryIntervalMs < 0 ||
        discoveryIntervalMs > 24 * 60 * 60 * 1000) {
      throw new TypeError('providerDiscoveryIntervalMs is invalid');
    }
    if (discoveryIntervalMs > 0) {
      providerDiscoveryTimer = setInterval(() => {
        refreshProviderInventory().catch(() => {});
      }, discoveryIntervalMs);
      if (providerDiscoveryTimer.unref) providerDiscoveryTimer.unref();
    }
    const openCodeAgent = createOpenCodeAgentAdapter({
      workspaceManager,
      executable: options.openCodeExecutable || 'opencode',
      spawn: options.openCodeSpawn,
      timeoutMs: options.workerTimeoutMs || 10 * 60 * 1000,
      cancellationTimeoutMs: options.workerCancellationTimeoutMs || 5000,
      cancellationRequestTimeoutMs: options.workerCancellationRequestTimeoutMs === undefined
        ? Math.min(1000, options.workerCancellationTimeoutMs || 5000)
        : options.workerCancellationRequestTimeoutMs,
      apiBaseUrl: options.openCodeApiUrl,
      serviceStatePath: options.openCodeServiceStatePath,
      fetch: options.openCodeFetch,
      serviceLifecycle: openCodeLifecycle,
    });
    const boundAdapters = new Map();
    const accountAwareOpenCodeAgent = Object.freeze({
      run: (input) => openCodeAgent.run(input),
      inspectSession: (sessionId) => openCodeAgent.inspectSession(sessionId),
      forExecutionBinding(executionBinding) {
        const profile = accountManager.serviceForBinding(executionBinding);
        if (!profile) return null;
        let adapter = boundAdapters.get(profile.serviceProfileId);
        if (!adapter) {
          adapter = createOpenCodeAgentAdapter({
            workspaceManager,
            executable: options.openCodeExecutable || 'opencode',
            spawn: options.openCodeSpawn,
            timeoutMs: options.workerTimeoutMs || 10 * 60 * 1000,
            cancellationTimeoutMs: options.workerCancellationTimeoutMs || 5000,
            cancellationRequestTimeoutMs: options.workerCancellationRequestTimeoutMs === undefined
              ? Math.min(1000, options.workerCancellationTimeoutMs || 5000)
              : options.workerCancellationRequestTimeoutMs,
            apiBaseUrl: profile.apiBaseUrl,
            env: profile.env,
            processEnv: profile.env,
            fetch: options.openCodeFetch,
            serviceLifecycle: profile.service,
          });
          boundAdapters.set(profile.serviceProfileId, adapter);
        }
        return adapter;
      },
    });
    const workerAdapter = createRoutedOpenCodeAgentAdapter({
      providerRouter,
      inferenceResultStore,
      providerAdapterGenerator,
      providerAdapterLifecycle,
      agentAdapter: accountAwareOpenCodeAgent,
      accountManager,
      maxCandidates: options.maxProviderCandidates || 4,
    });
    const reviewer = options.reviewer || (async ({ task, changes, artifactDigest, workerId }) => {
      const reviewContext = JSON.stringify({
        artifactDigest,
        workerId,
        changedFiles: changes.map((change) => ({
          path: change.path,
          kind: change.kind,
          beforeDigest: change.beforeDigest,
          afterDigest: change.afterDigest,
        })),
        reviewContract: 'Review task correctness, scope, security, and acceptance evidence. Accept only if all criteria are met.',
      });
      const savedRoute = task.workflowState && task.workflowState.modelRoute;
      const result = await workerAdapter.run({
        taskId: task.taskId,
        task,
        model: savedRoute
          ? `${savedRoute.selectedProviderId === OLLAMA_PROVIDER_ID ? 'ollama' : savedRoute.selectedProviderId}/${savedRoute.selectedModelId}`
          : task.workflowState && task.workflowState.executionModel || undefined,
        modelId: savedRoute && savedRoute.selectedModelId || undefined,
        providerId: savedRoute && savedRoute.selectedProviderId || task.executionProvider || undefined,
        ...(savedRoute ? { routing: savedRoute } : {}),
        sessionId: `ses_eng-review-${sha(`${task.taskId}:${task.attemptCount}:${reviewContext}`).slice(0, 32)}`,
        agentId: 'galaxy-reviewer',
        resumeContext: reviewContext,
      });
      const parsed = parseReviewOutput(result.stdout);
      return {
        reviewerId: `opencode-reviewer:${result.sessionId}`,
        decision: parsed.decision,
        findings: parsed.findings,
        summary: parsed.summary,
        artifactDigest,
      };
    });
    const selectExecution = async (task) => {
      // Refresh inventory for each task so local model availability is not
      // frozen at process startup. Discovery never invokes model inference.
      if (openCodeLifecycle) {
        const serviceHealth = await openCodeLifecycle.ensureAvailable();
        if (serviceHealth.health !== 'available') return null;
      }
      await refreshProviderInventory();
      const candidates = providerRouter.candidates(['completion']);
      const selected = resolveModelRoute(task, candidates, routingPolicy);
      if (!selected) return null;
      ledger.writeWorkflowState(task.taskId, {
        modelRoute: selected.routing,
        executionModel: selected.model,
        executionBinding: selected.executionBinding,
      });
      return selected;
    };
    controller = createEngineeringController({
      statePath: path.join(canonicalStateRoot, 'controller.json'),
      ledger, checkpoints, workspaceManager, workerAdapter,
      workerLifecycle,
      workerHeartbeatMs: options.workerHeartbeatMs || 5000,
      workerStaleAfterMs: options.workerStaleAfterMs,
      verificationPipeline: resolvedVerification,
      integrationManager, providerRouter, selectExecution,
      reviewer,
      validateTaskAdmission: validateDomain4TaskAdmission,
      verifyRepositoryState(taskId, checkpoint) {
        return createArtifactEvidenceVerifier(workspaceManager.workspacePath(taskId))
          .verifyCheckpoint(checkpoint);
      },
      assignableAgentIds: [OPENCODE_AGENT_ID],
      assignableProviderIds: providerRouter.status().map((provider) => provider.providerId),
      maxAttempts: options.maxTaskAttempts || 3,
      maxCorrectionIterations: options.maxCorrectionIterations === undefined
        ? Math.min(2, (options.maxTaskAttempts || 3) - 1)
        : options.maxCorrectionIterations,
      planTask: async ({ task, model, workspacePath, workspaceChanges, checkpoint }) => {
        if (task.taskId === 'roadmap-engineering-orchestrator-01') {
          return {
            tasks: [{
              taskId: `${task.taskId}:implementation`,
              title: task.title,
              description: task.description,
              allowedFileScope: task.allowedFileScope.slice(),
              acceptanceCriteria: task.acceptanceCriteria.slice(),
              dependencies: [],
              requiredTests: (task.requiredTests || []).slice(),
            }],
            risks: [
              'This standing-policy task is intentionally a single bounded implementation unit.',
              'The task scope and approved verification suite are immutable during execution.',
            ],
          };
        }
        const savedRoute = task.workflowState && task.workflowState.modelRoute || null;
        const planner = createOpenCodeArchitecturePlanner({ adapter: workerAdapter, model });
        const repositoryAnalysis = analyzeTaskWorkspace(
          workspacePath, task.allowedFileScope,
        );
        const architectureSnapshot = architectureModel.rebuild({
          workspacePath: sourceRoot,
          entryPoints: ['agents/engineering/engineeringRuntimeFactory.js', 'agents/engineering/providerRouter.js'],
        });
        return planner({
          taskId: task.taskId,
          attemptCount: task.attemptCount,
          routing: savedRoute || undefined,
          providerId: savedRoute && savedRoute.selectedProviderId || undefined,
          modelId: savedRoute && savedRoute.selectedModelId || undefined,
          objective: task.description,
          analysis: repositoryAnalysis,
          architectureModel: architectureSnapshot,
          taskHistory: task.history,
          priorAttempts: task.workerAttempt && task.workerAttempt.sessions || [],
          checkpoint,
          workspaceChanges,
          allowedFileScope: task.allowedFileScope,
          acceptanceCriteria: task.acceptanceCriteria,
        });
      },
    });
    const roadmapAdmissionBridge = Object.freeze({
      admitObjective(input) {
        if (!input || input.approved !== true ||
            typeof input.approvedBy !== 'string' || !input.approvedBy.trim() ||
            !input.governanceReceipt ||
            input.governanceReceipt.scopeDigest !== admissionScopeDigest(input) ||
            !Array.isArray(input.allowedFileScope) || !input.allowedFileScope.length) {
          throw Object.assign(new Error('authorized task admission evidence is required'), {
            code: 'roadmap.admission_authority_required',
          });
        }
        const dependencies = Array.isArray(input.dependencies) ? input.dependencies : [];
        const dependenciesComplete = dependencies.every((taskId) =>
          ledger.get(taskId) && ledger.get(taskId).status === 'COMPLETED');
        return controller.addTask({
          taskId: input.taskId,
          title: input.objective,
          description: input.objective,
          priority: input.priority || 0,
          dependencies,
          allowedFileScope: input.allowedFileScope,
          prohibitedOperations: input.prohibitedOperations || [],
          acceptanceCriteria: input.acceptanceCriteria,
          requiredTests: input.requiredTests || [],
          admissionApproval: {
            operatorId: input.approvedBy.trim(),
            approvedAt: new Date().toISOString(),
            governanceReceipt: {
              approvalId: input.governanceReceipt.approvalId,
              scopeDigest: input.governanceReceipt.scopeDigest,
            },
          },
          executionProvider: input.executionProvider || null,
          executionModel: input.executionModel || null,
          executionContour: input.executionContour || null,
          canonicalFeatureIds: input.canonicalFeatureIds || [],
          canonicalSubsystemIds: input.canonicalSubsystemIds || [],
          canonicalMilestoneIds: input.canonicalMilestoneIds || [],
          canonicalSpecificationVersion: input.canonicalSpecificationVersion || null,
          featureEvidence: input.featureEvidence || [],
          status: dependenciesComplete ? 'READY' : 'BLOCKED',
        });
      },
      executeTask() {
        throw Object.assign(new Error('execution is owned by the Engineering Factory service'), {
          code: 'roadmap.execution_delegated_to_factory',
        });
      },
      approveIntegration() {
        throw Object.assign(new Error('integration approval is owned by the Engineering Factory gates'), {
          code: 'roadmap.integration_delegated_to_factory',
        });
      },
      integrate() {
        throw Object.assign(new Error('integration is owned by the Engineering Factory gates'), {
          code: 'roadmap.integration_delegated_to_factory',
        });
      },
      listReadyTasks() {
        return ledger.list().filter((task) => task.status === 'READY' && !task.workerFence);
      },
      getTask(taskId) { return ledger.get(taskId); },
    });
    const masterSpec = createMasterSpecIngestor(sourceRoot);
    const initialSpecification = masterSpec.ingest();
    if ((initialSpecification.missingCanonicalDocuments || []).length === 0 &&
        initialSpecification.canonicalImportIntegrity &&
        initialSpecification.canonicalImportIntegrity.completeSourceSet === true) {
      projectControlPlane = createRoadmapEngine({
        masterSpec,
        ledger,
        orchestrator: roadmapAdmissionBridge,
        analyzer: createRepositoryAnalyzer(sourceRoot),
        integrationManager,
        repositoryRoot: sourceRoot,
        taskGenerationPolicy: async (context) => {
          const policy = options.taskGenerationPolicy;
          const governance = options.governanceAdapter;
          if (typeof policy !== 'function' || !governance ||
              typeof governance.authorizeTaskAdmission !== 'function') return null;
          const proposal = await policy(context);
          if (!proposal || proposal.approved !== true ||
              !Array.isArray(proposal.allowedFileScope) ||
              !Array.isArray(proposal.acceptanceCriteria)) return null;
          const admission = {
            taskId: context.candidate.taskId,
            objective: context.candidate.objective || context.candidate.title,
            allowedFileScope: proposal.allowedFileScope,
            acceptanceCriteria: proposal.acceptanceCriteria,
            requiredTests: proposal.requiredTests || [],
            prohibitedOperations: proposal.prohibitedOperations || [],
            executionProvider: proposal.executionProvider || null,
            executionModel: proposal.executionModel || null,
            executionContour: proposal.executionContour || null,
          };
          const scopeDigest = admissionScopeDigest(admission);
          const authorization = await governance.authorizeTaskAdmission({
            candidate: context.candidate,
            proposal: { ...admission },
            scopeDigest,
          });
          if (!authorization || authorization.authorized !== true ||
              !['operator', 'admin'].includes(String(authorization.role || '').toLowerCase()) ||
              ['agent', 'dev'].includes(String(authorization.sourceKind || '').toLowerCase()) ||
              typeof authorization.actorId !== 'string' || !authorization.actorId.trim() ||
              typeof authorization.approvalId !== 'string' || !authorization.approvalId.trim() ||
              authorization.scopeDigest !== scopeDigest) return null;
          return {
            ...proposal,
            approved: true,
            approvedBy: authorization.actorId,
            governanceReceipt: {
              approvalId: authorization.approvalId,
              scopeDigest,
            },
          };
        },
      });
    } else {
      const missing = (initialSpecification.missingCanonicalDocuments || []).slice();
      projectControlPlane = Object.freeze({
        generateNextTask() {
          return {
            status: 'BLOCKED',
            reason: 'canonical_plan_source_set_unavailable',
            blockers: missing.length ? missing : ['canonical_source_integrity_unavailable'],
            taskId: null,
          };
        },
      });
    }
    const galaxyInferenceGateway = createGalaxyInferenceGateway({
      providerRouter,
      checkpointManager: checkpoints,
      inferenceResultStore,
    });
    executionService = createEngineeringExecutionService(controller, {
      statePath: path.join(canonicalStateRoot, 'execution-service.json'),
      maxSteps: options.maxStepsPerBatch || 8,
      autoContinue: options.autoContinue !== false,
      retryDelayMs: options.retryDelayMs,
      maxBatchesPerActivation: options.maxBatchesPerActivation || 16,
      beforeStep() {
        return projectControlPlane.generateNextTask();
      },
    });
    function bindAgentFactory(agentFactory) {
      if (!agentFactory || typeof agentFactory.createTeamTaskBridge !== 'function') {
        throw new TypeError('Agent Factory with createTeamTaskBridge is required');
      }
      if (boundAgentFactory && boundAgentFactory !== agentFactory) {
        throw Object.assign(new Error('Engineering Runtime is already bound to another Agent Factory'), {
          code: 'engineering.agent_factory_binding_conflict',
        });
      }
      if (!boundTeamTaskBridge) {
        boundAgentFactory = agentFactory;
        boundTeamTaskBridge = agentFactory.createTeamTaskBridge({ ledger, controller });
      }
      return boundTeamTaskBridge;
    }

    return Object.freeze({
      controller,
      executionService,
      bindAgentFactory,
      autoStart: options.autonomousEngineering !== false &&
        typeof options.taskGenerationPolicy === 'function',
      projectControlPlane,
      providerRouter,
      inferenceResultStore,
      providerAdapterGenerator,
      providerAdapterLifecycle,
      galaxyInferenceGateway,
      submitInference: galaxyInferenceGateway.submitInference,
      productionCodeSandbox,
      architectureModel,
      accountManager,
      internetModelDiscovery,
      internetSourceResearcher,
      localServices: Object.freeze(localServices.slice()),
      routingPolicy: Object.freeze({
        ...routingPolicy,
        gptFallbackModels: routingPolicy.gptFallbackModels.slice(),
      }),
      async close() {
        if (providerDiscoveryTimer) clearInterval(providerDiscoveryTimer);
        providerDiscoveryTimer = null;
        try { await executionService.stop(); } catch (_) {}
        try { executionService.close(); } catch (_) {}
        for (const service of localServices) {
          try { await service.close(); } catch (_) {}
        }
        try { await accountManager.close(); } catch (_) {}
        integrationManager.close();
        workspaceManager.close();
        workerLifecycle.close();
        ledger.close();
      },
    });
  } catch (error) {
    if (providerDiscoveryTimer) clearInterval(providerDiscoveryTimer);
    providerDiscoveryTimer = null;
    try { if (executionService) { await executionService.stop(); executionService.close(); } } catch (_) {}
    for (const service of localServices) {
      try { await service.close(); } catch (_) {}
    }
    try { if (accountManager) await accountManager.close(); } catch (_) {}
    try { if (controller && !executionService) controller.stop(); } catch (_) {}
    try { if (integrationManager) integrationManager.close(); } catch (_) {}
    try { if (workspaceManager) workspaceManager.close(); } catch (_) {}
    try { if (workerLifecycle) workerLifecycle.close(); } catch (_) {}
    try { if (ledger) ledger.close(); } catch (_) {}
    throw error;
  }
}

module.exports = {
  createEngineeringRuntime,
  OPENCODE_AGENT_ID,
  OLLAMA_PROVIDER_ID,
  RUNPOD_PROVIDER_ID,
  DEFAULT_PRIMARY_MODEL,
  DEFAULT_GPT_FALLBACK_MODELS,
  parseReviewOutput,
  resolveModelRoute,
};
