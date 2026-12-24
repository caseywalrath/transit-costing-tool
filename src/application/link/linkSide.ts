// One side of a pair as the Transit Analysis Tool takes it (Decision 0100): the feed of one Trip profile, its Routes, and a fingerprint of
// each Route's line and Trips. Pure. It runs in the worker (linkWorker.ts) or on the main thread (linkWorkerClient.ts).

import { buildGtfsExport, type BuildGtfsExportInput } from '../../domain/gtfsExport/feed';
import { routeDayMeasures, HEADWAY_PERIODS, headwaysByPeriod } from '../../domain/compare/routeMeasures';
import { patternDirectionGroups } from '../../domain/directions';
import type { ScenarioRecords } from '../../domain/project';
import { rowStamp } from '../../domain/restorePoints';
import { sortServiceDays } from '../../domain/serviceDays';
import type { BlockingBlock, EntityId, GtfsExportSettings, ServiceDayDefinition, Trip } from '../../domain/types';
import { LINK_DAYS, type LinkDay, type PublishedRoute, type RouteGap } from './linkRecord';

export interface LinkSideRequest {
  tripProfileId: EntityId;
  /** Gives the feed its `block_id`. Null leaves them blank, as for a side that is only partly blocked. */
  blockingScenarioId: EntityId | null;
  /** The calendar covers this year. It is the first service year, so that the feed does not change with the date. */
  year: number;
  agency: { name: string; url: string; timezone: string };
}

export type LinkSideRoute = Omit<PublishedRoute, 'marks' | 'figures'> & { marks: Omit<PublishedRoute['marks'], 'cost'> };
export interface LinkSideBuild {
  /** Empty when no Route could be written. */
  files: Array<{ name: string; text: string }>;
  routes: LinkSideRoute[];
  stops: Record<string, string[]>;
}

const GAP_OF: Partial<Record<string, RouteGap>> = {
  'gtfsExport.stopUnlocated': 'locations',
  'gtfsExport.directionUnassigned': 'direction',
  'gtfsExport.tripTimeMissing': 'times',
};
const MIDDAY = HEADWAY_PERIODS.findIndex((period) => period.key === 'midday');

/** The first service day of each type that the other application has. A second one of a type is only in the annual figures. */
export function ordinaryDays(serviceDays: ServiceDayDefinition[]): Partial<Record<LinkDay, ServiceDayDefinition>> {
  const sorted = sortServiceDays(serviceDays);
  return Object.fromEntries(LINK_DAYS.flatMap((kind) => {
    const day = sorted.find((candidate) => candidate.kind === kind);
    return day ? [[kind, day] as const] : [];
  }));
}

export function buildLinkSide(records: ScenarioRecords, request: LinkSideRequest): LinkSideBuild {
  const days = ordinaryDays(records.serviceDays);
  const typeOfDay = new Map(Object.entries(days).map(([type, day]) => [day.id, type] as const));
  const trips = records.trips.filter((trip) => trip.tripProfileId === request.tripProfileId);
  const tripsByRoute = new Map<EntityId, Trip[]>();
  for (const trip of trips) {
    const own = tripsByRoute.get(trip.routeId);
    if (own) own.push(trip); else tripsByRoute.set(trip.routeId, [trip]);
  }
  const routes = records.routes.filter((route) => tripsByRoute.has(route.id));

  const settings: GtfsExportSettings = {
    startDate: `${request.year}-01-01`, endDate: `${request.year}-12-31`, holidays: [], mapLines: 'straight',
    agencyName: request.agency.name, agencyUrl: request.agency.url, agencyTimezone: request.agency.timezone,
  };
  const inputOf = (left: ReadonlySet<EntityId>): BuildGtfsExportInput => ({
    routes: routes.filter((route) => !left.has(route.id)).map((route) => ({
      route,
      nodes: records.nodes.filter((node) => node.routeId === route.id),
      patterns: records.patterns.filter((pattern) => pattern.routeId === route.id),
      directions: (records.directions ?? []).filter((direction) => direction.routeId === route.id),
    })),
    routeStopSets: records.routeStopSets ?? [],
    trips: trips.filter((trip) => typeOfDay.has(trip.serviceDayId)),
    tripProfileId: request.tripProfileId,
    // The type of day names the service, so that two sides name theirs alike whatever the planner's abbreviations are.
    serviceDays: records.serviceDays.map((day) => ({ ...day, abbreviation: typeOfDay.get(day.id) ?? day.id })),
    ...(request.blockingScenarioId ? { blocks: records.blocks.filter((block) => block.blockingScenarioId === request.blockingScenarioId) as BlockingBlock[] } : {}),
    settings,
    exportDate: settings.startDate,
    recordIds: true,
  });

  // A refusal stops the whole export, so the Routes that have one are left out and the rest is built again.
  const gaps = new Map<EntityId, Set<RouteGap>>();
  let built = buildGtfsExport(inputOf(new Set()));
  for (const refusal of built.refusals) {
    const gap = GAP_OF[refusal.code];
    if (!gap || !refusal.routeId) throw new Error(`The linked feed was refused: ${refusal.code}.`);
    const own = gaps.get(refusal.routeId);
    if (own) own.add(gap); else gaps.set(refusal.routeId, new Set([gap]));
  }
  if (gaps.size > 0) built = buildGtfsExport(inputOf(new Set(gaps.keys())));
  const hasTrips = built.files.some((file) => file.name === 'trips.txt' && file.text.trim().includes('\n'));

  return {
    files: hasTrips ? built.files : [],
    routes: routes.map((route): LinkSideRoute => {
      const own = tripsByRoute.get(route.id)!;
      const used = new Set(own.map((trip) => trip.patternId));
      const patterns = records.patterns.filter((pattern) => pattern.routeId === route.id && used.has(pattern.id));
      return {
        id: route.id,
        number: route.shortName?.trim() ?? '',
        name: route.name.trim(),
        patterns: patterns.map(({ id, name }) => ({ id, name })),
        gaps: [...(gaps.get(route.id) ?? [])],
        marks: { line: lineMark(records, route.id, used), trips: tripsMark(own, records.serviceDays) },
        every: middayHeadway(records, own, route.id, days.weekday),
      };
    }),
    stops: Object.fromEntries(hasTrips ? built.recordsByStopId ?? [] : []),
  };
}

