'use strict';

const { assert, mkTmp, rmrf, test, opAuth } = require('./harness');
const { SimulationKernel } = require('../kernel');
const { AgentScheduler } = require('../agents/scheduler');
const { computeDomainStateHash } = require('../domain/worldState');
const { createGroup, joinGroup } = require('../agents/world');
const {
  RELATION_KINDS,
  MAX_GEOPOLITICAL_EVENTS,
  upgradeGroupToOrganization,
  contributeToOrganization,
  contributeResourcesToOrganization,
  setOrgRelation,
  executeOrgMutualAid,
  proposeOrgTrade,
  respondOrgTrade,
  executeTradeInstallment,
  maintainOrgTrades,
  createOrgAlliance,
  joinOrgAlliance,
  leaveOrgAlliance,
  evaluateDiplomaticStance,
  evaluateEconomicCompetition,
  recomputeOrgInfluence,
  runOrganizationCycle,
  proposeOrgDiplomacy,
} = require('../agents/organizations');

function setupThreeOrgs(seed = 'c18-seed') {
  const dir = mkTmp();
  const k = new SimulationKernel({ dataDir: dir }).init({ seed, worldId: 'w-c18' });
  const sched = new AgentScheduler(k);
  const op = opAuth();
  k.submitCommand({ commandId: 'c18_cmd_civ_1', type: 'civilization.create', payload: { civilizationId: 'civ1', name: 'Civ1' } }, op);
  k.submitCommand({ commandId: 'c18_cmd_emp_1', type: 'empire.create', payload: { empireId: 'emp1', name: 'Emp1', civilizationId: 'civ1' } }, op);
  k.submitCommand({ commandId: 'c18_cmd_emp_2', type: 'empire.create', payload: { empireId: 'emp2', name: 'Emp2', civilizationId: 'civ1' } }, op);
  for (let i = 1; i <= 6; i++) {
    const id = 'ag' + i;
    k.submitCommand({ commandId: 'c18_cmd_ca_' + i, type: 'agent.create', payload: { agentId: id, name: id, empireId: i % 2 ? 'emp1' : 'emp2', role: i <= 2 ? 'dev' : 'scout' } }, op);
    k.submitCommand({ commandId: 'c18_cmd_sa_' + i, type: 'agent.command', payload: { agentId: id, op: 'spawn', kind: i <= 2 ? 'dev' : 'world' } }, sched.agentAuth(id));
  }
  const st = k.getState();
  const ac = st.agentCivilization;

  const org1 = createGroup(ac, { leaderId: 'ag1', name: 'OrgTrade1' }, 0);
  joinGroup(ac, org1.id, 'ag2', 0);
  upgradeGroupToOrganization(ac, st, org1.id, 'ag1', { specialization: 'trade' }, 0);

  const org2 = createGroup(ac, { leaderId: 'ag3', name: 'OrgResearch' }, 0);
  joinGroup(ac, org2.id, 'ag4', 0);
  upgradeGroupToOrganization(ac, st, org2.id, 'ag3', { specialization: 'research' }, 0);

  const org3 = createGroup(ac, { leaderId: 'ag5', name: 'OrgTrade2' }, 0);
  joinGroup(ac, org3.id, 'ag6', 0);
  upgradeGroupToOrganization(ac, st, org3.id, 'ag5', { specialization: 'trade' }, 0);

  return { dir, k, st, ac, org1, org2, org3 };
}

