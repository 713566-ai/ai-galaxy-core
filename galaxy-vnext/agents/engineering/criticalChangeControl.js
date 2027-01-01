'use strict';

// Stage 4.4: fail-closed critical-change control. Classification rules are
// local and deterministic. Governance approval rules/authority are not
// established by this module or by any evidence it writes.
const GOVERNANCE_NOT_ESTABLISHED = 'GOVERNANCE_AUTHORITY_NOT_ESTABLISHED';

const CLASSIFICATION_RULES = Object.freeze([
  Object.freeze({
    ruleId: 'critical-canonical-architecture',
    category: 'canonical_architecture',
    description: 'Canonical architecture documents and the canonical architecture model.',
    pathPatterns: Object.freeze([
      /^docs\/DEPENDENCY_GRAPH\.md$/,
      /^docs\/SUBSYSTEM_CATALOG\.md$/,
      /^docs\/SUBSYSTEM_SPECIFICATIONS\.md$/,
      /^docs\/ARCHITECTURE_OVERVIEW\.md$/,
      /^docs\/ARCHITECTURE_COVERAGE_AUDIT\.md$/,
      /^agents\/engineering\/architectureModel\.js$/,
    ]),
    keywordPatterns: Object.freeze([
      /\bcanonical architecture\b/i,
      /\bdependency graph\b/i,
      /\bsubsystem catalog\b/i,
    ]),
  }),
  Object.freeze({
    ruleId: 'critical-governance-authority',
    category: 'governance_authority',
    description: 'Global plan, change policy, governance authority/proposals, roadmap, feature registry and acceptance matrix.',
    pathPatterns: Object.freeze([
      /^docs\/GLOBAL_MASTER_PLAN\.md$/,
      /^docs\/MASTER_PLAN_CHANGE_POLICY\.md$/,
      /^docs\/MASTER_DEVELOPMENT_DIRECTIVE\.md$/,
      /^docs\/DEVELOPMENT_ROADMAP\.md$/,
      /^docs\/FEATURE_REGISTRY\.md$/,
      /^docs\/MILESTONE_AND_ACCEPTANCE_MATRIX\.md$/,
      /^docs\/[^/]*GOVERNANCE[^/]*\.md$/i,
      /^evidence\/[^/]*governance[^/]*$/i,
    ]),
    keywordPatterns: Object.freeze([
      /\bgovernance authority\b/i,
      /\bchange policy\b/i,
      /\bglobal master plan\b/i,
      /\bgovernance council\b/i,
    ]),
  }),
  Object.freeze({
    ruleId: 'critical-production-contract',
    category: 'production_contracts',
    description: 'Production provider, verification, integration, runtime factory and API contracts.',
    pathPatterns: Object.freeze([
      /^agents\/engineering\/providerAdapterContract\.js$/,
      /^agents\/engineering\/approvedVerificationRunner\.js$/,
      /^agents\/engineering\/integrationManager\.js$/,
      /^agents\/engineering\/engineeringRuntimeFactory\.js$/,
      /^api\/engineeringServer\.js$/,
      /^agents\/engineering\/providerRouter\.js$/,
    ]),
    keywordPatterns: Object.freeze([
      /\bproduction contract\b/i,
      /\bapproved suites?\b/i,
      /\bAPPROVED_SUITES\b/,
    ]),
  }),
  Object.freeze({
    ruleId: 'critical-dev009-dev010',
    category: 'dev009_dev010',
    description: 'DEV-009 native source-writing executor and DEV-010 controlled autonomous development gates.',
    pathPatterns: Object.freeze([
      /(^|\/)dev[-_]?009([^/]*)$/i,
      /(^|\/)dev[-_]?010([^/]*)$/i,
    ]),
    keywordPatterns: Object.freeze([
      /\bDEV[-_ ]?009\b/i,
      /\bDEV[-_ ]?010\b/i,
      /\bsource-writing executor\b/i,
      /\bcontrolled autonomous development\b/i,
    ]),
  }),
]);

function rulePathMatches(pathValue, rule) {
  return typeof pathValue === 'string' && rule.pathPatterns.some((pattern) => pattern.test(pathValue));
}

function ruleKeywordMatches(textValue, rule) {
  return typeof textValue === 'string' && rule.keywordPatterns.some((pattern) => pattern.test(textValue));
}

