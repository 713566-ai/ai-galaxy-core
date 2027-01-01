'use strict';

const { LicenseRegistry } = require('../knowledge-base/licenseRegistry');

function analyzeLicense(profile, licenseRegistry = new LicenseRegistry()) {
  const rec = profile.record || {};
  const enr = profile.enrichment || {};
  const assessment = enr.licenseAssessment || licenseRegistry.normalizeLicense(rec.license);
  const adoptionCheck = licenseRegistry.canAutoAdopt(assessment);

  let licenseScore = 25;
  let severity = 'high';
  if (assessment.normalizedSpdx === 'Unknown') {
    licenseScore = 20;
    severity = 'high';
  } else if (assessment.category === 'permissive' || assessment.category === 'public_domain') {
    licenseScore = 95;
    severity = 'low';
  } else if (assessment.category === 'copyleft_weak') {
    licenseScore = 70;
    severity = 'medium';
  } else if (assessment.category === 'copyleft_strong') {
    licenseScore = 45;
    severity = 'medium';
  } else if (assessment.category === 'copyleft_network' || assessment.category === 'proprietary') {
    licenseScore = 25;
    severity = 'high';
  }

  return {
    licenseScore,
    severity,
    rawLicense: assessment.rawLicense,
    normalizedSpdx: assessment.normalizedSpdx,
    category: assessment.category,
    known: assessment.known,
    autoAdoptionBlocked: assessment.autoAdoptionBlocked,
    requiresManualReview: assessment.requiresManualReview || !adoptionCheck.allowed,
    legalDisclaimer: assessment.legalDisclaimer,
  };
}

module.exports = { analyzeLicense };
