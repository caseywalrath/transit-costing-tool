import type {
  Node,
  PatternPoint,
  Project,
  ProjectSnapshot,
  Route,
  RouteDirection,
  RoutePattern,
  Scenario,
  ServiceDayDefinition,
  RuntimeAssignment,
  RuntimeProfile,
  TripGenerationSet,
  Trip,
  Block,
  TripProfile,
  BlockingScenario,
  BlockingBlock,
  CostingAssumptions,
  PlannedFrequency,
  RouteStopSet,
  ValidationFinding,
} from '../domain/types';
import { assertPlannedFrequencies, type PlannedFrequencyOwners } from './plannedFrequencyPersistence';
import { remapMeasureNodes } from '../domain/plannedFrequencies';
import { assertRouteStopSets } from './routeStopPersistence';
import { moveNodeStopCodesToPatterns, pruneRouteStopSets, remapRouteStopSet } from '../domain/stops';
import { metadata, newId } from '../domain/ids';
import { isValidServiceDayAbbreviation, validateServiceDayAbbreviations } from '../domain/serviceDays';
import { remapAutoBlockingRecord, validateAutoBlockingRules, type AutoBlockingRules } from '../domain/autoBlocking';
import { validatePattern } from '../domain/patterns';
import { validateDirection, validatePatternDirection } from '../domain/directions';
import { assertRuntimeGraph } from './runtimePersistence';
import { assertTripProfileReferences } from '../domain/trips';
import { validateBlockingAssignments, validateBlockingBlock } from '../domain/blocking';
import { MAX_ANNUAL_SERVICE_DAYS, MAX_COSTING_FUTURE_YEARS, MAX_COSTING_YEAR, MIN_COSTING_YEAR, validatePersistedCostingAssumptions } from '../domain/costing';
import { recoverScenarioCopyNodeReferences } from '../domain/scenarioCopyRecovery';
import { unifyRouteRuntimeCalculationMethods, withRecordedRuntimeSignatures } from '../domain/runtime';
import { remapEstimateFactorDays, remapRouteEstimateFactors, remapTripProfileEstimateFactors } from '../domain/estimatedCosting';
import { remapGtfsExportSettings, remapImportNotes, remapOwnAnnualServiceDays } from '../domain/project';

export const PROJECT_BACKUP_FORMAT = 'transit-costing-tool.project' as const;
/** Version 10 adds `plannedFrequencies` (Decision 0058); versions 1 to 9 import with no plans. Version 12 adds `routeEstimateFactors` (Decision 0077). Version 13 adds `routeStopSets` and `Node.stopCode` (Decision 0079). Version 14 moves timepoint stop IDs from `Node.stopCode` to `RouteStopSet.timepointStopCodesByPatternId` (Decision 0080); a `Node.stopCode` in an older file is moved on import. Version 16 adds stop and timepoint locations, `interpolation`, and 1-second rounding (Decisions 0085, 0086). Version 17 adds the feed fields of Scenario and Route, and `provenance.creationMethod` `feed` (Decision 0089 items 38 to 42); versions 1 to 16 import with none of them. Version 18 adds `Scenario.gtfsExportSettings` (Decision 0090 item 16); versions 1 to 17 import with none. Version 19 adds `RouteStopSet.timepointStopNamesByPatternId` (Decision 0092); versions 1 to 18 import with none. Version 20 adds `RouteStopSet.linesByPatternId` (Decision 0101); versions 1 to 19 import with none. */
export const PROJECT_BACKUP_SCHEMA_VERSION = 20 as const;
export const LEGACY_PROJECT_BACKUP_SCHEMA_VERSION = 1 as const;

/** Decision 0055: shape and rule checks for a stored `autoBlocking` record (backup version 8 and later; `maxVehicles` from version 9, Decision 0056). */
function validateAutoBlockingRecord(value: unknown, path: string, context: { patterns: RoutePattern[]; nodes: Node[]; serviceDays: ServiceDayDefinition[] }, scenarioId: string): void {
  if (!isRecord(value)) throw new Error(`Invalid project backup: ${path} must be an object`);
  if (!isRecord(value.rules)) throw new Error(`Invalid project backup: ${path}.rules must be an object`);
  const rules = value.rules;
  for (const key of ['serviceDayIds', 'patterns', 'garages', 'terminals', 'deadheads']) {
    if (!Array.isArray(rules[key])) throw new Error(`Invalid project backup: ${path}.rules.${key} must be an array`);
  }
  if (typeof value.builtAt !== 'string' || !value.builtAt) throw new Error(`Invalid project backup: ${path}.builtAt must be a string`);
  for (const key of ['tripCount', 'blockCount']) {
    if (!Number.isInteger(value[key]) || (value[key] as number) < 0) throw new Error(`Invalid project backup: ${path}.${key} must be a non-negative integer`);
  }
  if (value.sourceBlockingScenarioId !== undefined && typeof value.sourceBlockingScenarioId !== 'string') throw new Error(`Invalid project backup: ${path}.sourceBlockingScenarioId must be a string`);
  const findings = validateAutoBlockingRules(rules as unknown as AutoBlockingRules, {
    patterns: context.patterns.filter((pattern) => pattern.scenarioId === scenarioId),
    nodes: context.nodes.filter((node) => node.scenarioId === scenarioId),
    serviceDayIds: context.serviceDays.filter((day) => day.scenarioId === scenarioId).map((day) => day.id),
  });
  if (findings.length) throw new Error(`Invalid project backup: ${path} ${findings[0].ruleId} at ${findings[0].field ?? 'rules'}`);
}

