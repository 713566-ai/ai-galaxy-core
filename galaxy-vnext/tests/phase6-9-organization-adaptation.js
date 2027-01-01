'use strict';

const { assert, test } = require('./harness');
const { adaptOrgSpecialization, selectAutonomousProductionChain, minimumOperatingReserve, availableDiscretionaryTreasury } = require('../agents/organizations');

async function phase69OrganizationAdaptationTests() {
  const results = [];
  results.push(await test('organization specialization adapts only from repeated measured production outcomes', async () => {
    const projects = {};
    for (let i = 0; i < 3; i += 1) {
      projects[`production-${i}`] = {
        id: `production-${i}`, isProduction: true, outputKind: 'resources',
        status: 'completed', outputIssued: true, outputAmount: 10,
        outputProduced: 10, createdTick: i, updatedTick: i + 1,
      };
    }
    const organization = {
      id: 'org-adaptive', leaderId: 'agent-lead', lastUpdatedTick: 0,
      org: { specialization: 'trade', treasury: 50, projects, ledger: [] },
    };
    const changed = adaptOrgSpecialization(organization, 20);
    assert.equal(changed.changed, true);
    assert.equal(changed.from, 'trade');
    assert.equal(changed.to, 'engineering');
    assert.equal(changed.samples, 3);
    assert.equal(changed.score, 1);
    assert.equal(organization.org.specialization, 'engineering');
    assert.equal(organization.org.specializationEvolution.history.length, 1);
    assert.equal(organization.org.ledger.filter(entry => entry.kind === 'specialization_adapted').length, 1);

    assert.equal(adaptOrgSpecialization(organization, 20).reason, 'already_reviewed');
    assert.equal(adaptOrgSpecialization(organization, 25).reason, 'review_cooldown');
    assert.equal(organization.org.specializationEvolution.history.length, 1);
  }));

  results.push(await test('organization specialization refuses weak or insufficient evidence', async () => {
    const insufficient = {
      id: 'org-insufficient', leaderId: 'agent-lead',
      org: { specialization: 'trade', treasury: 10, projects: {
        only: { id: 'only', isProduction: true, outputKind: 'resources',
          status: 'completed', outputIssued: true, outputAmount: 10,
          outputProduced: 10, updatedTick: 1 },
      }, ledger: [] },
    };
    const result = adaptOrgSpecialization(insufficient, 20);
    assert.equal(result.changed, false);
    assert.equal(result.reason, 'insufficient_evidence');
    assert.equal(insufficient.org.specialization, 'trade');

    const weakProjects = {};
    for (let i = 0; i < 3; i += 1) weakProjects[`weak-${i}`] = {
      id: `weak-${i}`, isProduction: true, outputKind: 'resources',
      status: i === 0 ? 'completed' : 'cancelled',
      outputIssued: i === 0, outputAmount: 10,
      outputProduced: i === 0 ? 10 : 0, updatedTick: i + 1,
    };
    const weak = {
      id: 'org-weak', leaderId: 'agent-lead',
      org: { specialization: 'trade', treasury: 10, projects: weakProjects, ledger: [] },
    };
    const weakResult = adaptOrgSpecialization(weak, 20);
    assert.equal(weakResult.changed, false);
    assert.equal(weakResult.reason, 'no_supported_advantage');
    assert.equal(weak.org.specialization, 'trade');
  }));

  results.push(await test('autonomous production chain selection respects needs, technology, infrastructure and available balances', async () => {
    const organization = {
      id: 'org-chain-select', leaderId: 'agent-lead',
      org: {
        specialization: 'engineering', treasury: 40, reservedBudget: 0,
        resources: 20, reservedResources: 0,
        tech: { unlocked: { tech_resource_efficiency: true, tech_industrial_assembly: true, tech_empirical_method: true } },
        infrastructure: { assets: {
          extraction: { id: 'extraction', type: 'extraction_facility', status: 'operational', level: 1, capacity: 10, efficiency: 1 },
          manufacturing: { id: 'manufacturing', type: 'manufacturing_facility', status: 'operational', level: 1, capacity: 10, efficiency: 1 },
          research: { id: 'research', type: 'research_center', status: 'operational', level: 1, capacity: 10, efficiency: 1 },
        } },
      },
    };
    assert.equal(selectAutonomousProductionChain(organization, { resourceShortage: true }), 'chain_extraction');
    organization.org.specialization = 'trade';
    assert.equal(selectAutonomousProductionChain(organization, { fundingShortage: true }), 'chain_finished');
    organization.org.specialization = 'research';
    assert.equal(selectAutonomousProductionChain(organization, { knowledgeNeed: true }), 'chain_services');
    organization.org.infrastructure.assets.research.status = 'offline';
    assert.notEqual(selectAutonomousProductionChain(organization, { knowledgeNeed: true }), 'chain_services');
    organization.org.specialization = 'engineering';
    organization.org.treasury = 13;
    assert.equal(selectAutonomousProductionChain(organization, { resourceShortage: true }), null);
  }));

  results.push(await test('autonomous treasury reserve protects two infrastructure maintenance cycles', async () => {
    const organization = {
      id: 'org-reserve', leaderId: 'agent-lead',
      org: {
        treasury: 30, reservedBudget: 5,
        infrastructure: { assets: {
          extraction: { id: 'extraction', type: 'extraction_facility', status: 'operational', maintenanceCost: 3 },
          manufacturing: { id: 'manufacturing', type: 'manufacturing_facility', status: 'degraded', maintenanceCost: 3 },
          offline: { id: 'offline', type: 'research_center', status: 'offline', maintenanceCost: 9 },
        } },
      },
    };
    assert.equal(minimumOperatingReserve(organization), 12);
    assert.equal(availableDiscretionaryTreasury(organization), 13);
    organization.org.infrastructure.assets.manufacturing.status = 'offline';
    assert.equal(minimumOperatingReserve(organization), 6);
    assert.equal(availableDiscretionaryTreasury(organization), 19);
  }));

  return results;
}

if (require.main === module) {
  phase69OrganizationAdaptationTests().then(results => {
    if (results.some(result => !result.ok)) process.exitCode = 1;
    else process.stdout.write('PASS phase6-9 organization adaptation\\n');
  }).catch(error => { console.error(error); process.exitCode = 1; });
}

module.exports = { phase69OrganizationAdaptationTests };
