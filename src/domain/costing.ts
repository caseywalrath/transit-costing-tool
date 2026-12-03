import type { BlockSummary } from './blocking';
import { sortServiceDays } from './serviceDays';
import { sortRouteResults, type AnnualCountSource, type CostingRouteDayResult, type CostingRouteResult } from './routeCosting';
import type { BlockingBlock, BlockingScenario, CostingAssumptions, CostingEstimateFactors, Route, Scenario, ServiceDayDefinition, Trip, TripProfile, TripProfileEstimateFactors, ValidationFinding } from './types';

export const MAX_ANNUAL_SERVICE_DAYS = 365;
export const MAX_COSTING_FUTURE_YEARS = 10;
export const MIN_COSTING_YEAR = 1;
export const MAX_COSTING_YEAR = 9999;
export const DEFAULT_COSTING_ESCALATION = 0.03;

/** Editable, Scenario-wide calculation inputs. Persistence metadata is added by Package 5B. */
export interface CostingAssumptionsInput {
  /** Undefined means that the user has not entered a rate yet. */
  enteredRate?: number;
  rateYear: number;
  sourceType: 'user' | 'ntd';
  sourceNote?: string;
  baseServiceYear: number;
  futureYearCount: number;
  annualEscalation: number;
  /** Decision 0051. Used only by an estimated cost basis. */
  estimateFactors?: CostingEstimateFactors;
  /** Decision 0077. The selected Trip Profile's Route factors (draft or saved). Used only by an estimated cost basis. */
  routeEstimateFactors?: { routeId: string; factors: CostingEstimateFactors }[];
}

export interface CostingCalculationContext {
  scenario: Scenario;
  serviceDays: ServiceDayDefinition[];
  blockingScenario: BlockingScenario;
  tripProfile: TripProfile;
  /** Every saved Trip belonging to the selected Blocking Scenario's source Trip Profile. */
  trips: Trip[];
  blocks: BlockingBlock[];
  /** Derived summaries for these Blocks; summaries are never persisted by costing. */
  blockSummaries: BlockSummary[];
  /**
   * Decision 0077. Names for the Route rows; absent names are left out of the rows. Decision 0089 item 41: each Route's own annual service
   * days, which its rows use when the Route is switched on.
   */
  routes?: Route[];
}

export interface CostingCalculationInput extends CostingCalculationContext {
  assumptions: CostingAssumptionsInput;
}

export type CostingFindingSeverity = 'error' | 'warning';
/**
 * Costing reports the shared `ValidationFinding` shape (OV-VAL-01, DS-25). `ruleId` is the former `code`; `entityType` and `entityId`
 * name what the finding is about, and `field` names an assumption field. A Service day that a Trip or Block belongs to is the
 * `serviceDayId` parameter.
 */
export type CostingFinding = ValidationFinding;

/** Entity id for assumptions that are checked before they have been saved or tied to a Scenario. */
const UNSAVED_ASSUMPTIONS_ID = 'costing-assumptions';
const UNKNOWN_SERVICE_DAYS_ID = 'annual-service-days';

function costingFinding(
  ruleId: string,
  severity: CostingFindingSeverity,
  entityType: string,
  entityId: string,
  field?: string,
  parameters?: ValidationFinding['parameters'],
): CostingFinding {
  return { ruleId, severity, entityType, entityId, ...(field ? { field } : {}), messageKey: ruleId, ...(parameters ? { parameters } : {}) };
}

export type CostingBlockExclusionReason =
  | 'block.noRevenueTrips'
  | 'block.summaryMissing'
  | 'block.summaryAmbiguous'
  | 'block.sourceMismatch'
  | 'block.invalid'
  | 'block.connectionIncomplete'
  | 'block.connectionConflict'
  | 'block.connectionSummaryMissing'
  | 'block.platformBoundariesMissing'
  | 'block.platformBoundariesInvalid'
  | 'block.revenueHoursInvalid'
  | 'block.platformHoursInvalid';

export interface CostingBlockExclusion {
  blockId: string;
  blockLabel: string;
  reasonCodes: CostingBlockExclusionReason[];
}

export interface CostingDayExclusions {
  serviceDayId: string;
  serviceDayName: string;
  excludedBlockCount: number;
  unassignedTripCount: number;
  blocks: CostingBlockExclusion[];
}

export interface CostingDailyYearResult {
  serviceYear: number;
  costPerDayUsd: number;
  annualCostUsd: number;
}

export interface CostingDailyResult {
  serviceDayId: string;
  serviceDayName: string;
  serviceDayKind: ServiceDayDefinition['kind'];
  annualServiceDays: number;
  eligibleBlockCount: number;
  excludedBlockCount: number;
  unassignedTripCount: number;
  /** Revenue Trips in the day's eligible Blocks. */
  tripCount?: number;
  /** First departure to last arrival of those Trips, summed (the Block summaries' running hours). */
  runningHoursPerDay?: number;
  revenueHoursPerDay: number;
  platformHoursPerDay: number;
  annualRevenueHours: number;
  annualPlatformHours: number;
  /**
   * Decision 0089 item 41: present and true when a Route of the Scenario is switched on. The hours and costs of the day are then the sum
   * of its Route rows (Unattributed included); `annualServiceDays` stays the Scenario's count.
   */
  usesRouteCounts?: true;
  /** Empty when the rate is not entered. Values retain full calculation precision. */
  yearCosts: CostingDailyYearResult[];
}

export interface CostingYearResult {
  serviceYear: number;
  appliedRateUsdPerRevenueHour: number;
  annualRevenueHours: number;
  annualPlatformHours: number;
  annualCostUsd: number;
}

export type CostingEstimateState = 'invalid' | 'noEstimate' | 'partial' | 'complete';
export type CostingNoEstimateReason = 'noEligibleBlocks' | 'rateMissing';

