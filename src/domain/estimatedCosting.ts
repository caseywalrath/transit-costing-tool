import {
  costingAppliedRates,
  costingYearCostsForDay,
  ownOrScenarioCount,
  routeCountsInUseFinding,
  routeCountsSwitchedOn,
  validateAnnualServiceDays,
  validateCostingAssumptions,
  validateRouteAnnualServiceDays,
  type CostingAssumptionsInput,
  type CostingDailyYearResult,
  type CostingEstimateState,
  type CostingFinding,
} from './costing';
import { sortRouteResults, type CostingRouteDayResult, type CostingRouteResult } from './routeCosting';
import { sortServiceDays } from './serviceDays';
import { tripRunTimeSeconds } from './trips';
import type { CostingAssumptions, CostingEstimateFactors, CostingFactorPair, Route, RouteDirection, RouteEstimateFactors, RoutePattern, Scenario, ServiceDayDefinition, Trip, TripProfile, TripProfileEstimateFactors } from './types';

/**
 * Estimated cost basis (Decision 0051): Revenue Hours and Platform Hours estimated from the running hours of a Trip Profile's Trips and
 * typed layover and deadhead factors, then costed exactly as the blocked basis is. Pure; nothing here is stored.
 *
 *   Revenue = Running ÷ (1 − layover)        Platform = Revenue ÷ (1 − deadhead)
 */

export type CostingFactorSource = 'serviceDay' | 'allDays';
export interface ResolvedDayFactors {
  layoverFraction?: number; layoverSource?: CostingFactorSource;
  deadheadFraction?: number; deadheadSource?: CostingFactorSource;
}

/** Each factor comes from the day's own row, else from All days, independently of the other factor. */
export function resolveDayFactors(factors: CostingEstimateFactors | undefined, serviceDayId: string): ResolvedDayFactors {
  const row = factors?.serviceDays?.find((candidate) => candidate.serviceDayId === serviceDayId);
  const resolved: ResolvedDayFactors = {};
  if (row?.layoverFraction !== undefined) { resolved.layoverFraction = row.layoverFraction; resolved.layoverSource = 'serviceDay'; }
  else if (factors?.allDays?.layoverFraction !== undefined) { resolved.layoverFraction = factors.allDays.layoverFraction; resolved.layoverSource = 'allDays'; }
  if (row?.deadheadFraction !== undefined) { resolved.deadheadFraction = row.deadheadFraction; resolved.deadheadSource = 'serviceDay'; }
  else if (factors?.allDays?.deadheadFraction !== undefined) { resolved.deadheadFraction = factors.allDays.deadheadFraction; resolved.deadheadSource = 'allDays'; }
  return resolved;
}

/** Decision 0077. Where a Route factor comes from: the Route's day row, the Route's All days row, or the Trip Profile's resolution. */
export type RouteFactorSource = 'routeServiceDay' | 'routeAllDays' | CostingFactorSource;
export interface ResolvedRouteDayFactors {
  layoverFraction?: number; layoverSource?: RouteFactorSource;
  deadheadFraction?: number; deadheadSource?: RouteFactorSource;
}

const routeFactorSource = (source: CostingFactorSource): RouteFactorSource => (source === 'serviceDay' ? 'routeServiceDay' : 'routeAllDays');

/**
 * Decision 0077 item 2.2. Each factor independently: the Route's day row, else the Route's All days row, else `profileFactors` resolved by
 * `resolveDayFactors`. `routeFactors` undefined means the Route has no entry.
 */
export function resolveRouteDayFactors(routeFactors: CostingEstimateFactors | undefined, profileFactors: CostingEstimateFactors | undefined, serviceDayId: string): ResolvedRouteDayFactors {
  const fromRoute = resolveDayFactors(routeFactors, serviceDayId);
  const fromProfile = resolveDayFactors(profileFactors, serviceDayId);
  const resolved: ResolvedRouteDayFactors = {};
  if (fromRoute.layoverSource) { resolved.layoverFraction = fromRoute.layoverFraction; resolved.layoverSource = routeFactorSource(fromRoute.layoverSource); }
  else if (fromProfile.layoverSource) { resolved.layoverFraction = fromProfile.layoverFraction; resolved.layoverSource = fromProfile.layoverSource; }
  if (fromRoute.deadheadSource) { resolved.deadheadFraction = fromRoute.deadheadFraction; resolved.deadheadSource = routeFactorSource(fromRoute.deadheadSource); }
  else if (fromProfile.deadheadSource) { resolved.deadheadFraction = fromProfile.deadheadFraction; resolved.deadheadSource = fromProfile.deadheadSource; }
  return resolved;
}

function definedPair(pair: CostingFactorPair | undefined): CostingFactorPair {
  return {
    ...(pair?.layoverFraction !== undefined ? { layoverFraction: pair.layoverFraction } : {}),
    ...(pair?.deadheadFraction !== undefined ? { deadheadFraction: pair.deadheadFraction } : {}),
  };
}

/**
 * Drops rows with no value and rows of days not in `serviceDays`, and sorts the rows in service-day order. Returns `undefined` when nothing
 * is left. Values are not judged here: an invalid value stays so that validation can report it. Used before every save.
 */
