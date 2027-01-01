'use strict';

const { err } = require('../../kernel/errors');

function checkCanaryConstraints(adoption, allAdoptions, config, dryRunReport) {
  const active = allAdoptions.filter(a =>
    a.adoptionId !== adoption.adoptionId &&
    (a.status === 'staging' || a.status === 'applying' || a.status === 'verification' || a.status === 'canary')
  );
  if (active.length > 0) {
    throw err('validation.conflict', `canary limit: another adoption is already active (${active[0].adoptionId})`);
  }

  const maxFiles = config.maxCanaryFiles || 3;
  if ((adoption.filesManifest || []).length > maxFiles) {
    throw err('limit.exceeded', `canary file limit exceeded: ${(adoption.filesManifest || []).length} > ${maxFiles}`);
  }

  const maxBytes = config.maxAdoptionChangeBytes || (64 * 1024);
  if (dryRunReport && dryRunReport.totalBytes > maxBytes) {
    throw err('limit.exceeded', `canary byte limit exceeded: ${dryRunReport.totalBytes} > ${maxBytes}`);
  }

  return {
    canaryAllowed: true,
    filesCount: (adoption.filesManifest || []).length,
    maxCanaryFiles: maxFiles,
    totalBytes: dryRunReport ? dryRunReport.totalBytes : 0,
    maxBytes,
  };
}

function evaluateCanaryStage(adoption, verificationReport, options = {}) {
  const criteria = [];
  let passed = true;

  if (!verificationReport || verificationReport.status !== 'passed') {
    passed = false;
    criteria.push({ criterion: 'verification_passed', met: false, detail: verificationReport ? verificationReport.status : 'missing' });
  } else {
    criteria.push({ criterion: 'verification_passed', met: true });
  }

  if (typeof options.canaryCheck === 'function') {
    const res = options.canaryCheck(adoption);
    if (!res || res.passed !== true) {
      passed = false;
      criteria.push({ criterion: 'canary_probe', met: false, detail: (res && res.reason) || 'canary_probe_failed' });
    } else {
      criteria.push({ criterion: 'canary_probe', met: true });
    }
  }

  return {
    passed,
    haltedOnFailure: !passed,
    criteria,
    checkedAt: new Date(Number.isFinite(options.nowMs) ? options.nowMs : Date.now()).toISOString(),
  };
}

module.exports = {
  checkCanaryConstraints,
  evaluateCanaryStage,
};