export interface CostingCalculationResult {
  basis: 'blocked';
  state: CostingEstimateState;
  noEstimateReason?: CostingNoEstimateReason;
  sourceRate?: number;
  sourceRateYear: number;
  annualEscalation: number;
  eligibleBlockCount: number;
  excludedBlockCount: number;
  unassignedTripCount: number;
  findings: CostingFinding[];
  exclusions: CostingDayExclusions[];
  /** No rows are returned for a no-eligible-Block result. */
  dailyRows: CostingDailyResult[];
  yearRows: CostingYearResult[];
  /** Decision 0077. Route rows of the blocked basis. Empty for an invalid result and for a no-eligible-Block result. */
  routeRows: CostingRouteResult[];
}

export interface BlockEligibilityResult {
  eligible: boolean;
  empty: boolean;
  reasonCodes: CostingBlockExclusionReason[];
}

export function selectCostingBlockingScenario(
  scenarioId: string,
  scenarios: BlockingScenario[],
  selectedBlockingScenarioId?: string,
): BlockingScenario | undefined {
  if (!selectedBlockingScenarioId) return undefined;
  const matches = scenarios.filter((scenario) => scenario.id === selectedBlockingScenarioId && scenario.scenarioId === scenarioId);
  return matches.length === 1 ? matches[0] : undefined;
}

export function validateCostingAssumptions(assumptions: CostingAssumptionsInput, scenarioId: string = UNSAVED_ASSUMPTIONS_ID): CostingFinding[] {
  const findings: CostingFinding[] = [];
  const assumptionFinding = (ruleId: string, field: string) => costingFinding(ruleId, 'error', 'costingAssumptions', scenarioId, field);
  if (assumptions.enteredRate !== undefined && (!Number.isFinite(assumptions.enteredRate) || assumptions.enteredRate < 0)) {
    findings.push(assumptionFinding('costing.rateInvalid', 'enteredRate'));
  }
  if (!isCostingYear(assumptions.rateYear)) findings.push(assumptionFinding('costing.rateYearInvalid', 'rateYear'));
  if (!isCostingYear(assumptions.baseServiceYear)) findings.push(assumptionFinding('costing.baseServiceYearInvalid', 'baseServiceYear'));
  if (isCostingYear(assumptions.rateYear) && isCostingYear(assumptions.baseServiceYear) && assumptions.rateYear > assumptions.baseServiceYear) {
    findings.push(assumptionFinding('costing.rateYearAfterBaseServiceYear', 'rateYear'));
  }
  if (!Number.isInteger(assumptions.futureYearCount) || assumptions.futureYearCount < 0 || assumptions.futureYearCount > MAX_COSTING_FUTURE_YEARS) {
    findings.push(assumptionFinding('costing.futureYearCountInvalid', 'futureYearCount'));
  }
  if (isCostingYear(assumptions.baseServiceYear) && Number.isInteger(assumptions.futureYearCount)
    && assumptions.futureYearCount >= 0 && assumptions.baseServiceYear + assumptions.futureYearCount > MAX_COSTING_YEAR) {
    findings.push(assumptionFinding('costing.projectionYearOutOfRange', 'futureYearCount'));
  }
  if (!Number.isFinite(assumptions.annualEscalation) || assumptions.annualEscalation <= -1) {
    findings.push(assumptionFinding('costing.annualEscalationInvalid', 'annualEscalation'));
  }
  if (assumptions.sourceType !== 'user' && assumptions.sourceType !== 'ntd') {
    findings.push(assumptionFinding('costing.sourceTypeInvalid', 'sourceType'));
  }
  if (assumptions.sourceNote !== undefined && typeof assumptions.sourceNote !== 'string') {
    findings.push(assumptionFinding('costing.sourceNoteInvalid', 'sourceNote'));
  }
  if (assumptions.estimateFactors !== undefined) findings.push(...validateEstimateFactors(assumptions.estimateFactors, scenarioId));
  const owned = (assumptions as { tripProfileEstimateFactors?: unknown }).tripProfileEstimateFactors;
  if (owned !== undefined) findings.push(...validateTripProfileEstimateFactors(owned, scenarioId));
  if (assumptions.routeEstimateFactors !== undefined) {
    // Decision 0077: each Route entry holds valid factors, and each Route appears at most once per Trip Profile. A stored record carries
    // entries of several Trip Profiles; a calculation input carries one Profile's entries, without `tripProfileId`.
    const seenRoutes = new Set<string>();
    for (const entry of assumptions.routeEstimateFactors) {
      const key = `${(entry as { tripProfileId?: string }).tripProfileId ?? ''}\u0000${entry.routeId}`;
      if (seenRoutes.has(key)) {
        findings.push(costingFinding('costing.routeEstimateFactorDuplicate', 'error', 'costingAssumptions', scenarioId, 'routeEstimateFactors', { routeId: entry.routeId }));
      }
      seenRoutes.add(key);
      findings.push(...validateEstimateFactors(entry.factors, scenarioId));
    }
  }
  return findings;
}

/** Decision 0062: an array with one entry per Trip Profile, each holding valid factors. */
function validateTripProfileEstimateFactors(entries: unknown, scenarioId: string): CostingFinding[] {
  const invalid = (tripProfileId = '') => costingFinding('costing.tripProfileEstimateFactorsInvalid', 'error', 'costingAssumptions', scenarioId, 'tripProfileEstimateFactors', { tripProfileId });
  if (!Array.isArray(entries)) return [invalid()];
  const findings: CostingFinding[] = [];
  const seen = new Set<string>();
  for (const entry of entries as Array<Partial<TripProfileEstimateFactors> | null>) {
    if (typeof entry !== 'object' || entry === null || typeof entry.tripProfileId !== 'string' || !entry.tripProfileId.trim()
      || typeof entry.factors !== 'object' || entry.factors === null || seen.has(entry.tripProfileId)) {
      findings.push(invalid(typeof entry?.tripProfileId === 'string' ? entry.tripProfileId : ''));
      continue;
    }
    seen.add(entry.tripProfileId);
    findings.push(...validateEstimateFactors(entry.factors, scenarioId));
  }
  return findings;
}