export function normalizeEstimateFactors(factors: CostingEstimateFactors | undefined, serviceDays: ServiceDayDefinition[]): CostingEstimateFactors | undefined {
  if (!factors) return undefined;
  const order = new Map(sortServiceDays(serviceDays).map((day, index) => [day.id, index]));
  const rows = (Array.isArray(factors.serviceDays) ? factors.serviceDays : [])
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => order.has(row.serviceDayId) && (row.layoverFraction !== undefined || row.deadheadFraction !== undefined))
    .sort((left, right) => order.get(left.row.serviceDayId)! - order.get(right.row.serviceDayId)! || left.index - right.index)
    .map(({ row }) => ({ serviceDayId: row.serviceDayId, ...definedPair(row) }));
  const allDays = definedPair(factors.allDays);
  if (rows.length === 0 && Object.keys(allDays).length === 0) return undefined;
  return { allDays, serviceDays: rows };
}

/** Where the factors of a Trip Profile come from (Decision 0062): its own entry, the Scenario's shared factors, or nowhere. */
export type EstimateFactorOwner = 'tripProfile' | 'scenario' | 'none';

/** The factors an estimated cost basis of `tripProfileId` uses. An own entry, even an empty one, replaces the Scenario's shared factors. */
export function estimateFactorsForTripProfile(
  assumptions: Pick<CostingAssumptions, 'estimateFactors' | 'tripProfileEstimateFactors'> | undefined,
  tripProfileId: string,
): { factors?: CostingEstimateFactors; owner: EstimateFactorOwner } {
  const own = assumptions?.tripProfileEstimateFactors?.find((entry) => entry.tripProfileId === tripProfileId);
  if (own) return { factors: own.factors, owner: 'tripProfile' };
  if (assumptions?.estimateFactors) return { factors: assumptions.estimateFactors, owner: 'scenario' };
  return { owner: 'none' };
}

/**
 * Returns the entries with `tripProfileId` set to `factors` (an empty set when `factors` is undefined, so the Profile no longer falls back to
 * the Scenario's factors), and drops entries of Trip Profiles not in `tripProfileIds`. Entries keep their order; a new one goes last.
 */
export function setTripProfileEstimateFactors(
  entries: TripProfileEstimateFactors[] | undefined,
  tripProfileId: string,
  factors: CostingEstimateFactors | undefined,
  tripProfileIds: ReadonlySet<string>,
): TripProfileEstimateFactors[] {
  const value = factors ?? { allDays: {}, serviceDays: [] };
  const kept = (entries ?? []).filter((entry) => tripProfileIds.has(entry.tripProfileId));
  return kept.some((entry) => entry.tripProfileId === tripProfileId)
    ? kept.map((entry) => entry.tripProfileId === tripProfileId ? { tripProfileId, factors: value } : entry)
    : [...kept, { tripProfileId, factors: value }];
}

/** Decision 0077. The Route factors of one Trip Profile, in stored order, for the calculation input. */
export function routeEstimateFactorsForTripProfile(assumptions: Pick<CostingAssumptions, 'routeEstimateFactors'> | undefined, tripProfileId: string): { routeId: string; factors: CostingEstimateFactors }[] {
  return (assumptions?.routeEstimateFactors ?? [])
    .filter((entry) => entry.tripProfileId === tripProfileId)
    .map((entry) => ({ routeId: entry.routeId, factors: entry.factors }));
}

/**
 * Decision 0077. Sets the entry of one Trip Profile × Route pair, and drops entries of Trip Profiles or Routes not in the sets. An undefined
 * `factors` removes the pair's entry, so the Route inherits again. A new entry goes last.
 */
export function setRouteEstimateFactors(
  entries: RouteEstimateFactors[] | undefined,
  tripProfileId: string,
  routeId: string,
  factors: CostingEstimateFactors | undefined,
  tripProfileIds: ReadonlySet<string>,
  routeIds: ReadonlySet<string>,
): RouteEstimateFactors[] {
  const kept = (entries ?? []).filter((entry) => tripProfileIds.has(entry.tripProfileId) && routeIds.has(entry.routeId));
  const isPair = (entry: RouteEstimateFactors) => entry.tripProfileId === tripProfileId && entry.routeId === routeId;
  if (factors === undefined) return kept.filter((entry) => !isPair(entry));
  const next: RouteEstimateFactors = { tripProfileId, routeId, factors };
  return kept.some(isPair) ? kept.map((entry) => (isPair(entry) ? next : entry)) : [...kept, next];
}

/**
 * The assumptions after a Trip Profile copy (Decision 0062, extended by Decision 0077): the copy gets the source's own factors and a clone of
 * each of the source's Route entries. Returns `undefined` when the source has neither, so nothing needs writing and the copy uses the
 * Scenario's shared factors, as the source does.
 */
export function assumptionsAfterTripProfileCopy(assumptions: CostingAssumptions | undefined, sourceTripProfileId: string, targetTripProfileId: string, now: string): CostingAssumptions | undefined {
  const own = assumptions?.tripProfileEstimateFactors?.find((entry) => entry.tripProfileId === sourceTripProfileId);
  const routeEntries = (assumptions?.routeEstimateFactors ?? []).filter((entry) => entry.tripProfileId === sourceTripProfileId);
  if (!assumptions || (!own && routeEntries.length === 0)) return undefined;
  const next: CostingAssumptions = { ...assumptions, updatedAt: now };
  if (own) {
    const others = (assumptions.tripProfileEstimateFactors ?? []).filter((entry) => entry.tripProfileId !== targetTripProfileId);
    next.tripProfileEstimateFactors = [...others, { tripProfileId: targetTripProfileId, factors: structuredClone(own.factors) }];
  }
  if (routeEntries.length > 0) {
    const others = (assumptions.routeEstimateFactors ?? []).filter((entry) => entry.tripProfileId !== targetTripProfileId);
    next.routeEstimateFactors = [...others, ...routeEntries.map((entry) => ({ tripProfileId: targetTripProfileId, routeId: entry.routeId, factors: structuredClone(entry.factors) }))];
  }
  return next;
}

