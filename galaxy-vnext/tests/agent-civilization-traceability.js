'use strict';

const fs = require('fs');
const path = require('path');
const { assert, test: runTest } = require('./harness');
const registry = require('../civilization/contracts/c1-c20-traceability.json');

async function traceabilityTests() {
  const results = [];
  results.push(await runTest('C1-C20 traceability registry contains each numbered contract exactly once', async () => {
    assert.equal(registry.schemaVersion, '1.0.0');
    assert.equal(registry.contracts.length, 20);
    assert.deepEqual(registry.contracts.map(x => x.id), Array.from({ length: 20 }, (_, i) => `C${i + 1}`));
    assert.ok(registry.rules.length >= 4);
  }));
  results.push(await runTest('every traceability row has explicit contract, implementation, verification and status fields', async () => {
    const allowed = new Set(['HISTORICAL_STATUS_PRESERVED_TRACE_UNRESOLVED', 'UNRESOLVED', 'PARTIAL', 'VERIFIED_BOUNDED']);
    for (const row of registry.contracts) {
      assert.ok(row.contractSource && row.contractSource.trim(), `${row.id}: missing contract source/status explanation`);
      assert.ok(Array.isArray(row.implementation) && row.implementation.length, `${row.id}: missing implementation evidence or explicit gap path`);
      assert.ok(Array.isArray(row.verification) && row.verification.length, `${row.id}: missing verification evidence or explicit aggregate test reference`);
      assert.ok(allowed.has(row.status), `${row.id}: unsupported status ${row.status}`);
      assert.ok(row.gap && row.gap.trim(), `${row.id}: missing residual gap`);
    }
  }));
  results.push(await runTest('all cited implementation and verification paths exist in this checkout', async () => {
    for (const row of registry.contracts) {
      for (const rel of [...row.implementation, ...row.verification]) {
        const localPath = rel.startsWith('galaxy-vnext/') ? rel.slice('galaxy-vnext/'.length) : rel;
        const full = path.resolve(__dirname, '..', localPath);
        assert.ok(fs.existsSync(full), `${row.id}: evidence path missing: ${rel}`);
      }
    }
  }));
  results.push(await runTest('C1 historical status is preserved and C1-C8 unknown numbering is not fabricated', async () => {
    const c1 = registry.contracts[0];
    assert.equal(c1.historicalStatus, 'IMPLEMENTED, MECHANICS VERIFIED, NOT LIVE VERIFIED');
    for (const row of registry.contracts.slice(1, 8)) {
      assert.equal(row.historicalTitle, null, `${row.id}: an unverified historical title was invented`);
      assert.equal(row.status, 'UNRESOLVED');
    }
  }));
  results.push(await runTest('recovered C1-C8 group scope and C9-C16 historical labels are preserved', async () => {
    const group = registry.contracts[0].historicalGroupTitle;
    assert.ok(group && /lifecycle/i.test(group) && /memory/i.test(group) && /scheduler/i.test(group));
    for (const row of registry.contracts.slice(1, 8)) assert.equal(row.historicalGroupTitle, group);
    const expected = ['Performance optimization', 'Autonomous agent intelligence', 'Cooperation and teams', 'Organizations and governance', 'Autonomous organization activity', 'Inter-organization trade', 'Production and resources', 'Technology and industrial evolution'];
    assert.deepEqual(registry.contracts.slice(8, 16).map(x => x.historicalTitle), expected);
    assert.ok(registry.historicalRecoveryNote.includes('not an authoritative original acceptance specification'));
  }));
  results.push(await runTest('no contract is marked closed solely because the aggregate CI suite passed', async () => {
    assert.ok(registry.contracts.every(x => !['CLOSED', 'COMPLETE', 'ACCEPTED'].includes(x.status)));
    assert.equal(registry.ciEvidence.runId, 53194109356);
    assert.equal(registry.ciEvidence.aggregate, '121/121');
  }));
  const failed = results.filter(x => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} traceability assertions passed`);
  if (failed.length) process.exitCode = 1;
  return results;
}
if (require.main === module) traceabilityTests().catch(err => { console.error(err); process.exitCode = 1; });
module.exports = { traceabilityTests };
