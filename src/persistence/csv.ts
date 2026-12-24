import type { Block, BlockingBlock, BlockingScenario, DirectionTimepointColumn, Node, Route, RouteDirection, RoutePattern, RuntimeProfile, Scenario, Trip, TripGenerationSet, TripProfile } from '../domain/types';
import type { BlockSummary, BlockingSummary } from '../domain/blocking';
import { roundCostingDisplay, type CostingAssumptionsInput, type CostingCalculationResult } from '../domain/costing';
import type { EstimatedCostingCalculationResult } from '../domain/estimatedCosting';
import { formatServiceTime } from '../domain/time';
import { UNATTRIBUTED_ROUTE_NAME } from '../domain/costSummary';
import type { CostingRouteResult } from '../domain/routeCosting';
import { neutralizeFormulaText } from '../domain/csvFormula';
/** Quotes a field that contains a comma, a double quote, or a line break (LF, CR, or CRLF). Every CSV writer in the application uses this rule. */
export function csvEscape(value: unknown): string { const s = String(value ?? ''); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; }
// The formula protection lives in the domain (`src/domain/csvFormula.ts`) so the comparison rules can use it; it is re-exported here from its old place.
export { neutralizeFormulaText, restoreFormulaText } from '../domain/csvFormula';

/** `freeText` names the columns that hold user-entered text (names, labels, notes); only those are protected against formulas. Header cells are escaped like any other cell. */
export function toCsv(headers: string[], rows: Array<object>, freeText: readonly string[] = []): string {
  const protectedColumns = new Set(freeText);
  const cell = (header: string, value: unknown) => csvEscape(protectedColumns.has(header) && typeof value === 'string' ? neutralizeFormulaText(value) : value);
  return [headers.map((header) => csvEscape(header)), ...rows.map((row) => { const record = row as Record<string, unknown>; return headers.map((header) => cell(header, record[header])); })].map((row) => row.join(',')).join('\r\n') + '\r\n';
}
export const routeCsv = (route: Route) => toCsv(['id', 'scenarioId', 'name', 'shortName', 'description'], [route], ['name', 'shortName', 'description']);
export const nodesCsv = (nodes: Node[]) => toCsv(['id', 'scenarioId', 'routeId', 'name', 'shortName', 'kind', 'notes'], nodes, ['name', 'shortName', 'notes']);
export const patternsCsv = (patterns: RoutePattern[]) => toCsv(['id', 'scenarioId', 'routeId', 'name', 'directionId', 'sequence', 'directionLabel', 'notes'], patterns, ['name', 'directionLabel', 'notes']);
export const patternPointsCsv = (patterns: RoutePattern[]) => toCsv(['patternId', 'pointId', 'nodeId', 'sequence', 'cumulativeMiles', 'directionColumnId'], patterns.flatMap(p => p.points.map(point => ({ patternId: p.id, pointId: point.id, nodeId: point.nodeId, sequence: point.sequence, cumulativeMiles: point.cumulativeMiles, directionColumnId: point.directionColumnId }))));
export const directionsCsv = (directions: RouteDirection[]) => toCsv(['id', 'scenarioId', 'routeId', 'name', 'sequence'], directions, ['name']);
export const directionColumnsCsv = (directions: RouteDirection[]) => toCsv(['directionId', 'columnId', 'nodeId', 'sequence', 'labelOverride'], directions.flatMap((direction) => direction.columns.map((column: DirectionTimepointColumn) => ({ directionId: direction.id, columnId: column.id, nodeId: column.nodeId, sequence: column.sequence, labelOverride: column.labelOverride }))), ['labelOverride']);
export const runtimeBandsCsv = (profiles: RuntimeProfile[]) => toCsv(['profileId', 'patternId', 'profileName', 'calculationRevision', 'bandId', 'label', 'sequence', 'startTime', 'endTime', 'segmentRuntimeSeconds'], profiles.flatMap(profile => profile.bands.map(band => ({ profileId: profile.id, patternId: profile.patternId, profileName: profile.name, calculationRevision: profile.calculationRevision ?? 0, bandId: band.id, label: band.label, sequence: band.sequence, startTime: formatServiceTime(band.startTime), endTime: formatServiceTime(band.endTime), segmentRuntimeSeconds: band.segmentRuntimeSeconds.join('|') }))), ['profileName', 'label']);
/** @deprecated Historical pre-2R export retained for the old UI only. */
export const generationSetsCsv = (sets: TripGenerationSet[]) => toCsv(['id', 'scenarioId', 'routeId', 'serviceDayId', 'patternId', 'name', 'firstDeparture', 'headwaySeconds', 'limitMode', 'limitValue', 'generationRevision'], sets.map(set => ({ id: set.id, scenarioId: set.scenarioId, routeId: set.routeId, serviceDayId: set.serviceDayId, patternId: set.patternId, name: set.name, firstDeparture: formatServiceTime(set.firstDeparture), headwaySeconds: set.headwaySeconds, limitMode: set.limit.mode, limitValue: set.limit.mode === 'endTime' ? formatServiceTime(set.limit.endTime) : set.limit.tripCount, generationRevision: set.generationRevision })), ['name']);
export const tripsCsv = (trips: Trip[], tripProfiles: TripProfile[] = []) => {
  const names = new Map(tripProfiles.map((profile) => [profile.id, profile.name]));
  return toCsv(
    ['id', 'scenarioId', 'routeId', 'serviceDayId', 'tripProfileId', 'tripProfileName', 'patternId', 'generationSetId', 'generationSequence', 'publicLabel', 'manualTimeShiftSeconds', 'manuallyChangedFields'],
    trips.map((trip) => ({
      id: trip.id, scenarioId: trip.scenarioId, routeId: trip.routeId, serviceDayId: trip.serviceDayId,
      tripProfileId: trip.tripProfileId, tripProfileName: trip.tripProfileId ? names.get(trip.tripProfileId) : undefined,
      patternId: trip.patternId, generationSetId: trip.provenance.generationSetId, generationSequence: trip.provenance.generationSequence,
      publicLabel: trip.publicLabel, manualTimeShiftSeconds: trip.provenance.manualTimeShiftSeconds,
      manuallyChangedFields: trip.provenance.manuallyChangedFields.join('|'),
    })),
    ['tripProfileName', 'publicLabel'],
  );
};
/** Authoritative trip report. It intentionally has no generation-set columns. */
export const authoritativeTripsCsv = (trips: Trip[], tripProfiles: TripProfile[] = []) => {
  const names = new Map(tripProfiles.map((profile) => [profile.id, profile.name]));
  const sorted = [...trips].sort((a, b) => (a.stopTimes[0]?.time ?? Number.MAX_SAFE_INTEGER) - (b.stopTimes[0]?.time ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id));
  return toCsv(
    ['id', 'scenarioId', 'routeId', 'serviceDayId', 'tripProfileId', 'tripProfileName', 'patternId', 'creationMethod', 'runtimeProfileId', 'runtimeCalculationRevision', 'publicLabel', 'manualTimeShiftSeconds', 'manuallyChangedFields'],
    sorted.map((trip) => ({
      id: trip.id, scenarioId: trip.scenarioId, routeId: trip.routeId, serviceDayId: trip.serviceDayId,
      tripProfileId: trip.tripProfileId, tripProfileName: trip.tripProfileId ? names.get(trip.tripProfileId) : undefined,
      patternId: trip.patternId, creationMethod: trip.provenance.creationMethod ?? trip.provenance.kind,
      runtimeProfileId: trip.provenance.calculationSource?.runtimeProfileId ?? trip.provenance.runtimeProfileId,
      runtimeCalculationRevision: trip.provenance.calculationSource?.runtimeCalculationRevision ?? trip.provenance.runtimeCalculationRevision,
      publicLabel: trip.publicLabel, manualTimeShiftSeconds: trip.provenance.manualTimeShiftSeconds,
      manuallyChangedFields: trip.provenance.manuallyChangedFields.join('|'),
    })),
    ['tripProfileName', 'publicLabel'],
  );
};
export const scheduledPointsCsv = (trips: Trip[]) => toCsv(['tripId', 'patternPointId', 'sequence', 'time'], trips.flatMap(trip => trip.stopTimes.map(point => ({ tripId: trip.id, patternPointId: point.patternPointId, sequence: point.sequence, time: formatServiceTime(point.time) }))));
export const blocksCsv = (blocks: Block[], tripProfiles: TripProfile[] = []) => {
  const names = new Map(tripProfiles.map((profile) => [profile.id, profile.name]));
  return toCsv(
    ['id', 'scenarioId', 'tripProfileId', 'tripProfileName', 'serviceDayId', 'label', 'notes'],
    blocks.map((block) => ({ ...block, tripProfileName: block.tripProfileId ? names.get(block.tripProfileId) : undefined })),
    ['tripProfileName', 'label', 'notes'],
  );
};
export const blockActivitiesCsv = (blocks: Block[]) => toCsv(
  ['blockId', 'activityId', 'type', 'sequence', 'tripId', 'startTime', 'endTime', 'minutesBeforeFirstTrip', 'minutesAfterPreviousTrip', 'minutesAfterLastTrip', 'fromNodeId', 'toNodeId', 'miles'],
  blocks.flatMap((block) => block.activities.map((activity) => ({
    blockId: block.id,
    activityId: activity.id,
    type: activity.type,
    sequence: activity.sequence,
    tripId: activity.type === 'revenueTrip' ? activity.tripId : undefined,
    startTime: 'startTime' in activity && typeof activity.startTime === 'number' ? formatServiceTime(activity.startTime) : undefined,
    endTime: 'endTime' in activity && typeof activity.endTime === 'number' ? formatServiceTime(activity.endTime) : undefined,
    minutesBeforeFirstTrip: activity.type === 'pullOut' ? activity.minutesBeforeFirstTrip : undefined,
    minutesAfterPreviousTrip: activity.type === 'deadhead' ? activity.minutesAfterPreviousTrip : undefined,
    minutesAfterLastTrip: activity.type === 'pullIn' ? activity.minutesAfterLastTrip : undefined,
    fromNodeId: 'fromNodeId' in activity ? activity.fromNodeId : undefined,
    toNodeId: 'toNodeId' in activity ? activity.toNodeId : undefined,
    miles: 'miles' in activity ? activity.miles : undefined,
  }))),
);