/**
 * The assumptions after a Trip Profile is deleted (Decision 0062, extended by Decision 0077 to its Route entries), or `undefined` when the
 * Profile had neither.
 */
export function assumptionsAfterTripProfileDeletion(assumptions: CostingAssumptions | undefined, tripProfileId: string, now: string): CostingAssumptions | undefined {
  const hasOwn = assumptions?.tripProfileEstimateFactors?.some((entry) => entry.tripProfileId === tripProfileId) ?? false;
  const hasRoute = assumptions?.routeEstimateFactors?.some((entry) => entry.tripProfileId === tripProfileId) ?? false;
  if (!assumptions || (!hasOwn && !hasRoute)) return undefined;
  return {
    ...assumptions,
    ...(hasOwn ? { tripProfileEstimateFactors: assumptions.tripProfileEstimateFactors!.filter((entry) => entry.tripProfileId !== tripProfileId) } : {}),
    ...(hasRoute ? { routeEstimateFactors: assumptions.routeEstimateFactors!.filter((entry) => entry.tripProfileId !== tripProfileId) } : {}),
    updatedAt: now,
  };
}

/** Decision 0077. The assumptions after Route deletion: entries of Routes not in `routeIds` (the Routes that remain) are dropped. `undefined` when nothing changes. */
export function assumptionsAfterRouteDeletion(assumptions: CostingAssumptions | undefined, routeIds: ReadonlySet<string>, now: string): CostingAssumptions | undefined {
  const entries = assumptions?.routeEstimateFactors;
  if (!assumptions || !entries?.some((entry) => !routeIds.has(entry.routeId))) return undefined;
  return { ...assumptions, routeEstimateFactors: entries.filter((entry) => routeIds.has(entry.routeId)), updatedAt: now };
}

/** The factors with each service-day row renamed through `serviceDayIds`, for Scenario copies and import as a copy. */
export function remapEstimateFactorDays(factors: CostingEstimateFactors, serviceDayIds: ReadonlyMap<string, string>): CostingEstimateFactors {
  return { ...factors, serviceDays: factors.serviceDays.map((row) => ({ ...row, serviceDayId: serviceDayIds.get(row.serviceDayId) ?? row.serviceDayId })) };
}

/** Trip-Profile-owned factors with Trip Profile and service-day IDs renamed, for Scenario copies and import as a copy (Decision 0062). */
export function remapTripProfileEstimateFactors(entries: TripProfileEstimateFactors[], tripProfileIds: ReadonlyMap<string, string>, serviceDayIds: ReadonlyMap<string, string>): TripProfileEstimateFactors[] {
  return entries.map((entry) => ({ tripProfileId: tripProfileIds.get(entry.tripProfileId) ?? entry.tripProfileId, factors: remapEstimateFactorDays(entry.factors, serviceDayIds) }));
}

/** Decision 0077. Route factors with Trip Profile, Route and service-day IDs renamed, for Scenario copies and import as a copy. */
export function remapRouteEstimateFactors(entries: RouteEstimateFactors[], tripProfileIds: ReadonlyMap<string, string>, routeIds: ReadonlyMap<string, string>, serviceDayIds: ReadonlyMap<string, string>): RouteEstimateFactors[] {
  return entries.map((entry) => ({
    tripProfileId: tripProfileIds.get(entry.tripProfileId) ?? entry.tripProfileId,
    routeId: routeIds.get(entry.routeId) ?? entry.routeId,
    factors: remapEstimateFactorDays(entry.factors, serviceDayIds),
  }));
}

/** One direction of a Route on one service day, as the implied-service check sees it (Decision 0062). */
export interface ImpliedDirectionService {
  /** The Direction ID of the Patterns, or the Pattern ID when a legacy Pattern has no Direction. */
  directionKey: string;
  tripCount: number;
  meanRunSeconds: number;
  /** The median gap between consecutive first departures of the direction. Undefined with fewer than two distinct departures. */
  headwaySeconds?: number;
}
/** What a layover % implies for one Route on one service day. Derived and never stored. */
export interface ImpliedRouteService {
  routeId: string;
  routeName?: string;
  directions: ImpliedDirectionService[];
  /** The mean run time of each direction, added: the running part of one cycle through every direction. */
  roundTripRunSeconds: number;
  /** The total run time of the Route's Trips on the day, in hours (Decision 0063). */
  runningHours: number;
  /** `roundTripRunSeconds ÷ (1 − layover)`. Undefined without a layover factor. */
  roundTripWithLayoverSeconds?: number;
  /** Σ over directions of (mean run ÷ (1 − layover)) ÷ headway. Undefined without a layover factor or a headway in any direction. */
  impliedVehicles?: number;
  /** The layover factor used for this Route (Decision 0077: the Route's resolved factor when the caller gives one per Route). */
  layoverFraction?: number;
  /** Where `layoverFraction` came from, when the caller gives a source. */
  layoverSource?: RouteFactorSource;
  /** Decision 0093 item 5.2: the cycles of the Route on the day. Out-and-back first, then the loops. Never empty. */
  cycles: ImpliedCycle[];
}

/**
 * One cycle of a Route on one service day (Decision 0093 item 5.2). Each loop direction is its own cycle; the other directions together
 * form one out-and-back cycle. Derived and never stored.
 */