const isFraction = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1;

/** Decision 0051: each typed factor is a fraction from 0 up to but not including 1, and a service day appears once. */
function validateEstimateFactors(factors: CostingEstimateFactors, scenarioId: string): CostingFinding[] {
  const findings: CostingFinding[] = [];
  const invalid = (serviceDayId: string, factor?: 'layover' | 'deadhead') =>
    costingFinding('costing.estimateFactorInvalid', 'error', 'costingAssumptions', scenarioId, 'estimateFactors', { serviceDayId, ...(factor ? { factor } : {}) });
  const checkPair = (pair: { layoverFraction?: unknown; deadheadFraction?: unknown }, serviceDayId: string) => {
    if (pair.layoverFraction !== undefined && !isFraction(pair.layoverFraction)) findings.push(invalid(serviceDayId, 'layover'));
    if (pair.deadheadFraction !== undefined && !isFraction(pair.deadheadFraction)) findings.push(invalid(serviceDayId, 'deadhead'));
  };
  if (typeof factors.allDays !== 'object' || factors.allDays === null || Array.isArray(factors.allDays)) {
    findings.push(invalid('allDays'));
  } else {
    checkPair(factors.allDays, 'allDays');
  }
  if (!Array.isArray(factors.serviceDays)) {
    findings.push(invalid('allDays'));
    return findings;
  }
  const seen = new Set<string>();
  for (const row of factors.serviceDays) {
    if (seen.has(row.serviceDayId)) {
      findings.push(costingFinding('costing.estimateFactorDuplicateDay', 'error', 'costingAssumptions', scenarioId, 'estimateFactors', { serviceDayId: row.serviceDayId }));
    }
    seen.add(row.serviceDayId);
    checkPair(row, row.serviceDayId);
  }
  return findings;
}

export function validatePersistedCostingAssumptions(
  assumptions: CostingAssumptions,
  expectedScenarioId?: string,
): CostingFinding[] {
  const entityId = typeof assumptions.id === 'string' && assumptions.id.trim() ? assumptions.id : expectedScenarioId ?? UNSAVED_ASSUMPTIONS_ID;
  const findings = validateCostingAssumptions(assumptions, entityId);
  const recordFinding = (ruleId: string, field: string) => costingFinding(ruleId, 'error', 'costingAssumptions', entityId, field);
  if (typeof assumptions.id !== 'string' || !assumptions.id.trim()) findings.push(recordFinding('costing.assumptionsIdInvalid', 'id'));
  if (typeof assumptions.scenarioId !== 'string' || !assumptions.scenarioId.trim()
    || (expectedScenarioId !== undefined && assumptions.scenarioId !== expectedScenarioId)) {
    findings.push(recordFinding('costing.assumptionsScenarioInvalid', 'scenarioId'));
  }
  if (assumptions.currencyCode !== 'USD') findings.push(recordFinding('costing.currencyInvalid', 'currencyCode'));
  if (typeof assumptions.createdAt !== 'string' || !assumptions.createdAt.trim()
    || typeof assumptions.updatedAt !== 'string' || !assumptions.updatedAt.trim()) {
    findings.push(recordFinding('costing.assumptionsMetadataInvalid', 'updatedAt'));
  }
  return findings;
}

export function validateAnnualServiceDays(serviceDays: ServiceDayDefinition[], scenarioId?: string): CostingFinding[] {
  const findings: CostingFinding[] = [];
  const ids = new Set<string>();
  let total = 0;
  for (const day of serviceDays) {
    if (ids.has(day.id)) findings.push(costingFinding('costing.duplicateServiceDay', 'error', 'serviceDay', day.id, 'id'));
    ids.add(day.id);
    if (scenarioId !== undefined && day.scenarioId !== scenarioId) {
      findings.push(costingFinding('costing.serviceDayScenarioMismatch', 'error', 'serviceDay', day.id, 'scenarioId'));
    }
    if (!Number.isInteger(day.annualServiceDays) || day.annualServiceDays < 0) {
      findings.push(costingFinding('costing.annualServiceDaysInvalid', 'error', 'serviceDay', day.id, 'annualServiceDays'));
      continue;
    }
    total += day.annualServiceDays;
  }
  if (total > MAX_ANNUAL_SERVICE_DAYS) findings.push(costingFinding('costing.annualServiceDaysExceed365', 'error', 'scenario', scenarioId ?? UNKNOWN_SERVICE_DAYS_ID));
  return findings;
}