/** Phase 4 Blocking Scenario export. These serializers are report-only; CSV import is intentionally deferred. */
export const blockingScenariosCsv = (scenarios: BlockingScenario[], tripProfiles: TripProfile[] = []) => {
  const names = new Map(tripProfiles.map((profile) => [profile.id, profile.name]));
  return toCsv(['id', 'scenarioId', 'tripProfileId', 'tripProfileName', 'name', 'description'], scenarios.map((scenario) => ({ id: scenario.id, scenarioId: scenario.scenarioId, tripProfileId: scenario.tripProfileId, tripProfileName: names.get(scenario.tripProfileId), name: scenario.name, description: scenario.description })), ['tripProfileName', 'name', 'description']);
};

export type CostingCsvFileSuffix = 'costing-assumptions' | 'costing-results' | 'costing-exclusions' | 'costing-routes';
export interface CostingCsvFile { suffix: CostingCsvFileSuffix; contents: string; }

const usd = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '' : roundCostingDisplay(value, 2).toFixed(2);
const hours = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '' : roundCostingDisplay(value, 4).toFixed(4);
const rate = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '' : roundCostingDisplay(value, 4).toFixed(4);

const fraction = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '' : roundCostingDisplay(value, 6).toFixed(6);

/** What the CSV reports on: a Blocking Scenario's blocked hours, or a Trip Profile's estimated hours (Decision 0051). */
export type CostingCsvBasis =
  | { kind: 'blocked'; blockingScenario: BlockingScenario; tripProfile: TripProfile }
  | { kind: 'estimated'; tripProfile: TripProfile };

