'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const implementationPath = process.argv[2];
if (!implementationPath || !path.isAbsolute(implementationPath) ||
    path.basename(implementationPath) !== 'tasks.js' ||
    path.basename(path.dirname(implementationPath)) !== 'agents') {
  throw new TypeError('an absolute workspace agents/tasks.js path is required');
}
const canonicalImplementationPath = path.resolve(implementationPath);
const sourceRoot = path.resolve(__dirname, '..');
const workspaceRelative = path.relative(path.resolve(__dirname, '..'), canonicalImplementationPath);
if (workspaceRelative !== path.join('agents', 'tasks.js') &&
    !canonicalImplementationPath.endsWith(`${path.sep}agents${path.sep}tasks.js`)) {
  throw new TypeError('implementation path must end at the scoped agents/tasks.js file');
}

// Workspace workspaces copy only authorized files. Resolve this module's
// fixed, read-only dependencies from the source tree while keeping tasks.js
// itself loaded from the task workspace.
const allowedDependencies = new Map([
  ['./constants', path.join(sourceRoot, 'agents/constants.js')],
  ['./state', path.join(sourceRoot, 'agents/state.js')],
  ['../kernel/errors', path.join(sourceRoot, 'kernel/errors.js')],
]);
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolveWorkspaceTaskDependency(request, parent, ...rest) {
  if (parent && path.resolve(parent.filename) === canonicalImplementationPath &&
      allowedDependencies.has(request)) {
    return allowedDependencies.get(request);
  }
  return originalResolve.call(this, request, parent, ...rest);
};
const { createTask } = require(canonicalImplementationPath);
Module._resolveFilename = originalResolve;

function create(input = {}) {
  const ac = {
    agents: { operator: { tasks: [] } },
    tasks: {},
  };
  const task = createTask(ac, {
    kind: 'share_knowledge',
    creatorId: 'operator',
    ...input,
  }, 1);
  return { task, stored: ac.tasks[task.id] };
}

for (const [priority, expected] of [
  [NaN, 0.5],
  ['not-a-number', 0.5],
  [Infinity, 1],
  [-Infinity, 0],
]) {
  let result;
  let rejected = false;
  try { result = create({ priority }); }
  catch (_) { rejected = true; }
  assert.ok(rejected || Number.isFinite(result.task.priority),
    `priority ${String(priority)} must be rejected or normalized to a finite value`);
  if (!rejected) {
    assert.ok(result.task.priority >= 0 && result.task.priority <= 1);
    assert.equal(result.stored.priority, result.task.priority);
    assert.equal(result.task.priority, expected);
    assert.ok(Number.isFinite(JSON.parse(JSON.stringify(result.stored)).priority),
      'serialized task priority must remain finite');
  }
}

for (const priority of [0, 0.25, 0.5, 1]) {
  const result = create({ priority });
  assert.equal(result.task.priority, priority);
  assert.equal(result.stored.priority, priority);
}
assert.equal(create().task.priority, 0.5);
assert.equal(create({ priority: '0.75' }).task.priority, 0.75,
  'numeric strings retain existing Number conversion behavior');
assert.equal(create({ priority: Infinity }).task.priority, 1,
  'positive infinity retains the existing upper clamp');
assert.equal(create({ priority: -Infinity }).task.priority, 0,
  'negative infinity retains the existing lower clamp');
assert.equal(create({ priority: NaN }).task.priority, 0.5,
  'NaN falls back to the omitted-priority default');
assert.throws(() => create({ priority: Symbol('invalid') }),
  'values that cannot be converted to numbers are rejected');
console.log('engineering agent task priority: ok');
