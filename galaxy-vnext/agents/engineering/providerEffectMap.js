'use strict';

// Paper-only source inventory. This module does not instantiate providers,
// read credentials, contact endpoints, spawn processes, or enforce permissions.
const LABEL = 'NON-AUTHORITATIVE';
const INVENTORY = Object.freeze([
  Object.freeze({
    id: 'ollama-local-provider',
    component: 'ollamaProvider.js',
    operation: 'MODEL_DISCOVERY_AND_INFERENCE',
    network: {
      direction: 'OUTBOUND',
      destination: 'CONFIGURED_LOOPBACK_HTTP_ONLY',
      observedEndpoints: ['/api/tags', '/api/show', '/api/chat'],
      remoteService: 'LOCAL_OLLAMA_SERVICE',
      externalInternetByAdapter: false,
    },
    process: { spawn: false, serviceLifecycleMayStartOrCheckService: true },
    filesystem: { directWrites: false, configuredModelInventoryPersistence: false },
    credentials: { providerCredentialRead: false, authorizationHeader: false },
    data: {
      discovery: 'MODEL_NAMES_CAPABILITIES_AND_CONTEXT_METADATA',
      inference: 'USER_PROMPT_SENT_TO_CONFIGURED_LOOPBACK_SERVICE',
      promptLimitBytes: 32768,
    },
    cost: 'NO_BILLING_LOGIC_IN_ADAPTER; LOCAL_RESOURCE_COST_REMAINS',
    publication: false,
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/ollamaProvider.js', symbols: ['validateLoopbackUrl', 'request', 'execute', 'discover'] },
    ],
    unknowns: ['Local Ollama host configuration and host-level logging are outside this source file.'],
  }),
  Object.freeze({
    id: 'opencode-cli-provider-discovery',
    component: 'openCodeCliProvider.js',
    operation: 'LOCAL_MODEL_DISCOVERY_AUTH_METADATA_AND_INFERENCE',
    network: {
      direction: 'INDIRECT_VIA_OPENCODE_CLI',
      destination: 'OPENCODE_CLI_CONFIGURED_PROVIDER_ENDPOINTS',
      observedEndpoints: [],
      externalInternetByAdapter: 'DELEGATED_TO_CLI',
    },
    process: {
      spawn: true,
      commands: ['opencode models', 'opencode auth list', 'opencode run --format json --model ...'],
      shell: false,
      cwd: 'OPTIONAL_CONFIGURED_WORKING_DIRECTORY',
      environment: 'INHERITED_PROCESS_ENV_MERGED_WITH_CONTEXT_ENV',
    },
    filesystem: {
      directWrites: false,
      delegatedCliWorkspaceEffects: 'UNKNOWN',
      promptInstructionSaysNoToolsButIsNotAnIndependent_OS_ENFORCEMENT_BOUNDARY: true,
    },
    credentials: {
      providerCredentialRead: 'AUTH_METADATA_ONLY_VIA_CLI_OUTPUT_DURING_DISCOVERY',
      inferenceCredentials: 'OPENCODE_CLI_AUTH_STORE_AND_INHERITED_PROCESS_ENV',
      rawCliOutputPersistence: false,
    },
    data: {
      discovery: 'MODEL_IDS_AND_PROVIDER_AUTHENTICATED_BOOLEAN_METADATA',
      inference: 'PROMPT_PASSED_AS_CHILD_PROCESS_ARGUMENT',
      promptExposure: 'LOCAL_PROCESS_ARGUMENT_VISIBILITY',
    },
    cost: 'PROVIDER_ACCOUNT_BILLING_AND_LOCAL_PROCESS_COST_DEPENDENT',
    publication: 'DELEGATED_CLI_EFFECT_UNKNOWN',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/openCodeCliProvider.js', symbols: ['discoverModels', 'discoverAuth', 'execute'] },
    ],
    unknowns: [
      'OpenCode CLI internal network, storage, telemetry, tool execution, and credential handling are not established by this adapter.',
      'The no-tools instruction is prompt text, not an OS-level sandbox or an independently enforced permission boundary.',
    ],
  }),
  Object.freeze({
    id: 'opencode-agent-adapter',
    component: 'openCodeAgentAdapter.js',
    operation: 'TASK_SCOPED_AGENT_EXECUTION',
    network: {
      direction: 'OUTBOUND',
      destination: 'CONFIGURED_LOOPBACK_OPENCODE_SERVER',
      observedEndpoints: ['/api/session', '/api/session/active', '/api/session/{id}'],
      externalInternetByAdapter: 'INDIRECT_VIA_OPENCODE_SERVICE_OR_CHILD_PROCESS',
    },
    process: { spawn: true, command: 'CONFIGURED_OPENCODE_EXECUTABLE', shell: false },
    filesystem: {
      directWrites: true,
      paths: ['TASK_WORKSPACE/.opencode/config.json'],
      temporaryConfigWriteAndRename: true,
      mode: 'RESTRICTED_FILE_MODE',
    },
    credentials: {
      providerCredentialRead: 'SERVICE_CONFIGURATION',
      authorizationHeaderForwarded: true,
      rawCredentialLoggingObserved: false,
    },
    data: {
      discovery: 'NONE',
      inference: 'TASK_AND_RESUME_CONTEXT_SENT_TO_OPENCODE_AGENT',
      workspaceScopeConfig: true,
    },
    cost: 'PROVIDER_COST_DEPENDS_ON_OPENCODE_ROUTING_AND_ACCOUNT',
    publication: 'DELEGATED_TOOL_ACCESS_UNKNOWN',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/openCodeAgentAdapter.js', symbols: ['resolveOpenCodeService', 'installScopedConfig', 'run', 'request'] },
    ],
    unknowns: ['Actual provider, model hosting, account billing, retention, region, and service-side tools depend on runtime configuration.'],
  }),
  Object.freeze({
    id: 'internet-model-discovery',
    component: 'internetModelDiscovery.js',
    operation: 'PUBLIC_CATALOG_DISCOVERY',
    network: {
      direction: 'OUTBOUND',
      destination: 'FIXED_PUBLIC_MODEL_AND_PROVIDER_CATALOG_URLS',
      observedEndpoints: [
        'https://openrouter.ai/api/v1/models',
        'https://huggingface.co/api/models?inference_provider=all&pipeline_tag=text-generation&limit=100',
        'https://huggingface.co/api/inference-providers',
        'https://openrouter.ai/api/v1/providers',
        'https://api.groq.com/openai/v1/models',
        'https://api.cerebras.ai/v1/models',
        'https://api.mistral.ai/v1/models',
        'https://api.together.xyz/v1/models',
        'https://api.fireworks.ai/inference/v1/models',
        'dynamic researched OpenAI-compatible catalog URLs (bounded to 128 sources)',
      ],
      externalInternetByAdapter: true,
    },
    process: { spawn: false },
    filesystem: {
      directWrites: 'OPTIONAL_CONFIGURED_INVENTORY_FILE',
      atomicTemporaryWriteAndRename: true,
    },
    credentials: { providerCredentialRead: false, catalogAuthenticationMayBeRequired: true },
    data: { discovery: 'PUBLIC_CATALOG_METADATA_ONLY', inference: false },
    cost: 'NO_INFERENCE_BILLING; NETWORK_AND_CATALOG_SERVICE_COSTS_UNKNOWN',
    publication: false,
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/internetModelDiscovery.js', symbols: ['CATALOGS', 'fetchCatalog', 'createInternetModelDiscovery', 'save'] },
    ],
    unknowns: ['Catalog operators may log requests; service availability, terms, and downstream provider semantics are external facts.'],
  }),
  Object.freeze({
    id: 'provider-router',
    component: 'providerRouter.js',
    operation: 'PROVIDER_DISCOVERY_ROUTING_AND_EXECUTION_DELEGATION',
    network: {
      direction: 'INDIRECT_THROUGH_REGISTERED_ADAPTERS',
      destination: 'REGISTERED_PROVIDER_ADAPTERS',
      observedEndpoints: [],
      externalInternetByAdapter: 'DELEGATED',
    },
    process: { spawn: false, adapterMaySpawn: true },
    filesystem: {
      directWrites: 'OPTIONAL_ROUTER_STATE_FILE',
      persistedData: ['MODEL_METADATA', 'EXECUTION_HISTORY'],
      atomicTemporaryWriteAndRename: true,
    },
    credentials: { providerCredentialRead: 'DELEGATED_TO_ADAPTERS', secretLoggingObserved: false },
    data: { discovery: 'PROVIDER_MODEL_METADATA', inference: 'PROMPT_AND_TASK_DELEGATED_TO_ADAPTER' },
    cost: 'UNKNOWN_AND_PROVIDER_DEPENDENT',
    publication: 'NOT_DIRECTLY_OBSERVED; ADAPTER_DEPENDENT',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/providerRouter.js', symbols: ['register', 'discover', 'run', 'persist'] },
    ],
    unknowns: ['Actual network, cost, and data effects depend on the registered adapter implementation and configuration.'],
  }),
  Object.freeze({
    id: 'routed-opencode-agent-adapter',
    component: 'routedOpenCodeAgentAdapter.js',
    operation: 'PROVIDER_SELECTION_AND_TASK_DELEGATION',
    network: {
      direction: 'INDIRECT_THROUGH_ROUTER_AND_AGENT_ADAPTER',
      destination: 'SELECTED_PROVIDER_AND_OPENCODE_ADAPTER',
      observedEndpoints: [],
      externalInternetByAdapter: 'DELEGATED',
    },
    process: { spawn: false, delegatedAdapterMaySpawn: true },
    filesystem: { directWrites: false, delegatedAdapterMayWriteWorkspaceConfig: true },
    credentials: { accountBinding: 'OPTIONAL_ACCOUNT_REFERENCE', secretMaterialHandledByBoundAdapter: true },
    data: { inference: 'TASK_AND_RESUME_CONTEXT_FORWARDED_TO_SELECTED_ADAPTER' },
    cost: 'UNKNOWN_AND_ACCOUNT_PROVIDER_DEPENDENT',
    publication: 'NOT_DIRECTLY_OBSERVED; DELEGATED_ADAPTER',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/routedOpenCodeAgentAdapter.js', symbols: ['run', 'forExecutionBinding', 'recordExecution'] },
    ],
    unknowns: ['Provider-side effects are not inspectable at this routing layer.'],
  }),
  Object.freeze({
    id: 'opencode-account-manager',
    component: 'openCodeAccountManager.js',
    operation: 'ACCOUNT_PROFILE_PROVISIONING_AUTH_AND_SERVICE_BINDING',
    network: {
      direction: 'LOOPBACK_HEALTH_CHECK_AND_DELEGATED_PROVIDER_CLI',
      destination: '127.0.0.1_PROFILE_SERVER_AND_OPENCODE_AUTH_PROVIDERS',
      observedEndpoints: ['/openapi.json'],
      externalInternetByAdapter: 'DELEGATED_TO_OPENCODE_CLI_FOR_AUTH_AND_MODEL_CATALOG',
    },
    process: {
      spawn: true,
      commands: ['opencode serve --hostname 127.0.0.1', 'opencode auth list', 'opencode models', 'opencode auth login'],
      shell: false,
      interactiveAuthenticationUsesTerminalStdio: true,
    },
    filesystem: {
      directWrites: true,
      paths: ['accounts.json', 'per-profile opencode.db', 'home/config/data/state/tmp', 'service-password', 'service.json'],
      directoryMode: '0700',
      servicePasswordFileMode: '0600',
      registryAtomicWrite: true,
    },
    credentials: {
      providerCredentialsEnteredThroughOpenCodeCLI: true,
      galaxyRegistryStoresProviderSecretMaterial: false,
      generatedLocalServicePassword: 'RANDOM_32_BYTE_SECRET_STORED_PER_PROFILE_AND_PASSED_VIA_ENV',
      localHealthCheckUsesBasicAuthorization: true,
    },
    data: {
      persisted: ['ACCOUNT_REFERENCE', 'PROVIDER_ID', 'MODEL_METADATA', 'AUTH_STATUS', 'QUOTA_STATUS', 'SERVICE_PROFILE_METADATA'],
      providerAuthSecrets: 'OWNED_BY_OPENCODE_PROFILE_STORAGE_NOT_GALAXY_REGISTRY',
    },
    cost: 'PROVIDER_USAGE_BILLING_DEPENDS_ON_CONNECTED_ACCOUNT',
    publication: 'DELEGATED_OPENCODE_CLI_EFFECT_UNKNOWN',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/openCodeAccountManager.js', symbols: ['atomicWrite', 'servicePassword', 'profileEnv', 'serviceFor', 'createProfile', 'startAuthentication', 'serviceForBinding'] },
    ],
    unknowns: [
      'OpenCode CLI/provider credential storage, telemetry, provider-side retention, and account billing are external to this manager.',
      'Interactive auth is delegated to OpenCode; the manager does not independently validate provider credential semantics.',
    ],
  }),
  Object.freeze({
    id: 'managed-local-service',
    component: 'managedLocalService.js',
    operation: 'LOCAL_PROCESS_OWNERSHIP_HEALTH_MONITOR_AND_RESTART',
    network: {
      direction: 'OUTBOUND_HEALTH_PROBE',
      destination: 'CONFIGURED_HEALTH_URL',
      observedEndpoints: ['configured healthUrl (GET)'],
      externalInternetByAdapter: 'CONFIGURATION_DEPENDENT; NOT RESTRICTED TO LOOPBACK HERE',
    },
    process: {
      spawn: true,
      signal: ['SIGTERM', 'SIGKILL'],
      ownershipFence: 'PID_PLUS_PROCESS_IDENTITY_AND_LOCK_TOKEN',
      environment: 'CONFIGURED_ENV_OR_INHERITED_PROCESS_ENV',
      stdio: 'IGNORED_FOR_MANAGED_CHILD',
      foreignHealthyProcessSignalled: false,
    },
    filesystem: {
      directWrites: true,
      paths: ['configured statePath', 'statePath.lock'],
      persistedData: ['PROCESS_IDENTITY', 'GUARDIAN_IDENTITY', 'LOCK_TOKEN', 'OWNERSHIP_STATE'],
    },
    credentials: { healthHeadersMayContainAuthorization: true, secretLoggingObserved: false },
    data: { healthProbe: 'CONFIGURED_URL_AND_RESPONSE_METADATA', processIdentity: '/proc process metadata' },
    cost: 'LOCAL_PROCESS_AND_CONFIGURED_HEALTH_ENDPOINT_COSTS',
    publication: 'NOT_DIRECTLY_OBSERVED',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/managedLocalService.js', symbols: ['processIdentity', 'probe', 'startOwned', 'ensureAvailable', 'startMonitor', 'stop'] },
    ],
    unknowns: ['The generic healthUrl is caller-configured and this module does not enforce loopback-only destinations.'],
  }),
  Object.freeze({
    id: 'inference-result-store',
    component: 'inferenceResultStore.js',
    operation: 'PERSIST_PROVIDER_INFERENCE_OUTPUT_AND_EXECUTION_METADATA',
    network: { direction: 'NONE_DIRECTLY', destination: 'NONE', observedEndpoints: [], externalInternetByAdapter: false },
    process: { spawn: false },
    filesystem: {
      directWrites: true,
      storage: 'PLAINTEXT_JSON_WITH_CHECKSUM',
      fileMode: '0600',
      directoryMode: '0700',
      atomicTemporaryWriteAndRename: true,
      maxStoreBytes: 67108864,
      maxRecords: 2048,
    },
    credentials: {
      redaction: 'REGEX_REDACTION_FOR_COMMON_BEARER_API_KEY_TOKEN_AND_GITHUB_TOKEN_PATTERNS',
      redactionScope: 'RESPONSE_TEXT_ONLY',
      errorDetailsRedaction: 'NOT_OBSERVED',
      endpointUrlRedaction: 'NOT_OBSERVED',
      encryptionAtRest: 'NOT_OBSERVED',
      redactionCompleteness: 'NOT_GUARANTEED',
    },
    data: {
      persisted: ['RESPONSE_TEXT', 'RESPONSE_HASH', 'TASK_ID', 'SESSION_ID', 'PROVIDER_ID', 'ACCOUNT_REF', 'MODEL_ID', 'ENDPOINT_URL', 'USAGE', 'ERROR_DETAILS'],
      maxResponseBytes: 1048576,
      sensitiveResponseResiduePossible: true,
      errorDetailsMayContainSensitiveText: true,
      endpointUrlMayContainSensitiveQueryOrUserInfo: true,
    },
    cost: 'LOCAL_STORAGE_COST',
    publication: false,
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/inferenceResultStore.js', symbols: ['redactSensitiveText', 'persist', 'record', 'verifyResponseHash'] },
    ],
    unknowns: ['Regex redaction cannot establish that all personal, confidential, or provider-specific secret content is removed.'],
  }),
  Object.freeze({
    id: 'provider-adapter-generator',
    component: 'providerAdapterGenerator.js',
    operation: 'LLM_GENERATED_ADAPTER_SOURCE_CREATION',
    network: {
      direction: 'INDIRECT_VIA_PROVIDER_ROUTER',
      destination: 'CONFIGURED_INFERENCE_PROVIDER',
      observedEndpoints: [],
      externalInternetByAdapter: 'DELEGATED_TO_PROVIDER_ROUTER',
    },
    process: { spawn: false, providerRouterMaySpawnOrUseNetwork: true },
    filesystem: {
      directWrites: true,
      paths: ['configured outputRoot/providerId/generationId.cjs'],
      temporaryWriteAndRename: true,
      fileMode: '0600',
    },
    credentials: { directCredentialAccess: false, promptInstructionProhibitsCredentialLogging: true },
    data: {
      inferencePromptContains: ['PROVIDER_ID', 'CONTRACT_REQUIREMENTS', 'BOUNDED_RESEARCH_MATERIAL_CONTENT'],
      researchMaterialsMaxCount: 32,
      researchMaterialsMaxBytes: 49152,
      generatedSourceMaxBytes: 262144,
      activationStatusOnGeneration: 'NOT_ACTIVATED',
    },
    cost: 'INFERENCE_PROVIDER_COST_DEPENDENT',
    publication: false,
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/providerAdapterGenerator.js', symbols: ['normalizeMaterials', 'generate', 'atomicWrite', 'extractSource'] },
    ],
    unknowns: ['Provider Router determines actual inference provider, account, network, data retention, and billing.'],
  }),
  Object.freeze({
    id: 'provider-adapter-lifecycle',
    component: 'providerAdapterLifecycle.js',
    operation: 'GENERATED_ADAPTER_VALIDATION_STAGING_ACTIVATION_AND_ROLLBACK',
    network: {
      direction: 'INDIRECT_DURING_GENERATION',
      destination: 'GENERATOR_PROVIDER_ROUTER',
      observedEndpoints: [],
      externalInternetByAdapter: 'DELEGATED_DURING_GENERATION_ONLY',
    },
    process: {
      spawn: true,
      command: 'NODE_ISOLATED_PROVIDER_ADAPTER_CONTRACT_RUNNER',
      nodePermissionFlags: true,
      childEnvironmentFiltersCredentialLikeNames: true,
    },
    filesystem: {
      directWrites: 'TEMPORARY_CONTRACT_HARNESS_CREATE_AND_DELETE',
      reads: ['GENERATED_ADAPTER_SOURCE'],
      registryWrites: 'DELEGATED_TO_INJECTED_DURABLE_REGISTRY',
    },
    credentials: { ambientCredentialEnvironmentForwarding: 'FILTERED_BY_CONTRACT_RUNNER' },
    data: { generatedAdapterSource: true, validationEvidence: true, activationRequiresExactSourceDigest: true },
    cost: 'GENERATION_INFERENCE_COST_AND_LOCAL_CONTRACT_RUNNER_COST',
    publication: 'RUNTIME_ADAPTER_ACTIVATION_NOT_EXTERNAL_PUBLICATION',
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/providerAdapterLifecycle.js', symbols: ['evaluate', 'generateAndValidate', 'activate', 'rollback'] },
      { path: 'galaxy-vnext/agents/engineering/providerAdapterContractRunner.js', symbols: ['run'] },
    ],
    unknowns: ['Registry implementation determines persistence and activation scope; contract runner verifies a narrow adapter contract, not provider trust or governance authority.'],
  }),
  Object.freeze({
    id: 'provider-execution-evidence',
    component: 'providerExecutionEvidence.js',
    operation: 'CALLER_CONFIGURED_PROVIDER_PROOF_ENVELOPE_VALIDATION',
    network: { direction: 'NONE_DIRECTLY', destination: 'NONE', observedEndpoints: [], externalInternetByAdapter: false },
    process: { spawn: false },
    filesystem: { directWrites: false },
    credentials: {
      signatureCryptographyImplementedHere: false,
      localSha256DigestUsed: true,
      trustMapSuppliedByCaller: true,
      proofVerifierSuppliedByCaller: true,
    },
    data: { validated: ['OPERATION_IDENTITY', 'ISSUER', 'KEY_ID', 'STATE', 'EVENT_SEQUENCE', 'PROOF_ENVELOPE'] },
    cost: 'LOCAL_VALIDATION_COST',
    publication: false,
    sourceRefs: [
      { path: 'galaxy-vnext/agents/engineering/providerExecutionEvidence.js', symbols: ['validateEvidenceEnvelope', 'validateEvidenceTransition', 'isAuthoritativeTerminal', 'authorizesRetry'] },
    ],
    unknowns: ['A caller-supplied trust map and proof verifier do not establish the real-world legitimacy of the issuer or key.'],
  }),
]);

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function getProviderEffectMap() {
  return JSON.parse(JSON.stringify(INVENTORY));
}

