'use strict';

const { sanitizeExternalText } = require('../knowledge-base/securityGuard');

const CRITICAL_PATTERNS = [
  /remote code execution|\brce\b/i,
  /arbitrary command execution|eval\(|child_process\.exec/i,
  /known critical cve|critical vulnerability/i,
  /credential exfiltration|steals tokens/i,
  /ssrf vulnerability|path traversal vulnerability/i,
];

const HIGH_RISK_PATTERNS = [
  /unsafe deserialization/i,
  /unrestricted network|arbitrary file write/i,
  /supply-chain risk|typosquatting/i,
  /unmaintained security/i,
];

function analyzeSecurity(profile, nowMs = Date.now()) {
  const rec = profile.record || {};
  const nowIso = new Date(nowMs).toISOString();
  const text = sanitizeExternalText([
    rec.description !== 'unknown' ? rec.description : '',
    ...(rec.knownLimitations || []),
    ...(rec.capabilities || []),
  ].join(' '), 2000);

  const findings = [];
  let criticalCount = 0;
  let highCount = 0;

  for (const pat of CRITICAL_PATTERNS) {
    if (pat.test(text)) {
      criticalCount += 1;
      findings.push({ severity: 'critical', signal: pat.source, verificationStatus: 'source_reported' });
    }
  }
  for (const pat of HIGH_RISK_PATTERNS) {
    if (pat.test(text)) {
      highCount += 1;
      findings.push({ severity: 'high', signal: pat.source, verificationStatus: 'source_reported' });
    }
  }

  let assessmentStatus = 'assessed_from_metadata';
  let severity = 'low';
  let securityScore = 75;

  if (criticalCount > 0) {
    severity = 'critical';
    securityScore = 10;
  } else if (highCount > 0) {
    severity = 'high';
    securityScore = 30;
  } else if (!text || rec.description === 'unknown') {
    assessmentStatus = 'not_assessed';
    severity = 'medium';
    securityScore = 40;
  }

  return {
    securityScore,
    assessmentStatus,
    severity,
    criticalCount,
    highCount,
    findings,
    codeExecuted: false,
    autoAdoptionBlocked: criticalCount > 0 || highCount > 0,
    noVulnerabilityClaim: false, // Never claim zero vulnerabilities solely from static/metadata scan
    evidence: findings.map(f => ({
      claim: `Security signal detected (${f.severity}): ${f.signal}`,
      evidenceType: 'source_reported',
      sourceRef: rec.id,
      sourceUrl: rec.url,
      observedAt: nowIso,
      confidence: 0.85,
      verificationStatus: 'source_reported',
    })),
  };
}

module.exports = { analyzeSecurity };
