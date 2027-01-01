'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');

class DefectAnalyzer {
  constructor({ config, store, agentCoordinator = null, artifactManager = null, workspaceGuard = null }) {
    this.config = config;
    this.store = store;
    this.agentCoordinator = agentCoordinator;
    this.artifactManager = artifactManager;
    this.workspaceGuard = workspaceGuard;
    this._repairCounts = new Map();
  }

  analyze(productId, testRunResult = null, options = {}) {
    const product = this.store.getProduct(productId);
    if (!product) throw err('not_found', `product not found: ${productId}`);

    const rawErrors = [];
    if (Array.isArray(options.errors)) {
      for (const e of options.errors) rawErrors.push(String(e));
    }
    if (testRunResult) {
      for (const s of testRunResult.syntaxResults || []) {
        if (!s.ok) rawErrors.push(`syntax_error:${s.relPath}:${s.error}`);
      }
      for (const t of testRunResult.testResults || []) {
        if (!t.ok) rawErrors.push(`test_failure:${t.relPath}:${t.error}`);
      }
      for (const sec of testRunResult.securityFindings || []) {
        rawErrors.push(`security_violation:${sec}`);
      }
      for (const dep of testRunResult.dependencyViolations || []) {
        rawErrors.push(`dependency_violation:${dep}`);
      }
      if (testRunResult.integrity && !testRunResult.integrity.ok) {
        for (const f of testRunResult.integrity.failures) {
          rawErrors.push(`artifact_integrity:${f}`);
        }
      }
    }

    // Group repeating errors by root category
    const groups = new Map();
    for (const msg of rawErrors) {
      const category = msg.split(':')[0] || 'unknown_error';
      if (!groups.has(category)) {
        groups.set(category, { category, count: 0, samples: [], probableCause: '' });
      }
      const g = groups.get(category);
      g.count += 1;
      if (g.samples.length < 3) g.samples.push(msg.slice(0, 240));
      g.probableCause = category === 'syntax_error' ? 'invalid_javascript_syntax'
        : category === 'test_failure' ? 'functional_or_assertion_mismatch'
        : category === 'security_violation' ? 'forbidden_api_or_pattern_used'
        : category === 'artifact_integrity' ? 'artifact_modified_or_missing'
        : 'build_or_dependency_defect';
    }

    const defects = Array.from(groups.values());
    if (defects.length === 0) {
      return { productId, defectCount: 0, defects: [], repairAttempted: false, blocked: false };
    }

    const attempts = this._repairCounts.get(productId) || 0;
    if (attempts >= this.config.maxRepairAttempts) {
      product.status = 'blocked';
      product.updatedAt = new Date().toISOString();
      this.store.upsertProduct(product);
      this.store.appendHistory({
        productId,
        kind: 'repair_attempts_exhausted',
        details: { attempts, maxRepairAttempts: this.config.maxRepairAttempts, defectCount: defects.length },
      });
      return {
        productId,
        defectCount: defects.length,
        defects,
        repairAttempted: false,
        repairAttemptsUsed: attempts,
        blocked: true,
        status: 'blocked',
      };
    }

    const nextAttempt = attempts + 1;
    this._repairCounts.set(productId, nextAttempt);

    const fixTaskId = `${productId}_fix_${nextAttempt}_${crypto.createHash('sha256').update(defects.map(d => d.category).join(',')).digest('hex').slice(0, 6)}`;
    const fixTask = {
      taskId: fixTaskId,
      productId,
      title: `Fix defects (attempt ${nextAttempt}): ${defects.map(d => d.category).join(', ')}`,
      description: defects.map(d => `${d.category}: ${d.probableCause}`).join('; '),
      dependencies: [],
      acceptanceCriteria: ['All failing syntax and test checks pass without altering acceptance criteria'],
      requiredCapabilities: ['nodejs', 'debugging'],
      estimatedComplexity: 2,
      status: 'pending',
      assignedAgent: null,
      result: null,
      verificationStatus: 'unverified',
    };
    this.store.upsertTask(fixTask);
    this.store.appendHistory({
      productId,
      kind: 'defect_fix_task_created',
      details: { fixTaskId, attempt: nextAttempt, defects: defects.map(d => d.category) },
    });

    return {
      productId,
      defectCount: defects.length,
      defects,
      fixTask,
      repairAttempted: true,
      repairAttemptsUsed: nextAttempt,
      blocked: false,
    };
  }
}

module.exports = { DefectAnalyzer };
