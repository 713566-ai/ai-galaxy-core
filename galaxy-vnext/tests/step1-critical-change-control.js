'use strict';

const assert = require('node:assert/strict');
const {
  createCriticalChangeControl,
  CLASSIFICATION_RULES,
  GOVERNANCE_NOT_ESTABLISHED,
} = require('../agents/engineering/criticalChangeControl');

const control = createCriticalChangeControl();
assert.equal(control.governanceAuthorityEstablished(), false);
assert.equal(control.governanceAuthorityStatus(), GOVERNANCE_NOT_ESTABLISHED);
assert.equal(control.rules.length, 4);
assert.deepEqual(control.rules.map((rule) => rule.category).sort(), [
  'canonical_architecture', 'dev009_dev010', 'governance_authority', 'production_contracts',
]);
assert.equal(CLASSIFICATION_RULES.length, 4);

const criticalExamples = [
  {
    name: 'canonical architecture document',
    input: { taskId: 'c-arch', allowedFileScope: ['docs/DEPENDENCY_GRAPH.md'] },
    category: 'canonical_architecture',
  },
  {
    name: 'governance authority document',
    input: { taskId: 'c-gov', title: 'Update governance authority policy', allowedFileScope: ['docs/GLOBAL_MASTER_PLAN.md'] },
    category: 'governance_authority',
  },
  {
    name: 'production contract file',
    input: { taskId: 'c-prod', allowedFileScope: ['agents/engineering/approvedVerificationRunner.js'] },
    category: 'production_contracts',
  },
  {
    name: 'DEV-009/DEV-010 scope',
    input: { taskId: 'c-dev', description: 'Enable DEV-009 native source-writing executor', allowedFileScope: ['src/ordinary.js'] },
    category: 'dev009_dev010',
  },
];
for (const example of criticalExamples) {
  const decision = control.evaluate(example.input);
  assert.equal(decision.classification, 'critical');
  assert.equal(decision.action, 'STOP');
  assert.equal(decision.stop, true);
  assert.equal(decision.governanceRequired, true);
  assert.equal(decision.reason, GOVERNANCE_NOT_ESTABLISHED);
  assert.equal(decision.governanceAuthorityStatus, GOVERNANCE_NOT_ESTABLISHED);
  assert.ok(decision.categories.includes(example.category));
}

const ordinary = control.evaluate({
  taskId: 'ordinary-task',
  title: 'Adjust ordinary calculator helper',
  allowedFileScope: ['src/calc.js'],
});
assert.equal(ordinary.classification, 'ordinary');
assert.equal(ordinary.action, 'AUTO_CONTINUE');
assert.equal(ordinary.stop, false);
assert.equal(ordinary.governanceRequired, false);
assert.equal(ordinary.reason, 'classified_ordinary_change');

const changed = control.evaluateChanges({
  taskId: 'ordinary-changed',
  changedFiles: [{ path: 'tests/calc.test.js' }],
});
assert.equal(changed.classification, 'ordinary');
assert.equal(changed.action, 'AUTO_CONTINUE');

console.log('step1 critical-change control: ok (fail-closed critical stop, ordinary auto-continue)');
