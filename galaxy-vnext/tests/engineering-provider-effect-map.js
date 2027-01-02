'use strict';

const assert = require('node:assert/strict');
const {
  getProviderEffectMap,
  validateProviderEffectMap,
  NON_AUTHORITATIVE,
} = require('../agents/engineering/providerEffectMap');

function run() {
  const entries = getProviderEffectMap();
  const validation = validateProviderEffectMap(entries);
  assert.equal(validation.label, NON_AUTHORITATIVE);
  assert.equal(validation.authorityConclusion, 'NO_AUTHORITY_CREATED_OR_TESTED');
  assert.equal(validation.enforcement, 'NONE_INVENTORY_ONLY');
  assert.equal(validation.scope, 'SELECTED_PROVIDER_ROUTING_AND_ADAPTER_PATHS');
  assert.equal(validation.completeness,
    'COMPLETE_ONLY_FOR_DECLARED_ENTRIES_NOT_ALL_REPOSITORY_ADAPTERS');
  assert.equal(validation.entryCount, 12);

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const ollama = byId.get('ollama-local-provider');
  assert.equal(ollama.network.destination, 'CONFIGURED_LOOPBACK_HTTP_ONLY');
  assert.equal(ollama.network.externalInternetByAdapter, false);
  assert.ok(ollama.data.inference.includes('PROMPT_SENT'));

  const cli = byId.get('opencode-cli-provider-discovery');
  assert.equal(cli.process.spawn, true);
  assert.ok(cli.operation.includes('INFERENCE'));
  assert.equal(cli.data.promptExposure, 'LOCAL_PROCESS_ARGUMENT_VISIBILITY');
  assert.equal(cli.filesystem.delegatedCliWorkspaceEffects, 'UNKNOWN');
  assert.equal(cli.publication, 'DELEGATED_CLI_EFFECT_UNKNOWN');
  assert.equal(cli.credentials.rawCliOutputPersistence, false);

  const opencode = byId.get('opencode-agent-adapter');
  assert.equal(opencode.filesystem.directWrites, true);
  assert.equal(opencode.credentials.authorizationHeaderForwarded, true);
  assert.equal(opencode.publication, 'DELEGATED_TOOL_ACCESS_UNKNOWN');

  const discovery = byId.get('internet-model-discovery');
  assert.equal(discovery.network.externalInternetByAdapter, true);
  assert.ok(discovery.network.observedEndpoints.some((url) =>
    url === 'https://api.groq.com/openai/v1/models'));
  assert.ok(discovery.network.observedEndpoints.some((url) =>
    url.startsWith('dynamic researched')));
  assert.equal(discovery.data.inference, false);

  const router = byId.get('provider-router');
  assert.deepEqual(router.filesystem.persistedData, ['MODEL_METADATA', 'EXECUTION_HISTORY']);
  assert.equal(router.network.externalInternetByAdapter, 'DELEGATED');

  const routed = byId.get('routed-opencode-agent-adapter');
  assert.equal(routed.credentials.accountBinding, 'OPTIONAL_ACCOUNT_REFERENCE');
  assert.ok(routed.unknowns.length > 0);

  const accounts = byId.get('opencode-account-manager');
  assert.equal(accounts.filesystem.servicePasswordFileMode, '0600');
  assert.equal(accounts.credentials.galaxyRegistryStoresProviderSecretMaterial, false);
  assert.equal(accounts.credentials.localHealthCheckUsesBasicAuthorization, true);

  const localService = byId.get('managed-local-service');
  assert.equal(localService.network.externalInternetByAdapter,
    'CONFIGURATION_DEPENDENT; NOT RESTRICTED TO LOOPBACK HERE');
  assert.equal(localService.process.foreignHealthyProcessSignalled, false);
  assert.equal(localService.process.environment, 'CONFIGURED_ENV_OR_INHERITED_PROCESS_ENV');

  const resultStore = byId.get('inference-result-store');
  assert.equal(resultStore.filesystem.storage, 'PLAINTEXT_JSON_WITH_CHECKSUM');
  assert.equal(resultStore.credentials.encryptionAtRest, 'NOT_OBSERVED');
  assert.equal(resultStore.data.sensitiveResponseResiduePossible, true);
  assert.equal(resultStore.credentials.redactionScope, 'RESPONSE_TEXT_ONLY');
  assert.equal(resultStore.credentials.errorDetailsRedaction, 'NOT_OBSERVED');
  assert.equal(resultStore.credentials.endpointUrlRedaction, 'NOT_OBSERVED');
  assert.equal(resultStore.data.errorDetailsMayContainSensitiveText, true);
  assert.equal(resultStore.data.endpointUrlMayContainSensitiveQueryOrUserInfo, true);

  const generator = byId.get('provider-adapter-generator');
  assert.equal(generator.data.activationStatusOnGeneration, 'NOT_ACTIVATED');
  assert.equal(generator.filesystem.fileMode, '0600');

  const lifecycle = byId.get('provider-adapter-lifecycle');
  assert.equal(lifecycle.process.nodePermissionFlags, true);
  assert.equal(lifecycle.data.activationRequiresExactSourceDigest, true);

  const executionEvidence = byId.get('provider-execution-evidence');
  assert.equal(executionEvidence.credentials.signatureCryptographyImplementedHere, false);
  assert.equal(executionEvidence.credentials.proofVerifierSuppliedByCaller, true);

  assert.throws(() => validateProviderEffectMap(entries.slice(0, -1)), /complete bounded inventory/);
  const substituted = entries.map((entry, index) => index === 0
    ? { ...entry, id: 'unregistered-provider' } : entry);
  assert.throws(() => validateProviderEffectMap(substituted), /unknown/);
  const alteredContent = entries.map((entry, index) => index === 0
    ? { ...entry, component: 'unreviewed-component.js' } : entry);
  assert.throws(() => validateProviderEffectMap(alteredContent), /content differs/);
  const duplicate = entries.concat([entries[0]]);
  assert.throws(() => validateProviderEffectMap(duplicate), /complete bounded inventory/);
  const mutableCopy = getProviderEffectMap();
  mutableCopy[0].component = 'tampered';
  assert.notEqual(getProviderEffectMap()[0].component, 'tampered',
    'returned inventory must not mutate the source declaration');

  console.log('PASS non-authoritative provider effect inventory');
}

if (require.main === module) run();
module.exports = { run };