export function evaluateBlockEligibility(
  block: BlockingBlock,
  summary: BlockSummary | undefined,
  scenario: Scenario,
  blockingScenario: BlockingScenario,
  serviceDayIds: ReadonlySet<string>,
  matchingSummaryCount = summary ? 1 : 0,
): BlockEligibilityResult {
  if (block.activities.length === 0) return { eligible: false, empty: true, reasonCodes: [] };

  const reasonCodes = new Set<CostingBlockExclusionReason>();
  const revenueActivities = block.activities.filter((activity) => activity.type === 'revenueTrip');
  if (revenueActivities.length === 0) reasonCodes.add('block.noRevenueTrips');
  if (block.scenarioId !== scenario.id || block.blockingScenarioId !== blockingScenario.id || !serviceDayIds.has(block.serviceDayId)) {
    reasonCodes.add('block.sourceMismatch');
  }
  if (matchingSummaryCount === 0 || !summary) reasonCodes.add('block.summaryMissing');
  if (matchingSummaryCount > 1) reasonCodes.add('block.summaryAmbiguous');

  if (summary && matchingSummaryCount === 1) {
    if (!summary.valid) reasonCodes.add('block.invalid');

    const pullOuts = block.activities.filter((activity) => activity.type === 'pullOut');
    const pullIns = block.activities.filter((activity) => activity.type === 'pullIn');
    if (pullOuts.length !== 1 || pullIns.length !== 1) {
      reasonCodes.add(pullOuts.length === 0 || pullIns.length === 0 ? 'block.platformBoundariesMissing' : 'block.platformBoundariesInvalid');
    } else {
      const pullOutTiming = summary.activityTimings.find((timing) => timing.activityId === pullOuts[0].id);
      const pullInTiming = summary.activityTimings.find((timing) => timing.activityId === pullIns[0].id);
      if (pullOutTiming?.startTime === undefined || pullInTiming?.endTime === undefined) {
        reasonCodes.add('block.platformBoundariesInvalid');
      } else if (pullOutTiming.startTime < 0 || pullInTiming.endTime < pullOutTiming.startTime) {
        reasonCodes.add('block.platformBoundariesInvalid');
      }
    }

    const expectedConnectionCount = Math.max(0, revenueActivities.length - 1);
    if (summary.connections.length < expectedConnectionCount) reasonCodes.add('block.connectionSummaryMissing');
    if (summary.connections.some((connection) => connection.status === 'incomplete')) reasonCodes.add('block.connectionIncomplete');
    if (summary.connections.some((connection) => connection.status === 'conflict')) reasonCodes.add('block.connectionConflict');

    if (!Number.isFinite(summary.revenueHours) || summary.revenueHours < 0) reasonCodes.add('block.revenueHoursInvalid');
    if (summary.platformHours === undefined || !Number.isFinite(summary.platformHours) || summary.platformHours < 0) {
      reasonCodes.add('block.platformHoursInvalid');
    }
  }

  return {
    eligible: reasonCodes.size === 0 && revenueActivities.length > 0 && Boolean(summary),
    empty: false,
    reasonCodes: [...reasonCodes],
  };
}

export function calculateCosting(input: CostingCalculationInput): CostingCalculationResult {
  const { scenario, serviceDays, blockSummaries, assumptions } = input;
  const findings = [
    ...validateCostingAssumptions(assumptions, scenario.id),
    ...validateAnnualServiceDays(serviceDays, scenario.id),
    ...validateRouteAnnualServiceDays(input.routes),
    ...costingSourceFindings(input),
  ];
  const serviceDayIds = new Set(serviceDays.map((day) => day.id));

  const coverage = buildCoverage(input, serviceDayIds);
  findings.push(...coverage.multiRouteFindings);
  if (findings.some((finding) => finding.severity === 'error')) {
    return makeResult(input, 'invalid', findings, coverage, [], [], []);
  }
  return calculateCoveredCosting(input, findings, coverage, blockSummaries);
}

/** The errors that make a blocked calculation invalid because its records do not belong together (shared with Decision 0093 item 1.1). */
function costingSourceFindings(input: CostingCalculationContext): CostingFinding[] {
  const { scenario, blockingScenario, tripProfile, serviceDays, blocks, trips } = input;
  const findings: CostingFinding[] = [];
  if (blockingScenario.scenarioId !== scenario.id) findings.push(costingFinding('costing.blockingScenarioMismatch', 'error', 'blockingScenario', blockingScenario.id, 'scenarioId'));
  if (tripProfile.scenarioId !== scenario.id || tripProfile.id !== blockingScenario.tripProfileId) {
    findings.push(costingFinding('costing.tripProfileMismatch', 'error', 'tripProfile', tripProfile.id));
  }

  const serviceDayIds = new Set(serviceDays.map((day) => day.id));
  const tripIds = new Set<string>();
  for (const trip of trips) {
    if (tripIds.has(trip.id)) findings.push(costingFinding('costing.duplicateTrip', 'error', 'trip', trip.id));
    tripIds.add(trip.id);
    if (trip.scenarioId !== scenario.id || trip.tripProfileId !== tripProfile.id || !serviceDayIds.has(trip.serviceDayId)) {
      findings.push(costingFinding('costing.tripSourceMismatch', 'error', 'trip', trip.id, undefined, { serviceDayId: trip.serviceDayId }));
    }
  }

  const seenBlockIds = new Set<string>();
  for (const block of blocks) {
    if (seenBlockIds.has(block.id)) findings.push(costingFinding('costing.duplicateBlock', 'error', 'block', block.id));
    seenBlockIds.add(block.id);
    if (block.scenarioId !== scenario.id || block.blockingScenarioId !== blockingScenario.id || !serviceDayIds.has(block.serviceDayId)) {
      findings.push(costingFinding('costing.blockSourceMismatch', 'error', 'block', block.id, undefined, { serviceDayId: block.serviceDayId }));
    }
  }
  return findings;
}

