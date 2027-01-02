'use strict';

// Synthetic governance model lab only. It creates no identities, credentials,
// keys, council records, authority, policy defaults, or production artifacts.
const LABEL = 'NON-AUTHORITATIVE';
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function requireObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(name + ' must be an object');
  }
}
function requireId(value, name) {
  if (typeof value !== 'string' || !ID.test(value)) throw new TypeError(name + ' is invalid');
}
function unique(values, name) {
  const set = new Set(values);
  if (set.size !== values.length) throw new TypeError(name + ' must be unique');
  return set;
}
function unionFind(ids) {
  const parent = new Map(ids.map((id) => [id, id]));
  function root(id) {
    let value = id;
    while (parent.get(value) !== value) value = parent.get(value);
    let cursor = id;
    while (parent.get(cursor) !== cursor) {
      const next = parent.get(cursor);
      parent.set(cursor, value);
      cursor = next;
    }
    return value;
  }
  return {
    join(a, b) {
      const ra = root(a); const rb = root(b);
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    },
    root,
  };
}

function analyzeBallotScenario(input) {
  requireObject(input, 'scenario');
  requireObject(input.policy, 'policy');
  if (!Array.isArray(input.seats) || !input.seats.length || input.seats.length > 64) {
    throw new TypeError('seats must be a non-empty bounded array');
  }
  const policy = input.policy;
  requireId(policy.lane, 'policy.lane');
  const countFields = ['fixedDenominator', 'quorum', 'yesThreshold', 'yesDomainFloor',
    'reviewerCount', 'reviewerDomainFloor'];
  for (const field of countFields) {
    if (!Number.isSafeInteger(policy[field]) || policy[field] < 0) {
      throw new TypeError('policy.' + field + ' must be a non-negative integer');
    }
  }
  if (policy.fixedDenominator !== input.seats.length ||
      policy.quorum > policy.fixedDenominator ||
      policy.yesThreshold > policy.fixedDenominator ||
      policy.yesDomainFloor > policy.yesThreshold ||
      policy.reviewerCount > 32 || policy.reviewerDomainFloor > policy.reviewerCount) {
    throw new TypeError('policy counts are inconsistent with the fixed seat slots');
  }
  unique(input.seats.map((seat) => {
    requireObject(seat, 'seat');
    requireId(seat.seatId, 'seat.seatId');
    if (!['ACTIVE', 'UNAVAILABLE', 'SUSPENDED', 'RECUSED'].includes(seat.state)) {
      throw new TypeError('seat.state is invalid');
    }
    if (!['YES', 'NO', 'ABSTAIN', null].includes(seat.vote === undefined ? null : seat.vote)) {
      throw new TypeError('seat.vote is invalid');
    }
    return seat.seatId;
  }), 'seat IDs');

  const laneLockedBeforeAgenda = input.laneSelection &&
    input.laneSelection.lockedBeforeAgenda === true;
  const activeVoters = input.seats.filter((seat) =>
    seat.state === 'ACTIVE' && ['YES', 'NO', 'ABSTAIN'].includes(seat.vote));
  const yesVoters = activeVoters.filter((seat) => seat.vote === 'YES');
  const eligibleSlots = input.seats.filter((seat) => seat.state === 'ACTIVE').length;
  const suspendedOrRecused = input.seats.filter((seat) =>
    seat.state === 'SUSPENDED' || seat.state === 'RECUSED').length;

  const uf = unionFind(input.seats.map((seat) => seat.seatId));
  const knownDomainGroups = new Map();
  const knownControllerGroups = new Map();
  const unknownDomainSeats = [];
  const unknownControllerSeats = [];
  for (const seat of input.seats) {
    if (seat.independenceEvidence === 'VERIFIED' &&
        typeof seat.domainId === 'string' && seat.domainId.trim()) {
      const members = knownDomainGroups.get(seat.domainId) || [];
      members.push(seat.seatId);
      knownDomainGroups.set(seat.domainId, members);
    } else {
      unknownDomainSeats.push(seat.seatId);
    }
    if (typeof seat.controllerId !== 'string' || !seat.controllerId.trim()) {
      unknownControllerSeats.push(seat.seatId);
    } else {
      const controller = seat.controllerId.trim();
      const members = knownControllerGroups.get(controller) || [];
      members.push(seat.seatId);
      knownControllerGroups.set(controller, members);
    }
  }
  for (const members of knownDomainGroups.values()) {
    for (let i = 1; i < members.length; i += 1) uf.join(members[0], members[i]);
  }
  for (const members of knownControllerGroups.values()) {
    for (let i = 1; i < members.length; i += 1) uf.join(members[0], members[i]);
  }
  for (let i = 1; i < unknownDomainSeats.length; i += 1) {
    uf.join(unknownDomainSeats[0], unknownDomainSeats[i]);
  }
  for (let i = 1; i < unknownControllerSeats.length; i += 1) {
    uf.join(unknownControllerSeats[0], unknownControllerSeats[i]);
  }
  const correlations = input.correlationEdges === undefined ? [] : input.correlationEdges;
  if (!Array.isArray(correlations) || correlations.length > 4096) {
    throw new TypeError('correlationEdges must be a bounded array');
  }
  for (const edge of correlations) {
    if (!Array.isArray(edge) || edge.length !== 2 ||
        !input.seats.some((seat) => seat.seatId === edge[0]) ||
        !input.seats.some((seat) => seat.seatId === edge[1])) {
      throw new TypeError('correlation edge must reference two known seat IDs');
    }
    uf.join(edge[0], edge[1]);
  }
  const yesDomains = new Set(yesVoters.map((seat) => uf.root(seat.seatId)));
  const yesControllers = new Map();
  for (const seat of yesVoters) {
    const controller = typeof seat.controllerId === 'string' && seat.controllerId.trim()
      ? seat.controllerId.trim() : 'UNKNOWN-CONTROLLER';
    yesControllers.set(controller, (yesControllers.get(controller) || 0) + 1);
  }
  const controllerCap = policy.maxYesPerController === undefined
    ? null : policy.maxYesPerController;
  if (controllerCap !== null &&
      (!Number.isSafeInteger(controllerCap) || controllerCap < 1)) {
    throw new TypeError('maxYesPerController must be a positive integer');
  }
  const controllerCapPassed = controllerCap === null ||
    Array.from(yesControllers.values()).every((count) => count <= controllerCap);

  const reviewers = input.reviewers === undefined ? [] : input.reviewers;
  if (!Array.isArray(reviewers) || reviewers.length > 32) {
    throw new TypeError('reviewers must be a bounded array');
  }
  unique(reviewers.map((reviewer) => {
    requireObject(reviewer, 'reviewer');
    requireId(reviewer.reviewerId, 'reviewer.reviewerId');
    requireId(reviewer.seatId, 'reviewer.seatId');
    if (!input.seats.some((seat) => seat.seatId === reviewer.seatId)) {
      throw new TypeError('reviewer references an unknown seat');
    }
    return reviewer.reviewerId;
  }), 'reviewer IDs');
  const reviewerSeatIds = new Set(reviewers.map((reviewer) => reviewer.seatId));
  const reviewerOverlap = activeVoters.some((seat) => reviewerSeatIds.has(seat.seatId));
  const reviewerSeatsEligible = reviewers.every((reviewer) => {
    const seat = input.seats.find((item) => item.seatId === reviewer.seatId);
    return seat && seat.state === 'ACTIVE' && seat.vote === null;
  });
  const reviewerDomains = new Set(reviewers.filter((reviewer) => {
    const seat = input.seats.find((item) => item.seatId === reviewer.seatId);
    return seat && seat.independenceEvidence === 'VERIFIED' &&
      typeof seat.domainId === 'string' && seat.domainId.trim();
  }).map((reviewer) => uf.root(reviewer.seatId)));
  const proposalRoles = input.proposalRoles || {};
  requireObject(proposalRoles, 'proposalRoles');
  const evidenceProducerSeatIds = proposalRoles.evidenceProducerSeatIds || [];
  const implementerSeatIds = proposalRoles.implementerControlSeatIds || [];
  if (!Array.isArray(evidenceProducerSeatIds) || !Array.isArray(implementerSeatIds)) {
    throw new TypeError('proposal role seat lists must be arrays');
  }
  unique(evidenceProducerSeatIds, 'evidence producer seat IDs');
  unique(implementerSeatIds, 'implementer control seat IDs');
  const roleSeatIds = [
    proposalRoles.authorSeatId,
    proposalRoles.executorSeatId,
    ...evidenceProducerSeatIds,
  ].filter(Boolean);
  if (![...roleSeatIds, ...implementerSeatIds].every((id) =>
    typeof id === 'string' && input.seats.some((seat) => seat.seatId === id))) {
    throw new TypeError('proposalRoles must reference known seat IDs');
  }
  const controllerOf = (seatId) => {
    const seat = input.seats.find((item) => item.seatId === seatId);
    return seat && typeof seat.controllerId === 'string' && seat.controllerId.trim()
      ? seat.controllerId.trim() : null;
  };
  const reviewerControllers = reviewers.map((reviewer) => controllerOf(reviewer.seatId));
  const roleControllers = roleSeatIds.map(controllerOf);
  const unknownReviewerController = reviewerControllers.some((id) => id === null);
  const reviewerControllerSet = new Set(reviewerControllers.filter(Boolean));
  const reviewerControllerUnique = reviewerControllerSet.size === reviewers.length &&
    !unknownReviewerController;
  const reviewerRoleControllerOverlap = reviewerControllers.some((controller) =>
    controller === null || roleControllers.some((roleController) =>
      roleController === null || controller === roleController));
  const blindFirstPass = reviewers.some((reviewer) => reviewer.blindFirstPass === true);
  const implementerDomains = new Set(implementerSeatIds.map((id) => uf.root(id)));
  const reviewerImplementerDomainOverlap = reviewers.some((reviewer) =>
    implementerDomains.has(uf.root(reviewer.seatId)));
  const reviewersQualified = reviewers.length >= policy.reviewerCount &&
    reviewerDomains.size >= policy.reviewerDomainFloor && !reviewerOverlap &&
    reviewerControllerUnique && !reviewerRoleControllerOverlap &&
    reviewerSeatsEligible && (policy.reviewerCount === 0 || blindFirstPass) &&
    !(policy.strategic === true && reviewerImplementerDomainOverlap);

  const checks = {
    fixedDenominatorPreserved: policy.fixedDenominator === input.seats.length,
    lanePrecommitted: laneLockedBeforeAgenda,
    quorumReached: activeVoters.length >= policy.quorum,
    yesThresholdReached: yesVoters.length >= policy.yesThreshold,
    affirmativeDomainFloorReached: yesDomains.size >= policy.yesDomainFloor,
    controllerCapRespected: controllerCapPassed,
    reviewersIndependent: reviewersQualified,
  };
  return {
    label: LABEL,
    authorityConclusion: 'NO_AUTHORITY_CREATED_OR_TESTED',
    model: 'SYNTHETIC_BALLOT_SCENARIO',
    lane: policy.lane,
    checks,
    result: Object.values(checks).every(Boolean) ? 'SCENARIO_PASSES_DECLARED_INPUTS' : 'DEFER_OR_BLOCK',
    counts: {
      fixedDenominator: policy.fixedDenominator,
      activeSlots: eligibleSlots,
      submittedVotes: activeVoters.length,
      yesVotes: yesVoters.length,
      yesIndependentDomains: yesDomains.size,
      suspendedOrRecusedSlots: suspendedOrRecused,
      reviewers: reviewers.length,
      reviewerIndependentDomains: reviewerDomains.size,
    },
    diagnostics: {
      unknownDomainSeats: unknownDomainSeats.sort(),
      unknownControllerSeats: unknownControllerSeats.sort(),
      correlatedYesGroups: Array.from(yesDomains).sort(),
      reviewerOverlap,
      reviewerSeatsEligible,
      reviewerControllerUnique,
      reviewerRoleControllerOverlap,
      blindFirstPass,
      reviewerImplementerDomainOverlap,
      laneSelectionAfterAgendaOrUnproven: !laneLockedBeforeAgenda,
    },
    limitations: [
      'Input evidence flags are synthetic assertions, not authenticated attestations.',
      'This scenario does not select or endorse thresholds or a constitutional lane.',
      'Passing arithmetic does not establish legitimacy, identity, independence, protocol safety, or authority.',
    ],
  };
}

