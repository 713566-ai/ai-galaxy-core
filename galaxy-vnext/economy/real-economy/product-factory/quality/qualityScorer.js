'use strict';

class QualityScorer {
  score({ spec, artifacts = [], testRun = null }) {
    const types = new Set(artifacts.map(a => a.type));

    // Never grant 100% without actual test and artifact evidence
    const syntaxPassed = Boolean(testRun && testRun.syntaxResults.length > 0 && testRun.syntaxResults.every(r => r.ok));
    const testsPassed = Boolean(testRun && testRun.testResults.length > 0 && testRun.testResults.every(r => r.ok));
    const integrityOk = Boolean(testRun && testRun.integrity && testRun.integrity.ok);
    const securityOk = Boolean(testRun && testRun.securityFindings.length === 0 && testRun.dependencyViolations.length === 0);

    const functionalCompleteness = (types.has('source_code') && syntaxPassed) ? 90 : (types.has('source_code') ? 45 : 0);
    const testCoverageEvidence = testsPassed ? 95 : (types.has('test') ? 40 : 0);
    const reliability = (syntaxPassed && testsPassed && integrityOk) ? 95 : 30;
    const securityReview = securityOk ? 95 : 20;

    let docCount = 0;
    for (const dt of ['readme', 'architecture_doc', 'changelog', 'specification']) {
      if (types.has(dt)) docCount += 1;
    }
    const documentationCompleteness = Math.round((docCount / 4) * 100);
    const architectureCompliance = (spec && spec.architecture && types.has('config') && types.has('source_code')) ? 95 : 40;

    const overallScore = Math.round(
      functionalCompleteness * 0.20 +
      testCoverageEvidence * 0.22 +
      reliability * 0.20 +
      securityReview * 0.16 +
      documentationCompleteness * 0.12 +
      architectureCompliance * 0.10
    );

    return {
      functionalCompleteness,
      testCoverageEvidence,
      reliability,
      securityReview,
      documentationCompleteness,
      architectureCompliance,
      overallScore,
    };
  }
}

module.exports = { QualityScorer };
