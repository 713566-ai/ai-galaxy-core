'use strict';

const assert = require('node:assert/strict');
const {
  evaluateToolPermission,
  MAX_REQUEST_BYTES,
  MAX_GRANTS,
} = require('../agents/engineering/toolPermissionPolicy');

function check(capability, grants = [capability], args) {
  const request = { capability, grants };
  if (args !== undefined) request.args = args;
  return evaluateToolPermission(JSON.stringify(request));
}

for (const capability of [
  'repository.list',
  'repository.read',
  'repository.analyze',
  'proposal.verify',
]) {
  assert.deepEqual(check(capability), {
    allowed: true,
    reason: 'explicit_read_only_grant',
    capability,
  });
  assert.equal(check(capability, []).reason, 'explicit_grant_required');
}

assert.equal(check('repository.read', ['repository.read']).allowed, true);
assert.equal(check('repository.delete').reason, 'forbidden_capability');
assert.equal(check('mystery.tool').reason, 'unknown_capability');
assert.equal(check('process.exec').reason, 'forbidden_capability');
assert.equal(check('network.fetch').reason, 'forbidden_capability');
assert.equal(check('filesystem.write').reason, 'forbidden_capability');
assert.equal(check('filesystem.patch').reason, 'forbidden_capability');
assert.equal(check('filesystem.apply').reason, 'forbidden_capability');
assert.equal(check('kernel.mutate').reason, 'forbidden_capability');
assert.equal(check('world.mutation').reason, 'forbidden_capability');
assert.equal(check('agent.autonomous').reason, 'forbidden_capability');
assert.equal(check('repository.read', ['repository.read', 'repository.read']).reason, 'duplicate_grant');
assert.equal(check('repository.read', ['not.real']).reason, 'unknown_grant');
assert.equal(check('repository.read', [null]).reason, 'malformed_grants');
assert.equal(check('repository.read', ['repository.read'], []).reason, 'malformed_args');
assert.equal(evaluateToolPermission(null).reason, 'malformed_request');
assert.equal(evaluateToolPermission('not-json').reason, 'malformed_request');
assert.equal(evaluateToolPermission('{"capability":"repository.read"}').reason, 'malformed_grants');
assert.equal(check('repository.read', Array.from({ length: MAX_GRANTS + 1 }, () => 'repository.read')).reason, 'too_many_grants');
assert.equal(evaluateToolPermission(' '.repeat(MAX_REQUEST_BYTES + 1)).reason, 'request_too_large');

let getterCalled = false;
const hostile = {};
Object.defineProperty(hostile, 'capability', {
  enumerable: true,
  get() {
    getterCalled = true;
    throw new Error('getter must not run');
  },
});
assert.equal(evaluateToolPermission(hostile).reason, 'malformed_request');
assert.equal(getterCalled, false, 'non-string input must be rejected before property access');

console.log('engineering-tool-permission-policy: all tests passed');