export interface ImpliedCycle {
  kind: 'loop' | 'outAndBack';
  /** The `directionKey`s of the directions in the cycle. */
  directionKeys: string[];
  /** A loop's direction name, else "Loop {n}" by its order among the loops; "Out and back" for the out-and-back cycle. */
  label: string;
  /** The mean run of a loop, or the sum of the mean runs of the out-and-back directions (Decision 0093 item 5.3). */
  runSeconds: number;
  /** A loop's median headway, or the out-and-back directions' headway when they all share one. Omitted otherwise. */
  headwaySeconds?: number;
  /** The running hours of the Trips of the cycle's directions on the day. */
  runningHours: number;
}

/** A layover for every Route, or one per Route with its source (Decision 0077). */
export type ImpliedLayover = number | undefined | ((routeId: string) => { fraction?: number; source?: RouteFactorSource });

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Decision 0093 item 5.1. A Pattern is a loop when its first and last points (by sequence) are at the same Node. */
function patternIsLoop(pattern: RoutePattern | undefined): boolean {
  if (!pattern || pattern.points.length === 0) return false;
  const points = [...pattern.points].sort((left, right) => left.sequence - right.sequence);
  return points[0].nodeId === points[points.length - 1].nodeId;
}

/**
 * Decision 0093 items 5.2 and 5.3: the cycles of one Route on one day. Each loop direction is its own cycle, in the order given; the other
 * directions together form one out-and-back cycle, which comes first. `names` supplies the loops' direction names.
 */
function impliedCycles(directions: ImpliedDirectionService[], isLoop: (directionKey: string) => boolean, names: RouteDirection[]): ImpliedCycle[] {
  const hoursOf = (direction: ImpliedDirectionService) => (direction.meanRunSeconds * direction.tripCount) / 3600;
  const cycles: ImpliedCycle[] = [];
  const outAndBack = directions.filter((direction) => !isLoop(direction.directionKey));
  if (outAndBack.length) {
    const headways = outAndBack.map((direction) => direction.headwaySeconds);
    const shared = headways.every((headway) => headway !== undefined && headway === headways[0]) ? headways[0] : undefined;
    cycles.push({
      kind: 'outAndBack',
      directionKeys: outAndBack.map((direction) => direction.directionKey),
      label: 'Out and back',
      runSeconds: outAndBack.reduce((sum, direction) => sum + direction.meanRunSeconds, 0),
      ...(shared !== undefined ? { headwaySeconds: shared } : {}),
      runningHours: outAndBack.reduce((sum, direction) => sum + hoursOf(direction), 0),
    });
  }
  // Loops follow the Route's direction order (`sequence`), then the key, so rows and "Loop {n}" do not depend on generated IDs.
  const sequenceOf = (key: string) => names.find((item) => item.id === key)?.sequence ?? Number.POSITIVE_INFINITY;
  const loops = directions.filter((direction) => isLoop(direction.directionKey))
    .sort((left, right) => sequenceOf(left.directionKey) - sequenceOf(right.directionKey) || left.directionKey.localeCompare(right.directionKey));
  loops.forEach((direction, index) => {
    const name = names.find((item) => item.id === direction.directionKey)?.name?.trim();
    cycles.push({
      kind: 'loop',
      directionKeys: [direction.directionKey],
      label: name || `Loop ${index + 1}`,
      runSeconds: direction.meanRunSeconds,
      ...(direction.headwaySeconds !== undefined ? { headwaySeconds: direction.headwaySeconds } : {}),
      runningHours: hoursOf(direction),
    });
  });
  return cycles;
}

/**
 * The cycle and vehicles a layover factor implies for the Trips of one service day, per Route (Decision 0062). Trips without a usable run
 * time are left out. Directions are listed in order of their key; Routes in order of name, then ID. Decision 0093 item 5: each Route's
 * `cycles` split its directions into loops and one out-and-back cycle, named from `directions`.
 */