function sweepAvailability(input) {
  requireObject(input, 'availability sweep');
  if (!Array.isArray(input.seats) || !input.seats.length) {
    throw new TypeError('availability sweep requires seat slots');
  }
  const activeIndexes = input.seats.map((seat, index) =>
    seat.state === 'ACTIVE' ? index : -1).filter((index) => index >= 0);
  if (activeIndexes.length > 12) {
    throw new RangeError('availability sweep is bounded to 12 active synthetic seats');
  }
  const outcomesByActiveSlots = new Map();
  let passing = 0;
  let minimumActiveSlotsToPass = null;
  let maximumUnavailableSlotsWhilePassing = null;
  const scenarioCount = 2 ** activeIndexes.length;
  for (let mask = 0; mask < scenarioCount; mask += 1) {
    const unavailable = new Set();
    for (let bit = 0; bit < activeIndexes.length; bit += 1) {
      if (mask & (1 << bit)) unavailable.add(activeIndexes[bit]);
    }
    const seatsForScenario = input.seats.map((seat, index) =>
      unavailable.has(index) ? { ...seat, state: 'UNAVAILABLE', vote: null } : { ...seat });
    const result = analyzeBallotScenario({ ...input, seats: seatsForScenario });
    const activeSlots = result.counts.activeSlots;
    const bucket = outcomesByActiveSlots.get(activeSlots) || { scenarios: 0, passing: 0 };
    bucket.scenarios += 1;
    if (result.result === 'SCENARIO_PASSES_DECLARED_INPUTS') {
      passing += 1;
      bucket.passing += 1;
      minimumActiveSlotsToPass = minimumActiveSlotsToPass === null
        ? activeSlots : Math.min(minimumActiveSlotsToPass, activeSlots);
      const unavailableCount = activeIndexes.length - activeSlots;
      maximumUnavailableSlotsWhilePassing = maximumUnavailableSlotsWhilePassing === null
        ? unavailableCount : Math.max(maximumUnavailableSlotsWhilePassing, unavailableCount);
    }
    outcomesByActiveSlots.set(activeSlots, bucket);
  }
  return {
    label: LABEL,
    authorityConclusion: 'NO_AUTHORITY_CREATED_OR_TESTED',
    model: 'FIXED_DENOMINATOR_AVAILABILITY_SWEEP',
    fixedDenominator: input.policy && input.policy.fixedDenominator,
    activeSeatCountAtStart: activeIndexes.length,
    totalScenarios: scenarioCount,
    passingScenarios: passing,
    blockedOrDeferredScenarios: scenarioCount - passing,
    passingFraction: passing / scenarioCount,
    minimumActiveSlotsToPass,
    maximumUnavailableSlotsWhilePassing,
    outcomesByActiveSlots: Array.from(outcomesByActiveSlots.entries())
      .sort(([left], [right]) => left - right)
      .map(([activeSlots, counts]) => ({ activeSlots, ...counts })),
    limitations: [
      'The sweep varies availability only; ballots, policy, domains, and synthetic evidence flags stay fixed.',
      'This is a bounded scenario sample, not an operational availability forecast.',
      'A passing scenario is not authority, legitimacy, or a protocol safety result.',
    ],
  };
}

