'use strict';

class TestPlanner {
  planForProduct(artifacts = []) {
    const jsFiles = artifacts
      .filter(a => a && a.path && a.path.endsWith('.js'))
      .map(a => a.path);
    const testFiles = artifacts
      .filter(a => a && a.type === 'test' && a.path.endsWith('.js'))
      .map(a => a.path);
    return {
      syntaxChecks: jsFiles,
      testFiles,
    };
  }
}

module.exports = { TestPlanner };
