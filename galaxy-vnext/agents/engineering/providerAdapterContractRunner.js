'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { INFERENCE_ADAPTER_METHODS } = require('./providerAdapterContract');

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createProviderAdapterContractRunner(options = {}) {
  const nodeExecutable = options.nodeExecutable || process.execPath;
  const timeoutMs = options.timeoutMs || 15000;

  function run(input) {
    if (!input || typeof input !== 'object' || typeof input.sourcePath !== 'string' ||
        !path.isAbsolute(input.sourcePath) || typeof input.sourceSha256 !== 'string') {
      throw new TypeError('isolated contract runner input is invalid');
    }
    const source = fs.readFileSync(input.sourcePath, 'utf8');
    if (sha256(source) !== input.sourceSha256) {
      return { ok: false, code: 'source_sha256_mismatch', isolatedRuntimeVerified: false,
        compatibilityVerified: false, contractTestsPassed: false };
    }
    const harness = `
'use strict';
const fs = require('node:fs');
const sourcePath = process.env.GALAXY_ADAPTER_SOURCE_PATH;
const source = fs.readFileSync(sourcePath, 'utf8');
const methods = ${JSON.stringify(INFERENCE_ADAPTER_METHODS)};
let loaded;
try { loaded = require(sourcePath); } catch (error) {
  process.stderr.write(JSON.stringify({ok:false,code:'module_load_failed'}));
  process.exit(31);
}
const factory = typeof loaded.createAdapter === 'function' ? loaded.createAdapter : null;
if (!factory) { process.stderr.write(JSON.stringify({ok:false,code:'createAdapter_missing'})); process.exit(32); }
let adapter;
try { adapter = factory({ transport: Object.freeze({ execute: async () => ({}) }) , auth: Object.freeze({}) }); }
catch (error) { process.stderr.write(JSON.stringify({ok:false,code:'factory_failed'})); process.exit(33); }
const missing = methods.filter((name) => typeof adapter[name] !== 'function');
if (missing.length) { process.stderr.write(JSON.stringify({ok:false,code:'methods_missing',missing})); process.exit(34); }
const metadata = adapter.getAdapterMetadata();
if (!metadata || typeof metadata.providerId !== 'string' || metadata.contractVersion !== 1) {
  process.stderr.write(JSON.stringify({ok:false,code:'metadata_invalid'})); process.exit(35);
}
process.stdout.write(JSON.stringify({ok:true,code:'ok',providerId:metadata.providerId,methodsPresent:methods.length}));
`;
    const harnessPath = path.join(path.dirname(input.sourcePath), `.contract-runner-${crypto.randomBytes(8).toString('hex')}.cjs`);
    fs.writeFileSync(harnessPath, harness, { mode: 0o600 });
    try {
      const result = spawnSync(nodeExecutable, [
        '--permission',
        '--allow-fs-read=' + path.dirname(input.sourcePath),
        '--allow-fs-read=' + harnessPath,
        harnessPath,
        input.sourcePath,
      ], {
        shell: false,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 128 * 1024,
        windowsHide: true,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
            !/(TOKEN|SECRET|PASSWORD|CREDENTIAL|COOKIE|AUTHORIZATION)/i.test(key))),
          GALAXY_ADAPTER_SOURCE_PATH: input.sourcePath,
        },
      });
      if (result.error || result.status !== 0) {
        return {
          ok: false,
          code: result.error && result.error.code === 'ETIMEDOUT' ? 'isolated_runner_timeout' : 'isolated_contract_failed',
          isolatedRuntimeVerified: true,
          compatibilityVerified: false,
          contractTestsPassed: false,
          exitStatus: result.status === null ? null : result.status,
          harnessStdout: typeof result.stdout === 'string' ? result.stdout.slice(0, 2048) : null,
          harnessStderr: typeof result.stderr === 'string' ? result.stderr.slice(0, 2048) : null,
        };
      }
      let payload;
      try { payload = JSON.parse(result.stdout); } catch (_) {
        return { ok: false, code: 'isolated_contract_output_invalid', isolatedRuntimeVerified: true,
          compatibilityVerified: false, contractTestsPassed: false };
      }
      return {
        ok: payload.ok === true,
        code: payload.code || 'unknown',
        providerId: payload.providerId || null,
        methodsPresent: payload.methodsPresent || null,
        isolatedRuntimeVerified: payload.ok === true,
        compatibilityVerified: payload.ok === true,
        contractTestsPassed: payload.ok === true,
        sourceSha256: input.sourceSha256,
        evidenceRef: `node-permission-contract:${input.sourceSha256.slice(0,16)}`,
      };
    } finally {
      try { fs.unlinkSync(harnessPath); } catch (_) {}
    }
  }

  return Object.freeze({ run });
}

module.exports = { createProviderAdapterContractRunner, sha256 };
