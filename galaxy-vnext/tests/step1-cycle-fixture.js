'use strict';

// Shared real-file fixture and deterministic local worker adapter for Step 1
// cycle tests. Verification is never mocked: the fixture tests run in real
// Node child processes through focusedVerification. The worker adapter is a
// local test agent that writes real files in isolated task workspaces; it does
// not call OpenCode or any external model.
const fs = require('node:fs');
const path = require('node:path');

const BASE_CALC = 'exports.add = (a, b) => a - b;\n';
const CORRECT_CALC = 'exports.add = (a, b) => a + b;\n';
const WRONG_CALC_A = 'exports.add = (a, b) => a - b + 0;\n';
const WRONG_CALC_B = 'exports.add = (a, b) => a - b + 1;\n';
const WRONG_CALC_C = 'exports.add = (a, b) => a - b + 2;\n';

function createFixtureSource(sourceRoot) {
  fs.mkdirSync(path.join(sourceRoot, 'src'), { recursive: true });
  fs.mkdirSync(path.join(sourceRoot, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'src', 'calc.js'), BASE_CALC);
  fs.writeFileSync(
    path.join(sourceRoot, 'tests', 'calc.test.js'),
    [
      "'use strict';",
      "const assert = require('node:assert/strict');",
      "const { add } = require('../src/calc');",
      "assert.equal(add(2, 3), 5, 'add(2, 3) must equal 5');",
      "assert.equal(add(-1, 1), 0, 'add(-1, 1) must equal 0');",
      "console.log('calc focused test passed');",
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(sourceRoot, 'tests', 'health.test.js'),
    [
      "'use strict';",
      "const assert = require('node:assert/strict');",
      'assert.equal(1 + 1, 2);',
      "console.log('health focused test passed');",
      '',
    ].join('\n'),
  );
  return {
    sourceRoot,
    baseFiles: {
      'src/calc.js': BASE_CALC,
      'tests/calc.test.js': fs.readFileSync(path.join(sourceRoot, 'tests', 'calc.test.js'), 'utf8'),
      'tests/health.test.js': fs.readFileSync(path.join(sourceRoot, 'tests', 'health.test.js'), 'utf8'),
    },
  };
}

function createStep1TaskInputs() {
  const base = {
    dependencies: [],
    prohibitedOperations: ['shell', 'network', 'commit', 'push', 'deploy', 'install'],
    acceptanceCriteria: ['Focused calc test passes for the scoped change.'],
    requiredTests: [],
  };
  return {
    pass: {
      ...base,
      taskId: 'step1-code-pass',
      title: 'Implement calc addition and pass focused tests',
      description: 'Code task: update src/calc.js so addition returns the sum.',
      taskType: 'code',
      allowedFileScope: ['src', 'tests'],
      priority: 1,
    },
    fix: {
      ...base,
      taskId: 'step1-code-fix',
      title: 'Implement calc addition with automatic fix retry',
      description: 'Code task: update src/calc.js; first attempt fails focused tests and fix loop corrects.',
      taskType: 'code',
      allowedFileScope: ['src', 'tests'],
      priority: 1,
    },
    fixStop: {
      ...base,
      taskId: 'step1-code-fix-stop',
      title: 'Repeated failure must stop bounded fix loop',
      description: 'Code task: focused tests keep failing across the bounded fix loop.',
      taskType: 'code',
      allowedFileScope: ['src', 'tests'],
      priority: 1,
    },
    persistent: {
      ...base,
      taskId: 'step1-persistent-recovery',
      title: 'Persistent cycle recovery task',
      description: 'Code task: passes focused verification, paused, then resumed after restart.',
      taskType: 'code',
      allowedFileScope: ['src', 'tests'],
      priority: 1,
    },
    research: {
      ...base,
      taskId: 'step1-research-task',
      title: 'Research repository module facts',
      description: 'Research task: analyze repository source facts using Architect.',
      allowedFileScope: ['src'],
      taskType: 'research',
      priority: 1,
    },
    directTest: {
      ...base,
      taskId: 'step1-direct-test',
      title: 'Run focused health test through tester',
      description: 'Test task: execute the focused health test through the tester agent.',
      allowedFileScope: ['tests'],
      taskType: 'test',
      explicitTests: ['tests/health.test.js'],
      acceptanceCriteria: ['Focused health test passes.'],
      priority: 1,
    },
    critical: {
      ...base,
      taskId: 'step1-critical-architecture',
      title: 'Update canonical architecture dependency graph',
      description: 'Critical task: modify canonical architecture governance document.',
      taskType: 'code',
      allowedFileScope: ['docs/DEPENDENCY_GRAPH.md'],
      acceptanceCriteria: ['Canonical architecture update.'],
      priority: 1,
    },
  };
}

function writeCalc(workspaceManager, taskId, source) {
  const target = path.join(workspaceManager.workspacePath(taskId), 'src', 'calc.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source);
}

function createDeterministicWorkerAdapter(options = {}) {
  if (!options.workspaceManager || !options.ledger) {
    throw new TypeError('workspaceManager and ledger are required');
  }
  const { workspaceManager, ledger } = options;
  const callLogPath = options.callLogPath || null;
  const agentId = options.agentId || 'step1-deterministic-worker';
  const calls = [];

  function chooseContent(taskId, attemptCount) {
    if (taskId === 'step1-code-pass') return CORRECT_CALC;
    if (taskId === 'step1-persistent-recovery') return CORRECT_CALC;
    if (taskId === 'step1-code-fix') return WRONG_CALC_A;
    if (taskId === 'step1-code-fix-fix-1') {
      // First fix attempt still fails; second fix attempt succeeds.
      return attemptCount === 1 ? WRONG_CALC_B : CORRECT_CALC;
    }
    if (taskId === 'step1-code-fix-stop') return WRONG_CALC_C;
    if (taskId === 'step1-code-fix-stop-fix-1') {
      return attemptCount === 1 ? WRONG_CALC_B : WRONG_CALC_C;
    }
    return CORRECT_CALC;
  }

  async function run(argumentsObject) {
    const {
      taskId, task, sessionId, attemptId, attemptCount, providerId, modelId, model,
      onAttemptStart, onAttemptTerminal,
    } = argumentsObject;
    const expectedTask = task || ledger.get(taskId);
    if (!expectedTask) throw new Error(`worker received unknown task ${taskId}`);
    const content = chooseContent(taskId, attemptCount || 1);
    if (typeof onAttemptStart === 'function') {
      onAttemptStart({ sessionId, agentId, providerId: providerId || 'step1-local', modelId: modelId || model });
    }
    writeCalc(workspaceManager, taskId, content);
    if (typeof onAttemptTerminal === 'function') {
      onAttemptTerminal({
        sessionId,
        providerId: providerId || 'step1-local',
        modelId: modelId || model,
        childCloseObserved: true,
        terminalObserved: true,
        terminalOutcome: 'succeeded',
      });
    }
    const call = {
      taskId,
      attemptCount: attemptCount || 1,
      sessionId,
      attemptId,
      contentDigest: require('node:crypto').createHash('sha256').update(content).digest('hex'),
      at: new Date().toISOString(),
    };
    calls.push(call);
    if (callLogPath) {
      fs.mkdirSync(path.dirname(callLogPath), { recursive: true });
      fs.appendFileSync(callLogPath, JSON.stringify(call) + '\n');
    }
    return {
      status: 'SUCCEEDED',
      workerId: agentId,
      sessionId,
      providerId: providerId || 'step1-local',
      modelId: modelId || model,
      model: model || 'step1-local/deterministic-test-worker',
      terminationConfirmed: true,
      childCloseObserved: true,
      terminalObserved: true,
      terminalOutcome: 'succeeded',
      stdout: `deterministic local worker wrote ${taskId} attempt ${attemptCount || 1}`,
    };
  }

  return {
    id: agentId,
    run,
    calls() { return calls.slice(); },
  };
}

function createMockDisclosure() {
  return {
    used: true,
    specifics: [
      'Worker execution is a deterministic local test adapter that writes real files into isolated task workspaces; no OpenCode server, external inference provider, or live model generation was invoked.',
      'Research routing uses the local deterministic repositoryAnalyzer; no external LLM analysis was invoked.',
    ],
    verificationMocked: false,
    disclosure: 'Focused verification is not mocked: selected tests execute as real Node child processes with real node:assert assertions. Mock/scaffold usage is limited to the deterministic local worker agent and local repository analysis described in specifics.',
  };
}

module.exports = {
  BASE_CALC,
  CORRECT_CALC,
  WRONG_CALC_A,
  WRONG_CALC_B,
  WRONG_CALC_C,
  createFixtureSource,
  createStep1TaskInputs,
  createDeterministicWorkerAdapter,
  createMockDisclosure,
};