function analyzeBftQuorumIntersection(input) {
  requireObject(input, 'BFT scenario');
  const n = input.replicaCount;
  const q = input.quorumSize;
  if (!Number.isSafeInteger(n) || n < 1 || n > 20 ||
      !Number.isSafeInteger(q) || q < 1 || q > n) {
    throw new TypeError('replicaCount and quorumSize are invalid');
  }
  if (!Array.isArray(input.replicaIds) || input.replicaIds.length !== n) {
    throw new TypeError('replicaIds must enumerate the fixed replica set');
  }
  unique(input.replicaIds.map((id) => { requireId(id, 'replica ID'); return id; }), 'replica IDs');
  const replicaSet = new Set(input.replicaIds);
  const certificates = input.certificates === undefined ? [] : input.certificates;
  if (!Array.isArray(certificates) || certificates.length > 128) {
    throw new TypeError('certificates must be a bounded array');
  }
  const allQuorums = [];
  function enumerate(start, selected) {
    if (selected.length === q) {
      allQuorums.push(selected.slice());
      if (allQuorums.length > 256) {
        throw new RangeError('quorum enumeration exceeds the bounded 256-set research limit');
      }
      return;
    }
    for (let index = start; index <= n - (q - selected.length); index += 1) {
      selected.push(input.replicaIds[index]);
      enumerate(index + 1, selected);
      selected.pop();
    }
  }
  enumerate(0, []);
  let exhaustiveMinimumIntersection = q;
  let exhaustiveOrderedPairs = 0;
  for (const first of allQuorums) {
    const firstSet = new Set(first);
    for (const second of allQuorums) {
      let overlap = 0;
      for (const id of second) if (firstSet.has(id)) overlap += 1;
      exhaustiveMinimumIntersection = Math.min(exhaustiveMinimumIntersection, overlap);
      exhaustiveOrderedPairs += 1;
    }
  }
  const normalized = certificates.map((certificate) => {
    if (!Array.isArray(certificate) || certificate.length !== q) {
      throw new TypeError('each certificate must contain exactly quorumSize replicas');
    }
    unique(certificate.map((id) => {
      requireId(id, 'replica ID');
      if (!replicaSet.has(id)) throw new TypeError('certificate references a replica outside the fixed set');
      return id;
    }), 'certificate replica IDs');
    return new Set(certificate);
  });
  const intersections = [];
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      let overlap = 0;
      for (const id of normalized[i]) if (normalized[j].has(id)) overlap += 1;
      intersections.push({ first: i, second: j, overlap });
    }
  }
  return {
    label: LABEL,
    authorityConclusion: 'NO_AUTHORITY_CREATED_OR_TESTED',
    model: 'QUORUM_SET_INTERSECTION_ONLY',
    replicaCount: n,
    quorumSize: q,
    theoreticalMinimumIntersection: Math.max(0, 2 * q - n),
    exhaustiveEnumeration: {
      quorumSetCount: allQuorums.length,
      orderedPairCount: exhaustiveOrderedPairs,
      minimumObservedIntersection: exhaustiveMinimumIntersection,
      matchesSetTheoreticBound: exhaustiveMinimumIntersection === Math.max(0, 2 * q - n),
    },
    certificatePairs: intersections.length,
    pairIntersectionsMeetBound: intersections.every((pair) =>
      pair.overlap >= Math.max(0, 2 * q - n)),
    intersections,
    protocolSafetyConclusion: 'NOT_EVALUATED_PROTOCOL_REQUIRED',
    limitations: [
      'Set intersection is arithmetic only; it is not a consensus protocol.',
      'No locking, view-change, commit, reconfiguration, persistence, or recovery rules are modeled.',
      'No production replica identities, keys, signatures, or certificates are created.',
    ],
  };
}

