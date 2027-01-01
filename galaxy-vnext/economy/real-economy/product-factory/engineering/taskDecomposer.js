'use strict';

const { err } = require('../../../../kernel/errors');
const { validateEngineeringTask } = require('../contracts/buildSchema');

function validateTaskDag(tasks = []) {
  const byId = new Map();
  for (const t of tasks) byId.set(t.taskId, t);

  const state = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const visit = (id) => {
    const st = state.get(id) || 0;
    if (st === 1) throw err('validation.cycle', `cyclic task dependency detected at ${id}`);
    if (st === 2) return;
    state.set(id, 1);
    const t = byId.get(id);
    for (const dep of (t.dependencies || [])) {
      if (!byId.has(dep)) {
        throw err('validation.missing_dependency', `task ${id} depends on unknown task ${dep}`);
      }
      visit(dep);
    }
    state.set(id, 2);
  };

  for (const t of tasks) visit(t.taskId);
  return true;
}

class TaskDecomposer {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  decompose(productId, options = {}) {
    const product = this.store.getProduct(productId);
    const spec = this.store.getSpecification(productId);
    if (!product || !spec) {
      throw err('conflict.invalid_state', `product and specification required for task decomposition: ${productId}`);
    }

    let rawTasks;
    if (Array.isArray(options.tasks)) {
      if (options.tasks.length === 0) throw err('validation.invalid', 'tasks array cannot be empty');
      if (options.tasks.length > this.config.maxTasksPerProduct) {
        throw err('limit.exceeded', `task count ${options.tasks.length} exceeds maxTasksPerProduct (${this.config.maxTasksPerProduct})`);
      }
      rawTasks = options.tasks.map((t, i) => ({
        taskId: t.taskId || `${productId}_task_${i + 1}`,
        productId,
        title: t.title || `Task ${i + 1}`,
        description: t.description || `Engineering step ${i + 1}`,
        dependencies: Array.isArray(t.dependencies) ? t.dependencies : [],
        acceptanceCriteria: Array.isArray(t.acceptanceCriteria) ? t.acceptanceCriteria : ['local_verification_passes'],
        requiredCapabilities: Array.isArray(t.requiredCapabilities) ? t.requiredCapabilities : ['nodejs'],
        estimatedComplexity: Number.isFinite(Number(t.estimatedComplexity)) ? Number(t.estimatedComplexity) : 2,
        status: t.status || 'pending',
        assignedAgent: t.assignedAgent || null,
        result: t.result || null,
        verificationStatus: t.verificationStatus || 'unverified',
      }));
    } else {
      const prefix = `${productId}_task`;
      rawTasks = [
        {
          taskId: `${prefix}_1_scaffold`,
          productId,
          title: 'Initialize Workspace & Package Manifest',
          description: `Create isolated workspace manifest for ${spec.name}`,
          dependencies: [],
          acceptanceCriteria: ['package.json valid with zero external dependencies'],
          requiredCapabilities: ['nodejs', 'packaging'],
          estimatedComplexity: 1,
          status: 'pending',
          assignedAgent: null,
          result: null,
          verificationStatus: 'unverified',
        },
        {
          taskId: `${prefix}_2_core`,
          productId,
          title: 'Implement Core Module & Input Validator',
          description: `Implement deterministic core logic for ${spec.productType}`,
          dependencies: [`${prefix}_1_scaffold`],
          acceptanceCriteria: ['node --check passes', 'validator rejects invalid input'],
          requiredCapabilities: ['nodejs', 'architecture'],
          estimatedComplexity: 3,
          status: 'pending',
          assignedAgent: null,
          result: null,
          verificationStatus: 'unverified',
        },
        {
          taskId: `${prefix}_3_tests`,
          productId,
          title: 'Implement Automated Local Test Suite',
          description: 'Create deterministic unit tests verifying functional & edge cases',
          dependencies: [`${prefix}_2_core`],
          acceptanceCriteria: ['node tests/index.test.js exits 0'],
          requiredCapabilities: ['nodejs', 'testing'],
          estimatedComplexity: 2,
          status: 'pending',
          assignedAgent: null,
          result: null,
          verificationStatus: 'unverified',
        },
        {
          taskId: `${prefix}_4_docs`,
          productId,
          title: 'Generate Product & Architecture Documentation',
          description: 'Produce README.md, ARCHITECTURE.md, CHANGELOG.md, and SPECIFICATION.json',
          dependencies: [`${prefix}_2_core`],
          acceptanceCriteria: ['All required doc artifacts present and hashed'],
          requiredCapabilities: ['documentation'],
          estimatedComplexity: 1,
          status: 'pending',
          assignedAgent: null,
          result: null,
          verificationStatus: 'unverified',
        },
      ];
    }

    validateTaskDag(rawTasks);
    for (const t of rawTasks) {
      validateEngineeringTask(t);
      this.store.upsertTask(t);
    }

    this.store.appendHistory({
      productId,
      kind: 'tasks_decomposed',
      details: { count: rawTasks.length },
    });

    return rawTasks;
  }
}

module.exports = { TaskDecomposer, validateTaskDag };