function calculateCoveredCosting(input: CostingCalculationInput, findings: CostingFinding[], coverage: Coverage, blockSummaries: CostingCalculationInput['blockSummaries']): CostingCalculationResult {
  const { blockingScenario, scenario, serviceDays, assumptions } = input;

  const eligibleBlockCount = coverage.eligibleBlockCount;
  if (eligibleBlockCount === 0) {
    findings.push(costingFinding('costing.noEligibleBlocks', 'warning', 'blockingScenario', blockingScenario.id));
    return makeResult(input, 'noEstimate', findings, coverage, [], [], [], 'noEligibleBlocks');
  }

  // Decision 0089 item 41. The count each Route bucket uses on each day. With a Route switched on, the day's annual figures are the sum of its
  // Route rows; with none switched on, they are the Scenario's count times the day's hours, as before.
  const counts = annualCounts(input.routes, coverage);
  const usesRouteCounts = routeCountsSwitchedOn(input.routes);
  for (const day of serviceDays) {
    const candidates = counts.unattributedCandidates(day);
    if (new Set(candidates.map((candidate) => candidate.count)).size > 1) {
      findings.push(costingFinding('costing.unattributedUsesLargestCount', 'warning', 'serviceDay', day.id, undefined, { serviceDayId: day.id, annualServiceDays: counts.choose(null, day).count }));
    }
  }
  const routeCountNames = [...coverage.routeDays.keys()]
    .filter((routeId): routeId is string => routeId !== null && serviceDays.some((day) => counts.choose(routeId, day).source === 'route'))
    .map((routeId) => input.routes?.find((route) => route.id === routeId)?.name ?? routeId);
  const routeCountsFinding = routeCountsInUseFinding(scenario.id, routeCountNames);
  if (routeCountsFinding) findings.push(routeCountsFinding);
  const bucketsByDay = new Map<string, RouteDayBucket[]>(serviceDays.map((day) => [day.id, routeDayBuckets(coverage, day, counts.choose)]));

  const dailyQuantities = sortServiceDays(serviceDays).map((day) => {
    const row = coverage.days.get(day.id)!;
    const buckets = bucketsByDay.get(day.id)!;
    const annualRevenueHours = usesRouteCounts
      ? buckets.reduce((sum, bucket) => sum + bucket.revenueHoursPerDay * bucket.count, 0)
      : row.revenueHoursPerDay * day.annualServiceDays;
    const annualPlatformHours = usesRouteCounts
      ? buckets.reduce((sum, bucket) => sum + bucket.platformHoursPerDay * bucket.count, 0)
      : row.platformHoursPerDay * day.annualServiceDays;
    return {
      serviceDayId: day.id,
      serviceDayName: day.name,
      serviceDayKind: day.kind,
      annualServiceDays: day.annualServiceDays,
      eligibleBlockCount: row.eligibleBlockCount,
      excludedBlockCount: row.excludedBlocks.length,
      unassignedTripCount: row.unassignedTripCount,
      tripCount: row.tripCount,
      runningHoursPerDay: row.runningSeconds / 3600,
      revenueHoursPerDay: row.revenueHoursPerDay,
      platformHoursPerDay: row.platformHoursPerDay,
      annualRevenueHours,
      annualPlatformHours,
      ...(usesRouteCounts ? { usesRouteCounts: true as const } : {}),
      yearCosts: [] as CostingDailyYearResult[],
    };
  });

  if (assumptions.enteredRate === undefined) {
    findings.push(costingFinding('costing.rateMissing', 'warning', 'costingAssumptions', scenario.id, 'enteredRate'));
    return makeResult(input, 'noEstimate', findings, coverage, dailyQuantities, [], blockedRouteRows(input, coverage, [], counts.choose), 'rateMissing');
  }

  const appliedRates = costingAppliedRates(assumptions);
  if (appliedRates.some(({ rate }) => !Number.isFinite(rate) || rate < 0)) {
    findings.push(costingFinding('costing.adjustedRateInvalid', 'error', 'costingAssumptions', scenario.id, 'annualEscalation'));
    return makeResult(input, 'invalid', findings, coverage, [], [], []);
  }

  const dayCosts = dailyQuantities.map((row) => ({
    ...row,
    yearCosts: appliedRates.map(({ serviceYear, rate }) => ({
      serviceYear,
      costPerDayUsd: row.revenueHoursPerDay * rate,
      annualCostUsd: usesRouteCounts
        ? bucketsByDay.get(row.serviceDayId)!.reduce((sum, bucket) => sum + bucket.revenueHoursPerDay * rate * bucket.count, 0)
        : row.revenueHoursPerDay * rate * row.annualServiceDays,
    })),
  }));
  const yearRows = appliedRates.map(({ serviceYear, rate }) => {
    const annualRevenueHours = dayCosts.reduce((sum, row) => sum + row.annualRevenueHours, 0);
    const annualPlatformHours = dayCosts.reduce((sum, row) => sum + row.annualPlatformHours, 0);
    const annualCostUsd = dayCosts.reduce((sum, row) => sum + row.yearCosts.find((cost) => cost.serviceYear === serviceYear)!.annualCostUsd, 0);
    return { serviceYear, appliedRateUsdPerRevenueHour: rate, annualRevenueHours, annualPlatformHours, annualCostUsd };
  });
  const routeRows = blockedRouteRows(input, coverage, appliedRates, counts.choose);
  const routeDays = routeRows.flatMap((route) => route.days);
  if (dayCosts.some((row) => ![row.revenueHoursPerDay, row.platformHoursPerDay, row.annualRevenueHours, row.annualPlatformHours, ...row.yearCosts.flatMap((cost) => [cost.costPerDayUsd, cost.annualCostUsd])].every(Number.isFinite))
    || yearRows.some((row) => ![row.annualRevenueHours, row.annualPlatformHours, row.annualCostUsd].every(Number.isFinite))
    || routeDays.some((row) => ![row.revenueHoursPerDay, row.platformHoursPerDay, row.annualRevenueHours, row.annualPlatformHours, ...row.yearCosts.flatMap((cost) => [cost.costPerDayUsd, cost.annualCostUsd])].every(Number.isFinite))) {
    findings.push(costingFinding('costing.calculationOverflow', 'error', 'scenario', scenario.id));
    return makeResult(input, 'invalid', findings, coverage, [], [], []);
  }

  const hasExclusions = coverage.excludedBlockCount > 0 || coverage.unassignedTripCount > 0;
  return makeResult(input, hasExclusions ? 'partial' : 'complete', findings, coverage, dayCosts, yearRows, routeRows);
}

/** The rate applied in each service year: the entered rate escalated from its rate year. Requires an entered rate. */
export function costingAppliedRates(assumptions: CostingAssumptionsInput): { serviceYear: number; rate: number }[] {
  const years = Array.from({ length: assumptions.futureYearCount + 1 }, (_, index) => assumptions.baseServiceYear + index);
  return years.map((serviceYear) => ({
    serviceYear,
    rate: assumptions.enteredRate! * Math.pow(1 + assumptions.annualEscalation, serviceYear - assumptions.rateYear),
  }));
}

/**
 * Decision 0077. The year costs of one Route day, from its revenue hours per day. Same fields and expressions as the day rows' year costs.
 */