export function deriveImpliedService(
  trips: Trip[],
  patterns: RoutePattern[],
  layover: ImpliedLayover,
  routes: Route[] = [],
  directions: RouteDirection[] = [],
): ImpliedRouteService[] {
  const usable = (fraction: number | undefined) => fraction !== undefined && Number.isFinite(fraction) && fraction >= 0 && fraction < 1 ? fraction : undefined;
  const layoverOf = (routeId: string) => typeof layover === 'function' ? layover(routeId) : { fraction: layover };
  const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]));
  const routeName = new Map(routes.map((route) => [route.id, route.name]));
  const byRoute = new Map<string, Map<string, { runs: number[]; departures: number[] }>>();
  // Decision 0093 item 5.1: the directions of each Route that hold a Pattern which is not a loop. Every Trip of the day counts here, so a
  // Trip without a usable run time still decides the direction it belongs to.
  const notLoop = new Map<string, Set<string>>();
  for (const trip of trips) {
    const pattern = patternById.get(trip.patternId);
    const directionKey = pattern?.directionId ?? trip.patternId;
    if (!patternIsLoop(pattern)) {
      const keys = notLoop.get(trip.routeId) ?? new Set<string>();
      notLoop.set(trip.routeId, keys);
      keys.add(directionKey);
    }
    const run = tripRunTimeSeconds(trip);
    if (run === undefined) continue;
    const routeDirections = byRoute.get(trip.routeId) ?? new Map();
    byRoute.set(trip.routeId, routeDirections);
    const direction = routeDirections.get(directionKey) ?? { runs: [], departures: [] };
    routeDirections.set(directionKey, direction);
    direction.runs.push(run);
    direction.departures.push([...trip.stopTimes].sort((left, right) => left.sequence - right.sequence)[0].time);
  }
  return [...byRoute.entries()]
    .map(([routeId, routeDirections]): ImpliedRouteService => {
      const listed = [...routeDirections.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([directionKey, value]): ImpliedDirectionService => {
        const departures = [...value.departures].sort((left, right) => left - right);
        const gaps = departures.slice(1).map((time, index) => time - departures[index]).filter((gap) => gap > 0);
        const headwaySeconds = median(gaps);
        return {
          directionKey, tripCount: value.runs.length, meanRunSeconds: value.runs.reduce((sum, run) => sum + run, 0) / value.runs.length,
          ...(headwaySeconds !== undefined ? { headwaySeconds } : {}),
        };
      });
      const roundTripRunSeconds = listed.reduce((sum, direction) => sum + direction.meanRunSeconds, 0);
      const runningHours = listed.reduce((sum, direction) => sum + direction.meanRunSeconds * direction.tripCount, 0) / 3600;
      const routeNotLoop = notLoop.get(routeId);
      const route: ImpliedRouteService = {
        routeId, ...(routeName.has(routeId) ? { routeName: routeName.get(routeId) } : {}), directions: listed, roundTripRunSeconds, runningHours,
        cycles: impliedCycles(listed, (directionKey) => !routeNotLoop?.has(directionKey), directions),
      };
      const chosen = layoverOf(routeId);
      if (chosen.source !== undefined) route.layoverSource = chosen.source;
      const usableLayover = usable(chosen.fraction);
      if (usableLayover === undefined) return route;
      route.layoverFraction = usableLayover;
      route.roundTripWithLayoverSeconds = roundTripRunSeconds / (1 - usableLayover);
      if (listed.every((direction) => direction.headwaySeconds !== undefined)) {
        route.impliedVehicles = listed.reduce((sum, direction) => sum + direction.meanRunSeconds / (1 - usableLayover) / direction.headwaySeconds!, 0);
      }
      return route;
    })
    .sort((left, right) => (left.routeName ?? '').localeCompare(right.routeName ?? '') || left.routeId.localeCompare(right.routeId));
}

/**
 * `patterns` and `routes` are optional; without patterns, `impliedService` is not derived. `directions` (Decision 0093 item 5.1) only names
 * the loops of `impliedService`; the cycles themselves do not need it.
 */
export interface EstimatedCostingContext { scenario: Scenario; serviceDays: ServiceDayDefinition[]; tripProfile: TripProfile; trips: Trip[]; patterns?: RoutePattern[]; routes?: Route[]; directions?: RouteDirection[] }
export interface EstimatedCostingInput extends EstimatedCostingContext { assumptions: CostingAssumptionsInput }

export interface EstimatedCostingDailyResult {
  serviceDayId: string; serviceDayName: string; serviceDayKind: ServiceDayDefinition['kind']; annualServiceDays: number;
  tripCount: number; tripsWithoutRunTimeCount: number;
  runningHoursPerDay: number; annualRunningHours: number;
  factors: ResolvedDayFactors;
  /** Decision 0062. Present when the context carries the Patterns. */
  impliedService?: ImpliedRouteService[];
  revenueHoursPerDay?: number; platformHoursPerDay?: number;
  annualRevenueHours?: number; annualPlatformHours?: number;
  /** Decision 0089 item 41: present and true when a Route is switched on. The day's annual figures are then the sum of its Route rows. */
  usesRouteCounts?: true;
  yearCosts: CostingDailyYearResult[]; // empty without a rate or without revenue hours
}
export interface EstimatedCostingYearResult {
  serviceYear: number; appliedRateUsdPerRevenueHour: number;
  annualRunningHours: number; annualRevenueHours: number; annualPlatformHours?: number; annualCostUsd: number;
}
export type EstimatedCostingNoEstimateReason = 'noTrips' | 'layoverFactorMissing' | 'rateMissing';
export interface EstimatedCostingCalculationResult {
  basis: 'estimated'; tripProfileId: string;
  state: CostingEstimateState; noEstimateReason?: EstimatedCostingNoEstimateReason;
  sourceRate?: number; sourceRateYear: number; annualEscalation: number;
  tripCount: number; tripsWithoutRunTimeCount: number;
  findings: CostingFinding[];
  dailyRows: EstimatedCostingDailyResult[]; yearRows: EstimatedCostingYearResult[];
  /** Decision 0077. One row per Route with Trips on the Trip Profile. Empty for an invalid result. */
  routeRows: CostingRouteResult[];
}

/** Whole seconds of one Trip Profile's Trips, per Route and service day, with the Trip counts. */
interface DayQuantities { seconds: number; tripCount: number; withoutRunTime: number }

/** Decision 0077 item 3.5. A factor that comes from a Route's own row, or from its All days row. */
const isRouteFactorSource = (source: RouteFactorSource | undefined) => source === 'routeServiceDay' || source === 'routeAllDays';