function validateBlockingScenarios(values: unknown[], scenarioIds: Set<string>, tripProfiles: TripProfile[], autoBlockingContext?: { patterns: RoutePattern[]; nodes: Node[]; serviceDays: ServiceDayDefinition[] }): BlockingScenario[] {
  const ids = new Set<string>();
  const names = new Set<string>();
  const profiles = new Map(tripProfiles.map((profile) => [profile.id, profile]));
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: blockingScenarios[${index}] must be an object`);
    const scenario = value as unknown as BlockingScenario;
    requiredString(scenario.id, `blockingScenarios[${index}].id`);
    requiredString(scenario.scenarioId, `blockingScenarios[${index}].scenarioId`);
    requiredString(scenario.tripProfileId, `blockingScenarios[${index}].tripProfileId`);
    requiredString(scenario.name, `blockingScenarios[${index}].name`);
    assertMetadata(value, `blockingScenarios[${index}]`);
    if (ids.has(scenario.id)) throw new Error(`Invalid project backup: duplicate blocking scenario id ${scenario.id}`);
    if (!scenarioIds.has(scenario.scenarioId)) throw new Error(`Invalid project backup: blocking scenario ${scenario.id} references a missing Scenario`);
    const profile = profiles.get(scenario.tripProfileId);
    if (!profile || profile.scenarioId !== scenario.scenarioId) throw new Error(`Invalid project backup: blocking scenario ${scenario.id} references an invalid Trip Profile`);
    const nameKey = `${scenario.scenarioId}:${scenario.name.trim().toLowerCase()}`;
    if (names.has(nameKey)) throw new Error(`Invalid project backup: duplicate Blocking Scenario name in scenario ${scenario.scenarioId}`);
    ids.add(scenario.id); names.add(nameKey);
    // Version 1 to 7 files never hold `autoBlocking`; one found there is dropped rather than failing the import.
    if (scenario.autoBlocking === undefined) return scenario;
    if (!autoBlockingContext) { const { autoBlocking: _ignored, ...withoutRecord } = scenario; return withoutRecord; }
    validateAutoBlockingRecord(scenario.autoBlocking, `blockingScenarios[${index}].autoBlocking`, autoBlockingContext, scenario.scenarioId);
    return scenario;
  });
}

/** Decision 0051: the typed estimate factors of a Scenario's Costing assumptions (backup version 7). */
function validateEstimateFactors(value: unknown, path: string, scenarioId: string, serviceDays: ServiceDayDefinition[]): void {
  const fail = (problem: string): never => { throw new Error(`Invalid project backup: ${path} ${problem}`); };
  if (!isRecord(value)) return fail('must be an object');
  const checkFraction = (fraction: unknown, field: string) => {
    if (fraction !== undefined && (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction >= 1)) fail(`${field} must be a number from 0 up to but not including 1`);
  };
  if (!isRecord(value.allDays)) return fail('allDays must be an object');
  checkFraction(value.allDays.layoverFraction, 'allDays.layoverFraction');
  checkFraction(value.allDays.deadheadFraction, 'allDays.deadheadFraction');
  if (!Array.isArray(value.serviceDays)) return fail('serviceDays must be an array');
  const ownDays = new Set(serviceDays.filter((day) => day.scenarioId === scenarioId).map((day) => day.id));
  const seen = new Set<string>();
  value.serviceDays.forEach((row: unknown, rowIndex) => {
    if (!isRecord(row)) return fail(`serviceDays[${rowIndex}] must be an object`);
    if (typeof row.serviceDayId !== 'string' || !row.serviceDayId.trim()) return fail(`serviceDays[${rowIndex}].serviceDayId must be a non-empty string`);
    if (!ownDays.has(row.serviceDayId)) return fail(`serviceDays[${rowIndex}].serviceDayId names a service day that is not in this Scenario`);
    if (seen.has(row.serviceDayId)) return fail(`serviceDays[${rowIndex}] repeats service day ${row.serviceDayId}`);
    seen.add(row.serviceDayId);
    checkFraction(row.layoverFraction, `serviceDays[${rowIndex}].layoverFraction`);
    checkFraction(row.deadheadFraction, `serviceDays[${rowIndex}].deadheadFraction`);
  });
}

/** Decision 0058 item 11: plans whose Route, Service day, direction or node is missing, or whose periods break item 3, reject the file. */
function validatePlannedFrequencies(values: unknown[], owners: PlannedFrequencyOwners): PlannedFrequency[] {
  const plans = values.map((value, index): PlannedFrequency => {
    const path = `plannedFrequencies[${index}]`;
    if (!isRecord(value)) throw new Error(`Invalid project backup: ${path} must be an object`);
    for (const key of ['id', 'scenarioId', 'routeId', 'serviceDayId']) requiredString(value[key], `${path}.${key}`);
    assertMetadata(value, path);
    const periods = requiredArray(value.periods, `${path}.periods`).map((period, periodIndex) => {
      const periodPath = `${path}.periods[${periodIndex}]`;
      if (!isRecord(period)) throw new Error(`Invalid project backup: ${periodPath} must be an object`);
      requiredString(period.id, `${periodPath}.id`);
      for (const key of ['startTime', 'endTime', 'headwaySeconds']) {
        if (typeof period[key] !== 'number' || !Number.isFinite(period[key])) throw new Error(`Invalid project backup: ${periodPath}.${key} must be a number`);
      }
      return period;
    });
    if (!isRecord(value.measureNodeIdByDirectionId)) throw new Error(`Invalid project backup: ${path}.measureNodeIdByDirectionId must be an object`);
    for (const [directionId, nodeId] of Object.entries(value.measureNodeIdByDirectionId)) requiredString(nodeId, `${path}.measureNodeIdByDirectionId.${directionId}`);
    return { ...value, periods } as unknown as PlannedFrequency;
  });
  try {
    assertPlannedFrequencies(plans, owners);
  } catch (error) {
    throw new Error(`Invalid project backup: ${(error as Error).message}`, { cause: error });
  }
  return plans;
}

/** Decision 0085. The location fields of a stop or of a timepoint location, in stored order. */
const LOCATION_FIELDS = ['latitude', 'longitude', 'speedLimitMph'] as const;
function requireLocationNumber(value: unknown, path: string): void {
  if (typeof value !== 'number') throw new Error(`Invalid project backup: ${path} must be a number`);
}

/**
 * Decision 0079. Stop sets of a schema 13 file. Structure is checked here; the sets are then pruned as every write prunes them,
 * and the persistence rules refuse what pruning leaves invalid.
 */
function validateRouteStopSets(values: unknown[], owners: { scenarioIds: Set<string>; routes: Route[]; patterns: RoutePattern[] }): RouteStopSet[] {
  const sets = values.map((value, index): RouteStopSet => {
    const path = `routeStopSets[${index}]`;
    if (!isRecord(value)) throw new Error(`Invalid project backup: ${path} must be an object`);
    for (const key of ['id', 'scenarioId', 'routeId']) requiredString(value[key], `${path}.${key}`);
    if (value.roundingSeconds !== 1 && value.roundingSeconds !== 30 && value.roundingSeconds !== 60) throw new Error(`Invalid project backup: ${path}.roundingSeconds must be 1, 30 or 60`);
    if (value.interpolation !== undefined && value.interpolation !== 'equal' && value.interpolation !== 'distance') throw new Error(`Invalid project backup: ${path}.interpolation must be 'equal' or 'distance'`);
    requiredArray(value.stops, `${path}.stops`).forEach((stop, stopIndex) => {
      const stopPath = `${path}.stops[${stopIndex}]`;
      if (!isRecord(stop)) throw new Error(`Invalid project backup: ${stopPath} must be an object`);
      requiredString(stop.id, `${stopPath}.id`);
      requiredString(stop.name, `${stopPath}.name`);
      if (stop.stopCode !== undefined && typeof stop.stopCode !== 'string') throw new Error(`Invalid project backup: ${stopPath}.stopCode must be a string`);
      // Decision 0085. Ranges are checked by `assertRouteStopSets`; here only the types.
      for (const field of LOCATION_FIELDS) if (stop[field] !== undefined) requireLocationNumber(stop[field], `${stopPath}.${field}`);
    });
    if (!isRecord(value.placementsByPatternId)) throw new Error(`Invalid project backup: ${path}.placementsByPatternId must be an object`);
    for (const [patternId, placements] of Object.entries(value.placementsByPatternId)) {
      requiredArray(placements, `${path}.placementsByPatternId.${patternId}`).forEach((placement, placementIndex) => {
        const placementPath = `${path}.placementsByPatternId.${patternId}[${placementIndex}]`;
        if (!isRecord(placement)) throw new Error(`Invalid project backup: ${placementPath} must be an object`);
        for (const key of ['id', 'stopId', 'afterPatternPointId']) requiredString(placement[key], `${placementPath}.${key}`);
        if (!Number.isInteger(placement.sequence) || (placement.sequence as number) < 0) throw new Error(`Invalid project backup: ${placementPath}.sequence must be a whole number of 0 or more`);
        if (!['previous', 'interpolate', 'next'].includes(placement.timing as string)) throw new Error(`Invalid project backup: ${placementPath}.timing`);
      });
    }
    // Decision 0080 (version 14): pattern ID → point ID → stop ID.
    if (value.timepointStopCodesByPatternId !== undefined) {
      if (!isRecord(value.timepointStopCodesByPatternId)) throw new Error(`Invalid project backup: ${path}.timepointStopCodesByPatternId must be an object`);
      for (const [patternId, codes] of Object.entries(value.timepointStopCodesByPatternId)) {
        if (!isRecord(codes)) throw new Error(`Invalid project backup: ${path}.timepointStopCodesByPatternId.${patternId} must be an object`);
        for (const [pointId, code] of Object.entries(codes)) if (typeof code !== 'string' || !code.trim()) throw new Error(`Invalid project backup: ${path}.timepointStopCodesByPatternId.${patternId}.${pointId} must be a non-blank string`);
      }
    }
    // Decision 0092 (version 19): pattern ID → point ID → stop name. Points and pattern ownership are left to `assertRouteStopSets`.
    if (value.timepointStopNamesByPatternId !== undefined) {
      if (!isRecord(value.timepointStopNamesByPatternId)) throw new Error(`Invalid project backup: ${path}.timepointStopNamesByPatternId must be an object`);
      for (const [patternId, names] of Object.entries(value.timepointStopNamesByPatternId)) {
        if (!isRecord(names)) throw new Error(`Invalid project backup: ${path}.timepointStopNamesByPatternId.${patternId} must be an object`);
        for (const [pointId, name] of Object.entries(names)) if (typeof name !== 'string' || !name.trim()) throw new Error(`Invalid project backup: ${path}.timepointStopNamesByPatternId.${patternId}.${pointId} must be a non-blank string`);
      }
    }
    // Decision 0101 (version 20): pattern ID → point ID → the segment's end and its line. Segments and ranges are left to `assertRouteStopSets`.
    if (value.linesByPatternId !== undefined) {
      if (!isRecord(value.linesByPatternId)) throw new Error(`Invalid project backup: ${path}.linesByPatternId must be an object`);
      for (const [patternId, segments] of Object.entries(value.linesByPatternId)) {
        const linesPath = `${path}.linesByPatternId.${patternId}`;
        if (!isRecord(segments)) throw new Error(`Invalid project backup: ${linesPath} must be an object`);
        for (const [pointId, segment] of Object.entries(segments)) {
          if (!isRecord(segment)) throw new Error(`Invalid project backup: ${linesPath}.${pointId} must be an object`);
          requiredString(segment.toPatternPointId, `${linesPath}.${pointId}.toPatternPointId`);
          const line = requiredArray(segment.line, `${linesPath}.${pointId}.line`);
          if (line.length < 2 || !line.every((point) => Array.isArray(point) && point.length === 2 && point.every((number) => Number.isFinite(number)))) throw new Error(`Invalid project backup: ${linesPath}.${pointId}.line must have two or more points`);
        }
      }
    }
    // Decision 0085 (version 16): pattern ID → point ID → location. Ranges and completeness are left to `assertRouteStopSets`.
    if (value.timepointLocationsByPatternId !== undefined) {
      if (!isRecord(value.timepointLocationsByPatternId)) throw new Error(`Invalid project backup: ${path}.timepointLocationsByPatternId must be an object`);
      for (const [patternId, locations] of Object.entries(value.timepointLocationsByPatternId)) {
        const locationsPath = `${path}.timepointLocationsByPatternId.${patternId}`;
        if (!isRecord(locations)) throw new Error(`Invalid project backup: ${locationsPath} must be an object`);
        for (const [pointId, location] of Object.entries(locations)) {
          const locationPath = `${locationsPath}.${pointId}`;
          if (!isRecord(location)) throw new Error(`Invalid project backup: ${locationPath} must be an object`);
          for (const field of LOCATION_FIELDS) if (location[field] !== undefined) requireLocationNumber(location[field], `${locationPath}.${field}`);
        }
      }
    }
    assertMetadata(value, path);
    return value as unknown as RouteStopSet;
  });
  try {
    assertRouteStopSets(sets, { scenarioIds: owners.scenarioIds, routes: owners.routes, patterns: owners.patterns });
  } catch (error) {
    throw new Error(`Invalid project backup: ${(error as Error).message}`, { cause: error });
  }
  // Placements whose point or pattern is gone, and stops no placement uses, are dropped as every write drops them.
  return pruneRouteStopSets(sets, { routes: owners.routes, patterns: owners.patterns });
}

/**
 * `tripProfiles` are the Trip Profiles of the file and `routes` its Routes. `ownFactorsAllowed` is true for version 11 and later files, the first that hold
 * Trip-Profile-owned factors (Decision 0062); an earlier file's `tripProfileEstimateFactors` field is dropped rather than failing the import.
 * `routeFactorsAllowed` is true for version 12 files (Decision 0077); an earlier file's `routeEstimateFactors` field is dropped the same way.
 */
function validateCostingAssumptions(values: unknown[], scenarioIds: Set<string>, serviceDays: ServiceDayDefinition[], tripProfiles: TripProfile[], ownFactorsAllowed: boolean, routes: Route[], routeFactorsAllowed: boolean): CostingAssumptions[] {
  const ids = new Set<string>();
  const owners = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: costingAssumptions[${index}] must be an object`);
    // A field the file's version does not hold is dropped (Decisions 0062 and 0077).
    const { tripProfileEstimateFactors: ownFactors, routeEstimateFactors: routeFactors, ...rest } = value;
    const kept = {
      ...rest,
      ...(ownFactorsAllowed && ownFactors !== undefined ? { tripProfileEstimateFactors: ownFactors } : {}),
      ...(routeFactorsAllowed && routeFactors !== undefined ? { routeEstimateFactors: routeFactors } : {}),
    };
    const assumptions = kept as unknown as CostingAssumptions;
    if (assumptions.tripProfileEstimateFactors !== undefined) {
      const path = `costingAssumptions[${index}].tripProfileEstimateFactors`;
      if (!Array.isArray(assumptions.tripProfileEstimateFactors)) throw new Error(`Invalid project backup: ${path} must be an array`);
      const seen = new Set<string>();
      assumptions.tripProfileEstimateFactors.forEach((entry: unknown, entryIndex) => {
        if (!isRecord(entry)) throw new Error(`Invalid project backup: ${path}[${entryIndex}] must be an object`);
        requiredString(entry.tripProfileId, `${path}[${entryIndex}].tripProfileId`);
        const profile = tripProfiles.find((candidate) => candidate.id === entry.tripProfileId);
        if (!profile || profile.scenarioId !== assumptions.scenarioId) throw new Error(`Invalid project backup: ${path}[${entryIndex}].tripProfileId names a Trip profile that is not in this Scenario`);
        if (seen.has(entry.tripProfileId as string)) throw new Error(`Invalid project backup: ${path}[${entryIndex}] repeats Trip profile ${entry.tripProfileId}`);
        seen.add(entry.tripProfileId as string);
        validateEstimateFactors(entry.factors, `${path}[${entryIndex}].factors`, assumptions.scenarioId, serviceDays);
      });
    }
    if (assumptions.routeEstimateFactors !== undefined) {
      const path = `costingAssumptions[${index}].routeEstimateFactors`;
      if (!Array.isArray(assumptions.routeEstimateFactors)) throw new Error(`Invalid project backup: ${path} must be an array`);
      const seenPairs = new Set<string>();
      assumptions.routeEstimateFactors.forEach((entry: unknown, entryIndex) => {
        if (!isRecord(entry)) throw new Error(`Invalid project backup: ${path}[${entryIndex}] must be an object`);
        requiredString(entry.tripProfileId, `${path}[${entryIndex}].tripProfileId`);
        requiredString(entry.routeId, `${path}[${entryIndex}].routeId`);
        const profile = tripProfiles.find((candidate) => candidate.id === entry.tripProfileId);
        if (!profile || profile.scenarioId !== assumptions.scenarioId) throw new Error(`Invalid project backup: ${path}[${entryIndex}].tripProfileId names a Trip profile that is not in this Scenario`);
        const route = routes.find((candidate) => candidate.id === entry.routeId);
        if (!route || route.scenarioId !== assumptions.scenarioId) throw new Error(`Invalid project backup: ${path}[${entryIndex}].routeId names a Route that is not in this Scenario`);
        const pair = `${entry.tripProfileId}\u0000${entry.routeId}`;
        if (seenPairs.has(pair)) throw new Error(`Invalid project backup: ${path}[${entryIndex}] repeats Trip profile ${entry.tripProfileId} and Route ${entry.routeId}`);
        seenPairs.add(pair);
        validateEstimateFactors(entry.factors, `${path}[${entryIndex}].factors`, assumptions.scenarioId, serviceDays);
      });
    }
    requiredString(assumptions.id, `costingAssumptions[${index}].id`);
    requiredString(assumptions.scenarioId, `costingAssumptions[${index}].scenarioId`);
    if (!scenarioIds.has(assumptions.scenarioId)) throw new Error(`Invalid project backup: costing assumptions ${assumptions.id} references a missing Scenario`);
    if (ids.has(assumptions.id)) throw new Error(`Invalid project backup: duplicate costing assumptions id ${assumptions.id}`);
    if (owners.has(assumptions.scenarioId)) throw new Error(`Invalid project backup: Scenario ${assumptions.scenarioId} has more than one costing assumptions record`);
    if (assumptions.currencyCode !== 'USD') throw new Error(`Invalid project backup: costingAssumptions[${index}].currencyCode must be USD`);
    if (assumptions.enteredRate !== undefined && (typeof assumptions.enteredRate !== 'number' || !Number.isFinite(assumptions.enteredRate) || assumptions.enteredRate < 0)) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}].enteredRate`);
    }
    if (!Number.isInteger(assumptions.rateYear) || assumptions.rateYear < MIN_COSTING_YEAR || assumptions.rateYear > MAX_COSTING_YEAR) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}].rateYear`);
    }
    if (!Number.isInteger(assumptions.baseServiceYear) || assumptions.baseServiceYear < MIN_COSTING_YEAR || assumptions.baseServiceYear > MAX_COSTING_YEAR) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}].baseServiceYear`);
    }
    if (assumptions.rateYear > assumptions.baseServiceYear) throw new Error(`Invalid project backup: costingAssumptions[${index}].rateYear is after baseServiceYear`);
    if (!Number.isInteger(assumptions.futureYearCount) || assumptions.futureYearCount < 0 || assumptions.futureYearCount > MAX_COSTING_FUTURE_YEARS
      || assumptions.baseServiceYear + assumptions.futureYearCount > MAX_COSTING_YEAR) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}].futureYearCount`);
    }
    if (typeof assumptions.annualEscalation !== 'number' || !Number.isFinite(assumptions.annualEscalation) || assumptions.annualEscalation <= -1) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}].annualEscalation`);
    }
    if (assumptions.sourceType !== 'user' && assumptions.sourceType !== 'ntd') throw new Error(`Invalid project backup: costingAssumptions[${index}].sourceType`);
    if (assumptions.sourceNote !== undefined && typeof assumptions.sourceNote !== 'string') throw new Error(`Invalid project backup: costingAssumptions[${index}].sourceNote`);
    if (assumptions.estimateFactors !== undefined) validateEstimateFactors(assumptions.estimateFactors, `costingAssumptions[${index}].estimateFactors`, assumptions.scenarioId, serviceDays);
    assertMetadata(assumptions as unknown as Record<string, unknown>, `costingAssumptions[${index}]`);
    if (validatePersistedCostingAssumptions(assumptions).some((finding) => finding.severity === 'error')) {
      throw new Error(`Invalid project backup: costingAssumptions[${index}] failed validation`);
    }
    ids.add(assumptions.id);
    owners.add(assumptions.scenarioId);
    return assumptions;
  });
}

export interface ProjectBackup extends Omit<ProjectSnapshot, 'generationSets' | 'tripProfiles'> {
  /** Historical field; omitted for authoritative exports. */
  generationSets?: TripGenerationSet[];
  tripProfiles?: TripProfile[];
  format: typeof PROJECT_BACKUP_FORMAT;
  exportSchemaVersion: typeof PROJECT_BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  applicationVersion?: string;
}

/** What parsing a backup repaired or could not repair. Parsing never rejects a file for it. Presenting it to the planner is the data-safety package (U02). */
export interface BackupImportReport {
  /** Pull-out, deadhead, and pull-in Node references of Scenario copies that were repointed to the copy's own Nodes. */
  recoveredNodeReferences: number;
  /** One finding per Node reference of a Scenario copy that could not be repaired, naming the Block. */
  recoveryFindings: ValidationFinding[];
  /** Pre-Phase-4 placeholder Blocks (no Blocking Scenario) that were left out of the import (Decision 0019 item 13). */
  discardedPlaceholderBlocks: number;
  /** Runtime profiles whose calculation method was changed to the method of their Route (Decision 0045). */
  unifiedRuntimeProfiles: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid project backup: ${field} must be a non-empty string`);
  return value;
}

function requiredArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Invalid project backup: ${field} must be an array`);
  return value;
}

function assertMetadata(value: Record<string, unknown>, field: string): void {
  requiredString(value.createdAt, `${field}.createdAt`);
  requiredString(value.updatedAt, `${field}.updatedAt`);
}

function validateProject(value: unknown): Project {
  if (!isRecord(value)) throw new Error('Invalid project backup: project must be an object');
  const project = value as unknown as Project;
  requiredString(project.id, 'project.id');
  requiredString(project.name, 'project.name');
  requiredString(project.currencyCode, 'project.currencyCode');
  if (project.distanceUnit !== 'miles') throw new Error('Invalid project backup: unsupported distance unit');
  assertMetadata(value, 'project');
  return project;
}

function validateScenarios(values: unknown[], projectId: string): Scenario[] {
  const ids = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: scenarios[${index}] must be an object`);
    const scenario = value as unknown as Scenario;
    requiredString(scenario.id, `scenarios[${index}].id`);
    if (ids.has(scenario.id)) throw new Error(`Invalid project backup: duplicate scenario id ${scenario.id}`);
    ids.add(scenario.id);
    if (scenario.projectId !== projectId) throw new Error(`Invalid project backup: scenarios[${index}] references another project`);
    requiredString(scenario.name, `scenarios[${index}].name`);
    assertMetadata(value, `scenarios[${index}]`);
    return scenario;
  });
}

function validateServiceDays(values: unknown[], scenarioIds: Set<string>): ServiceDayDefinition[] {
  const ids = new Set<string>();
  const days = values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: serviceDays[${index}] must be an object`);
    const day = value as unknown as ServiceDayDefinition;
    requiredString(day.id, `serviceDays[${index}].id`);
    if (ids.has(day.id)) throw new Error(`Invalid project backup: duplicate service day id ${day.id}`);
    ids.add(day.id);
    if (!scenarioIds.has(day.scenarioId)) throw new Error(`Invalid project backup: serviceDays[${index}] references a missing scenario`);
    if (!['weekday', 'saturday', 'sunday', 'holiday', 'custom'].includes(day.kind)) throw new Error(`Invalid project backup: serviceDays[${index}].kind`);
    requiredString(day.name, `serviceDays[${index}].name`);
    if (!Number.isInteger(day.annualServiceDays) || day.annualServiceDays < 0) throw new Error(`Invalid project backup: serviceDays[${index}].annualServiceDays`);
    if (!Number.isInteger(day.sequence) || day.sequence < 0) throw new Error(`Invalid project backup: serviceDays[${index}].sequence`);
    if (day.abbreviation !== undefined && (typeof day.abbreviation !== 'string' || !isValidServiceDayAbbreviation(day.abbreviation))) throw new Error(`Invalid project backup: serviceDays[${index}].abbreviation must be 1 to 3 capital letters or digits`);
    assertMetadata(value, `serviceDays[${index}]`);
    return day;
  });
  // A clash is refused only when a stored abbreviation is part of it, so a backup written before abbreviations existed always imports.
  for (const scenarioId of new Set(days.map((day) => day.scenarioId))) {
    const scenarioDays = days.filter((day) => day.scenarioId === scenarioId);
    const clash = validateServiceDayAbbreviations(scenarioDays).find((finding) => finding.ruleId === 'serviceDay.abbreviationDuplicate' && scenarioDays.some((day) => day.abbreviation !== undefined && day.id === finding.entityId));
    if (clash) throw new Error(`Invalid project backup: serviceDays[${days.findIndex((day) => day.id === clash.entityId)}].abbreviation repeats the abbreviation ${clash.parameters?.abbreviation} within one Scenario`);
  }
  return days;
}

/** Decision 0089 items 38 and 41. Each field is optional; a field that is present must be well formed. */
function validateRouteFeedFields(route: Record<string, unknown>, index: number, serviceDays: ServiceDayDefinition[]): void {
  const path = `routes[${index}]`;
  if (route.gtfsRouteId !== undefined) requiredString(route.gtfsRouteId, `${path}.gtfsRouteId`);
  if (route.gtfsRouteType !== undefined && (!Number.isInteger(route.gtfsRouteType) || (route.gtfsRouteType as number) < 0)) throw new Error(`Invalid project backup: ${path}.gtfsRouteType must be a whole number of 0 or more`);
  if (route.color !== undefined && (typeof route.color !== 'string' || !/^[0-9A-F]{6}$/.test(route.color))) throw new Error(`Invalid project backup: ${path}.color must be six upper-case hexadecimal digits`);
  if (route.ownAnnualServiceDays === undefined) return;
  const own = route.ownAnnualServiceDays;
  if (!isRecord(own)) throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays must be an object`);
  if (typeof own.enabled !== 'boolean') throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays.enabled must be true or false`);
  if (!isRecord(own.countsByServiceDayId)) throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays.countsByServiceDayId must be an object`);
  const ownDayIds = new Set(serviceDays.filter((day) => day.scenarioId === route.scenarioId).map((day) => day.id));
  let total = 0;
  for (const [dayId, count] of Object.entries(own.countsByServiceDayId)) {
    if (!ownDayIds.has(dayId)) throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays.countsByServiceDayId names ${dayId}, which is not a service day of the Route's Scenario`);
    if (!Number.isInteger(count) || (count as number) < 0) throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays.countsByServiceDayId[${dayId}] must be a whole number of 0 or more`);
    total += count as number;
  }
  if (total > MAX_ANNUAL_SERVICE_DAYS) throw new Error(`Invalid project backup: ${path}.ownAnnualServiceDays counts total more than ${MAX_ANNUAL_SERVICE_DAYS} days`);
}

function validateRoutes(values: unknown[], scenarioIds: Set<string>, serviceDays: ServiceDayDefinition[]): Route[] {
  const ids = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: routes[${index}] must be an object`);
    const route = value as unknown as Route;
    requiredString(route.id, `routes[${index}].id`);
    if (ids.has(route.id)) throw new Error(`Invalid project backup: duplicate route id ${route.id}`);
    ids.add(route.id);
    if (!scenarioIds.has(route.scenarioId)) throw new Error(`Invalid project backup: routes[${index}] references a missing scenario`);
    requiredString(route.name, `routes[${index}].name`);
    validateRouteFeedFields(value, index, serviceDays);
    assertMetadata(value, `routes[${index}]`);
    return route;
  });
}

