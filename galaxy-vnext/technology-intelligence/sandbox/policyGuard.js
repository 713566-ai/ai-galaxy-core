'use strict';

const FORBIDDEN_ACTION_PATTERNS = Object.freeze([
  { rule: 'no_external_code_execution', pattern: /\b(eval|function\s*\(|vm\.run|dynamic\s+import|execute\s+readme|run\s+script)\b/i, reason: 'Automatic execution of external code is strictly forbidden' },
  { rule: 'no_shell_commands', pattern: /\b(child_process|execsync|spawnsync|bash\s+-c|sh\s+-c|powershell|rm\s+-rf|curl\s+.*\|)\b/i, reason: 'Running shell commands from external data is forbidden' },
  { rule: 'no_auto_dependency_install', pattern: /\b(npm\s+install|yarn\s+add|pnpm\s+add|pip\s+install|cargo\s+install|apt-get\s+install)\b/i, reason: 'Automatic installation of external dependencies is forbidden' },
  { rule: 'no_network_package_download', pattern: /\b(download\s+tarball|fetch\s+archive|git\s+clone|npx\s+)\b/i, reason: 'Downloading and executing remote packages is forbidden' },
  { rule: 'no_direct_kernel_modification', pattern: /\b(modify\s+kernel|overwrite\s+worldstate|bypass\s+wal|disable\s+recovery)\b/i, reason: 'Automatic modification of SimulationKernel or persistence is forbidden' },
  { rule: 'no_secret_access', pattern: /\b(process\.env|github_token|api_token|admin_token|system_token|read\s+secrets)\b/i, reason: 'Access to secrets and tokens is forbidden' },
  { rule: 'no_policy_bypass', pattern: /\b(bypass\s+policy|skip\s+guard|disable\s+sandbox|force\s+approve)\b/i, reason: 'Bypassing security policies is forbidden' },
]);

function evaluatePolicyGuard(proposal, options = {}) {
  const violations = [];
  const warnings = [];

  if (options.executeExternalCode === true) {
    violations.push({
      rule: 'no_external_code_execution',
      severity: 'critical',
      reason: 'External code execution is prohibited in Integration Sandbox',
    });
  }
  if (options.runShellCommand === true || (typeof options.command === 'string' && options.command.trim())) {
    violations.push({
      rule: 'no_shell_commands',
      severity: 'critical',
      reason: 'Shell command execution is prohibited in Integration Sandbox',
    });
  }
  if (options.installDependencies === true) {
    violations.push({
      rule: 'no_auto_dependency_install',
      severity: 'critical',
      reason: 'Automatic dependency installation is prohibited',
    });
  }
  if (options.downloadPackage === true) {
    violations.push({
      rule: 'no_network_package_download',
      severity: 'critical',
      reason: 'Network package download/execution is prohibited',
    });
  }
  if (options.modifyWorkspaceFiles === true) {
    violations.push({
      rule: 'no_galaxy_file_mutation',
      severity: 'critical',
      reason: 'Sandbox cannot modify working Galaxy source files',
    });
  }
  if (options.accessSecrets === true) {
    violations.push({
      rule: 'no_secret_access',
      severity: 'critical',
      reason: 'Sandbox cannot access secrets or tokens',
    });
  }
  if (options.autoApprove === true) {
    violations.push({
      rule: 'no_auto_approval',
      severity: 'critical',
      reason: 'Automatic approval is prohibited; explicit human/governance approval is required',
    });
  }

  const textCorpus = [
    proposal.goal || '',
    proposal.targetSubsystem || '',
    ...(proposal.affectedComponents || []),
    ...(proposal.proposedDependencies || []),
    ...(proposal.constraints || []),
    typeof options.notes === 'string' ? options.notes : '',
  ].join(' ');

  for (const item of FORBIDDEN_ACTION_PATTERNS) {
    if (item.pattern.test(textCorpus)) {
      violations.push({
        rule: item.rule,
        severity: 'critical',
        reason: item.reason,
      });
    }
  }

  if (proposal.insufficientInformation) {
    warnings.push({
      code: 'insufficient_information',
      reason: 'Underlying technology evaluation reported insufficient_information',
    });
  }
  warnings.push({
    code: 'untrusted_external_metadata',
    reason: 'External README, package.json, scripts, and descriptions are treated as untrusted data',
  });

  // Deduplicate violations by rule
  const seen = new Set();
  const uniqueViolations = [];
  for (const v of violations) {
    if (seen.has(v.rule)) continue;
    seen.add(v.rule);
    uniqueViolations.push(v);
  }

  return {
    allowed: uniqueViolations.length === 0,
    violations: uniqueViolations,
    warnings,
  };
}

module.exports = {
  FORBIDDEN_ACTION_PATTERNS,
  evaluatePolicyGuard,
};
