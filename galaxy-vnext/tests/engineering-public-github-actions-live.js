'use strict';

const { createPublicGitHubActionsVerifier } =
  require('../agents/engineering/controlPlaneReconciler');

async function main() {
  if (process.env.GALAXY_LIVE_CI_VERIFIER !== '1') {
    console.log('SKIP: opt-in live public CI verification is disabled.');
    return;
  }
  const repositoryFullName = process.env.GITHUB_REPOSITORY;
  const workflowPath = process.env.GALAXY_CI_WORKFLOW_PATH ||
    '.github/workflows/galaxy-vnext-ci.yml';
  const branch = process.env.GITHUB_REF_NAME;
  const currentRunId = Number(process.env.GITHUB_RUN_ID);
  if (!repositoryFullName || !branch || !Number.isInteger(currentRunId) ||
      currentRunId <= 0) {
    console.log('SKIP: GitHub Actions repository/branch/run context is unavailable.');
    return;
  }
  const endpoint = `https://api.github.com/repos/${repositoryFullName}/actions/workflows/galaxy-vnext-ci.yml/runs?branch=${encodeURIComponent(branch)}&status=success&per_page=10`;
  let response;
  let payload;
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'AI-Galaxy-Live-CI-Evidence-Test',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      console.log(`SKIP: public GitHub Actions run listing unavailable (HTTP ${response.status}).`);
      return;
    }
    payload = await response.json();
  } catch (_) {
    console.log('SKIP: public GitHub Actions API unavailable or timed out.');
    return;
  }
  const priorRun = (payload.workflow_runs || []).find((run) =>
    run.id !== currentRunId &&
    run.status === 'completed' &&
    run.conclusion === 'success' &&
    run.path === workflowPath &&
    run.repository && run.repository.full_name === repositoryFullName &&
    typeof run.head_sha === 'string' &&
    typeof run.html_url === 'string');
  if (!priorRun) {
    console.log('SKIP: no previous successful run is available for exact verification.');
    return;
  }
  const verifier = createPublicGitHubActionsVerifier({
    repositoryFullName,
    workflowPath,
    fetchImpl: (url, options) => fetch(url, {
      ...options,
      signal: AbortSignal.timeout(10000),
    }),
  });
  const result = await verifier.verifyWorkflowRun({
    runId: priorRun.id,
    expectedHeadSha: priorRun.head_sha,
    expectedWorkflowRunUrl: priorRun.html_url,
  });
  if (!result.verified) {
    throw new Error('Live public GitHub Actions run failed exact provenance verification.');
  }
  console.log(`LIVE PASS: verified prior successful run ${result.runId} at ${result.headSha}.`);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