/** Decision 0089 item 39. Run after the service days, because each note's dates must name service days of its own Scenario. */
function validateScenarioImportNotes(scenario: Record<string, unknown>, index: number, serviceDays: ServiceDayDefinition[]): void {
  if (scenario.importNotes === undefined) return;
  const path = `scenarios[${index}].importNotes`;
  const notes = requiredArray(scenario.importNotes, path);
  const ownDayIds = new Set(serviceDays.filter((day) => day.scenarioId === scenario.id).map((day) => day.id));
  notes.forEach((note, noteIndex) => {
    const notePath = `${path}[${noteIndex}]`;
    if (!isRecord(note)) throw new Error(`Invalid project backup: ${notePath} must be an object`);
    requiredString(note.publisher, `${notePath}.publisher`);
    if (note.feedVersion !== undefined && typeof note.feedVersion !== 'string') throw new Error(`Invalid project backup: ${notePath}.feedVersion must be a string`);
    requiredString(note.fileName, `${notePath}.fileName`);
    if (!Number.isInteger(note.routeCount) || (note.routeCount as number) < 0) throw new Error(`Invalid project backup: ${notePath}.routeCount must be a whole number of 0 or more`);
    if (typeof note.importedAt !== 'string') throw new Error(`Invalid project backup: ${notePath}.importedAt must be a string`);
    if (!isRecord(note.datesByServiceDayId)) throw new Error(`Invalid project backup: ${notePath}.datesByServiceDayId must be an object`);
    for (const [dayId, date] of Object.entries(note.datesByServiceDayId)) {
      if (!ownDayIds.has(dayId)) throw new Error(`Invalid project backup: ${notePath}.datesByServiceDayId names ${dayId}, which is not a service day of the Scenario`);
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid project backup: ${notePath}.datesByServiceDayId[${dayId}] must be a date as YYYY-MM-DD`);
    }
  });
}

/** A YYYY-MM-DD date that exists in the calendar: 2026-02-30 and 2026-13-01 are refused. */
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  // Some engines read 2026-02-30 as 2 March, so the date must read back unchanged.
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Decision 0090 item 16. The remembered GTFS export settings (backup version 18). Each holiday must fall inside the range and name a service day of its Scenario. */
function validateScenarioGtfsExportSettings(scenario: Record<string, unknown>, index: number, serviceDays: ServiceDayDefinition[]): void {
  if (scenario.gtfsExportSettings === undefined) return;
  const path = `scenarios[${index}].gtfsExportSettings`;
  if (!isRecord(scenario.gtfsExportSettings)) throw new Error(`Invalid project backup: ${path} must be an object`);
  const settings = scenario.gtfsExportSettings;
  const startDate = settings.startDate;
  const endDate = settings.endDate;
  if (!isCalendarDate(startDate)) throw new Error(`Invalid project backup: ${path}.startDate must be a date as YYYY-MM-DD`);
  if (!isCalendarDate(endDate)) throw new Error(`Invalid project backup: ${path}.endDate must be a date as YYYY-MM-DD`);
  if (endDate < startDate) throw new Error(`Invalid project backup: ${path}.endDate must not be before ${path}.startDate`);
  const holidays = requiredArray(settings.holidays, `${path}.holidays`);
  const ownDayIds = new Set(serviceDays.filter((day) => day.scenarioId === scenario.id).map((day) => day.id));
  const holidayDates = new Set<string>();
  holidays.forEach((value, holidayIndex) => {
    const holidayPath = `${path}.holidays[${holidayIndex}]`;
    if (!isRecord(value)) throw new Error(`Invalid project backup: ${holidayPath} must be an object`);
    const date = value.date;
    if (!isCalendarDate(date)) throw new Error(`Invalid project backup: ${holidayPath}.date must be a date as YYYY-MM-DD`);
    if (date < startDate || date > endDate) throw new Error(`Invalid project backup: ${holidayPath}.date must fall inside the export range`);
    if (holidayDates.has(date)) throw new Error(`Invalid project backup: ${holidayPath}.date repeats an earlier holiday date`);
    holidayDates.add(date);
    const serviceDayId = value.serviceDayId;
    if (typeof serviceDayId !== 'string' || !ownDayIds.has(serviceDayId)) throw new Error(`Invalid project backup: ${holidayPath}.serviceDayId must name a service day of the Scenario`);
  });
  for (const key of ['agencyName', 'agencyUrl', 'agencyTimezone']) {
    if (settings[key] !== undefined && typeof settings[key] !== 'string') throw new Error(`Invalid project backup: ${path}.${key} must be a string`);
  }
  if (settings.mapLines !== 'straight' && settings.mapLines !== 'none') throw new Error(`Invalid project backup: ${path}.mapLines must be straight or none`);
}

function validateNodes(values: unknown[], routes: Map<string, Route>): Node[] {
  const ids = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: nodes[${index}] must be an object`);
    const node = value as unknown as Node;
    requiredString(node.id, `nodes[${index}].id`);
    if (ids.has(node.id)) throw new Error(`Invalid project backup: duplicate node id ${node.id}`);
    ids.add(node.id);
    const route = routes.get(node.routeId);
    if (!route || route.scenarioId !== node.scenarioId) throw new Error(`Invalid project backup: nodes[${index}] references an invalid route`);
    requiredString(node.scenarioId, `nodes[${index}].scenarioId`);
    requiredString(node.name, `nodes[${index}].name`);
    if (!['timepoint', 'terminal', 'garage', 'other'].includes(node.kind)) throw new Error(`Invalid project backup: nodes[${index}].kind`);
    // Decision 0079: a stop ID, when present, is a non-blank string. Decision 0080 moves it to the Route's patterns on import.
    const legacyStopCode = (value as { stopCode?: unknown }).stopCode;
    if (legacyStopCode !== undefined && (typeof legacyStopCode !== 'string' || !legacyStopCode.trim())) throw new Error(`Invalid project backup: nodes[${index}].stopCode`);
    assertMetadata(value, `nodes[${index}]`);
    return node;
  });
}

/** Recover columns from copies created before import-as-copy remapped their node references. */
function recoverCopiedDirectionColumnNodeReferences(values: unknown[], patterns: unknown[], routes: Map<string, Route>, nodes: Node[]): unknown[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  return values.map((value) => {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.routeId !== 'string' || typeof value.scenarioId !== 'string' || !Array.isArray(value.columns)) return value;
    const route = routes.get(value.routeId);
    if (!route || route.scenarioId !== value.scenarioId) return value;
    const patternReferences = patterns.flatMap((patternValue) => {
      if (!isRecord(patternValue) || patternValue.directionId !== value.id || patternValue.routeId !== value.routeId || patternValue.scenarioId !== value.scenarioId || !Array.isArray(patternValue.points)) return [];
      return patternValue.points.filter(isRecord);
    });
    const columns = value.columns.map((columnValue) => {
      if (!isRecord(columnValue) || typeof columnValue.id !== 'string' || typeof columnValue.nodeId !== 'string') return columnValue;
      const currentNode = nodeById.get(columnValue.nodeId);
      if (currentNode?.routeId === route.id && currentNode.scenarioId === route.scenarioId) return columnValue;

      // A column is recoverable only when mapped pattern points identify one valid route node.
      const candidateNodeIds = new Set(patternReferences
        .filter((point) => point.directionColumnId === columnValue.id && typeof point.nodeId === 'string')
        .map((point) => point.nodeId as string)
        .filter((nodeId) => {
          const node = nodeById.get(nodeId);
          return node?.routeId === route.id && node.scenarioId === route.scenarioId;
        }));
      if (candidateNodeIds.size !== 1) return columnValue;
      return { ...columnValue, nodeId: candidateNodeIds.values().next().value };
    });
    return { ...value, columns };
  });
}