/** Everything about a Route that the feed holds besides its Trips: its number, name and color, and for each pattern with Trips its direction and stops. */
function lineMark(records: ScenarioRecords, routeId: EntityId, used: ReadonlySet<EntityId>): string {
  const route = records.routes.find((candidate) => candidate.id === routeId)!;
  const own = records.patterns.filter((pattern) => pattern.routeId === routeId);
  const directions = (records.directions ?? []).filter((direction) => direction.routeId === routeId);
  const groups = patternDirectionGroups(own, directions);
  const nameOfNode = new Map(records.nodes.filter((node) => node.routeId === routeId).map((node) => [node.id, node.name] as const));
  const set = records.routeStopSets?.find((candidate) => candidate.routeId === routeId);
  const stops = new Map((set?.stops ?? []).map((stop) => [stop.id, [stop.id, stop.name, stop.stopCode ?? '', stop.latitude ?? null, stop.longitude ?? null]] as const));
  return rowStamp([
    route.shortName?.trim() ?? '', route.name.trim(), route.color ?? '', route.gtfsRouteType ?? null,
    own.filter((pattern) => used.has(pattern.id)).sort((left, right) => (left.id < right.id ? -1 : 1)).map((pattern) => [
      pattern.id, groups.get(pattern.id) ?? null, directions.find((direction) => direction.id === pattern.directionId)?.name ?? '',
      [...pattern.points].sort((left, right) => left.sequence - right.sequence).map((point) => {
        const at = set?.timepointLocationsByPatternId?.[pattern.id]?.[point.id];
        return [
          point.id, set?.timepointStopNamesByPatternId?.[pattern.id]?.[point.id] ?? nameOfNode.get(point.nodeId) ?? '',
          set?.timepointStopCodesByPatternId?.[pattern.id]?.[point.id] ?? '', at?.latitude ?? null, at?.longitude ?? null, point.cumulativeMiles ?? null,
        ];
      }),
      [...(set?.placementsByPatternId[pattern.id] ?? [])].sort((left, right) => (left.afterPatternPointId < right.afterPatternPointId ? -1 : left.afterPatternPointId > right.afterPatternPointId ? 1 : left.sequence - right.sequence))
        .map((placement) => [placement.afterPatternPointId, stops.get(placement.stopId) ?? null]),
      ...(set?.linesByPatternId?.[pattern.id] ? [set.linesByPatternId[pattern.id]] : []),
    ]),
  ]);
}

/** When each Trip is where, on every service day. Its record's id is left out, so Trips that are built again to the same times are the same. */
function tripsMark(trips: Trip[], serviceDays: ServiceDayDefinition[]): string {
  const nameOfDay = new Map(serviceDays.map((day) => [day.id, day.kind === 'custom' ? `custom:${day.name.trim().toLowerCase()}` : day.kind] as const));
  return rowStamp(trips.map((trip) => [
    nameOfDay.get(trip.serviceDayId) ?? '', trip.patternId,
    ...[...trip.stopTimes].sort((left, right) => left.sequence - right.sequence).map((stop) => `${stop.patternPointId}@${stop.time}`),
  ].join('|')).sort());
}

/** Decision 0091 item 11, for the direction that runs more often. */
function middayHeadway(records: ScenarioRecords, trips: Trip[], routeId: EntityId, weekday: ServiceDayDefinition | undefined): number | null {
  if (!weekday) return null;
  const { directions } = routeDayMeasures({
    routeId, serviceDayId: weekday.id, trips,
    patterns: records.patterns.filter((pattern) => pattern.routeId === routeId), directions: (records.directions ?? []).filter((direction) => direction.routeId === routeId),
  });
  const headways = directions.flatMap((direction) => headwaysByPeriod(direction.departures)[MIDDAY] ?? []);
  return headways.length ? Math.min(...headways) : null;
}