function analyzeTurnover(input) {
  requireObject(input, 'turnover scenario');
  if (!Array.isArray(input.initialSeats) || !input.initialSeats.length ||
      !Array.isArray(input.epochs) || input.epochs.length > 256 ||
      !Number.isFinite(input.maxReplacementFractionPerEpoch) ||
      input.maxReplacementFractionPerEpoch <= 0 ||
      input.maxReplacementFractionPerEpoch > 1) {
    throw new TypeError('turnover scenario is invalid');
  }
  unique(input.initialSeats.map((id) => { requireId(id, 'initial seat'); return id; }), 'initial seats');
  let current = new Set(input.initialSeats);
  const original = new Set(current);
  const history = [];
  const capViolations = [];
  for (let index = 0; index < input.epochs.length; index += 1) {
    const epoch = input.epochs[index];
    requireObject(epoch, 'epoch');
    if (!Array.isArray(epoch.replacements)) throw new TypeError('epoch replacements must be an array');
    const replacements = epoch.replacements.map((item) => {
      requireObject(item, 'replacement');
      requireId(item.from, 'replacement.from');
      requireId(item.to, 'replacement.to');
      if (!current.has(item.from) || current.has(item.to) || item.from === item.to) {
        throw new TypeError('replacement must remove a current seat and add a new seat');
      }
      return item;
    });
    unique(replacements.map((item) => item.from), 'replacement sources');
    unique(replacements.map((item) => item.to), 'replacement targets');
    const cap = Math.floor(input.initialSeats.length * input.maxReplacementFractionPerEpoch);
    const capPassed = replacements.length <= cap;
    if (!capPassed) {
      capViolations.push(index);
      history.push({ epoch: index, replacements: replacements.length, cap, capPassed });
      continue;
    }
    for (const item of replacements) {
      current.delete(item.from);
      current.add(item.to);
    }
    history.push({ epoch: index, replacements: replacements.length, cap, capPassed });
  }
  const remainingOriginal = Array.from(current).filter((id) => original.has(id)).length;
  return {
    label: LABEL,
    authorityConclusion: 'NO_AUTHORITY_CREATED_OR_TESTED',
    model: 'MULTI_EPOCH_TURNOVER_LIMIT',
    epochs: history,
    allEpochCapsPassed: capViolations.length === 0,
    capViolationEpochs: capViolations,
    finalSeatCount: current.size,
    originalSeatsRemaining: remainingOriginal,
    originalSeatsReplaced: original.size - remainingOriginal,
    allOriginalSeatsReplaced: remainingOriginal === 0,
    antiCaptureGuarantee: 'NONE',
    limitations: [
      'A per-epoch turnover cap does not prevent cumulative replacement across epochs.',
      'No legitimacy, nominator independence, appointment authority, or constitutional protection is modeled.',
    ],
  };
}

module.exports = {
  analyzeBallotScenario,
  analyzeBftQuorumIntersection,
  analyzeTurnover,
  sweepAvailability,
  NON_AUTHORITATIVE: LABEL,
};