function validateProviderEffectMap(entries = INVENTORY) {
  if (!Array.isArray(entries) || entries.length !== INVENTORY.length) {
    throw new TypeError('provider effect map must contain the complete bounded inventory');
  }
  const expectedIds = new Set(INVENTORY.map((entry) => entry.id));
  const ids = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || ids.has(entry.id) ||
        !expectedIds.has(entry.id) || typeof entry.component !== 'string' ||
        typeof entry.operation !== 'string' || !entry.network || !entry.process ||
        !entry.filesystem || !entry.credentials || !entry.data ||
        !Array.isArray(entry.sourceRefs) || !entry.sourceRefs.length ||
        entry.sourceRefs.some((source) => !source || typeof source.path !== 'string' ||
          !Array.isArray(source.symbols) || !source.symbols.length) ||
        !Array.isArray(entry.unknowns) || !entry.unknowns.length ||
        !(typeof entry.publication === 'boolean' ||
          (typeof entry.publication === 'string' && entry.publication.length <= 128))) {
      throw new TypeError('provider effect map entry is incomplete, unknown, or duplicated');
    }
    ids.add(entry.id);
  }
  if (ids.size !== expectedIds.size ||
      Array.from(expectedIds).some((id) => !ids.has(id))) {
    throw new TypeError('provider effect map does not match the declared inventory');
  }
  if (stableStringify(entries) !== stableStringify(INVENTORY)) {
    throw new TypeError('provider effect map content differs from the source-reviewed declaration');
  }
  return {
    label: LABEL,
    authorityConclusion: 'NO_AUTHORITY_CREATED_OR_TESTED',
    enforcement: 'NONE_INVENTORY_ONLY',
    scope: 'SELECTED_PROVIDER_ROUTING_AND_ADAPTER_PATHS',
    entryCount: entries.length,
    completeAgainstDeclaredInventory: true,
    completeness: 'COMPLETE_ONLY_FOR_DECLARED_ENTRIES_NOT_ALL_REPOSITORY_ADAPTERS',
  };
}

module.exports = { getProviderEffectMap, validateProviderEffectMap, NON_AUTHORITATIVE: LABEL };
