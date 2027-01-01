'use strict';

const { TestPlanner } = require('./testPlanner');

class TestRunner {
  constructor({ config, store, artifactManager, workspaceGuard, executionGuard }) {
    this.config = config;
    this.store = store;
    this.artifactManager = artifactManager;
    this.workspaceGuard = workspaceGuard;
    this.executionGuard = executionGuard;
    this.planner = new TestPlanner();
  }

  runForProduct(productId) {
    const artifacts = this.artifactManager.getProductArtifacts(productId);
    const plan = this.planner.planForProduct(artifacts);

    const syntaxResults = [];
    const securityFindings = [];
    const testResults = [];

    for (const relPath of plan.syntaxChecks) {
      syntaxResults.push(this.executionGuard.runNodeCheck(productId, relPath));
      const file = this.workspaceGuard.readSafeFile(productId, relPath);
      if (file) {
        const scan = this.executionGuard.scanSourceSafety(file.content, relPath);
        if (!scan.ok) securityFindings.push(...scan.findings);
      }
    }

    for (const testPath of plan.testFiles) {
      testResults.push(this.executionGuard.runNodeTest(productId, testPath));
    }

    const integrity = this.artifactManager.verifyProductArtifacts(productId);

    // Verify package.json has zero auto-installed external dependencies
    let dependencyViolations = [];
    const pkgFile = this.workspaceGuard.readSafeFile(productId, 'package.json');
    if (pkgFile) {
      try {
        const pkg = JSON.parse(pkgFile.content);
        const deps = pkg && pkg.dependencies ? Object.keys(pkg.dependencies) : [];
        if (deps.length > 0 && this.config.allowDependencyInstall === false) {
          dependencyViolations.push(`external_dependencies_disallowed:${deps.join(',')}`);
        }
      } catch (_) {
        dependencyViolations.push('invalid_package_json');
      }
    }

    const syntaxOk = syntaxResults.length > 0 && syntaxResults.every(r => r.ok);
    const testsOk = testResults.length > 0 && testResults.every(r => r.ok);
    const securityOk = securityFindings.length === 0;
    const depsOk = dependencyViolations.length === 0;

    return {
      productId,
      syntaxResults,
      testResults,
      securityFindings,
      dependencyViolations,
      integrity,
      allPassed: Boolean(syntaxOk && testsOk && securityOk && depsOk && integrity.ok),
    };
  }
}

module.exports = { TestRunner };