function validateDirections(values: unknown[], routes: Map<string, Route>, nodes: Node[]): RouteDirection[] {
  const ids = new Set<string>();
  const columnIds = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: directions[${index}] must be an object`);
    const direction = value as unknown as RouteDirection;
    requiredString(direction.id, `directions[${index}].id`);
    if (ids.has(direction.id)) throw new Error(`Invalid project backup: duplicate direction id ${direction.id}`);
    ids.add(direction.id);
    const route = routes.get(direction.routeId);
    if (!route || route.scenarioId !== direction.scenarioId) throw new Error(`Invalid project backup: directions[${index}] references an invalid route`);
    requiredString(direction.name, `directions[${index}].name`);
    if (!Number.isInteger(direction.sequence) || direction.sequence < 0) throw new Error(`Invalid project backup: directions[${index}].sequence`);
    if (!Array.isArray(direction.columns)) throw new Error(`Invalid project backup: directions[${index}].columns must be an array`);
    assertMetadata(value, `directions[${index}]`);
    for (const column of direction.columns) {
      requiredString(column.id, `directions[${index}].columns.id`);
      if (columnIds.has(column.id)) throw new Error(`Invalid project backup: duplicate direction column id ${column.id}`);
      columnIds.add(column.id);
    }
    const findings = validateDirection(direction, route.id, nodes.filter((node) => node.routeId === route.id));
    if (findings.some((finding) => finding.severity === 'error')) throw new Error(`Invalid project backup: direction ${direction.id} failed validation`);
    return direction;
  });
}

function validatePatterns(values: unknown[], routes: Map<string, Route>, nodes: Node[], directions?: RouteDirection[]): RoutePattern[] {
  const ids = new Set<string>();
  const nodeByRoute = new Map<string, Node[]>();
  for (const node of nodes) nodeByRoute.set(node.routeId, [...(nodeByRoute.get(node.routeId) ?? []), node]);
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: patterns[${index}] must be an object`);
    const pattern = value as unknown as RoutePattern;
    requiredString(pattern.id, `patterns[${index}].id`);
    if (ids.has(pattern.id)) throw new Error(`Invalid project backup: duplicate pattern id ${pattern.id}`);
    ids.add(pattern.id);
    const route = routes.get(pattern.routeId);
    if (!route || route.scenarioId !== pattern.scenarioId) throw new Error(`Invalid project backup: patterns[${index}] references an invalid route`);
    requiredString(pattern.name, `patterns[${index}].name`);
    if (!Array.isArray(pattern.points)) throw new Error(`Invalid project backup: patterns[${index}].points must be an array`);
    assertMetadata(value, `patterns[${index}]`);
    const findings = [...validatePattern(pattern, nodeByRoute.get(pattern.routeId) ?? [])];
    if (directions) findings.push(...validatePatternDirection(pattern, directions.find((direction) => direction.id === pattern.directionId), nodeByRoute.get(pattern.routeId) ?? []));
    if (findings.some((finding) => finding.severity === 'error')) throw new Error(`Invalid project backup: pattern ${pattern.id} failed validation`);
    const pointIds = new Set<string>();
    for (const point of pattern.points as PatternPoint[]) {
      if (pointIds.has(point.id)) throw new Error(`Invalid project backup: duplicate pattern point id ${point.id}`);
      pointIds.add(point.id);
    }
    return pattern;
  });
}

function validateRuntimeProfiles(values: unknown[], patterns: RoutePattern[]): RuntimeProfile[] {
  const profiles = values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: runtimeProfiles[${index}] must be an object`);
    const profile = value as unknown as RuntimeProfile;
    requiredString(profile.id, `runtimeProfiles[${index}].id`);
    requiredString(profile.scenarioId, `runtimeProfiles[${index}].scenarioId`);
    requiredString(profile.routeId, `runtimeProfiles[${index}].routeId`);
    requiredString(profile.patternId, `runtimeProfiles[${index}].patternId`);
    requiredString(profile.name, `runtimeProfiles[${index}].name`);
    if (!Array.isArray(profile.bands)) throw new Error(`Invalid project backup: runtimeProfiles[${index}].bands must be an array`);
    assertMetadata(value, `runtimeProfiles[${index}]`);
    return profile;
  });
  return profiles;
}

function validateRuntimeAssignments(values: unknown[]): RuntimeAssignment[] {
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: runtimeAssignments[${index}] must be an object`);
    const assignment = value as unknown as RuntimeAssignment;
    requiredString(assignment.id, `runtimeAssignments[${index}].id`);
    requiredString(assignment.scenarioId, `runtimeAssignments[${index}].scenarioId`);
    requiredString(assignment.patternId, `runtimeAssignments[${index}].patternId`);
    requiredString(assignment.serviceDayId, `runtimeAssignments[${index}].serviceDayId`);
    requiredString(assignment.runtimeProfileId, `runtimeAssignments[${index}].runtimeProfileId`);
    assertMetadata(value, `runtimeAssignments[${index}]`);
    return assignment;
  });
}

function validateTripProfiles(values: unknown[], scenarioIds: Set<string>): TripProfile[] {
  const ids = new Set<string>();
  const names = new Set<string>();
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: tripProfiles[${index}] must be an object`);
    const profile = value as unknown as TripProfile;
    requiredString(profile.id, `tripProfiles[${index}].id`); requiredString(profile.scenarioId, `tripProfiles[${index}].scenarioId`); requiredString(profile.name, `tripProfiles[${index}].name`); assertMetadata(value, `tripProfiles[${index}]`);
    const nameKey = `${profile.scenarioId}:${profile.name.trim().toLowerCase()}`;
    if (ids.has(profile.id) || !scenarioIds.has(profile.scenarioId)) throw new Error(`Invalid project backup: tripProfiles[${index}] references an invalid scenario or duplicate id`);
    if (names.has(nameKey)) throw new Error(`Invalid project backup: duplicate Trip profile name in scenario ${profile.scenarioId}`);
    ids.add(profile.id); names.add(nameKey); return profile;
  });
}

function validateGenerationSets(values: unknown[], scenarioIds: Set<string>, routes: Map<string, Route>, patterns: RoutePattern[], serviceDays: ServiceDayDefinition[]): TripGenerationSet[] {
  const ids = new Set<string>(); const patternIds = new Set(patterns.map((pattern) => pattern.id)); const dayIds = new Set(serviceDays.map((day) => day.id));
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: generationSets[${index}] must be an object`);
    const set = value as unknown as TripGenerationSet;
    requiredString(set.id, `generationSets[${index}].id`); if (ids.has(set.id)) throw new Error(`Invalid project backup: duplicate generation set id ${set.id}`); ids.add(set.id);
    if (!scenarioIds.has(set.scenarioId) || !routes.has(set.routeId) || !patternIds.has(set.patternId) || !dayIds.has(set.serviceDayId)) throw new Error(`Invalid project backup: generationSets[${index}] references a missing record`);
    if (!isRecord(set.limit)) throw new Error(`Invalid project backup: generationSets[${index}].limit must be an object`);
    requiredString(set.name, `generationSets[${index}].name`); if (!Number.isInteger(set.firstDeparture) || set.firstDeparture < 0 || !Number.isInteger(set.headwaySeconds) || set.headwaySeconds <= 0) throw new Error(`Invalid project backup: generationSets[${index}] has invalid timing`);
    if (set.limit.mode === 'endTime') { if (!Number.isInteger(set.limit.endTime) || set.limit.endTime < set.firstDeparture) throw new Error(`Invalid project backup: generationSets[${index}].limit`); }
    else if (set.limit.mode !== 'tripCount' || !Number.isInteger(set.limit.tripCount) || set.limit.tripCount <= 0) throw new Error(`Invalid project backup: generationSets[${index}].limit`);
    if (!Number.isInteger(set.generationRevision) || set.generationRevision < 0) throw new Error(`Invalid project backup: generationSets[${index}].generationRevision`);
    assertMetadata(value, `generationSets[${index}]`); return set;
  });
}