async function phase4C18DynamicsTests() {
  const results = [];

  results.push(await test('C18-1 & C18-6 & C18-9: dynamic relations, mutual aid, trade shift & conservation', async () => {
    const { dir, k, st, ac, org1, org2 } = setupThreeOrgs('c18-rel');
    try {
      assert.ok(RELATION_KINDS.includes('conflict'));
      contributeToOrganization(ac, st, org1.id, 'ag1', 30, 0);
      contributeToOrganization(ac, st, org2.id, 'ag3', 20, 0);
      const totalBefore = org1.org.treasury + org2.org.treasury;

      // Cooperation + mutual aid boosts trust & political influence
      setOrgRelation(ac, org1.id, org2.id, 'ag1', 'mutual_aid', 1);
      const infBefore = org1.org.politicalInfluence;
      executeOrgMutualAid(ac, org1.id, org2.id, 'ag1', 5, 2);
      assert.ok(org1.org.relations[org2.id].trust > 0.55);
      assert.ok(org1.org.politicalInfluence > infBefore);
      assert.equal(org1.org.treasury + org2.org.treasury, totalBefore);

      // Overdue trade breach shifts relation to competition/conflict and emits geopolitical event
      const ag = proposeOrgTrade(ac, st, org1.id, org2.id, 'ag1', {
        offerKind: 'treasury', offerAmount: 6, requestKind: 'treasury', requestAmount: 6, installments: 1,
      }, 3);
      respondOrgTrade(ac, st, ag.id, org2.id, 'ag3', true, 3);
      maintainOrgTrades(ac, st, 20); // past dueTick (11)
      assert.equal(ag.status, 'breached');
      assert.equal(org1.org.relations[org2.id].kind, 'competition');
      assert.ok(ac.geopoliticalEvents.some(e => e.kind === 'trade_relation_shifted' && e.reason === 'trade_breach'));
      assert.equal(org1.org.reservedBudget, 0);
      assert.equal(org2.org.reservedBudget, 0);
      assert.equal(org1.org.treasury + org2.org.treasury, totalBefore);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C18-2 & C18-3 & C18-7: alliance formation, join, leave, reputation & bloc/dissolution events', async () => {
    const { dir, k, st, ac, org1, org2, org3 } = setupThreeOrgs('c18-ally');
    try {
      const ally = createOrgAlliance(ac, org1.id, 'ag1', { name: 'TradeScienceBloc', sharedGoalKind: 'technological_advancement' }, 1);
      assert.equal(ally.status, 'active');
      assert.deepEqual(ally.memberOrgIds, [org1.id]);

      joinOrgAlliance(ac, ally.id, org2.id, 'ag3', 2);
      assert.equal(ally.memberOrgIds.length, 2);
      assert.ok(ac.geopoliticalEvents.some(e => e.kind === 'economic_bloc_formed' && e.allianceId === ally.id));

      // Conflict prevents joining alliance
      setOrgRelation(ac, org2.id, org3.id, 'ag3', 'conflict', 3);
      assert.throws(() => joinOrgAlliance(ac, ally.id, org3.id, 'ag5', 3), /conflicting member/);

      // Leaving reduces reputation and dissolves 2-member alliance
      const repBefore = org2.org.reputation;
      leaveOrgAlliance(ac, ally.id, org2.id, 'ag3', 4);
      assert.equal(ally.status, 'dissolved');
      assert.ok(org2.org.reputation < repBefore);
      assert.ok(ac.geopoliticalEvents.some(e => e.kind === 'alliance_dissolved' && e.allianceId === ally.id));
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C18-4 & C18-7: economic competition intensifies under same specialization & scarce resources', async () => {
    const { dir, k, st, ac, org1, org3 } = setupThreeOrgs('c18-comp');
    try {
      // Both org1 and org3 are 'trade' with scarce resources (<12) -> competition_intensified -> diplomatic_crisis
      const c1 = evaluateEconomicCompetition(ac, st, org1, org3, 1);
      assert.equal(c1.competing, true);
      assert.equal(c1.relationKind, 'competition');
      assert.ok(ac.geopoliticalEvents.some(e => e.kind === 'competition_intensified'));

      // Repeated competition pushes tension >= 0.75 -> conflict + diplomatic_crisis
      evaluateEconomicCompetition(ac, st, org1, org3, 2);
      evaluateEconomicCompetition(ac, st, org1, org3, 3);
      evaluateEconomicCompetition(ac, st, org1, org3, 4);
      evaluateEconomicCompetition(ac, st, org1, org3, 5);
      const c6 = evaluateEconomicCompetition(ac, st, org1, org3, 6);
      assert.equal(c6.relationKind, 'conflict');
      assert.ok(ac.geopoliticalEvents.some(e => e.kind === 'diplomatic_crisis' && e.reason === 'resource_competition'));
      assert.ok(ac.geopoliticalEvents.length <= MAX_GEOPOLITICAL_EVENTS);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C18-5 & C18-6: diplomatic decision making uses history/reliability/strategy & real influence', async () => {
    const { dir, k, st, ac, org1, org2, org3 } = setupThreeOrgs('c18-dip');
    try {
      contributeToOrganization(ac, st, org1.id, 'ag1', 20, 0);
      contributeToOrganization(ac, st, org2.id, 'ag3', 20, 0);
      // Good partner history + complementary spec -> high stance score -> accepts diplomacy
      org1.org.partnerHistory[org2.id] = 3;
      const stanceGood = evaluateDiplomaticStance(ac, st, org1, org2, 1);
      assert.ok(stanceGood.score >= 0.45 && !stanceGood.conflictOfInterest);

      const prop = proposeOrgDiplomacy(ac, org2.id, org1.id, 'ag3', 'trade', 1);
      const res = runOrganizationCycle(ac, st, org1.id, 2);
      assert.equal(res.action, 'diplomacy_accepted');
      assert.equal(prop.status, 'accepted');

      // Conflicting/low-reputation org -> rejected
      org3.org.econReputation = 0.1;
      org3.org.reputation = 0.1;
      setOrgRelation(ac, org1.id, org3.id, 'ag1', 'conflict', 3);
      const stanceBad = evaluateDiplomaticStance(ac, st, org1, org3, 3);
      assert.equal(stanceBad.conflictOfInterest, true);

      const propBad = proposeOrgDiplomacy(ac, org3.id, org1.id, 'ag5', 'cooperation', 4);
      const resBad = runOrganizationCycle(ac, st, org1.id, 5);
      assert.equal(resBad.action, 'diplomacy_rejected');
      assert.equal(propBad.status, 'rejected');

      // Influence depends on real results (cannot increase arbitrarily)
      const inf = recomputeOrgInfluence(ac, org2);
      assert.ok(inf >= 0 && inf <= 1);
    } finally { k.close(); rmrf(dir); }
  }));

  results.push(await test('C18-8: determinism across identical seeds and geopolitical dynamics', async () => {
    const runOne = () => {
      const { dir, k, st, ac, org1, org2, org3 } = setupThreeOrgs('c18-det');
      try {
        contributeToOrganization(ac, st, org1.id, 'ag1', 25, 0);
        contributeResourcesToOrganization(ac, st, org1.id, 'ag1', 10, 0);
        contributeToOrganization(ac, st, org2.id, 'ag3', 25, 0);
        contributeResourcesToOrganization(ac, st, org2.id, 'ag3', 10, 0);
        const ally = createOrgAlliance(ac, org1.id, 'ag1', { name: 'DetBloc' }, 0);
        joinOrgAlliance(ac, ally.id, org2.id, 'ag3', 0);
        for (let t = 1; t <= 6; t++) {
          runOrganizationCycle(ac, st, org1.id, t);
          runOrganizationCycle(ac, st, org2.id, t);
          runOrganizationCycle(ac, st, org3.id, t);
        }
        return { hash: computeDomainStateHash(st), events: ac.geopoliticalEvents };
      } finally { k.close(); rmrf(dir); }
    };
    const a = runOne();
    const b = runOne();
    assert.equal(a.hash, b.hash);
    assert.deepEqual(a.events, b.events);
  }));

  return results;
}

if (require.main === module) {
  (async () => {
    const res = await phase4C18DynamicsTests();
    const failed = res.filter(r => !r.ok);
    console.log(`\n${res.length - failed.length}/${res.length} C18 dynamics tests passed`);
    process.exit(failed.length ? 1 : 0);
  })();
}

module.exports = { phase4C18DynamicsTests };
