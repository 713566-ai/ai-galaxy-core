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
]);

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