export function costingYearCostsForDay(revenueHoursPerDay: number, annualServiceDays: number, appliedRates: { serviceYear: number; rate: number }[]): CostingDailyYearResult[] {
  return appliedRates.map(({ serviceYear, rate }) => ({
    serviceYear,
    costPerDayUsd: revenueHoursPerDay * rate,
    annualCostUsd: revenueHoursPerDay * rate * annualServiceDays,
  }));
}

/** Round a displayed number using decimal half-away-from-zero rules. */
export function roundCostingDisplay(value: number, decimalPlaces: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Costing display values must be finite.');
  if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 20) throw new RangeError('Decimal places must be an integer from 0 through 20.');
  const negative = value < 0;
  const [coefficient, exponentText] = Math.abs(value).toString().toLowerCase().split('e');
  const exponent = exponentText ? Number(exponentText) : 0;
  const [whole, fraction = ''] = coefficient.split('.');
  const digits = BigInt(`${whole}${fraction}`);
  const shift = exponent - fraction.length + decimalPlaces;
  let rounded: bigint;
  if (shift >= 0) {
    rounded = digits * (10n ** BigInt(shift));
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    rounded = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }
  const result = Number(rounded) / (10 ** decimalPlaces);
  return negative ? -result : result;
}

interface DayCoverage {
  eligibleBlockCount: number;
  /** The day's totals are added in whole seconds and converted to hours once, so a half-hour tie is not lost to floating-point error. */
  revenueSecondsPerDay: number;
  platformSecondsPerDay: number;
  revenueHoursPerDay: number;
  platformHoursPerDay: number;
  excludedBlocks: CostingBlockExclusion[];
  unassignedTripCount: number;
  tripCount: number;
  runningSeconds: number;
}

/** Decision 0077. One Route's share of one service day. `null` Route is the Unattributed row. */
interface RouteDayCoverage {
  blockCount: number;
  tripCount: number;
  runningSeconds: number;
  revenueSeconds: number;
  platformSeconds: number;
  unassignedTripCount: number;
}

interface Coverage {
  days: Map<string, DayCoverage>;
  exclusions: CostingDayExclusions[];
  eligibleBlockCount: number;
  excludedBlockCount: number;
  unassignedTripCount: number;
  /** Decision 0077. Keyed by Route ID; `null` holds the eligible Blocks whose revenue Trips do not belong to exactly one Route. */
  routeDays: Map<string | null, Map<string, RouteDayCoverage>>;
  /** `costing.multiRouteBlock` warnings, one per multi-route eligible Block. */
  multiRouteFindings: CostingFinding[];
  /** Decision 0089 item 41. The Routes of the eligible multi-Route Blocks on each service day: the candidates of its Unattributed row. */
  unattributedRouteIds: Map<string, Set<string>>;
}

/** Decision 0093 item 1.1. The coverage counts of a Blocking scenario, read without the assumptions: the rate is not part of them. */
export interface BlockedCoverageSummary { sourceErrorCount: number; eligibleBlockCount: number; excludedBlockCount: number; unassignedTripCount: number }
export function summarizeBlockedCoverage(context: CostingCalculationContext): BlockedCoverageSummary {
  const coverage = buildCoverage(context, new Set(context.serviceDays.map((day) => day.id)));
  return {
    // Records that do not belong together make the blocked calculation invalid, so they count against completeness (Decision 0093 item 1.1).
    sourceErrorCount: costingSourceFindings(context).length + coverage.multiRouteFindings.filter((finding) => finding.severity === 'error').length,
    eligibleBlockCount: coverage.eligibleBlockCount,
    excludedBlockCount: coverage.excludedBlockCount,
    unassignedTripCount: coverage.unassignedTripCount,
  };
}

/** Decision 0093 item 1.1. A Blocking scenario is complete when it has eligible Blocks and no excluded Blocks or unassigned Trips. */
export function isBlockedBasisComplete(summary: BlockedCoverageSummary): boolean {
  return summary.sourceErrorCount === 0 && summary.eligibleBlockCount > 0 && summary.excludedBlockCount === 0 && summary.unassignedTripCount === 0;
}

