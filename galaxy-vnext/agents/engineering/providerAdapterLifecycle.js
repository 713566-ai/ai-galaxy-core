'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const { validateProviderAdapterSource } = require('./providerAdapterValidator');
const { createProviderAdapterContractRunner } = require('./providerAdapterContractRunner');

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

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

  function evaluate(generated) {
    if (!generated || typeof generated.sourcePath !== 'string' ||
        typeof generated.sourceSha256 !== 'string') {
      throw new TypeError('generated adapter source record is invalid');
    }
    const source = fsApi.readFileSync(generated.sourcePath, 'utf8');
    if (sha256(source) !== generated.sourceSha256) {
      throw Object.assign(new Error('generated adapter source digest mismatch before validation'), {
        code: 'provider.adapter_source_digest_mismatch',
      });
    }
    const staticResult = validateProviderAdapterSource(source, { providerId: generated.providerId });
    let runtimeResult;
    if (staticResult.ok === true && staticResult.syntaxPassed === true &&
        staticResult.contractMethodsPresent === true) {
      const runner = options.contractRunner || createProviderAdapterContractRunner({
        nodeExecutable: options.nodeExecutable,
        timeoutMs: options.contractRunnerTimeoutMs,
      });
      runtimeResult = runner.run({
        sourcePath: generated.sourcePath,
        sourceSha256: generated.sourceSha256,
        providerId: generated.providerId,
      });
    } else {
      runtimeResult = {
        ok: false,
        code: staticResult.code || 'static_validation_failed',
        contractTestsPassed: false,
        isolatedRuntimeVerified: false,
        compatibilityVerified: false,
        evidenceRef: null,
      };
    }
    return {
      ...staticResult,
      ...runtimeResult,
      syntaxPassed: staticResult.syntaxPassed === true,
      contractMethodsPresent: staticResult.contractMethodsPresent === true,
      contractTestsPassed: runtimeResult.contractTestsPassed === true,
      isolatedRuntimeVerified: runtimeResult.isolatedRuntimeVerified === true,
      compatibilityVerified: runtimeResult.compatibilityVerified === true,
      evidenceRef: runtimeResult.evidenceRef || null,
    };
  }
  async function generateAndValidate(input) {
    const generated = await generator.generate(input);
    const validation = evaluate(generated);
    registry.stage(generated);
    const recorded = registry.recordValidation(generated.generationId, validation);
    return Object.freeze({
      generation: recorded,
      validation: recorded.validationHistory.at(-1),
      sourcePath: generated.sourcePath,
      sourceSha256: generated.sourceSha256,
      registryState: recorded.state,
      activationEligible: recorded.state === 'VALIDATED',
    });
  }
  async function generate(input) {
    return generateAndValidate(input);
  }
  function validate(generationId) {
    const generated = registry.get(generationId);
    const validation = evaluate(generated);
    return registry.recordValidation(generationId, validation);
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