function validateTrips(values: unknown[], scenarioIds: Set<string>, routes: Map<string, Route>, patterns: RoutePattern[], serviceDays: ServiceDayDefinition[], generationSets: TripGenerationSet[], runtimeProfiles: RuntimeProfile[]): Trip[] {
  const ids = new Set<string>(); const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern])); const setIds = new Set(generationSets.map((set) => set.id)); const profileIds = new Set(runtimeProfiles.map((profile) => profile.id)); const dayIds = new Set(serviceDays.map((day) => day.id));
  const dayScenario = new Map(serviceDays.map((day) => [day.id, day.scenarioId]));
  return values.map((value, index) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: trips[${index}] must be an object`);
    const trip = value as unknown as Trip; requiredString(trip.id, `trips[${index}].id`); if (ids.has(trip.id)) throw new Error(`Invalid project backup: duplicate trip id ${trip.id}`); ids.add(trip.id);
    const pattern = patternById.get(trip.patternId); if (!scenarioIds.has(trip.scenarioId) || !routes.has(trip.routeId) || !pattern || !dayIds.has(trip.serviceDayId)) throw new Error(`Invalid project backup: trips[${index}] references a missing record`);
    if (routes.get(trip.routeId)!.scenarioId !== trip.scenarioId || pattern.scenarioId !== trip.scenarioId || pattern.routeId !== trip.routeId || dayScenario.get(trip.serviceDayId) !== trip.scenarioId) throw new Error(`Invalid project backup: trips[${index}] references a Route, Pattern, or service day from another Scenario`);
    if (!isRecord(trip.provenance)) throw new Error(`Invalid project backup: trips[${index}].provenance must be an object`);
    if (trip.provenance?.generationSetId && !setIds.has(trip.provenance.generationSetId)) throw new Error(`Invalid project backup: trips[${index}] references a missing generation set`);
    const source = trip.provenance?.calculationSource;
    const sourceProfileId = source?.runtimeProfileId ?? trip.provenance?.runtimeProfileId;
    const sourceRevision = source?.runtimeCalculationRevision ?? trip.provenance?.runtimeCalculationRevision;
    if (sourceProfileId && !profileIds.has(sourceProfileId)) throw new Error(`Invalid project backup: trips[${index}] references a missing runtime profile`);
    const sourceProfile = sourceProfileId ? runtimeProfiles.find((profile) => profile.id === sourceProfileId) : undefined;
    if (sourceProfile && sourceProfile.patternId !== trip.patternId) throw new Error(`Invalid project backup: trips[${index}] runtime profile does not belong to the trip pattern`);
    if (sourceRevision !== undefined && (!Number.isInteger(sourceRevision) || sourceRevision < 0)) throw new Error(`Invalid project backup: trips[${index}] has an invalid runtime calculation revision`);
    if (source?.runtimeInputsSignature !== undefined && (typeof source.runtimeInputsSignature !== 'string' || !source.runtimeInputsSignature)) throw new Error(`Invalid project backup: trips[${index}] has an invalid runtime inputs signature`);
    if (!Array.isArray(trip.stopTimes) || trip.stopTimes.length !== pattern.points.length) throw new Error(`Invalid project backup: trips[${index}].stopTimes`);
    const pointIds = new Set(pattern.points.map((point) => point.id));
    for (const point of trip.stopTimes) { requiredString(point.patternPointId, `trips[${index}].stopTimes.patternPointId`); if (!pointIds.has(point.patternPointId) || !Number.isInteger(point.sequence) || !Number.isInteger(point.time) || point.time < 0) throw new Error(`Invalid project backup: trips[${index}].stopTimes`); }
    if (new Set(trip.stopTimes.map((point) => point.patternPointId)).size !== trip.stopTimes.length) throw new Error(`Invalid project backup: trips[${index}].stopTimes repeats a Pattern point`);
    assertMetadata(value, `trips[${index}]`); return trip;
  });
}

const ACTIVITY_TYPES = ['pullOut', 'revenueTrip', 'deadhead', 'pullIn'];
const ACTIVITY_NUMBER_FIELDS = ['startTime', 'endTime', 'minutesBeforeFirstTrip', 'minutesAfterLastTrip', 'minutesAfterPreviousTrip', 'miles'];

/** A Block without a Blocking Scenario is a pre-Phase-4 placeholder; Decision 0019 item 13 discards it on import. A malformed value is not "absent": the Block is kept so validation rejects it. */
function isPlaceholderBlock(value: unknown): boolean {
  return isRecord(value) && (value.blockingScenarioId === undefined || value.blockingScenarioId === null || value.blockingScenarioId === '');
}

/** Checks the shape of one Block's activities, so the later checks can rely on it. */
function validateActivityShapes(block: Block, index: number): void {
  const ids = new Set<string>();
  block.activities.forEach((value, position) => {
    const where = `blocks[${index}].activities[${position}]`;
    if (!isRecord(value)) throw new Error(`Invalid project backup: ${where} must be an object`);
    const id = requiredString(value.id, `${where}.id`);
    if (ids.has(id)) throw new Error(`Invalid project backup: block "${block.label}" repeats activity id ${id}`);
    ids.add(id);
    if (typeof value.type !== 'string' || !ACTIVITY_TYPES.includes(value.type)) throw new Error(`Invalid project backup: ${where}.type is not a supported activity type`);
    if (!Number.isInteger(value.sequence) || (value.sequence as number) < 0) throw new Error(`Invalid project backup: ${where}.sequence must be a whole number`);
    if (value.type === 'revenueTrip') { requiredString(value.tripId, `${where}.tripId`); return; }
    const required = value.type === 'deadhead' ? ['fromNodeId', 'toNodeId'] : value.type === 'pullOut' ? ['toNodeId'] : ['fromNodeId'];
    for (const field of required) requiredString(value[field], `${where}.${field}`);
    for (const field of ['fromNodeId', 'toNodeId']) if (value[field] !== undefined && typeof value[field] !== 'string') throw new Error(`Invalid project backup: ${where}.${field} must be text`);
    for (const field of ACTIVITY_NUMBER_FIELDS) if (value[field] !== undefined && (typeof value[field] !== 'number' || !Number.isFinite(value[field]))) throw new Error(`Invalid project backup: ${where}.${field} must be a number`);
  });
}

/**
 * The refusal for a file that gives two Blocks of one Blocking Scenario the same label on one service day (Decision 0039). It says what is
 * wrong, how many labels repeat in the whole file, that nothing was imported, and the way out: the file is not repaired on import, so the
 * planner renames the repeated labels where the file was exported, exports again, and imports the new file (user decision, 2026-10-23).
 */
function repeatedBlockLabelsMessage(blockingScenarioName: string, label: string, serviceDayId: string, entries: Array<{ value: unknown; index: number }>, serviceDays: ServiceDayDefinition[]): string {
  const seen = new Set<string>(); const repeated = new Set<string>();
  for (const { value } of entries) {
    if (!isRecord(value) || typeof value.label !== 'string' || typeof value.blockingScenarioId !== 'string' || typeof value.serviceDayId !== 'string') continue;
    const key = `${value.blockingScenarioId}\u0000${value.serviceDayId}\u0000${value.label.trim()}`;
    if (seen.has(key)) repeated.add(key); else seen.add(key);
  }
  const others = Math.max(0, repeated.size - 1);
  const day = serviceDays.find((item) => item.id === serviceDayId)?.name ?? 'the same service day';
  return `Invalid project backup: Blocking Scenario "${blockingScenarioName}" has more than one Block labeled "${label}" on ${day}${others ? `, and ${others} other label${others === 1 ? '' : 's'} repeat${others === 1 ? 's' : ''} in this file` : ''}. Block labels must be different on each service day. Nothing was imported. Rename the repeated label${others ? 's' : ''} in the project where this file was exported, export it again, and import the new file.`;
}

/** `entries` carry each Block's position in the file, so a message names the right `blocks[n]` after placeholders are removed. */
function validateBlocks(entries: Array<{ value: unknown; index: number }>, scenarioIds: Set<string>, serviceDays: ServiceDayDefinition[], trips: Trip[], blockingScenarios: BlockingScenario[] = []): Block[] {
  const ids = new Set<string>(); const tripIds = new Set(trips.map((trip) => trip.id)); const dayIds = new Set(serviceDays.map((day) => day.id));
  const dayScenario = new Map(serviceDays.map((day) => [day.id, day.scenarioId]));
  const labels = new Set<string>();
  const blockingScenarioById = new Map(blockingScenarios.map((scenario) => [scenario.id, scenario]));
  return entries.map(({ value, index }) => {
    if (!isRecord(value)) throw new Error(`Invalid project backup: blocks[${index}] must be an object`);
    const block = value as unknown as Block; requiredString(block.id, `blocks[${index}].id`); if (ids.has(block.id)) throw new Error(`Invalid project backup: duplicate block id ${block.id}`); ids.add(block.id);
    if (!scenarioIds.has(block.scenarioId) || !dayIds.has(block.serviceDayId)) throw new Error(`Invalid project backup: blocks[${index}] references a missing record`); requiredString(block.label, `blocks[${index}].label`); if (!Array.isArray(block.activities)) throw new Error(`Invalid project backup: blocks[${index}].activities`);
    if (dayScenario.get(block.serviceDayId) !== block.scenarioId) throw new Error(`Invalid project backup: blocks[${index}] references a service day from another Scenario`);
    const owner = blockingScenarioById.get(block.blockingScenarioId as string);
    if (!owner || owner.scenarioId !== block.scenarioId) throw new Error(`Invalid project backup: block ${block.id} references an invalid Blocking Scenario`);
    // A normalized Block stores no Trip Profile of its own (Decision 0019 item 9). An older export may carry the one its Blocking Scenario has.
    if (block.tripProfileId && block.tripProfileId !== owner.tripProfileId) throw new Error(`Invalid project backup: normalized block ${block.id} duplicates mismatched Trip Profile ownership`);
    const labelKey = `${owner.id}\u0000${block.serviceDayId}\u0000${block.label.trim()}`;
    if (labels.has(labelKey)) throw new Error(repeatedBlockLabelsMessage(owner.name, block.label, block.serviceDayId, entries, serviceDays));
    labels.add(labelKey);
    validateActivityShapes(block, index);
    for (const activity of block.activities) { if (activity.type === 'revenueTrip' && !tripIds.has(activity.tripId)) throw new Error(`Invalid project backup: block ${block.id} references a missing trip`); }
    assertMetadata(value, `blocks[${index}]`); return block;
  });
}

const BLOCK_PROBLEMS: Record<string, string> = {
  'block.missingTrip': 'it references a Trip that is not in the file',
  'block.tripContextMismatch': 'it contains a Trip from another Scenario or service day',
  'block.tripProfileMismatch': 'it contains a Trip from a different Trip Profile than its Blocking Scenario',
  'block.missingPattern': 'a Trip in it has a Pattern that is not in the file',
  'block.multiplePullOut': 'it has more than one pull-out',
  'block.multiplePullIn': 'it has more than one pull-in',
  'block.pullOutMustBeFirst': 'its pull-out is not the first activity',
  'block.pullInMustBeLast': 'its pull-in is not the last activity',
  'block.multipleDeadheads': 'it has more than one deadhead between two Trips',
  'block.deadheadPlacement': 'a deadhead is not between two Trips',
  'block.invalidActivityTime': 'a deadhead has an invalid time',
  'block.invalidBoundaryTiming': 'a pull-out or pull-in has an invalid time',
  'block.invalidMiles': 'an activity has invalid miles',
  'block.deadheadNodesRequired': 'a deadhead is missing a Node',
  'block.pullOutNodeRequired': 'its pull-out is missing a Node',
  'block.pullInNodeRequired': 'its pull-in is missing a Node',
};

/** Checks that need the recovered Node references and the normalized Trips: Node ownership, Trip ownership, and the Blocking rules. */
function validateBlockContents(blocks: Block[], trips: Trip[], patterns: RoutePattern[], nodes: Node[], blockingScenarios: BlockingScenario[], reported: ReadonlySet<string>): void {
  const nodeScenario = new Map(nodes.map((node) => [node.id, node.scenarioId]));
  const tripById = new Map(trips.map((trip) => [trip.id, trip]));
  const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]));
  const ownerById = new Map(blockingScenarios.map((scenario) => [scenario.id, scenario]));
  for (const block of blocks) {
    for (const activity of block.activities) {
      if (activity.type === 'revenueTrip') continue;
      for (const end of ['fromNodeId', 'toNodeId'] as const) {
        const nodeId = (activity as { fromNodeId?: string; toNodeId?: string })[end];
        // A reference of a Scenario copy that recovery could not repair is reported to the planner instead (Decision 0038); the file still imports.
        if (nodeId && nodeScenario.get(nodeId) !== block.scenarioId && !reported.has(`${block.id}\u0000${activity.id}\u0000${end}`)) throw new Error(`Invalid project backup: block "${block.label}" has a ${activity.type === 'pullOut' ? 'pull-out' : activity.type === 'pullIn' ? 'pull-in' : 'deadhead'} that references a Node that is not in its Scenario`);
      }
    }
  }
  for (const owner of blockingScenarios) {
    const assignments = validateBlockingAssignments(owner, blocks as BlockingBlock[], tripById).find((found) => found.severity === 'error');
    if (assignments) {
      const block = blocks.find((candidate) => candidate.id === assignments.entityId);
      throw new Error(`Invalid project backup: block "${block?.label ?? assignments.entityId}" assigns a Trip that is already assigned in Blocking Scenario "${owner.name}"`);
    }
  }
  for (const block of blocks) {
    const owner = ownerById.get(block.blockingScenarioId as string);
    // The sequence numbers of activities are renumbered by the next edit, so an older export that left gaps still imports.
    const problem = validateBlockingBlock(block as BlockingBlock, { scenario: { id: block.scenarioId }, blockingScenario: owner, trips: tripById, patterns: patternById })
      .find((found) => found.category === 'structural' && found.ruleId !== 'block.sequence');
    if (problem) throw new Error(`Invalid project backup: block "${block.label}" is not valid because ${BLOCK_PROBLEMS[problem.messageKey] ?? problem.messageKey}`);
  }
}

export function parseProjectBackup(payload: string): ProjectSnapshot {
  return parseProjectBackupWithReport(payload).snapshot;
}

/** Parses and validates a backup. Whatever is wrong with the file, the error is one a planner can read; no write has happened yet. */
export function parseProjectBackupWithReport(payload: string): { snapshot: ProjectSnapshot; report: BackupImportReport } {
  try {
    return parseValidatedBackup(payload);
  } catch (error) {
    // A field of the wrong type that no check above names would otherwise surface as a raw runtime error.
    if (error instanceof TypeError || error instanceof RangeError) {
      console.error('Backup import failed on unexpected data.', error);
      throw new Error('Invalid project backup: the file contains data in an unexpected form', { cause: error });
    }
    throw error;
  }
}

function parseValidatedBackup(payload: string): { snapshot: ProjectSnapshot; report: BackupImportReport } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error('Invalid project backup: malformed JSON');
  }
  if (!isRecord(parsed)) throw new Error('Invalid project backup: root must be an object');
  const version = parsed.exportSchemaVersion as number;
  if (parsed.format !== PROJECT_BACKUP_FORMAT || !Number.isInteger(version) || version < LEGACY_PROJECT_BACKUP_SCHEMA_VERSION || version > PROJECT_BACKUP_SCHEMA_VERSION) {
    throw new Error('Unsupported project backup format or schema version');
  }
  requiredString(parsed.exportedAt, 'exportedAt');
  const project = validateProject(parsed.project);
  const scenarios = validateScenarios(requiredArray(parsed.scenarios, 'scenarios'), project.id);
  const scenarioIds = new Set(scenarios.map((scenario) => scenario.id));
  const serviceDays = validateServiceDays(requiredArray(parsed.serviceDays, 'serviceDays'), scenarioIds);
  scenarios.forEach((scenario, index) => validateScenarioImportNotes(scenario as unknown as Record<string, unknown>, index, serviceDays));
  scenarios.forEach((scenario, index) => validateScenarioGtfsExportSettings(scenario as unknown as Record<string, unknown>, index, serviceDays));
  const routes = validateRoutes(requiredArray(parsed.routes, 'routes'), scenarioIds, serviceDays);
  const routeById = new Map(routes.map((route) => [route.id, route]));
  const nodes = validateNodes(requiredArray(parsed.nodes, 'nodes'), routeById);
  const rawPatterns = requiredArray(parsed.patterns, 'patterns');
  const directions = parsed.directions === undefined ? undefined : validateDirections(
    recoverCopiedDirectionColumnNodeReferences(requiredArray(parsed.directions, 'directions'), rawPatterns, routeById, nodes),
    routeById,
    nodes,
  );
  const patterns = validatePatterns(rawPatterns, routeById, nodes, directions);
  // Every Runtime profile of a Route uses one calculation method (Decision 0045). A file with mixed methods on a Route takes the method
  // most of that Route's profiles use; the profiles that change get the next calculation revision, and their Trips keep their times.
  const unifiedRuntime = unifyRouteRuntimeCalculationMethods(parsed.exportSchemaVersion === LEGACY_PROJECT_BACKUP_SCHEMA_VERSION
    ? []
    : validateRuntimeProfiles(requiredArray(parsed.runtimeProfiles, 'runtimeProfiles'), patterns), new Date().toISOString());
  const runtimeProfiles = unifiedRuntime.profiles;
  const runtimeAssignments = parsed.exportSchemaVersion === LEGACY_PROJECT_BACKUP_SCHEMA_VERSION
    ? []
    : validateRuntimeAssignments(requiredArray(parsed.runtimeAssignments, 'runtimeAssignments'));
  assertRuntimeGraph(runtimeProfiles, runtimeAssignments, patterns, serviceDays);
  // Current authoritative backups omit generationSets. A non-empty collection is
  // still accepted so historical Phase 2 files can be inspected and copied.
  const suppliedTripProfiles = version >= 4 ? validateTripProfiles(requiredArray(parsed.tripProfiles ?? [], 'tripProfiles'), scenarioIds) : [];
  const generationSets = version >= 3
    ? (parsed.generationSets === undefined ? [] : validateGenerationSets(requiredArray(parsed.generationSets, 'generationSets'), scenarioIds, routeById, patterns, serviceDays))
    : [];
  const trips = version >= 3 ? validateTrips(requiredArray(parsed.trips, 'trips'), scenarioIds, routeById, patterns, serviceDays, generationSets, runtimeProfiles) : [];
  const provisionalTripProfiles = suppliedTripProfiles.length ? suppliedTripProfiles : scenarios.map((scenario) => ({ id: newId(), scenarioId: scenario.id, name: 'Default', ...metadata() }));
  const blockingScenarios = version >= 5
    ? validateBlockingScenarios(requiredArray(parsed.blockingScenarios ?? [], 'blockingScenarios'), scenarioIds, provisionalTripProfiles, version >= 8 ? { patterns, nodes, serviceDays } : undefined)
    : [];
  const costingAssumptions = version >= 6
    ? validateCostingAssumptions(requiredArray(parsed.costingAssumptions, 'costingAssumptions'), scenarioIds, serviceDays, provisionalTripProfiles, version >= 11, routes, version >= 12)
    : [];
  const plannedFrequencies = version >= 10
    ? validatePlannedFrequencies(requiredArray(parsed.plannedFrequencies ?? [], 'plannedFrequencies'), { scenarioIds, routes, serviceDays, directions: directions ?? [], nodes })
    : [];
  // Decision 0079. Version 13 and later files; earlier files have no stop sets. Decision 0080: a Node's stop ID (version 13) moves to the
  // points of its Route's patterns, and the Nodes are kept without it.
  const fileStopSets = version >= 13
    ? validateRouteStopSets(requiredArray(parsed.routeStopSets ?? [], 'routeStopSets'), { scenarioIds, routes, patterns })
    : [];
  const movedCodes = moveNodeStopCodesToPatterns({ nodes, patterns, routeStopSets: fileStopSets, now: new Date().toISOString(), makeId: newId });
  const routeStopSets = movedCodes.routeStopSets;
  // Blocks without a Blocking Scenario are pre-Phase-4 placeholders (version 3 and 4 files hold only those). They are discarded and counted.
  const blockValues = version >= 3 ? requiredArray(parsed.blocks, 'blocks') : [];
  const keptBlockEntries = blockValues.map((value, index) => ({ value, index })).filter((entry) => !isPlaceholderBlock(entry.value));
  const validatedBlocks = validateBlocks(keptBlockEntries, scenarioIds, serviceDays, trips, blockingScenarios);
  // Files exported after a Scenario was duplicated by the older code name the source Scenario's Nodes in the copy's Blocks (Decision 0038).
  const recovery = recoverScenarioCopyNodeReferences({ scenarios, routes, nodes, patterns, trips, blocks: validatedBlocks });
  const blocks = recovery.blocks;
  assertTripProfileReferences(trips, blocks);
  const tripProfiles = provisionalTripProfiles;
  const defaultProfileByScenario = new Map(tripProfiles.map((profile) => [profile.scenarioId, profile.id]));
  const tripProfileById = new Map(tripProfiles.map((profile) => [profile.id, profile]));
  for (const trip of trips) {
    if (trip.tripProfileId) {
      const profile = tripProfileById.get(trip.tripProfileId);
      if (!profile || profile.scenarioId !== trip.scenarioId) throw new Error(`Invalid project backup: trips contains an invalid Trip profile reference`);
    }
  }
  for (const block of blocks) {
    if (block.tripProfileId) {
      const profile = tripProfileById.get(block.tripProfileId);
      if (!profile || profile.scenarioId !== block.scenarioId) throw new Error(`Invalid project backup: blocks contains an invalid Trip profile reference`);
    }
  }
  const normalizedTrips = withRecordedRuntimeSignatures(trips.map((trip) => ({ ...trip, tripProfileId: trip.tripProfileId ?? defaultProfileByScenario.get(trip.scenarioId) })), runtimeProfiles).trips;
  const reportedReferences = new Set(recovery.findings.map((found) => `${found.entityId}\u0000${found.parameters?.activityId}\u0000${found.parameters?.end === 'from' ? 'fromNodeId' : 'toNodeId'}`));
  validateBlockContents(blocks, normalizedTrips, patterns, nodes, blockingScenarios, reportedReferences);
  // A normalized Block stores no Trip Profile of its own; it follows from its Blocking Scenario (Decision 0019 item 9).
  const normalizedBlocks = blocks.map(({ tripProfileId: _derivedFromBlockingScenario, ...block }) => block);
  return {
    snapshot: { project, scenarios, serviceDays, routes, nodes: movedCodes.nodes, patterns, ...(directions ? { directions } : {}), runtimeProfiles, runtimeAssignments, tripProfiles, ...(blockingScenarios.length ? { blockingScenarios } : {}), ...(costingAssumptions.length ? { costingAssumptions } : {}), ...(plannedFrequencies.length ? { plannedFrequencies } : {}), ...(routeStopSets.length ? { routeStopSets } : {}), generationSets, trips: normalizedTrips, blocks: normalizedBlocks },
    report: { recoveredNodeReferences: recovery.recoveredReferences, recoveryFindings: recovery.findings, discardedPlaceholderBlocks: blockValues.length - keptBlockEntries.length, unifiedRuntimeProfiles: unifiedRuntime.changedProfileIds.length },
  };
}

export function exportProjectJson(snapshot: ProjectSnapshot, applicationVersion?: string): string {
  const backup: ProjectBackup = {
    format: PROJECT_BACKUP_FORMAT,
    exportSchemaVersion: PROJECT_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    ...(applicationVersion ? { applicationVersion } : {}),
    project: snapshot.project,
    scenarios: snapshot.scenarios,
    serviceDays: snapshot.serviceDays,
    routes: snapshot.routes,
    nodes: snapshot.nodes,
    patterns: snapshot.patterns,
    ...(snapshot.directions ? { directions: snapshot.directions } : {}),
    runtimeProfiles: snapshot.runtimeProfiles,
    runtimeAssignments: snapshot.runtimeAssignments,
    ...(snapshot.tripProfiles?.length ? { tripProfiles: snapshot.tripProfiles } : {}),
    ...(snapshot.blockingScenarios?.length ? { blockingScenarios: snapshot.blockingScenarios } : {}),
    costingAssumptions: snapshot.costingAssumptions ?? [],
    ...(snapshot.plannedFrequencies?.length ? { plannedFrequencies: snapshot.plannedFrequencies } : {}),
    ...(snapshot.routeStopSets?.length ? { routeStopSets: snapshot.routeStopSets } : {}),
    ...(snapshot.generationSets.length ? { generationSets: snapshot.generationSets } : {}),
    trips: snapshot.trips,
    blocks: snapshot.blocks,
  };
  return JSON.stringify(backup, null, 2);
}

export function importProjectJson(payload: string): ProjectSnapshot {
  return parseProjectBackup(payload);
}

/**
 * Create an import-as-copy graph with fresh identifiers and independent references. The copied Project is named `name` when given, and
 * otherwise "<source name> Copy".
 */
export function cloneProjectSnapshot(source: ProjectSnapshot, now = new Date().toISOString(), name?: string): ProjectSnapshot {
  const projectId = newId();
  const scenarioIds = new Map(source.scenarios.map((scenario) => [scenario.id, newId()]));
  const routeIds = new Map(source.routes.map((route) => [route.id, newId()]));
  const nodeIds = new Map(source.nodes.map((node) => [node.id, newId()]));
  const patternIds = new Map(source.patterns.map((pattern) => [pattern.id, newId()]));
  const directionIds = new Map((source.directions ?? []).map((direction) => [direction.id, newId()]));
  const directionColumnIds = new Map((source.directions ?? []).flatMap((direction) => direction.columns.map((column) => [column.id, newId()] as const)));
  const profileIds = new Map(source.runtimeProfiles.map((profile) => [profile.id, newId()]));
  const sourceTripProfiles = source.tripProfiles?.length ? source.tripProfiles : source.scenarios.map((scenario) => ({ id: `legacy-${scenario.id}`, scenarioId: scenario.id, name: 'Default', ...metadata(now) }));
  const tripProfileIds = new Map(sourceTripProfiles.map((profile) => [profile.id, newId()]));
  const blockingScenarioIds = new Map((source.blockingScenarios ?? []).map((scenario) => [scenario.id, newId()]));
  const serviceDays = source.serviceDays.map((day) => ({ ...day, id: newId(), scenarioId: scenarioIds.get(day.scenarioId)!, ...metadata(now) }));
  const serviceDayIds = new Map(source.serviceDays.map((day, index) => [day.id, serviceDays[index].id]));
  const costingAssumptions = (source.costingAssumptions ?? []).map((assumptions) => ({
    ...assumptions,
    id: newId(),
    scenarioId: scenarioIds.get(assumptions.scenarioId)!,
    // The typed estimate factors name service days, which get new identifiers in the copy (Decision 0051).
    ...(assumptions.estimateFactors ? { estimateFactors: remapEstimateFactorDays(assumptions.estimateFactors, serviceDayIds) } : {}),
    // Trip-Profile-owned factors name Trip Profiles and service days, which both get new identifiers (Decision 0062).
    ...(assumptions.tripProfileEstimateFactors ? { tripProfileEstimateFactors: remapTripProfileEstimateFactors(assumptions.tripProfileEstimateFactors, tripProfileIds, serviceDayIds) } : {}),
    // Route-owned factors name Trip Profiles, Routes and service days, which all get new identifiers (Decision 0077).
    ...(assumptions.routeEstimateFactors ? { routeEstimateFactors: remapRouteEstimateFactors(assumptions.routeEstimateFactors, tripProfileIds, routeIds, serviceDayIds) } : {}),
    ...metadata(now),
  }));

  const project: Project = { ...source.project, id: projectId, name: name ?? `${source.project.name} Copy`, ...metadata(now) };
  const scenarios = source.scenarios.map((scenario) => ({ ...scenario, id: scenarioIds.get(scenario.id)!, projectId, sourceScenarioId: scenarioIds.get(scenario.sourceScenarioId ?? ''), ...(scenario.importNotes ? { importNotes: remapImportNotes(scenario.importNotes, serviceDayIds) } : {}), ...(scenario.gtfsExportSettings ? { gtfsExportSettings: remapGtfsExportSettings(scenario.gtfsExportSettings, serviceDayIds) } : {}), ...metadata(now) }));
  const routes = source.routes.map((route) => ({ ...route, id: routeIds.get(route.id)!, scenarioId: scenarioIds.get(route.scenarioId)!, ...(route.ownAnnualServiceDays ? { ownAnnualServiceDays: remapOwnAnnualServiceDays(route.ownAnnualServiceDays, serviceDayIds) } : {}), ...metadata(now) }));
  const nodes = source.nodes.map((node) => ({ ...node, id: nodeIds.get(node.id)!, scenarioId: scenarioIds.get(node.scenarioId)!, routeId: routeIds.get(node.routeId)!, ...metadata(now) }));
  const directions = (source.directions ?? []).map((direction) => ({
    ...direction,
    id: directionIds.get(direction.id)!,
    scenarioId: scenarioIds.get(direction.scenarioId)!,
    routeId: routeIds.get(direction.routeId)!,
    columns: direction.columns.map((column) => ({
      ...column,
      id: directionColumnIds.get(column.id)!,
      nodeId: nodeIds.get(column.nodeId) ?? column.nodeId,
    })),
    ...metadata(now),
  }));
  const patterns = source.patterns.map((pattern) => ({
    ...pattern,
    id: patternIds.get(pattern.id)!,
    scenarioId: scenarioIds.get(pattern.scenarioId)!,
    routeId: routeIds.get(pattern.routeId)!,
    directionId: pattern.directionId ? directionIds.get(pattern.directionId) : undefined,
    points: pattern.points.map((point, sequence) => ({ ...point, id: newId(), nodeId: nodeIds.get(point.nodeId)!, sequence, directionColumnId: point.directionColumnId ? directionColumnIds.get(point.directionColumnId) : undefined })),
    ...metadata(now),
  }));
  const runtimeProfiles = source.runtimeProfiles.map((profile) => ({
    ...profile,
    id: profileIds.get(profile.id)!,
    scenarioId: scenarioIds.get(profile.scenarioId)!,
    routeId: routeIds.get(profile.routeId)!,
    patternId: patternIds.get(profile.patternId)!,
    bands: profile.bands.map((band) => ({ ...band, id: newId(), segmentRuntimeSeconds: [...band.segmentRuntimeSeconds] })),
    ...metadata(now),
  }));
  const runtimeAssignments = source.runtimeAssignments.map((assignment) => ({
    ...assignment,
    id: newId(),
    scenarioId: scenarioIds.get(assignment.scenarioId)!,
    patternId: patternIds.get(assignment.patternId)!,
    serviceDayId: serviceDayIds.get(assignment.serviceDayId)!,
    runtimeProfileId: profileIds.get(assignment.runtimeProfileId)!,
    ...metadata(now),
  }));
  const tripProfiles = sourceTripProfiles.map((profile) => ({ ...profile, id: tripProfileIds.get(profile.id)!, scenarioId: scenarioIds.get(profile.scenarioId)!, sourceTripProfileId: profile.id, ...metadata(now) }));
  const generationSetIds = new Map(source.generationSets.map((set) => [set.id, newId()]));
  const tripIds = new Map(source.trips.map((trip) => [trip.id, newId()]));
  const blockIds = new Map(source.blocks.map((block) => [block.id, newId()]));
  const pointIds = new Map<string, string>();
  source.patterns.forEach((pattern, patternIndex) => pattern.points.forEach((point, pointIndex) => pointIds.set(point.id, patterns[patternIndex].points[pointIndex].id)));
  const generationSets = source.generationSets.map((set) => ({ ...set, id: generationSetIds.get(set.id)!, scenarioId: scenarioIds.get(set.scenarioId)!, routeId: routeIds.get(set.routeId)!, serviceDayId: serviceDayIds.get(set.serviceDayId)!, patternId: patternIds.get(set.patternId)!, ...metadata(now) }));
  const trips = source.trips.map((trip) => ({ ...trip, id: tripIds.get(trip.id)!, scenarioId: scenarioIds.get(trip.scenarioId)!, routeId: routeIds.get(trip.routeId)!, serviceDayId: serviceDayIds.get(trip.serviceDayId)!, patternId: patternIds.get(trip.patternId)!, tripProfileId: trip.tripProfileId ? tripProfileIds.get(trip.tripProfileId) : tripProfileIds.get(sourceTripProfiles.find((profile) => profile.scenarioId === trip.scenarioId)?.id ?? ''), stopTimes: trip.stopTimes.map((point) => ({ ...point, patternPointId: pointIds.get(point.patternPointId) ?? point.patternPointId })), provenance: { ...trip.provenance, generationSetId: trip.provenance.generationSetId ? generationSetIds.get(trip.provenance.generationSetId) : undefined, runtimeProfileId: trip.provenance.runtimeProfileId ? profileIds.get(trip.provenance.runtimeProfileId) : undefined, calculationSource: trip.provenance.calculationSource ? { ...trip.provenance.calculationSource, runtimeProfileId: profileIds.get(trip.provenance.calculationSource.runtimeProfileId) ?? trip.provenance.calculationSource.runtimeProfileId } : undefined }, ...metadata(now) }));
  const blockingScenarios = (source.blockingScenarios ?? []).map((scenario) => ({ ...scenario, id: blockingScenarioIds.get(scenario.id)!, scenarioId: scenarioIds.get(scenario.scenarioId)!, tripProfileId: tripProfileIds.get(scenario.tripProfileId)!, ...metadata(now), ...(scenario.autoBlocking ? { autoBlocking: remapAutoBlockingRecord(scenario.autoBlocking, { patterns: patternIds, routes: routeIds, nodes: nodeIds, serviceDays: serviceDayIds, blockingScenarios: blockingScenarioIds }, now) } : {}) }));
  const blocks = source.blocks.map((block) => ({ ...block, id: blockIds.get(block.id)!, scenarioId: scenarioIds.get(block.scenarioId)!, serviceDayId: serviceDayIds.get(block.serviceDayId)!, ...(block.blockingScenarioId ? { blockingScenarioId: blockingScenarioIds.get(block.blockingScenarioId) } : {}), tripProfileId: block.tripProfileId ? tripProfileIds.get(block.tripProfileId) : (block.blockingScenarioId ? undefined : tripProfileIds.get(sourceTripProfiles.find((profile) => profile.scenarioId === block.scenarioId)?.id ?? '')), activities: block.activities.map((activity) => {
    const remapped = activity.type === 'revenueTrip' ? { ...activity, tripId: tripIds.get(activity.tripId) ?? activity.tripId } : { ...activity };
    return { ...remapped, id: newId(), ...(('fromNodeId' in remapped && remapped.fromNodeId) ? { fromNodeId: nodeIds.get(remapped.fromNodeId) ?? remapped.fromNodeId } : {}), ...(('toNodeId' in remapped && remapped.toNodeId) ? { toNodeId: nodeIds.get(remapped.toNodeId) ?? remapped.toNodeId } : {}) };
  }), ...metadata(now) }));
  const plannedFrequencies = (source.plannedFrequencies ?? []).map((plan) => ({
    ...plan,
    id: newId(),
    scenarioId: scenarioIds.get(plan.scenarioId)!,
    routeId: routeIds.get(plan.routeId)!,
    serviceDayId: serviceDayIds.get(plan.serviceDayId)!,
    periods: plan.periods.map((period) => ({ ...period, id: newId() })),
    measureNodeIdByDirectionId: remapMeasureNodes(plan.measureNodeIdByDirectionId, directionIds, nodeIds),
    ...metadata(now),
  }));
  const routeStopSets: RouteStopSet[] = (source.routeStopSets ?? []).map((set) => remapRouteStopSet(set, { id: newId(), scenarioId: scenarioIds.get(set.scenarioId)!, routeId: routeIds.get(set.routeId)!, patternIds, pointIds }, now));
  return { project, scenarios, serviceDays, routes, nodes, patterns, ...(source.directions ? { directions } : {}), runtimeProfiles, runtimeAssignments, tripProfiles, ...(blockingScenarios.length ? { blockingScenarios } : {}), costingAssumptions, ...(plannedFrequencies.length ? { plannedFrequencies } : {}), ...(routeStopSets.length ? { routeStopSets } : {}), generationSets, trips, blocks };
}