/** Three CSV files for one cost basis. CSV is report output, not a restore format. */
export function costingCsvFiles(
  scenario: Scenario,
  basis: CostingCsvBasis,
  assumptions: CostingAssumptionsInput,
  result: CostingCalculationResult | EstimatedCostingCalculationResult,
): CostingCsvFile[] {
  const { tripProfile } = basis;
  const context = {
    projectId: scenario.projectId,
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    blockingScenarioId: basis.kind === 'blocked' ? basis.blockingScenario.id : '',
    blockingScenarioName: basis.kind === 'blocked' ? basis.blockingScenario.name : '',
    tripProfileId: tripProfile.id,
    tripProfileName: tripProfile.name,
    costBasisKind: basis.kind,
  };
  const assumptionsContents = toCsv(
    ['projectId', 'scenarioId', 'scenarioName', 'blockingScenarioId', 'blockingScenarioName', 'tripProfileId', 'tripProfileName', 'costBasisKind', 'costBasis', 'currencyCode', 'rateUnit', 'enteredRateUsdPerRevenueHour', 'rateYear', 'sourceType', 'sourceNote', 'baseServiceYear', 'futureYearCount', 'annualEscalationFraction', 'allDaysLayoverFraction', 'allDaysDeadheadFraction', 'roundingNote'],
    [{
      ...context,
      costBasis: 'Revenue Hours',
      currencyCode: 'USD',
      rateUnit: 'USD/VRH',
      enteredRateUsdPerRevenueHour: rate(assumptions.enteredRate),
      rateYear: assumptions.rateYear,
      sourceType: assumptions.sourceType,
      sourceNote: assumptions.sourceNote,
      baseServiceYear: assumptions.baseServiceYear,
      futureYearCount: assumptions.futureYearCount,
      annualEscalationFraction: assumptions.annualEscalation,
      allDaysLayoverFraction: fraction(assumptions.estimateFactors?.allDays.layoverFraction),
      allDaysDeadheadFraction: fraction(assumptions.estimateFactors?.allDays.deadheadFraction),
      roundingNote: 'USD amounts and applied rates are independently rounded to 2 and 4 decimals; hours to 4 decimals; factors to 6 decimals.',
    }],
    ['scenarioName', 'blockingScenarioName', 'tripProfileName', 'sourceNote'],
  );

  const resultHeaders = [
    'rowType', 'projectId', 'scenarioId', 'scenarioName', 'blockingScenarioId', 'blockingScenarioName', 'tripProfileId', 'tripProfileName', 'costBasisKind',
    'estimateState', 'noEstimateReason', 'serviceYear', 'serviceDayId', 'serviceDayName', 'annualServiceDays', 'eligibleBlockCount', 'excludedBlockCount', 'unassignedTripCount',
    'tripCount', 'tripsWithoutRunTimeCount', 'runningHoursPerDay', 'annualRunningHours', 'layoverFraction', 'layoverFactorSource', 'deadheadFraction', 'deadheadFactorSource',
    'revenueHoursPerDay', 'platformHoursPerDay', 'annualRevenueHours', 'annualPlatformHours', 'appliedRateUsdPerRevenueHour', 'costPerDayUsd', 'annualCostUsd', 'roundingNote',
  ];
  type ResultRow = Record<string, unknown>;
  const resultRows: ResultRow[] = [];
  const commonResult = { ...context, estimateState: result.state, noEstimateReason: result.noEstimateReason ?? '' };
  const sumWhenKnown = (values: Array<number | undefined>) => values.every((value) => value !== undefined) ? values.reduce<number>((sum, value) => sum + value!, 0) : undefined;
  /** The columns that differ by basis, for one service-day row. Blocked rows leave the estimate columns blank, and estimated rows leave the Block counts blank. */
  const dayColumns = (day: CostingCalculationResult['dailyRows'][number] | EstimatedCostingCalculationResult['dailyRows'][number]): ResultRow => 'eligibleBlockCount' in day
    ? { eligibleBlockCount: day.eligibleBlockCount, excludedBlockCount: day.excludedBlockCount, unassignedTripCount: day.unassignedTripCount }
    : {
      tripCount: day.tripCount, tripsWithoutRunTimeCount: day.tripsWithoutRunTimeCount, runningHoursPerDay: hours(day.runningHoursPerDay), annualRunningHours: hours(day.annualRunningHours),
      layoverFraction: fraction(day.factors.layoverFraction), layoverFactorSource: day.factors.layoverSource ?? '',
      deadheadFraction: fraction(day.factors.deadheadFraction), deadheadFactorSource: day.factors.deadheadSource ?? '',
    };
  for (const day of result.dailyRows as Array<CostingCalculationResult['dailyRows'][number] | EstimatedCostingCalculationResult['dailyRows'][number]>) {
    const common = {
      rowType: 'serviceDay', ...commonResult, serviceDayId: day.serviceDayId, serviceDayName: day.serviceDayName, annualServiceDays: day.annualServiceDays, ...dayColumns(day),
      revenueHoursPerDay: hours(day.revenueHoursPerDay), platformHoursPerDay: hours(day.platformHoursPerDay),
      annualRevenueHours: hours(day.annualRevenueHours), annualPlatformHours: hours(day.annualPlatformHours),
    };
    if (day.yearCosts.length === 0) { resultRows.push(common); continue; }
    for (const yearCost of day.yearCosts) {
      const year = result.yearRows.find((candidate) => candidate.serviceYear === yearCost.serviceYear);
      resultRows.push({
        ...common, serviceYear: yearCost.serviceYear,
        appliedRateUsdPerRevenueHour: rate(year?.appliedRateUsdPerRevenueHour), costPerDayUsd: usd(yearCost.costPerDayUsd), annualCostUsd: usd(yearCost.annualCostUsd),
      });
    }
  }
  /** The total-row columns that differ by basis. */
  const totalColumns = (running: number | undefined): ResultRow => result.basis === 'blocked'
    ? { eligibleBlockCount: result.eligibleBlockCount, excludedBlockCount: result.excludedBlockCount, unassignedTripCount: result.unassignedTripCount }
    : { tripCount: result.tripCount, tripsWithoutRunTimeCount: result.tripsWithoutRunTimeCount, annualRunningHours: hours(running) };
  for (const year of result.yearRows) {
    resultRows.push({
      rowType: 'total', ...commonResult, serviceYear: year.serviceYear,
      ...totalColumns('annualRunningHours' in year ? year.annualRunningHours : undefined),
      annualRevenueHours: hours(year.annualRevenueHours), annualPlatformHours: hours(year.annualPlatformHours),
      appliedRateUsdPerRevenueHour: rate(year.appliedRateUsdPerRevenueHour), annualCostUsd: usd(year.annualCostUsd),
      roundingNote: 'Total is rounded independently from unrounded service-day values.',
    });
  }
  if (result.dailyRows.length > 0 && result.yearRows.length === 0) {
    const days = result.dailyRows as Array<{ annualRevenueHours?: number; annualPlatformHours?: number; annualRunningHours?: number }>;
    resultRows.push({
      rowType: 'total', ...commonResult,
      ...totalColumns(result.basis === 'estimated' ? sumWhenKnown(days.map((day) => day.annualRunningHours)) : undefined),
      annualRevenueHours: hours(sumWhenKnown(days.map((day) => day.annualRevenueHours))),
      annualPlatformHours: hours(sumWhenKnown(days.map((day) => day.annualPlatformHours))),
      roundingNote: 'Quantities are rounded independently from unrounded service-day values; no cost rate is available.',
    });
  }
  if (resultRows.length === 0) resultRows.push({ rowType: 'status', ...commonResult, roundingNote: '' });

  const exclusionHeaders = ['projectId', 'scenarioId', 'scenarioName', 'blockingScenarioId', 'blockingScenarioName', 'tripProfileId', 'tripProfileName', 'serviceDayId', 'serviceDayName', 'exclusionType', 'blockId', 'blockLabel', 'reasonCodes', 'unassignedTripCount', 'tripsWithoutRunTimeCount'];
  const exclusionRows: ResultRow[] = result.basis === 'blocked'
    ? result.exclusions.flatMap((day) => [
      ...day.blocks.map((block) => ({ ...context, serviceDayId: day.serviceDayId, serviceDayName: day.serviceDayName, exclusionType: 'block', blockId: block.blockId, blockLabel: block.blockLabel, reasonCodes: block.reasonCodes.join('|') })),
      ...(day.unassignedTripCount > 0 ? [{ ...context, serviceDayId: day.serviceDayId, serviceDayName: day.serviceDayName, exclusionType: 'unassignedTrips', unassignedTripCount: day.unassignedTripCount }] : []),
    ])
    : result.dailyRows
      .filter((day) => day.tripsWithoutRunTimeCount > 0)
      .map((day) => ({ ...context, serviceDayId: day.serviceDayId, serviceDayName: day.serviceDayName, exclusionType: 'tripsWithoutRunTime', tripsWithoutRunTimeCount: day.tripsWithoutRunTimeCount }));
  const exclusionsContents = toCsv(exclusionHeaders, exclusionRows, ['scenarioName', 'blockingScenarioName', 'tripProfileName', 'serviceDayName', 'blockLabel']);

  // Decision 0077 item 4: one row per Route service day and one total row per Route, in the result's Route order (Unattributed last).
  // Decision 0089 item 41: `countSource` says whether a route-day's annual service days are the Scenario's count or the Route's own.
  const routeHeaders = ['projectId', 'scenarioId', 'scenarioName', 'blockingScenarioId', 'blockingScenarioName', 'tripProfileId', 'tripProfileName', 'routeId', 'routeName', 'rowType', 'serviceDayId', 'serviceDayName', 'annualServiceDays', 'tripCount', 'blockCount', 'unassignedTripCount', 'runningHoursPerDay', 'revenueHoursPerDay', 'platformHoursPerDay', 'annualRevenueHours', 'annualPlatformHours', 'firstYear', 'firstYearAnnualCostUsd', 'countSource'];
  const firstYear = result.yearRows[0]?.serviceYear;
  const firstYearCostOf = (day: CostingRouteResult['days'][number]) => firstYear === undefined ? undefined : day.yearCosts.find((item) => item.serviceYear === firstYear)?.annualCostUsd;
  const routeResultRows: ResultRow[] = result.routeRows.flatMap((route) => {
    const routeColumns = { ...context, routeId: route.routeId ?? '', routeName: route.routeId === null ? UNATTRIBUTED_ROUTE_NAME : (route.routeName ?? '') };
    const dayRows = route.days.map((day): ResultRow => ({
      rowType: 'routeDay', ...routeColumns, serviceDayId: day.serviceDayId, serviceDayName: day.serviceDayName, annualServiceDays: day.annualServiceDays,
      tripCount: day.tripCount, blockCount: day.blockCount, unassignedTripCount: day.unassignedTripCount,
      runningHoursPerDay: hours(day.runningHoursPerDay), revenueHoursPerDay: hours(day.revenueHoursPerDay), platformHoursPerDay: hours(day.platformHoursPerDay),
      annualRevenueHours: hours(day.annualRevenueHours), annualPlatformHours: hours(day.annualPlatformHours),
      firstYear, firstYearAnnualCostUsd: usd(firstYearCostOf(day)), countSource: day.countSource ?? 'scenario',
    }));
    // The total row sums its service-day rows; a column any day leaves blank is blank in the total (sumWhenKnown).
    const totalRow: ResultRow = {
      rowType: 'routeTotal', ...routeColumns,
      annualServiceDays: route.days.reduce((total, day) => total + day.annualServiceDays, 0),
      tripCount: sumWhenKnown(route.days.map((day) => day.tripCount)),
      blockCount: sumWhenKnown(route.days.map((day) => day.blockCount)),
      unassignedTripCount: sumWhenKnown(route.days.map((day) => day.unassignedTripCount)),
      annualRevenueHours: hours(sumWhenKnown(route.days.map((day) => day.annualRevenueHours))),
      annualPlatformHours: hours(sumWhenKnown(route.days.map((day) => day.annualPlatformHours))),
      firstYear, firstYearAnnualCostUsd: usd(sumWhenKnown(route.days.map((day) => firstYearCostOf(day)))),
    };
    return [...dayRows, totalRow];
  });

  // Decision 0089 item 41: one note row names the Routes on their own annual service days (none on a Scenario-count result).
  const routesOnOwnCounts = result.routeRows.filter((route) => route.routeId !== null && route.days.some((day) => day.countSource === 'route'));
  if (routesOnOwnCounts.length > 0) {
    routeResultRows.push({ rowType: 'note', ...context, routeName: `Routes on their own annual service days: ${routesOnOwnCounts.map((route) => route.routeName || 'Untitled route').join('; ')}` });
  }

  return [
    { suffix: 'costing-assumptions', contents: assumptionsContents },
    { suffix: 'costing-results', contents: toCsv(resultHeaders, resultRows, ['scenarioName', 'blockingScenarioName', 'tripProfileName', 'serviceDayName']) },
    { suffix: 'costing-exclusions', contents: exclusionsContents },
    { suffix: 'costing-routes', contents: toCsv(routeHeaders, routeResultRows, ['scenarioName', 'blockingScenarioName', 'tripProfileName', 'routeName', 'serviceDayName']) },
  ];
}

