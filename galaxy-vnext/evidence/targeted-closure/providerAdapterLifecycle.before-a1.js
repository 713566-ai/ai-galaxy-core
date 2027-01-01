'use strict';

const fs = require('node:fs');
const { validateProviderAdapterSource } = require('./providerAdapterValidator');
const { createProviderAdapterContractRunner } = require('./providerAdapterContractRunner');

function createProviderAdapterLifecycle(options = {}) {
  const generator = options.generator;
  const registry = options.registry;
  const fsApi = options.fs || fs;
  if (!generator || typeof generator.generate !== 'function' ||
      !registry || typeof registry.stage !== 'function' ||
      typeof registry.recordValidation !== 'function' ||
      typeof registry.activate !== 'function' || typeof registry.rollback !== 'function') {
    throw new TypeError('provider adapter generator and durable registry are required');
  }

  async function generate(input) {
    const generated = await generator.generate(input);
    return registry.stage(generated);
  }
  async function generateAndValidate(input) {
    const staged = await generate(input);
    const validated = validate(staged.generationId);
    return Object.freeze({
      generation: staged,
      validation: validated,
      sourcePath: staged.sourcePath,
      sourceSha256: staged.sourceSha256,
      registryState: validated.state,
      activationEligible: validated.state === 'VALIDATED',
    });
  }
  function validate(generationId) {
    const generated = registry.get(generationId);
    const source = fsApi.readFileSync(generated.sourcePath, 'utf8');
    const staticResult = validateProviderAdapterSource(source, { providerId: generated.providerId });
    const runner = options.contractRunner || createProviderAdapterContractRunner({
      nodeExecutable: options.nodeExecutable,
      timeoutMs: options.contractRunnerTimeoutMs,
    });
    const runtimeResult = runner.run({
      sourcePath: generated.sourcePath,
      sourceSha256: generated.sourceSha256,
      providerId: generated.providerId,
    });
    return registry.recordValidation(generationId, {
      ...staticResult,
      ...runtimeResult,
      contractTestsPassed: runtimeResult.contractTestsPassed === true,
      isolatedRuntimeVerified: runtimeResult.isolatedRuntimeVerified === true,
      compatibilityVerified: runtimeResult.compatibilityVerified === true,
      evidenceRef: runtimeResult.evidenceRef || null,
    });
  }
  function activate(generationId, evidence) {
    if (!evidence || typeof evidence !== 'object' || evidence.sourceSha256 !== registry.get(generationId).sourceSha256) {
      throw Object.assign(new Error('activation requires exact generated source digest'), {
        code: 'provider.adapter_activation_digest_required',
      });
    }
    return registry.activate(generationId, evidence);
  }
  function rollback(generationId, evidence) {
    return registry.rollback(generationId, evidence);
  }

  return Object.freeze({ generate, generateAndValidate, validate, activate, rollback, registry });
}

module.exports = { createProviderAdapterLifecycle };
