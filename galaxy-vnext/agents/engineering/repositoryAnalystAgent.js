'use strict';

const {
  gatewaySessionId,
  wrapGatewayError,
  assertGatewayResult,
  gatewayInferenceView,
} = require('./gatewayIntegration');

function createRepositoryAnalystAgent(options = {}) {
  const analyzer = options.analyzer;
  if (!analyzer || typeof analyzer.listSourceFiles !== 'function' ||
      typeof analyzer.readFile !== 'function' || typeof analyzer.analyzeFile !== 'function') {
    throw new TypeError('existing repositoryAnalyzer instance is required');
  }
  const inferenceGateway = options.inferenceGateway || null;
  const inferenceResultStore = options.inferenceResultStore || null;
  if (inferenceGateway && typeof inferenceGateway.submitInference !== 'function') {
    throw new TypeError('inferenceGateway must expose submitInference');
  }

  function analyze(input = {}) {
    const objective = input.objective;
    if (typeof objective !== 'string' || !objective.trim()) throw new TypeError('objective is required');
    const requested = input.filePaths;
    const paths = requested === undefined ? analyzer.listSourceFiles() : requested;
    if (!Array.isArray(paths) || paths.length > 500) throw new TypeError('filePaths must be bounded');
    const files = [];
    const moduleByPath = new Map();
    for (const filePath of [...new Set(paths)].sort()) {
      const facts = analyzer.analyzeFile(filePath);
      moduleByPath.set(filePath, facts);
      files.push({ path: filePath, facts });
    }
    const dependencies = [];
    for (const file of files) {
      for (const imported of file.facts.imports) {
        if (!imported.value.startsWith('.')) continue;
        const base = require('node:path').posix.normalize(
          require('node:path').posix.join(require('node:path').posix.dirname(file.path), imported.value),
        );
        const candidates = [base, `${base}.js`, `${base}.cjs`, `${base}.mjs`, `${base}/index.js`];
        const target = candidates.find((candidate) => moduleByPath.has(candidate));
        dependencies.push({
          from: file.path,
          import: imported.value,
          to: target || null,
          line: imported.line,
          resolved: Boolean(target),
        });
      }
    }
    const terms = objective.toLowerCase().match(/[a-z0-9_./-]{3,}/g) || [];
    const ranked = files.map((file) => {
      const haystack = `${file.path} ${JSON.stringify(file.facts)}`.toLowerCase();
      const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
      return { path: file.path, score };
    }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    const findings = [
      ...ranked.slice(0, 32).map((item) => ({
        kind: 'objective_match',
        file: item.path,
        confidence: 'lexical',
        evidence: `Matched ${item.score} objective term(s); source not semantically interpreted.`,
      })),
      ...dependencies.filter((item) => !item.resolved).slice(0, 64).map((item) => ({
        kind: 'unresolved_static_dependency',
        file: item.from,
        import: item.import,
        line: item.line,
        confidence: 'static_scan',
      })),
    ];
    return Object.freeze({
      repositoryRoot: analyzer.root,
      objective,
      analyzedFileCount: files.length,
      files,
      dependencies,
      findings,
      limitations: [
        'Uses the existing bounded line-oriented analyzer; findings may include lexical false positives.',
        'Dynamic and non-literal dependencies are not resolved.',
      ],
    });
  }

  async function analyzeWithInference(input = {}) {
    const analysis = analyze(input);
    if (!inferenceGateway) {
      throw Object.assign(new TypeError('inferenceGateway is required for research analysis'), {
        code: 'research.inference_unavailable',
      });
    }
    const taskId = typeof input.taskId === 'string' && input.taskId.trim()
      ? input.taskId : 'repository-analysis';
    const attemptCount = Number.isSafeInteger(input.attemptCount) && input.attemptCount > 0
      ? input.attemptCount : 1;
    const prompt = [
      'Review this bounded repository analysis. Do not invent files or tests.',
      `Objective: ${String(input.objective).slice(0, 2048)}`,
      `Analyzed files: ${analysis.analyzedFileCount}`,
      `Findings: ${JSON.stringify(analysis.findings.slice(0, 32).map((finding) => ({
        kind: finding.kind,
        file: finding.file,
        confidence: finding.confidence,
      })))}`,
    ].join('\n');
    let result;
    try {
      result = await inferenceGateway.submitInference({
        taskId,
        sessionId: gatewaySessionId(taskId, attemptCount),
        attemptCount,
        agentId: 'repository-analyst',
        title: String(input.title || 'Repository analysis review').slice(0, 256),
        prompt,
        contextRef: String(input.objective).slice(0, 8192),
        allowedFileScope: analysis.files.map((file) => file.path).slice(0, 256),
        acceptanceCriteria: ['Return a bounded repository analysis review.'],
        requiredCapabilities: Array.isArray(input.requiredCapabilities) && input.requiredCapabilities.length
          ? input.requiredCapabilities.slice() : ['completion'],
      });
    } catch (error) {
      throw wrapGatewayError('research.inference_failed', error);
    }
    assertGatewayResult(result, 'research.inference_failed');
    return Object.freeze({
      analysis,
      inference: gatewayInferenceView(result, inferenceResultStore),
    });
  }

  return Object.freeze({ id: 'repository-analyst', analyze, analyzeWithInference });
}

module.exports = { createRepositoryAnalystAgent };