function serializeRules() {
  return CLASSIFICATION_RULES.map((rule) => ({
    ruleId: rule.ruleId,
    category: rule.category,
    description: rule.description,
    pathPatterns: rule.pathPatterns.map((pattern) => pattern.source),
    keywordPatterns: rule.keywordPatterns.map((pattern) => pattern.source),
  }));
}

function createCriticalChangeControl(options = {}) {
  const governanceAuthority = options.governanceAuthority || null;
  const governanceAuthorityEstablished = Boolean(
    governanceAuthority && governanceAuthority.established === true &&
    typeof governanceAuthority.authorizeCriticalChange === 'function',
  );
  const authorizationRecords = [];

  function evaluate(input = {}) {
    const taskId = typeof input.taskId === 'string' ? input.taskId : null;
    const paths = [];
    if (Array.isArray(input.allowedFileScope)) paths.push(...input.allowedFileScope);
    if (Array.isArray(input.changedFiles)) {
      for (const change of input.changedFiles) {
        if (typeof change === 'string') paths.push(change);
        else if (change && typeof change.path === 'string') paths.push(change.path);
      }
    }
    if (Array.isArray(input.paths)) paths.push(...input.paths);
    const textValues = [input.taskId, input.title, input.description, input.objective]
      .concat(Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : [])
      .filter((value) => typeof value === 'string');
    const matchedRules = [];
    for (const rule of CLASSIFICATION_RULES) {
      const matchedPaths = Array.from(new Set(paths.filter((value) => rulePathMatches(value, rule))));
      const matchedKeywords = textValues.some((value) => ruleKeywordMatches(value, rule));
      if (matchedPaths.length || matchedKeywords) {
        matchedRules.push({
          ruleId: rule.ruleId,
          category: rule.category,
          matchedPaths,
          matchedKeywords,
        });
      }
    }
    const classification = matchedRules.length ? 'critical' : 'ordinary';
    const categories = Array.from(new Set(matchedRules.map((entry) => entry.category))).sort();
    if (classification === 'ordinary') {
      return {
        taskId,
        classification,
        action: 'AUTO_CONTINUE',
        reason: 'classified_ordinary_change',
        categories,
        matchedRules,
        governanceRequired: false,
        governanceAuthorityStatus: governanceAuthorityEstablished
          ? 'GOVERNANCE_AUTHORITY_INJECTED_NOT_EXERCISED_FOR_ORDINARY'
          : GOVERNANCE_NOT_ESTABLISHED,
        stop: false,
        executionDispatched: false,
      };
    }
    let authorized = false;
    let reason = GOVERNANCE_NOT_ESTABLISHED;
    if (governanceAuthorityEstablished) {
      const authorization = governanceAuthority.authorizeCriticalChange({
        taskId, classification, categories, matchedRules, input,
      });
      authorizationRecords.push(authorization || null);
      authorized = Boolean(authorization && authorization.approved === true &&
        typeof authorization.approvalId === 'string' && authorization.approvalId.trim());
      reason = authorized ? 'governance_approval_recorded' : 'GOVERNANCE_APPROVAL_REQUIRED';
    }
    return {
      taskId,
      classification,
      action: authorized ? 'CONTINUE_WITH_GOVERNANCE_APPROVAL' : 'STOP',
      reason,
      categories,
      matchedRules,
      governanceRequired: true,
      governanceAuthorityStatus: governanceAuthorityEstablished
        ? (authorized ? 'INJECTED_AUTHORITY_APPROVED' : 'GOVERNANCE_APPROVAL_REQUIRED')
        : GOVERNANCE_NOT_ESTABLISHED,
      stop: !authorized,
      executionDispatched: false,
    };
  }

  return Object.freeze({
    rules: serializeRules(),
    governanceAuthorityEstablished: () => governanceAuthorityEstablished,
    governanceAuthorityStatus: () => governanceAuthorityEstablished
      ? 'INJECTED_AUTHORITY_PRESENT'
      : GOVERNANCE_NOT_ESTABLISHED,
    evaluate,
    evaluateTask(task) {
      return evaluate(task || {});
    },
    evaluateChanges(input) {
      return evaluate(input || {});
    },
    authorizationRecords() {
      return authorizationRecords.map((entry) => entry && JSON.parse(JSON.stringify(entry)));
    },
  });
}

module.exports = {
  createCriticalChangeControl,
  CLASSIFICATION_RULES,
  GOVERNANCE_NOT_ESTABLISHED,
};