/** The sum of the values, or undefined when any value is undefined (the rule of a day's hours over its Route rows). */
function sumDefined(values: (number | undefined)[]): number | undefined {
  if (values.some((value) => value === undefined)) return undefined;
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

function finding(
  ruleId: string,
  severity: CostingFinding['severity'],
  entityType: string,
  entityId: string,
  field?: string,
  parameters?: CostingFinding['parameters'],
): CostingFinding {
  return { ruleId, severity, entityType, entityId, ...(field ? { field } : {}), messageKey: ruleId, ...(parameters ? { parameters } : {}) };
}

export function calculateEstimatedCosting(input: EstimatedCostingInput): EstimatedCostingCalculationResult {
  const { scenario, serviceDays, tripProfile, trips, assumptions } = input;
  const findings = [
    ...validateCostingAssumptions(assumptions, scenario.id),
    ...validateAnnualServiceDays(serviceDays, scenario.id),
    ...validateRouteAnnualServiceDays(input.routes),
  ];
  if (tripProfile.scenarioId !== scenario.id) findings.push(finding('costing.tripProfileMismatch', 'error', 'tripProfile', tripProfile.id));
  const serviceDayIds = new Set(serviceDays.map((day) => day.id));
  const tripIds = new Set<string>();
  for (const trip of trips) {
    if (tripIds.has(trip.id)) findings.push(finding('costing.duplicateTrip', 'error', 'trip', trip.id));
    tripIds.add(trip.id);
    if (trip.scenarioId !== scenario.id || trip.tripProfileId !== tripProfile.id || !serviceDayIds.has(trip.serviceDayId)) {
      findings.push(finding('costing.tripSourceMismatch', 'error', 'trip', trip.id, undefined, { serviceDayId: trip.serviceDayId }));
    }
  }

  const result = (state: CostingEstimateState, dailyRows: EstimatedCostingDailyResult[], yearRows: EstimatedCostingYearResult[], reason?: EstimatedCostingNoEstimateReason, routeRows: CostingRouteResult[] = []): EstimatedCostingCalculationResult => ({
    basis: 'estimated',
    tripProfileId: tripProfile.id,
    state,
    ...(reason ? { noEstimateReason: reason } : {}),
    ...(assumptions.enteredRate !== undefined && Number.isFinite(assumptions.enteredRate) ? { sourceRate: assumptions.enteredRate } : {}),
    sourceRateYear: assumptions.rateYear,
    annualEscalation: assumptions.annualEscalation,
    tripCount: trips.length,
    tripsWithoutRunTimeCount: dailyRows.reduce((sum, row) => sum + row.tripsWithoutRunTimeCount, 0),
    findings,
    dailyRows,
    yearRows,
    routeRows,
  });
  if (findings.some((item) => item.severity === 'error')) return result('invalid', [], []);

  for (const row of assumptions.estimateFactors?.serviceDays ?? []) {
    if (!serviceDayIds.has(row.serviceDayId)) {
      findings.push(finding('costing.estimateFactorUnknownDay', 'warning', 'costingAssumptions', scenario.id, 'estimateFactors', { serviceDayId: row.serviceDayId }));
    }
  }

  // Whole seconds are added per day and converted to hours once, so hours stay exact (as the blocked basis does).
  const sortedDays = sortServiceDays(serviceDays);
  const perDay = new Map<string, DayQuantities>(sortedDays.map((day) => [day.id, { seconds: 0, tripCount: 0, withoutRunTime: 0 }]));
  // Decision 0077: the same quantities for each Route, by service day.
  const perRouteDay = new Map<string, Map<string, DayQuantities>>();
  let tripsWithRunTime = 0;
  const tripsByDay = new Map<string, Trip[]>();
  for (const trip of trips) {
    const dayTrips = tripsByDay.get(trip.serviceDayId);
    if (dayTrips) dayTrips.push(trip); else tripsByDay.set(trip.serviceDayId, [trip]);
    const day = perDay.get(trip.serviceDayId)!;
    const routeDays = perRouteDay.get(trip.routeId) ?? new Map<string, DayQuantities>();
    perRouteDay.set(trip.routeId, routeDays);
    const routeQuantities = routeDays.get(trip.serviceDayId) ?? { seconds: 0, tripCount: 0, withoutRunTime: 0 };
    routeDays.set(trip.serviceDayId, routeQuantities);
    day.tripCount += 1;
    routeQuantities.tripCount += 1;
    const seconds = tripRunTimeSeconds(trip);
    if (seconds === undefined) { day.withoutRunTime += 1; routeQuantities.withoutRunTime += 1; continue; }
    day.seconds += seconds;
    routeQuantities.seconds += seconds;
    tripsWithRunTime += 1;
  }

  // Decision 0077 item 2.2: each Route's factors, per service day. A Route with no entry inherits the Trip Profile's factors.
  const routeEntryFactors = new Map((assumptions.routeEstimateFactors ?? []).map((entry) => [entry.routeId, entry.factors]));
  const routeNames = new Map((input.routes ?? []).map((route) => [route.id, route.name]));
  const routeById = new Map((input.routes ?? []).map((route) => [route.id, route]));
  // Decision 0089 item 41. With a Route switched on, each day's annual figures are the sum of its Route rows; the rows use each Route's own count.
  const usesRouteCounts = routeCountsSwitchedOn(input.routes);
  const routeRows: CostingRouteResult[] = sortRouteResults([...perRouteDay.keys()].map((routeId) => ({
    routeId,
    ...(routeNames.has(routeId) ? { routeName: routeNames.get(routeId) } : {}),
    days: sortedDays.map((day): CostingRouteDayResult => {
      const quantities = perRouteDay.get(routeId)!.get(day.id) ?? { seconds: 0, tripCount: 0, withoutRunTime: 0 };
      const runningHoursPerDay = quantities.seconds / 3600;
      const factors = resolveRouteDayFactors(routeEntryFactors.get(routeId), assumptions.estimateFactors, day.id);
      const choice = ownOrScenarioCount(routeById.get(routeId), day);
      const row: CostingRouteDayResult = {
        serviceDayId: day.id,
        serviceDayName: day.name,
        annualServiceDays: choice.count,
        countSource: choice.source,
        tripCount: quantities.tripCount,
        tripsWithoutRunTimeCount: quantities.withoutRunTime,
        runningHoursPerDay,
        factors,
        yearCosts: [],
      };
      if (quantities.seconds === 0) {
        row.revenueHoursPerDay = 0;
        row.platformHoursPerDay = 0;
      } else if (factors.layoverFraction !== undefined) {
        row.revenueHoursPerDay = runningHoursPerDay / (1 - factors.layoverFraction);
        if (factors.deadheadFraction !== undefined) row.platformHoursPerDay = row.revenueHoursPerDay / (1 - factors.deadheadFraction);
      }
      if (row.revenueHoursPerDay !== undefined) row.annualRevenueHours = row.revenueHoursPerDay * choice.count;
      if (row.platformHoursPerDay !== undefined) row.annualPlatformHours = row.platformHoursPerDay * choice.count;
      return row;
    }),
  })));
  const routeCountsFinding = routeCountsInUseFinding(scenario.id, routeRows
    .filter((route) => route.days.some((day) => day.countSource === 'route'))
    .map((route) => route.routeName ?? route.routeId ?? ''));
  if (routeCountsFinding) findings.push(routeCountsFinding);

  const dailyRows: EstimatedCostingDailyResult[] = sortedDays.map((day, index) => {
    const quantities = perDay.get(day.id)!;
    const runningHoursPerDay = quantities.seconds / 3600;
    const factors = resolveDayFactors(assumptions.estimateFactors, day.id);
    const dayRouteRows = routeRows.map((route) => route.days[index]);
    const row: EstimatedCostingDailyResult = {
      serviceDayId: day.id,
      serviceDayName: day.name,
      serviceDayKind: day.kind,
      annualServiceDays: day.annualServiceDays,
      tripCount: quantities.tripCount,
      tripsWithoutRunTimeCount: quantities.withoutRunTime,
      runningHoursPerDay,
      annualRunningHours: usesRouteCounts
        ? dayRouteRows.reduce((sum, route) => sum + route.runningHoursPerDay! * route.annualServiceDays, 0)
        : runningHoursPerDay * day.annualServiceDays,
      factors,
      ...(input.patterns ? { impliedService: deriveImpliedService(tripsByDay.get(day.id) ?? [], input.patterns, (routeId) => {
        // Decision 0077: each Route's implied service uses that Route's resolved layover, as its cost row does.
        const resolved = routeRows.find((route) => route.routeId === routeId)?.days[index]?.factors;
        return resolved ? { fraction: resolved.layoverFraction, source: resolved.layoverSource } : { fraction: factors.layoverFraction, source: factors.layoverSource };
      }, input.routes, input.directions) } : {}),
      yearCosts: [],
    };
    // Decision 0077 item 3.5: a day where no Route factor applies keeps the Trip Profile computation unchanged. Otherwise the day is the sum of its Route rows.
    if (dayRouteRows.some((route) => isRouteFactorSource(route.factors?.layoverSource) || isRouteFactorSource(route.factors?.deadheadSource))) {
      row.revenueHoursPerDay = sumDefined(dayRouteRows.map((route) => route.revenueHoursPerDay));
      row.platformHoursPerDay = sumDefined(dayRouteRows.map((route) => route.platformHoursPerDay));
    } else if (quantities.seconds === 0) {
      row.revenueHoursPerDay = 0;
      row.platformHoursPerDay = 0;
    } else if (factors.layoverFraction !== undefined) {
      row.revenueHoursPerDay = runningHoursPerDay / (1 - factors.layoverFraction);
      if (factors.deadheadFraction !== undefined) row.platformHoursPerDay = row.revenueHoursPerDay / (1 - factors.deadheadFraction);
    }
    if (usesRouteCounts) row.usesRouteCounts = true;
    if (row.revenueHoursPerDay !== undefined) {
      row.annualRevenueHours = usesRouteCounts ? sumDefined(dayRouteRows.map((route) => route.annualRevenueHours)) : row.revenueHoursPerDay * day.annualServiceDays;
    }
    if (row.platformHoursPerDay !== undefined) {
      row.annualPlatformHours = usesRouteCounts ? sumDefined(dayRouteRows.map((route) => route.annualPlatformHours)) : row.platformHoursPerDay * day.annualServiceDays;
    }
    return row;
  });

  // Findings are emitted per service day, layover first, after the rows exist (as before). A factor is missing when a Route with running time lacks it.
  sortedDays.forEach((day, index) => {
    const dayRouteRows = routeRows.map((route) => route.days[index]);
    if (dayRouteRows.some((route) => route.runningHoursPerDay! > 0 && route.factors!.layoverFraction === undefined)) {
      findings.push(finding('costing.layoverFactorMissing', 'warning', 'serviceDay', day.id, 'estimateFactors', { serviceDayId: day.id }));
    }
    if (dayRouteRows.some((route) => route.runningHoursPerDay! > 0 && route.factors!.deadheadFraction === undefined)) {
      findings.push(finding('costing.deadheadFactorMissing', 'warning', 'serviceDay', day.id, 'estimateFactors', { serviceDayId: day.id }));
    }
  });

  if (tripsWithRunTime === 0) {
    findings.push(finding('costing.noTrips', 'warning', 'tripProfile', tripProfile.id));
    return result('noEstimate', dailyRows, [], 'noTrips', routeRows);
  }
  if (dailyRows.some((row) => row.revenueHoursPerDay === undefined)) return result('noEstimate', dailyRows, [], 'layoverFactorMissing', routeRows);
  if (assumptions.enteredRate === undefined) {
    findings.push(finding('costing.rateMissing', 'warning', 'costingAssumptions', scenario.id, 'enteredRate'));
    return result('noEstimate', dailyRows, [], 'rateMissing', routeRows);
  }

  const appliedRates = costingAppliedRates(assumptions);
  if (appliedRates.some(({ rate }) => !Number.isFinite(rate) || rate < 0)) {
    findings.push(finding('costing.adjustedRateInvalid', 'error', 'costingAssumptions', scenario.id, 'annualEscalation'));
    return result('invalid', [], []);
  }

  const costedRows = dailyRows.map((row, index) => {
    // Decision 0089 item 41: with a Route switched on, a day's cost is the sum of its Route rows' costs at their own counts.
    const dayRouteRows = routeRows.map((route) => route.days[index]);
    return {
      ...row,
      yearCosts: appliedRates.map(({ serviceYear, rate }) => ({
        serviceYear,
        costPerDayUsd: row.revenueHoursPerDay! * rate,
        annualCostUsd: usesRouteCounts
          ? dayRouteRows.reduce((sum, route) => sum + route.revenueHoursPerDay! * rate * route.annualServiceDays, 0)
          : row.revenueHoursPerDay! * rate * row.annualServiceDays,
      })),
    };
  });
  const platformKnown = costedRows.every((row) => row.annualPlatformHours !== undefined);
  const yearRows: EstimatedCostingYearResult[] = appliedRates.map(({ serviceYear, rate }) => ({
    serviceYear,
    appliedRateUsdPerRevenueHour: rate,
    annualRunningHours: costedRows.reduce((sum, row) => sum + row.annualRunningHours, 0),
    annualRevenueHours: costedRows.reduce((sum, row) => sum + row.annualRevenueHours!, 0),
    ...(platformKnown ? { annualPlatformHours: costedRows.reduce((sum, row) => sum + row.annualPlatformHours!, 0) } : {}),
    annualCostUsd: costedRows.reduce((sum, row) => sum + row.yearCosts.find((cost) => cost.serviceYear === serviceYear)!.annualCostUsd, 0),
  }));
  // Decision 0077: the Route rows carry the same year costs as the day rows, from each Route day's revenue hours.
  const costedRouteRows: CostingRouteResult[] = routeRows.map((route) => ({
    ...route,
    days: route.days.map((day) => ({ ...day, yearCosts: costingYearCostsForDay(day.revenueHoursPerDay!, day.annualServiceDays, appliedRates) })),
  }));
  const finiteNumbers = [
    ...costedRows.flatMap((row) => [row.runningHoursPerDay, row.annualRunningHours, row.revenueHoursPerDay!, row.annualRevenueHours!, ...(row.platformHoursPerDay !== undefined ? [row.platformHoursPerDay, row.annualPlatformHours!] : []), ...row.yearCosts.flatMap((cost) => [cost.costPerDayUsd, cost.annualCostUsd])]),
    ...yearRows.flatMap((row) => [row.annualRunningHours, row.annualRevenueHours, row.annualCostUsd, ...(row.annualPlatformHours !== undefined ? [row.annualPlatformHours] : [])]),
    ...costedRouteRows.flatMap((route) => route.days.flatMap((day) => [day.revenueHoursPerDay!, day.annualRevenueHours!, ...(day.platformHoursPerDay !== undefined ? [day.platformHoursPerDay, day.annualPlatformHours!] : []), ...day.yearCosts.flatMap((cost) => [cost.costPerDayUsd, cost.annualCostUsd])])),
  ];
  if (!finiteNumbers.every(Number.isFinite)) {
    findings.push(finding('costing.calculationOverflow', 'error', 'scenario', scenario.id));
    return result('invalid', [], []);
  }

  const tripsWithoutRunTime = costedRows.reduce((sum, row) => sum + row.tripsWithoutRunTimeCount, 0);
  return result(tripsWithoutRunTime > 0 ? 'partial' : 'complete', costedRows, yearRows, undefined, costedRouteRows);
}

export const ESTIMATE_FACTOR_PERCENT_ERROR = 'Enter a percentage from 0 up to 100, or leave the cell blank.';

/** Reads a typed Layover % or Deadhead %: blank is no value; a number from 0 up to but not including 100 is the fraction. */
export function parseEstimateFactorPercent(text: string): { fraction?: number; error?: string } {
  const trimmed = text.trim().replace(/%$/, '').trim();
  if (!trimmed) return {};
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return { error: ESTIMATE_FACTOR_PERCENT_ERROR };
  const percent = Number(trimmed);
  if (!Number.isFinite(percent) || percent >= 100) return { error: ESTIMATE_FACTOR_PERCENT_ERROR };
  return { fraction: percent / 100 };
}

/** A stored fraction as the Estimate factors grid shows it: × 100, up to two decimals, no trailing zeros (`0.178` → `17.8`). */
export function formatEstimateFactorPercent(fraction: number | undefined): string {
  return fraction === undefined ? '' : String(Number((fraction * 100).toFixed(2)));
}
