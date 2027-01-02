'use strict';

const assert = require('node:assert/strict');
const {
  analyzeBallotScenario,
  analyzeBftQuorumIntersection,
  analyzeTurnover,
  sweepAvailability,
  NON_AUTHORITATIVE,
} = require('../agents/engineering/governanceModelLab');

function seats(count, options = {}) {
  return Array.from({ length: count }, (_, index) => ({
    seatId: `seat-${index + 1}`,
    state: 'ACTIVE',
    vote: index < (options.yes || 0) ? 'YES' : 'NO',
    domainId: `domain-${index + 1}`,
    independenceEvidence: 'VERIFIED',
    controllerId: `controller-${index + 1}`,
  }));
}

function run() {
  assert.equal(NON_AUTHORITATIVE, 'NON-AUTHORITATIVE');

  const fixed = seats(8, { yes: 6 });
  fixed[6].state = 'RECUSED';
  fixed[7].state = 'SUSPENDED';
  fixed[6].vote = null;
  fixed[7].vote = null;
  const fixedResult = analyzeBallotScenario({
    policy: {
      lane: 'synthetic-mixed',
      fixedDenominator: 8,
      quorum: 7,
      yesThreshold: 6,
      yesDomainFloor: 4,
      reviewerCount: 2,
      reviewerDomainFloor: 2,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: fixed,
    reviewers: [
      { reviewerId: 'reviewer-a', seatId: 'seat-7' },
      { reviewerId: 'reviewer-b', seatId: 'seat-8' },
    ],
  });
  assert.equal(fixedResult.label, NON_AUTHORITATIVE);
  assert.equal(fixedResult.authorityConclusion, 'NO_AUTHORITY_CREATED_OR_TESTED');
  assert.equal(fixedResult.counts.fixedDenominator, 8);
  assert.equal(fixedResult.counts.suspendedOrRecusedSlots, 2);
  assert.equal(fixedResult.checks.fixedDenominatorPreserved, true);
  assert.equal(fixedResult.checks.quorumReached, false);
  assert.equal(fixedResult.result, 'DEFER_OR_BLOCK',
    'recusal/suspension must not shrink the fixed denominator or quorum');

  const unknown = seats(4, { yes: 4 });
  unknown[2].domainId = null;
  unknown[2].independenceEvidence = 'UNKNOWN';
  unknown[3].domainId = null;
  unknown[3].independenceEvidence = 'UNKNOWN';
  const unknownResult = analyzeBallotScenario({
    policy: {
      lane: 'synthetic-lane',
      fixedDenominator: 4,
      quorum: 4,
      yesThreshold: 4,
      yesDomainFloor: 3,
      reviewerCount: 0,
      reviewerDomainFloor: 0,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: unknown,
    reviewers: [],
  });
  assert.equal(unknownResult.counts.yesIndependentDomains, 3,
    'unknown domains must collapse into one correlated domain');
  assert.equal(unknownResult.checks.affirmativeDomainFloorReached, true);
  assert.deepEqual(unknownResult.diagnostics.unknownDomainSeats, ['seat-3', 'seat-4']);

  const laneLate = analyzeBallotScenario({
    policy: {
      lane: 'agenda-selected',
      fixedDenominator: 1,
      quorum: 1,
      yesThreshold: 1,
      yesDomainFloor: 1,
      reviewerCount: 0,
      reviewerDomainFloor: 0,
    },
    laneSelection: { lockedBeforeAgenda: false },
    seats: seats(1, { yes: 1 }),
    reviewers: [],
  });
  assert.equal(laneLate.checks.lanePrecommitted, false);
  assert.equal(laneLate.result, 'DEFER_OR_BLOCK');

  const reviewerOverlap = analyzeBallotScenario({
    policy: {
      lane: 'synthetic',
      fixedDenominator: 3,
      quorum: 3,
      yesThreshold: 2,
      yesDomainFloor: 2,
      reviewerCount: 1,
      reviewerDomainFloor: 1,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: seats(3, { yes: 2 }),
    reviewers: [{ reviewerId: 'reviewer-a', seatId: 'seat-1' }],
  });
  assert.equal(reviewerOverlap.checks.reviewersIndependent, false);
  assert.equal(reviewerOverlap.diagnostics.reviewerOverlap, true);

  const cap = analyzeBallotScenario({
    policy: {
      lane: 'synthetic',
      fixedDenominator: 3,
      quorum: 3,
      yesThreshold: 2,
      yesDomainFloor: 2,
      reviewerCount: 0,
      reviewerDomainFloor: 0,
      maxYesPerController: 1,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: [
      { ...seats(1, { yes: 1 })[0], controllerId: 'shared-controller' },
      { ...seats(1, { yes: 1 })[0], seatId: 'seat-2', domainId: 'domain-2', controllerId: 'shared-controller' },
      { ...seats(1, { yes: 0 })[0], seatId: 'seat-3', domainId: 'domain-3' },
    ],
    reviewers: [],
  });
  assert.equal(cap.checks.controllerCapRespected, false);

  const reviewSeats = seats(6, { yes: 2 });
  reviewSeats[2].vote = 'NO';
  reviewSeats[3].vote = 'NO';
  reviewSeats[4].vote = null;
  reviewSeats[5].vote = null;
  const independentReview = analyzeBallotScenario({
    policy: {
      lane: 'synthetic-strategic',
      strategic: true,
      fixedDenominator: 6,
      quorum: 4,
      yesThreshold: 2,
      yesDomainFloor: 2,
      reviewerCount: 2,
      reviewerDomainFloor: 2,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: reviewSeats,
    proposalRoles: {
      authorSeatId: 'seat-3',
      executorSeatId: 'seat-4',
      evidenceProducerSeatIds: ['seat-2'],
      implementerControlSeatIds: ['seat-4'],
    },
    reviewers: [
      { reviewerId: 'reviewer-a', seatId: 'seat-5', blindFirstPass: true },
      { reviewerId: 'reviewer-b', seatId: 'seat-6', blindFirstPass: false },
    ],
  });
  assert.equal(independentReview.checks.reviewersIndependent, true);
  assert.equal(independentReview.result, 'SCENARIO_PASSES_DECLARED_INPUTS');

  const sharedReviewerController = analyzeBallotScenario({
    policy: {
      lane: 'synthetic',
      fixedDenominator: 4,
      quorum: 4,
      yesThreshold: 2,
      yesDomainFloor: 2,
      reviewerCount: 1,
      reviewerDomainFloor: 1,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: [
      { ...seats(1, { yes: 1 })[0], controllerId: 'author-controller' },
      { ...seats(1, { yes: 1 })[0], seatId: 'seat-2', domainId: 'domain-2' },
      { ...seats(1, { yes: 0 })[0], seatId: 'seat-3', domainId: 'domain-3', controllerId: 'author-controller' },
      { ...seats(1, { yes: 0 })[0], seatId: 'seat-4', domainId: 'domain-4' },
    ],
    proposalRoles: { authorSeatId: 'seat-1' },
    reviewers: [{ reviewerId: 'reviewer-shared', seatId: 'seat-3', blindFirstPass: true }],
  });
  assert.equal(sharedReviewerController.checks.reviewersIndependent, false);
  assert.equal(sharedReviewerController.diagnostics.reviewerRoleControllerOverlap, true);

  const availabilitySeats = seats(4, { yes: 3 });
  const availability = sweepAvailability({
    policy: {
      lane: 'synthetic-fixed-lane',
      fixedDenominator: 4,
      quorum: 3,
      yesThreshold: 3,
      yesDomainFloor: 3,
      reviewerCount: 0,
      reviewerDomainFloor: 0,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: availabilitySeats,
    reviewers: [],
  });
  assert.equal(availability.label, NON_AUTHORITATIVE);
  assert.equal(availability.authorityConclusion, 'NO_AUTHORITY_CREATED_OR_TESTED');
  assert.equal(availability.totalScenarios, 16);
  assert.equal(availability.passingScenarios, 2);
  assert.equal(availability.minimumActiveSlotsToPass, 3);
  assert.equal(availability.maximumUnavailableSlotsWhilePassing, 1);
  assert.equal(availability.fixedDenominator, 4,
    'availability sweep must not shrink the electorate denominator');
  assert.throws(() => sweepAvailability({
    policy: { fixedDenominator: 13, lane: 'bounded', quorum: 1, yesThreshold: 1,
      yesDomainFloor: 1, reviewerCount: 0, reviewerDomainFloor: 0 },
    laneSelection: { lockedBeforeAgenda: true },
    seats: seats(13, { yes: 13 }),
    reviewers: [],
  }), /bounded to 12/);

  const sharedControllerDomain = analyzeBallotScenario({
    policy: {
      lane: 'synthetic',
      fixedDenominator: 3,
      quorum: 3,
      yesThreshold: 2,
      yesDomainFloor: 2,
      reviewerCount: 0,
      reviewerDomainFloor: 0,
    },
    laneSelection: { lockedBeforeAgenda: true },
    seats: [
      { ...seats(1, { yes: 1 })[0], controllerId: 'same-controller' },
      { ...seats(1, { yes: 1 })[0], seatId: 'seat-2', domainId: 'domain-2', controllerId: 'same-controller' },
      { ...seats(1, { yes: 0 })[0], seatId: 'seat-3', domainId: 'domain-3' },
    ],
    reviewers: [],
  });
  assert.equal(sharedControllerDomain.counts.yesIndependentDomains, 1,
    'seats sharing a controller cannot inflate independent-domain count');
  assert.equal(sharedControllerDomain.checks.affirmativeDomainFloorReached, false);

  const bft = analyzeBftQuorumIntersection({
    replicaCount: 7,
    quorumSize: 5,
    replicaIds: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'],
    certificates: [
      ['r1', 'r2', 'r3', 'r4', 'r5'],
      ['r3', 'r4', 'r5', 'r6', 'r7'],
    ],
  });
  assert.equal(bft.label, NON_AUTHORITATIVE);
  assert.equal(bft.authorityConclusion, 'NO_AUTHORITY_CREATED_OR_TESTED');
  assert.equal(bft.theoreticalMinimumIntersection, 3);
  assert.equal(bft.exhaustiveEnumeration.quorumSetCount, 21);
  assert.equal(bft.exhaustiveEnumeration.orderedPairCount, 441);
  assert.equal(bft.exhaustiveEnumeration.minimumObservedIntersection, 3);
  assert.equal(bft.exhaustiveEnumeration.matchesSetTheoreticBound, true);
  assert.equal(bft.intersections[0].overlap, 3);
  assert.equal(bft.pairIntersectionsMeetBound, true);
  assert.equal(bft.protocolSafetyConclusion, 'NOT_EVALUATED_PROTOCOL_REQUIRED');

  const turnover = analyzeTurnover({
    initialSeats: ['original-1', 'original-2', 'original-3', 'original-4'],
    maxReplacementFractionPerEpoch: 0.25,
    epochs: [
      { replacements: [{ from: 'original-1', to: 'replacement-1' }] },
      { replacements: [{ from: 'original-2', to: 'replacement-2' }] },
      { replacements: [{ from: 'original-3', to: 'replacement-3' }] },
      { replacements: [{ from: 'original-4', to: 'replacement-4' }] },
    ],
  });
  assert.equal(turnover.authorityConclusion, 'NO_AUTHORITY_CREATED_OR_TESTED');
  assert.equal(turnover.epochs.every((epoch) => epoch.capPassed), true);
  assert.equal(turnover.allOriginalSeatsReplaced, true);
  assert.equal(turnover.antiCaptureGuarantee, 'NONE',
    'per-epoch cap must not be misrepresented as permanent anti-capture');
  const invalidTurnover = analyzeTurnover({
    initialSeats: ['seat-a', 'seat-b', 'seat-c', 'seat-d'],
    maxReplacementFractionPerEpoch: 0.25,
    epochs: [{ replacements: [
      { from: 'seat-a', to: 'new-a' },
      { from: 'seat-b', to: 'new-b' },
    ] }],
  });
  assert.equal(invalidTurnover.allEpochCapsPassed, false);
  assert.deepEqual(invalidTurnover.capViolationEpochs, [0]);
  assert.equal(invalidTurnover.originalSeatsReplaced, 0,
    'an over-cap epoch must not partially mutate the synthetic seat set');

  assert.throws(() => analyzeBftQuorumIntersection({ replicaCount: 7, quorumSize: 8 }),
    /invalid/);
  assert.throws(() => analyzeBftQuorumIntersection({
    replicaCount: 7, quorumSize: 5, replicaIds: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'],
    certificates: [['x1', 'x2', 'x3', 'x4', 'x5']],
  }), /outside the fixed set/);
  assert.throws(() => analyzeTurnover({
    initialSeats: ['seat-a'], maxReplacementFractionPerEpoch: 0.5,
    epochs: [{ replacements: [{ from: 'seat-a', to: 'seat-b' }, { from: 'seat-a', to: 'seat-c' }] }],
  }), /unique/);

  console.log('PASS non-authoritative governance model lab');
}

if (require.main === module) run();
module.exports = { run };