function buildCoverage(input: CostingCalculationContext, serviceDayIds: ReadonlySet<string>): Coverage {
  const days = new Map<string, DayCoverage>(input.serviceDays.map((day) => [day.id, {
    eligibleBlockCount: 0,
    revenueSecondsPerDay: 0,
    platformSecondsPerDay: 0,
    revenueHoursPerDay: 0,
    platformHoursPerDay: 0,
    excludedBlocks: [],
    unassignedTripCount: 0,
    tripCount: 0,
    runningSeconds: 0,
  }]));
  const summariesByBlock = new Map<string, BlockSummary[]>();
  for (const summary of input.blockSummaries) summariesByBlock.set(summary.blockId, [...(summariesByBlock.get(summary.blockId) ?? []), summary]);
  const assignedTripIds = new Set(input.blocks.flatMap((block) => block.activities.flatMap((activity) => activity.type === 'revenueTrip' ? [activity.tripId] : [])));
  const routeIdByTrip = new Map(input.trips.map((trip) => [trip.id, trip.routeId]));
  const routeDays = new Map<string | null, Map<string, RouteDayCoverage>>();
  const routeDay = (routeId: string | null, serviceDayId: string): RouteDayCoverage => {
    const byDay = routeDays.get(routeId) ?? new Map<string, RouteDayCoverage>();
    routeDays.set(routeId, byDay);
    let row = byDay.get(serviceDayId);
    if (!row) {
      row = { blockCount: 0, tripCount: 0, runningSeconds: 0, revenueSeconds: 0, platformSeconds: 0, unassignedTripCount: 0 };
      byDay.set(serviceDayId, row);
    }
    return row;
  };
  const multiRouteFindings: CostingFinding[] = [];
  const unattributedRouteIds = new Map<string, Set<string>>();

  for (const block of input.blocks) {
    const day = days.get(block.serviceDayId);
    if (!day) continue;
    const matchingSummaries = summariesByBlock.get(block.id) ?? [];
    const eligibility = evaluateBlockEligibility(block, matchingSummaries[0], input.scenario, input.blockingScenario, serviceDayIds, matchingSummaries.length);
    if (eligibility.empty) continue;
    if (!eligibility.eligible) {
      day.excludedBlocks.push({ blockId: block.id, blockLabel: block.label, reasonCodes: eligibility.reasonCodes });
      continue;
    }
    const summary = matchingSummaries[0];
    day.eligibleBlockCount += 1;
    // A summary from the Blocking rules carries its whole seconds; one without them (a hand-built summary) gives the seconds behind its hours.
    const revenueSeconds = summary.revenueSeconds ?? Math.round(summary.revenueHours * 3600);
    const platformSeconds = summary.platformSeconds ?? Math.round(summary.platformHours! * 3600);
    day.revenueSecondsPerDay += revenueSeconds;
    day.platformSecondsPerDay += platformSeconds;
    const runningSeconds = Math.round(summary.runningHours * 3600);
    day.runningSeconds += runningSeconds;
    let tripCount = 0;
    // Decision 0077 item 3.2 (interim rule): a Block whose revenue Trips all belong to one Route is that Route's; otherwise it is Unattributed.
    const revenueRouteIds = new Set<string>();
    for (const activity of block.activities) {
      if (activity.type !== 'revenueTrip') continue;
      tripCount += 1;
      const routeId = routeIdByTrip.get(activity.tripId);
      if (routeId !== undefined) revenueRouteIds.add(routeId);
    }
    if (revenueRouteIds.size > 1) {
      multiRouteFindings.push(costingFinding('costing.multiRouteBlock', 'warning', 'block', block.id, undefined, { serviceDayId: block.serviceDayId }));
      unattributedRouteIds.set(block.serviceDayId, new Set([...(unattributedRouteIds.get(block.serviceDayId) ?? []), ...revenueRouteIds]));
    }
    const [onlyRouteId] = revenueRouteIds;
    const attributed = routeDay(revenueRouteIds.size === 1 ? onlyRouteId : null, block.serviceDayId);
    day.tripCount += tripCount;
    attributed.blockCount += 1;
    attributed.tripCount += tripCount;
    attributed.runningSeconds += runningSeconds;
    attributed.revenueSeconds += revenueSeconds;
    attributed.platformSeconds += platformSeconds;
  }
  for (const day of days.values()) { day.revenueHoursPerDay = day.revenueSecondsPerDay / 3600; day.platformHoursPerDay = day.platformSecondsPerDay / 3600; }

  for (const trip of input.trips) {
    if (assignedTripIds.has(trip.id)) continue;
    const day = days.get(trip.serviceDayId);
    if (day) {
      day.unassignedTripCount += 1;
      routeDay(trip.routeId, trip.serviceDayId).unassignedTripCount += 1;
    }
  }

  const exclusions = sortServiceDays(input.serviceDays).map((day) => {
    const row = days.get(day.id)!;
    return {
      serviceDayId: day.id,
      serviceDayName: day.name,
      excludedBlockCount: row.excludedBlocks.length,
      unassignedTripCount: row.unassignedTripCount,
      blocks: row.excludedBlocks,
    };
  });
  return {
    days,
    exclusions,
    eligibleBlockCount: [...days.values()].reduce((sum, day) => sum + day.eligibleBlockCount, 0),
    excludedBlockCount: [...days.values()].reduce((sum, day) => sum + day.excludedBlocks.length, 0),
    unassignedTripCount: [...days.values()].reduce((sum, day) => sum + day.unassignedTripCount, 0),
    routeDays,
    multiRouteFindings,
    unattributedRouteIds,
  };
}

/**
 * Decision 0077. The blocked basis's Route rows, in service-day order within each Route, from the coverage. A Route appears when a Block or a
 * Trip of the Blocking Scenario belongs to it; the Unattributed row (`null`) appears only when it holds an eligible Block. `appliedRates` empty
 * leaves every `yearCosts` empty (a rate is not entered).
 */
function blockedRouteRows(input: CostingCalculationInput, coverage: Coverage, appliedRates: { serviceYear: number; rate: number }[], choose: AnnualCounts['choose']): CostingRouteResult[] {
  const routeNames = new Map((input.routes ?? []).map((route) => [route.id, route.name]));
  const days = sortServiceDays(input.serviceDays);
  return sortRouteResults([...coverage.routeDays.entries()].map(([routeId, byDay]) => ({
    routeId,
    ...(routeId !== null && routeNames.has(routeId) ? { routeName: routeNames.get(routeId) } : {}),
    days: days.map((day): CostingRouteDayResult => {
      const row = byDay.get(day.id) ?? { blockCount: 0, tripCount: 0, runningSeconds: 0, revenueSeconds: 0, platformSeconds: 0, unassignedTripCount: 0 };
      const revenueHoursPerDay = row.revenueSeconds / 3600;
      const platformHoursPerDay = row.platformSeconds / 3600;
      const { count, source } = choose(routeId, day);
      return {
        serviceDayId: day.id,
        serviceDayName: day.name,
        annualServiceDays: count,
        countSource: source,
        blockCount: row.blockCount,
        tripCount: row.tripCount,
        runningHoursPerDay: row.runningSeconds / 3600,
        unassignedTripCount: row.unassignedTripCount,
        revenueHoursPerDay,
        platformHoursPerDay,
        annualRevenueHours: revenueHoursPerDay * count,
        annualPlatformHours: platformHoursPerDay * count,
        yearCosts: costingYearCostsForDay(revenueHoursPerDay, count, appliedRates),
      };
    }),
  })));
}

/** Decision 0089 item 41. The count a bucket uses on one service day, and where it came from. */
export interface AnnualCountChoice { count: number; source: AnnualCountSource }

