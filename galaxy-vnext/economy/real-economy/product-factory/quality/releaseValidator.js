'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { TestRunner } = require('./testRunner');
const { QualityScorer } = require('./qualityScorer');

class ReleaseValidator {
  constructor({ config, store, artifactManager, workspaceGuard, executionGuard }) {
    this.config = config;
    this.store = store;
    this.artifactManager = artifactManager;
    this.testRunner = new TestRunner({ config, store, artifactManager, workspaceGuard, executionGuard });
    this.scorer = new QualityScorer();
  }

  runQualityChecks(productId, options = {}) {
    const product = this.store.getProduct(productId);
    const spec = this.store.getSpecification(productId);
    if (!product || !spec) {
      throw err('conflict.invalid_state', `product and specification required for quality checks: ${productId}`);
    }

    const artifacts = this.artifactManager.getProductArtifacts(productId);
    const testRun = this.testRunner.runForProduct(productId);
    const scores = this.scorer.score({ spec, artifacts, testRun });
    const nowIso = options.nowIso || new Date().toISOString();
    const reportId = `qrep_${productId}_${crypto.createHash('sha256').update(`${productId}:${nowIso}:${this.store.listQualityReports(productId).length}`).digest('hex').slice(0, 8)}`;

    const passed = Boolean(
      testRun.allPassed &&
      scores.overallScore >= 75 &&
      scores.documentationCompleteness >= 75 &&
      scores.securityReview >= 80
    );

    const report = {
      reportId,
      productId,
      passed,
      scores,
      testRun: {
        syntaxCount: testRun.syntaxResults.length,
        syntaxPassed: testRun.syntaxResults.every(r => r.ok),
        testCount: testRun.testResults.length,
        testsPassed: testRun.testResults.every(r => r.ok),
        securityFindings: testRun.securityFindings,
        dependencyViolations: testRun.dependencyViolations,
        integrityOk: testRun.integrity.ok,
        integrityFailures: testRun.integrity.failures,
      },
      rawTestRun: testRun,
      createdAt: nowIso,
    };

    this.store.upsertQualityReport(report);
    product.status = passed ? 'quality_review' : 'testing';
    product.updatedAt = nowIso;
    this.store.upsertProduct(product);

    this.store.appendHistory({
      productId,
      kind: 'quality_checks_completed',
      details: { reportId, passed, overallScore: scores.overallScore },
    });

    return report;
  }

  validateRelease(productId, options = {}) {
    const product = this.store.getProduct(productId);
    if (!product) throw err('not_found', `product not found: ${productId}`);
    const reports = this.store.listQualityReports(productId);
    const latestReport = reports.length > 0 ? reports[reports.length - 1] : null;
    const integrity = this.artifactManager.verifyProductArtifacts(productId);

    const blockers = [];
    if (!latestReport) blockers.push('missing_quality_report');
    else if (!latestReport.passed) blockers.push('quality_checks_did_not_pass');
    if (!integrity.ok) blockers.push(...integrity.failures);

    const ready = blockers.length === 0;
    const nowIso = options.nowIso || new Date().toISOString();

    if (ready) {
      product.status = 'ready_for_release';
      product.updatedAt = nowIso;
      this.store.upsertProduct(product);

      // Persist quality_report and production_report artifacts inside product workspace
      this.artifactManager.writeArtifact(
        productId,
        'QUALITY_REPORT.json',
        'quality_report',
        JSON.stringify(latestReport, null, 2),
        { version: product.version, nowIso }
      );
      this.artifactManager.writeArtifact(
        productId,
        'PRODUCTION_REPORT.json',
        'production_report',
        JSON.stringify({
          productId: product.productId,
          status: product.status,
          version: product.version,
          verifiedAt: nowIso,
          overallScore: latestReport.scores.overallScore,
          autoPublished: false,
        }, null, 2),
        { version: product.version, nowIso }
      );
      this.store.appendHistory({
        productId,
        kind: 'product_ready_for_release',
        details: { reportId: latestReport.reportId, score: latestReport.scores.overallScore },
      });
    }

    return {
      productId,
      ready,
      status: product.status,
      blockers,
      reportId: latestReport ? latestReport.reportId : null,
      autoPublished: false,
    };
  }
}

module.exports = { ReleaseValidator };
