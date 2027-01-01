'use strict';

/**
 * GALAXY CORE v1.0 — Phase 4.1 runtime validation harness (Stage 2–8).
 * Uses only the existing SimulationKernel command pipeline, Supervisor and Phase 4 agent modules.
 * Read-only with respect to the repository: all worlds are created in temporary dataDirs.
 *
 * Usage: node validate-phase4-1.js [stage2|stage3|stage4|stage5|stage6|stage7|stage8|all]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { Supervisor } = require('./runtime/supervisor');
const { AgentScheduler } = require('./agents/scheduler');
const { computeDomainStateHash, computeStorageMetaHash, computeCommitHash } = require('./domain/worldState');
const { hashObject, canonicalJSON } = require('./kernel/canonical');
const { CAPS, LIFECYCLE_STATE, DECISION_PHASES } = require('./agents/constants');
const { createFunctionLlmProvider } = require('./agents/llmProvider');
const { registerTool } = require('./agents/dev');
const limits = require('./kernel/limits');
const {
  OP_AUTH, SYS_AUTH, cpuMs, fileBytes, mkWorld,
  assertEventChainIntegrity, measureMemory, phaseCoverage, snapshotSizes,
} = require('./tests/phase4-1-helpers');

const REPORT_DIR = path.join(__dirname, 'data', 'phase4-1-reports');
function tmpDir(tag) { return fs.mkdtempSync(path.join(os.tmpdir(), `p41-${tag}-`)); }
function cleanup(dir) { fs.rmSync(dir, { recursive: true, force: true }); }
function writeReport(name, data) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const file = path.join(REPORT_DIR, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ---------------------------------------------------------------------------
// STAGE 2 — AUTONOMOUS RUNTIME
// ---------------------------------------------------------------------------
async function stage2() {
  const out = { stage: 2, checks: {}, evidence: {} };
  const root = path.join(__dirname);

  // 2.1 env flag semantics (default off, GALAXY_AGENTS_AUTO_RUN=1 on)
  const readEnv = (env) => execFileSync(process.execPath,
    ['-e', 'console.log(JSON.stringify(require("./config/config").agentAutoRun))'],
    { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
  const cleanEnv = { ...process.env };
  delete cleanEnv.GALAXY_AGENTS_AUTO_RUN;
  const envDefault = execFileSync(process.execPath,
    ['-e', 'console.log(JSON.stringify(require("./config/config").agentAutoRun))'],
    { cwd: root, env: cleanEnv, encoding: 'utf8' }).trim();
  out.checks.envDefaultOff = envDefault === 'false';
  out.checks.envFlagOn = readEnv({ GALAXY_AGENTS_AUTO_RUN: '1' }) === 'true';

  // 2.2 in-process supervisor autonomy, full decision phase chain, kernel path
  const seedWorld = (k, sched, agents = 2, dev = 0) => {
    let s = 0;
    const cmd = (type, payload, auth = OP_AUTH) => {
      s += 1;
      return k.submitCommand({ commandId: `p41_s2_${String(s).padStart(5, '0')}`, type, payload }, auth);
    };
    cmd('civilization.create', { civilizationId: 'civ1', name: 'Civ One' });
    cmd('empire.create', { empireId: 'emp1', name: 'Empire One', civilizationId: 'civ1' });
    cmd('empire.create', { empireId: 'emp2', name: 'Empire Two', civilizationId: 'civ1' });
    const ids = [];
    for (let i = 1; i <= agents; i++) {
      const id = `s2_ag_${i}`;
      ids.push(id);
      const kind = i <= dev ? 'dev' : 'world';
      cmd('agent.create', { agentId: id, name: id, empireId: i % 2 ? 'emp1' : 'emp2', role: kind });
      const r = k.submitCommand({ commandId: `p41_s2_spawn_${i}`, type: kind === 'dev' ? 'dev.command' : 'agent.command', payload: { agentId: id, op: 'spawn', kind } }, sched.agentAuth(id));
      if (r.applied.status !== 'applied') throw new Error(`spawn ${id}: ${r.applied.code}`);
    }
    return ids;
  };

  const dir2 = tmpDir('stage2-run');
  const sup2 = new Supervisor({
    dataDir: dir2, serveHttp: false, backupOnStart: false, backupOnStop: false,
    handleSignals: false, autoTick: false, autoTickMs: 60000,
    watchdogIntervalMs: 60000, agentAutoRun: true,
  });
  try {
    await sup2.start();
    out.checks.supervisorAutonomyEnabled = sup2.status().agentAutonomy.enabled === true;
    const k = sup2.kernel;
    const sched = sup2.agentScheduler;
    const ids = seedWorld(k, sched, 2);
    const beforeEvents = k.getStorageMeta().lastCommittedEventSeq;
    const report = await sup2.runAgentCycle();
    const afterEvents = k.getStorageMeta().lastCommittedEventSeq;
    out.evidence.firstCycle = report;
    out.checks.cyclePhases = DECISION_PHASES.join('→');
    out.checks.cyclesApplied = report.cycles === 2;
    out.checks.actionsApplied = report.actions === 2;
    out.checks.learnedApplied = report.learned === 2;
    out.checks.errorsEmpty = report.errors.length === 0;
    out.checks.commandsThroughKernel = afterEvents > beforeEvents;
    const events = k.getEvents(0, 1000);
    out.checks.decisionActionLearnEvents = ['agent.decision', 'agent.action', 'agent.learn']
      .every(t => events.some(e => e.type === t && e.payload.agentId === ids[0]));
    const rec = k.getState().agentCivilization.agents[ids[0]];
    out.checks.decisionPhaseStatus = rec.status.lastDecision.phases.map(p => `${p.phase}:${p.status}`);
    out.checks.pendingProposalCleared = rec.status.pendingProposal === null;
    assertEventChainIntegrity(k);
    out.checks.eventHashChainValid = true;

    // 2.3 per-agent constraints (energy, actions/tick, message rate)
    let capRejections = 0;
    for (let i = 0; i < 6; i++) {
      const r = k.submitCommand({ commandId: `p41_s2_extra_${i}`, type: 'agent.command', payload: { agentId: ids[0], op: 'act', action: { type: 'share_knowledge', args: {} } } }, sched.agentAuth(ids[0]));
      if (r.applied.status === 'rejected') capRejections += 1;
    }
    out.checks.agentConstraintsEnforced = capRejections > 0;
    out.evidence.capRejections = capRejections;

    // 2.4 error isolation: one LLM provider throws for one agent, scheduler continues
    const badLlm = createFunctionLlmProvider(async (ctx) => {
      if (ctx.observation.agentId === ids[0]) throw new Error('injected llm failure');
      return null;
    }, 'failing-llm');
    const sched2 = new AgentScheduler(k, { llmProvider: badLlm });
    k.tick(SYS_AUTH);
    const r2 = await sched2.runTick({ useLlm: true, maxAgents: 2 });
    out.evidence.errorIsolationReport = r2;
    out.checks.errorIsolation = r2.errors.length === 1 && r2.cycles >= 1;

    // 2.5 no admissible action: energy < 0.2, no LLM, capped tick counters -> no infinite loop
    const idleDir = tmpDir('stage2-idle');
    const idle = mkWorld({ dataDir: idleDir, seed: 'p41-idle', agents: 1 });
    try {
      const idleRec = idle.k.getState().agentCivilization.agents[idle.ids[0]];
      void idleRec;
      // Drain energy by attempting acts until energy below 0.2 or cap reached
      for (let i = 0; i < 4; i++) {
        idle.k.submitCommand({ commandId: `p41_idle_act_${i}`, type: 'agent.command', payload: { agentId: idle.ids[0], op: 'act', action: { type: 'share_knowledge', args: {} } } }, idle.sched.agentAuth(idle.ids[0]));
      }
      const t0 = cpuMs();
      const rIdle = await idle.sched.runTick({ maxAgents: 1 });
      const elapsed = cpuMs() - t0;
      out.evidence.noAdmissibleAction = { report: rIdle, cpuMs: Math.round(elapsed) };
      out.checks.noAdmissibleActionTerminates = rIdle.cycles === 1 && rIdle.actions === 0 && elapsed < 10000;
    } finally { idle.k.close(); cleanup(idleDir); }

    // 2.6 stop + restart scheduler
    const hashBeforeStop = computeDomainStateHash(k.getState());
    await sup2.stop();
    out.checks.stopClearsScheduler = sup2.status().agentAutonomy.enabled === false && sup2.kernel === null;
    await sup2.start();
    out.checks.restartPreservesHash = computeDomainStateHash(sup2.kernel.getState()) === hashBeforeStop;
    const reportAfterRestart = await sup2.runAgentCycle();
    out.evidence.afterRestart = reportAfterRestart;
    out.checks.schedulerResumesAfterRestart = reportAfterRestart.cycles === 2 && reportAfterRestart.errors.length === 0;
    assertEventChainIntegrity(sup2.kernel);
  } finally {
    if (sup2.running) await sup2.stop();
    cleanup(dir2);
  }

  // 2.7 real process: GALAXY_AGENTS_AUTO_RUN=1 + autoTick via run-runtime.js, no public server
  const procDir = tmpDir('stage2-proc');
  const seedSup = new Supervisor({ dataDir: procDir, serveHttp: false, backupOnStart: false, backupOnStop: false, handleSignals: false, agentAutoRun: false });
  await seedSup.start();
  seedWorld(seedSup.kernel, new AgentScheduler(seedSup.kernel), 2);
  await seedSup.stop();
  const statusPath = path.join(procDir, 'runtime.status.json');
  const child = spawn(process.execPath, [path.join(root, 'run-runtime.js')], {
    env: {
      ...process.env,
      GALAXY_AGENTS_AUTO_RUN: '1', GALAXY_SERVE_HTTP: '0', GALAXY_AUTO_TICK: '1',
      GALAXY_AUTO_TICK_MS: '200', GALAXY_DATA_DIR: procDir,
      GALAXY_RUNTIME_STATUS_PATH: statusPath, GALAXY_BACKUP_ON_START: '0',
      GALAXY_BACKUP_ON_STOP: '0', GALAXY_WATCHDOG_INTERVAL_MS: '60000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });
  try {
    let status = null;
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      try { status = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch (_) {}
      if (status && status.agentAutonomy && status.agentAutonomy.lastReport && status.agentAutonomy.lastReport.cycles > 0) break;
    }
    out.evidence.realProcess = {
      autonomyEnabled: status && status.agentAutonomy && status.agentAutonomy.enabled,
      lastReport: status && status.agentAutonomy && status.agentAutonomy.lastReport,
      tick: status && status.kernel && status.kernel.tick,
      stderrTail: stderr.slice(-300),
    };
    out.checks.realProcessAutonomous =
      !!(out.evidence.realProcess.autonomyEnabled && out.evidence.realProcess.lastReport &&
         out.evidence.realProcess.lastReport.cycles > 0 && out.evidence.realProcess.tick > 0);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM');
      await exited;
    }
    out.evidence.realProcessExit = { code: child.exitCode, signal: child.signalCode };
    out.checks.realProcessGracefulStop = child.exitCode === 0;
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    cleanup(procDir);
  }

  out.pass = Object.values(out.checks).every(Boolean);
  out.reportFile = writeReport('stage2-autonomous-runtime', out);
  return out;
}

// ---------------------------------------------------------------------------
// STAGE 3 + 8 — LONG-RUN SIMULATION AND ANDROID PERFORMANCE
// ---------------------------------------------------------------------------
async function runLoad(config) {
  const { agents, ticks, timeBudgetMs, seed = 'p41-load' } = config;
  const dir = tmpDir(`load-${agents}`);
  const tStartWall = Date.now();
  const tStartCpu = cpuMs();
  let peakRss = process.memoryUsage().rss;
  const ctx = mkWorld({ dataDir: dir, seed, empires: Math.min(4, Math.max(2, Math.ceil(Math.sqrt(agents)))), agents });
  const { k, sched, ids } = ctx;
  const details = {
    agents, targetTicks: ticks, completedTicks: 0, completedCycles: 0,
    successfulActions: 0, rejectedCommands: 0, errors: 0, messages: 0,
    schedulerTickMs: [], fullCycleMs: [], hashMs: [],
    stoppedByBudget: false, limitReason: null,
  };
  const hashOf = (obj) => {
    const t0 = cpuMs();
    const h = hashObject(obj);
    details.hashMs.push(cpuMs() - t0);
    return h;
  };
  const sampleRss = () => { peakRss = Math.max(peakRss, process.memoryUsage().rss); };
  let stop = false;
  try {
    for (let t = 0; t < ticks; t++) {
      if (Date.now() - tStartWall > timeBudgetMs) { details.stoppedByBudget = true; details.limitReason = 'time_budget'; break; }
      const c0 = cpuMs();
      const w0 = Date.now();
      const rep = await sched.runTick({ maxAgents: agents });
      const schedMs = Date.now() - w0;
      details.completedTicks += 1;
      details.completedCycles += rep.cycles;
      details.successfulActions += rep.actions;
      details.rejectedCommands += rep.rejected;
      details.errors += rep.errors.length;
      hashOf(k.getState());
      const wt = k.tick(SYS_AUTH);
      if (wt.applied.status !== 'applied') details.rejectedCommands += 1;
      const fullMs = Date.now() - w0;
      details.schedulerTickMs.push(schedMs);
      details.fullCycleMs.push(fullMs);
      void c0;
      sampleRss();
      // Controlled stop if snapshot/event log or command hard limits are approached.
      const meta = k.getStorageMeta();
      const sizes = snapshotSizes(k);
      if (sizes.snapshotBytes > limits.MAX_SNAPSHOT_BYTES * 0.85 ||
          sizes.eventsBytes > limits.MAX_EVENT_LOG_BYTES_HARD * 0.85 ||
          meta.commandQueue.length > limits.MAX_QUEUE_ITEMS * 0.85) {
        details.stoppedByBudget = true;
        details.limitReason = 'storage_limit_guard';
        break;
      }
    }
    const ac = k.getState().agentCivilization;
    details.messages = ac.messageOrder.length;
    details.messageRegistryEntries = Object.keys(ac.messages).length;
    details.memory = measureMemory(ac);
    details.acMetrics = ac.metrics;
    details.devMetrics = ac.dev.metrics;
    details.groups = Object.keys(ac.groups).length;
    details.skills = Object.values(ac.agents).reduce((s, a) => s + Object.keys(a.skills).length, 0);
    details.snapshotSizes = snapshotSizes(k);
    details.eventCount = k.persistence.loadEvents().events.length;
    details.baseSeq = k.getStorageMeta().baseSeq;
    details.lastSeq = k.getStorageMeta().lastCommittedEventSeq;
    details.compactionCounter = k.getStorageMeta().compactionCounter;
    details.domainStateHash = computeDomainStateHash(k.getState());
    details.storageMetaHash = computeStorageMetaHash(k.getStorageMeta());
    details.commitHash = computeCommitHash(details.domainStateHash, details.storageMetaHash);
    details.eventChain = assertEventChainIntegrity(k);
    const avg = arr => arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : 0;
    details.avgSchedulerTickMs = avg(details.schedulerTickMs);
    details.avgFullCycleMs = avg(details.fullCycleMs);
    details.avgCanonicalHashMs = avg(details.hashMs);
    details.wallMs = Date.now() - tStartWall;
    details.cpuMs = Math.round(cpuMs() - tStartCpu);
    details.peakRssBytes = peakRss;
    details.schedulerTicksPerSec = details.wallMs ? Math.round((details.completedTicks / details.wallMs) * 10000) / 10 : 0;
    delete details.schedulerTickMs;
    delete details.fullCycleMs;
    delete details.hashMs;
    return details;
  } finally {
    k.close();
    cleanup(dir);
  }
}

async function stage3(options = {}) {
  const budgets = options.budgets || { 1: 40000, 8: 60000, 16: 80000, 32: 100000, 64: 180000 };
  const targetTicks = options.ticks || { 1: 12, 8: 10, 16: 8, 32: 6, 64: 100 };
  const table = [];
  for (const agents of [1, 8, 16, 32, 64]) {
    const r = await runLoad({ agents, ticks: targetTicks[agents], timeBudgetMs: budgets[agents] });
    table.push(r);
    console.log(`  load ${agents}: ticks=${r.completedTicks}/${r.targetTicks} cycles=${r.completedCycles} actions=${r.successfulActions} rejected=${r.rejectedCommands} avgTick=${r.avgSchedulerTickMs}ms avgFullCycle=${r.avgFullCycleMs}ms snap=${r.snapshotSizes.snapshotBytes}B events=${r.eventCount} budgetStop=${r.stoppedByBudget}`);
  }
  const out = {
    stage: 3, table,
    target64Ticks: 100,
    achieved64Ticks: table.find(r => r.agents === 64).completedTicks,
    full64RequirementMet: table.find(r => r.agents === 64).completedTicks >= 100,
  };
  out.reportFile = writeReport('stage3-load-table', out);
  return out;
}

async function stage8(options = {}) {
  const r = await runLoad({ agents: 8, ticks: options.ticks || 8, timeBudgetMs: options.timeBudgetMs || 60000 });
  const out = {
    stage: 8,
    metrics: {
      cpuMs: r.cpuMs, wallMs: r.wallMs, peakRssBytes: r.peakRssBytes,
      snapshotBytes: r.snapshotSizes.snapshotBytes, eventsBytes: r.snapshotSizes.eventsBytes,
      journalBytes: r.snapshotSizes.journalBytes, eventCount: r.eventCount,
      avgCanonicalHashMs: r.avgCanonicalHashMs, avgSchedulerTickMs: r.avgSchedulerTickMs,
      schedulerTicksPerSec: r.schedulerTicksPerSec,
      compactionCounter: r.compactionCounter,
      eventLogBounded: r.eventCount <= limits.MAX_RETAINED_EVENTS_COMMITTED_HARD &&
        r.snapshotSizes.eventsBytes <= limits.MAX_EVENT_LOG_BYTES_HARD,
      snapshotBounded: r.snapshotSizes.snapshotBytes <= limits.MAX_SNAPSHOT_BYTES,
      memoryBounded: r.memory.bytes < 2 * 1024 * 1024,
    },
    device: { platform: process.platform, arch: process.arch, node: process.version, cpus: os.cpus().length, totalMemBytes: os.totalmem(), freeMemBytes: os.freemem() },
    limits: limits,
  };
  out.reportFile = writeReport('stage8-android-performance', out);
  return out;
}

module.exports = { stage2, stage3, stage8, runLoad };

if (require.main === module) {
  const which = process.argv[2] || 'all';
  (async () => {
    const results = {};
    if (which === 'all' || which === 'stage2') results.stage2 = await stage2();
    if (which === 'all' || which === 'stage3') results.stage3 = await stage3();
    if (which === 'all' || which === 'stage8') results.stage8 = await stage8();
    console.log(JSON.stringify(results, null, 2));
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