/** One Route bucket's hours on one service day, with the annual count it uses (Decision 0089 item 41). */
interface RouteDayBucket { revenueHoursPerDay: number; platformHoursPerDay: number; count: number }

interface AnnualCounts {
  /** The count of a Route bucket on a day; `routeId` null is the Unattributed row. */
  choose(routeId: string | null, day: ServiceDayDefinition): AnnualCountChoice;
  /** The counts of the Routes of an Unattributed day's Blocks, from which the row takes the largest. Empty when the day has none. */
  unattributedCandidates(day: ServiceDayDefinition): AnnualCountChoice[];
}

/** A Route's own count for the day when the Route is switched on and has one for that day; otherwise the Scenario's count. */
export function ownOrScenarioCount(route: Route | undefined, day: ServiceDayDefinition): AnnualCountChoice {
  const own = route?.ownAnnualServiceDays;
  if (own?.enabled === true && Object.prototype.hasOwnProperty.call(own.countsByServiceDayId, day.id)) {
    return { count: own.countsByServiceDayId[day.id], source: 'route' };
  }
  return { count: day.annualServiceDays, source: 'scenario' };
}

/** Decision 0089 item 41. True when any Route is switched on; then the annual figures are the sum of the Route rows. */
export function routeCountsSwitchedOn(routes: Route[] | undefined): boolean {
  return (routes ?? []).some((route) => route.ownAnnualServiceDays?.enabled === true);
}

/**
 * Decision 0089 item 41. A switched-on Route's own annual service days: each count a whole number from 0 up, and the counts of the Route
 * total at most 365, as the Scenario's service days are checked. A Route switched off keeps its counts unchecked, because they are not used.
 */
export function validateRouteAnnualServiceDays(routes: Route[] | undefined): CostingFinding[] {
  const findings: CostingFinding[] = [];
  const invalid = (routeId: string, parameters: Record<string, string | number>) => costingFinding('costing.routeAnnualServiceDaysInvalid', 'error', 'route', routeId, 'ownAnnualServiceDays', { routeId, ...parameters });
  for (const route of routes ?? []) {
    const own = route.ownAnnualServiceDays;
    if (own?.enabled !== true) continue;
    let total = 0;
    for (const [serviceDayId, count] of Object.entries(own.countsByServiceDayId)) {
      if (!Number.isInteger(count) || count < 0) findings.push(invalid(route.id, { serviceDayId }));
      total += Number.isFinite(count) ? count : 0;
    }
    if (total > MAX_ANNUAL_SERVICE_DAYS) findings.push(invalid(route.id, { total }));
  }
  return findings;
}

/**
 * Decision 0089 item 41. The warning that names the Routes whose own annual service days a result uses, in name order; undefined when none does.
 */
export function routeCountsInUseFinding(scenarioId: string, routeNames: readonly string[]): CostingFinding | undefined {
  if (routeNames.length === 0) return undefined;
  const names = [...routeNames].sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }));
  return costingFinding('costing.routeCountsInUse', 'warning', 'scenario', scenarioId, undefined, { routes: names.join('; ') });
}

/**
 * Decision 0089 item 41. The Unattributed row uses the largest count among the Routes of its Blocks. A tie goes to a Route's own count, so the
 * row names the source it took. A day with no multi-Route Block uses the Scenario's count.
 */
function annualCounts(routes: Route[] | undefined, coverage: Coverage): AnnualCounts {
  const routeById = new Map((routes ?? []).map((route) => [route.id, route]));
  const unattributedCandidates = (day: ServiceDayDefinition) => [...(coverage.unattributedRouteIds.get(day.id) ?? [])]
    .map((routeId) => ownOrScenarioCount(routeById.get(routeId), day));
  return {
    unattributedCandidates,
    choose: (routeId, day) => {
      if (routeId !== null) return ownOrScenarioCount(routeById.get(routeId), day);
      const candidates = unattributedCandidates(day);
      if (candidates.length === 0) return { count: day.annualServiceDays, source: 'scenario' };
      return candidates.reduce((best, candidate) => (candidate.count > best.count || (candidate.count === best.count && candidate.source === 'route') ? candidate : best));
    },
  };
}

/** The hours and counts of every Route bucket that has rows on one service day (Decision 0089 item 41). */
function routeDayBuckets(coverage: Coverage, day: ServiceDayDefinition, choose: AnnualCounts['choose']): RouteDayBucket[] {
  const buckets: RouteDayBucket[] = [];
  for (const [routeId, byDay] of coverage.routeDays) {
    const row = byDay.get(day.id);
    if (!row) continue;
    buckets.push({ revenueHoursPerDay: row.revenueSeconds / 3600, platformHoursPerDay: row.platformSeconds / 3600, count: choose(routeId, day).count });
  }
  return buckets;
}

function makeResult(
  input: CostingCalculationInput,
  state: CostingEstimateState,
  findings: CostingFinding[],
  coverage: Coverage,
  dailyRows: CostingDailyResult[],
  yearRows: CostingYearResult[],
  routeRows: CostingRouteResult[],
  noEstimateReason?: CostingNoEstimateReason,
): CostingCalculationResult {
  return {
    basis: 'blocked',
    state,
    ...(noEstimateReason ? { noEstimateReason } : {}),
    ...(input.assumptions.enteredRate !== undefined && Number.isFinite(input.assumptions.enteredRate) ? { sourceRate: input.assumptions.enteredRate } : {}),
    sourceRateYear: input.assumptions.rateYear,
    annualEscalation: input.assumptions.annualEscalation,
    eligibleBlockCount: coverage.eligibleBlockCount,
    excludedBlockCount: coverage.excludedBlockCount,
    unassignedTripCount: coverage.unassignedTripCount,
    findings,
    exclusions: coverage.exclusions,
    dailyRows,
    yearRows,
    routeRows,
  };
}

function isCostingYear(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_COSTING_YEAR && value <= MAX_COSTING_YEAR;
}