export type CsvArchiveFile = { filename: string; contents: string };

const encoder = new TextEncoder();
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function u16(value: number) { return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]); }
function u32(value: number) { return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff]); }
function join(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

/** Creates one dependency-free ZIP archive containing stored (uncompressed) CSV entries. */
export function createCsvArchive(files: CsvArchiveFile[]) {
  return zipOf(files.map((file) => {
    const contents = encoder.encode(file.contents);
    return { filename: file.filename, contents, stored: contents };
  }));
}

/**
 * The same archive with its entries compressed, where the browser can (Decision 0100 item 4). A feed of a whole agency is ten times smaller
 * this way, which matters for one that stays in the browser's storage.
 */
export async function createCompressedCsvArchive(files: CsvArchiveFile[]): Promise<Blob> {
  return zipOf(await Promise.all(files.map(async (file) => {
    const contents = encoder.encode(file.contents);
    if (typeof CompressionStream === 'undefined') return { filename: file.filename, contents, stored: contents };
    try {
      const packed = await new Response(new Blob([contents]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
      return { filename: file.filename, contents, stored: new Uint8Array(packed) };
    } catch {
      // A browser that has the class but not this format.
      return { filename: file.filename, contents, stored: contents };
    }
  })));
}

/** `stored` is what the archive holds of an entry: `contents` itself, or `contents` compressed. */
function zipOf(files: { filename: string; contents: Uint8Array; stored: Uint8Array }[]) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  for (const { filename, contents, stored } of files) {
    const name = encoder.encode(filename);
    const checksum = crc32(contents);
    const method = stored === contents ? 0 : 8;
    const localHeader = join([
      u32(0x04034b50), u16(20), u16(0x0800), u16(method), u16(0), u16(0), u32(checksum), u32(stored.length), u32(contents.length), u16(name.length), u16(0), name,
    ]);
    localParts.push(localHeader, stored);
    const centralHeader = join([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(method), u16(0), u16(0), u32(checksum), u32(stored.length), u32(contents.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(localOffset), name,
    ]);
    centralParts.push(centralHeader);
    localOffset += localHeader.length + stored.length;
  }
  const centralDirectory = join(centralParts);
  const localDirectory = join(localParts);
  const end = join([u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(centralDirectory.length), u32(localDirectory.length), u16(0)]);
  return new Blob([localDirectory, centralDirectory, end], { type: 'application/zip' });
}

export const blockingBlocksCsv = (blocks: BlockingBlock[]) => toCsv(['id', 'scenarioId', 'blockingScenarioId', 'serviceDayId', 'label', 'notes'], [...blocks].sort((a, b) => a.serviceDayId.localeCompare(b.serviceDayId) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)), ['label', 'notes']);

export const blockingActivitiesCsv = (blocks: BlockingBlock[]) => toCsv(
  ['blockingScenarioId', 'blockId', 'activityId', 'type', 'sequence', 'tripId', 'startTime', 'endTime', 'minutesBeforeFirstTrip', 'minutesAfterPreviousTrip', 'minutesAfterLastTrip', 'fromNodeId', 'toNodeId', 'miles'],
  [...blocks]
    .sort((a, b) => a.serviceDayId.localeCompare(b.serviceDayId) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    .flatMap((block) => [...block.activities]
      .sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id))
      .map((activity) => ({
        blockingScenarioId: block.blockingScenarioId,
        blockId: block.id,
        activityId: activity.id,
        type: activity.type,
        sequence: activity.sequence,
        tripId: activity.type === 'revenueTrip' ? activity.tripId : undefined,
        startTime: 'startTime' in activity && typeof activity.startTime === 'number' ? formatServiceTime(activity.startTime) : undefined,
        endTime: 'endTime' in activity && typeof activity.endTime === 'number' ? formatServiceTime(activity.endTime) : undefined,
        minutesBeforeFirstTrip: activity.type === 'pullOut' ? activity.minutesBeforeFirstTrip : undefined,
        minutesAfterPreviousTrip: activity.type === 'deadhead' ? activity.minutesAfterPreviousTrip : undefined,
        minutesAfterLastTrip: activity.type === 'pullIn' ? activity.minutesAfterLastTrip : undefined,
        fromNodeId: 'fromNodeId' in activity ? activity.fromNodeId : undefined,
        toNodeId: 'toNodeId' in activity ? activity.toNodeId : undefined,
        miles: 'miles' in activity ? activity.miles : undefined,
      }))),
);

export const blockingSummariesCsv = (summaries: Array<BlockSummary | BlockingSummary>) => {
  const headers = ['id', 'kind', 'revenueHours', 'runningHours', 'platformHours', 'deadheadHours', 'layoverHours', 'revenueMiles', 'platformMiles', 'status', 'complete', 'valid', 'invalidBlockCount', 'incompleteBlockCount'];
  if (!summaries.length) return toCsv(headers, []);
  const rows: Array<Record<string, unknown>> = summaries.flatMap((summary) => 'blockId' in summary
    ? [{ id: summary.blockId, kind: 'block', revenueHours: summary.revenueHours, runningHours: summary.runningHours, platformHours: summary.platformHours, deadheadHours: summary.deadheadHours, layoverHours: summary.layoverHours, revenueMiles: summary.revenueMiles, platformMiles: summary.platformMiles, status: summary.status, complete: summary.complete, valid: summary.valid }]
    : [{ id: summary.blockingScenarioId, kind: 'blockingScenario', revenueHours: summary.revenueHours, runningHours: summary.runningHours, platformHours: summary.platformHours, deadheadHours: summary.deadheadHours, layoverHours: summary.layoverHours, revenueMiles: summary.revenueMiles, platformMiles: summary.platformMiles, status: summary.complete ? ('complete' as const) : ('incomplete' as const), complete: summary.complete, valid: summary.invalidBlockCount === 0, invalidBlockCount: summary.invalidBlockCount, incompleteBlockCount: summary.incompleteBlockCount }]);
  return toCsv(headers, rows);
};
