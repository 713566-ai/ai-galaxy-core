'use strict';

const crypto = require('crypto');
const { err } = require('../../../../kernel/errors');
const { COMPLIANCE_STATUSES } = require('../contracts/platformSchema');

class ComplianceEngine {
  constructor({ config, store }) {
    this.config = config;
    this.store = store;
  }

  screenEntity(input = {}) {
    if (!input.subjectId || !input.entityKind || !input.countryCode) {
      throw err('validation.invalid', 'subjectId, entityKind (individual|business), and countryCode are required');
    }
    if (input.rawDocumentBytes || input.passportImage || input.ssn) {
      throw err('security.pii_minimization', 'storing raw identity documents or SSN is forbidden; delegate verification to licensed KYC/KYB partner');
    }

    const country = String(input.countryCode).toUpperCase();
    const isRestrictedJurisdiction = this.config.restrictedJurisdictions.includes(country);
    const sanctionsHit = Boolean(input.sanctionsMatch === true);
    const highRiskSource = input.sourceOfFunds === 'unknown' || input.sourceOfFunds === 'unverified';

    let status = 'verified';
    const reasons = [];
    let riskScore = 15;

    if (isRestrictedJurisdiction || sanctionsHit) {
      status = 'rejected';
      riskScore = 100;
      if (isRestrictedJurisdiction) reasons.push(`restricted_jurisdiction:${country}`);
      if (sanctionsHit) reasons.push('sanctions_match');
    } else if (highRiskSource || (input.entityKind === 'business' && input.beneficialOwnersVerified === false)) {
      status = 'restricted';
      riskScore = 70;
      if (highRiskSource) reasons.push('source_of_funds_unverified');
      if (input.entityKind === 'business' && input.beneficialOwnersVerified === false) reasons.push('beneficial_ownership_pending');
    }

    const caseId = `comp_${crypto.createHash('sha256').update(`${input.subjectId}:${country}`).digest('hex').slice(0, 10)}`;
    const record = {
      caseId,
      subjectId: String(input.subjectId),
      entityKind: input.entityKind === 'business' ? 'kyb' : 'kyc',
      countryCode: country,
      partnerRef: input.partnerRef || 'licensed_compliance_partner_contract',
      amlScreened: true,
      sanctionsScreened: true,
      riskScore,
      status,
      reasons,
      createdAt: new Date().toISOString(),
    };

    this.store.upsertComplianceCase(record);
    this.store.appendAudit({ kind: 'compliance_screened', caseId, subjectId: record.subjectId, status, riskScore });
    return record;
  }

  assertSubjectVerified(subjectId) {
    const cases = this.store.listComplianceCases().filter(c => c.subjectId === subjectId);
    const latest = cases[cases.length - 1];
    if (!latest || latest.status !== 'verified') {
      throw err('compliance.blocked', `subject ${subjectId} is not compliance-verified (status=${latest ? latest.status : 'none'})`);
    }
    return latest;
  }

  monitorTransaction(tx = {}) {
    const flagged = Boolean(tx.amountMinor >= 1000000 || (tx.countryCode && this.config.restrictedJurisdictions.includes(String(tx.countryCode).toUpperCase())));
    return {
      monitored: true,
      flagged,
      reason: flagged ? 'threshold_or_jurisdiction_review' : 'clear',
    };
  }
}

module.exports = { ComplianceEngine, COMPLIANCE_STATUSES };
