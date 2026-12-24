// An invented pair for the tests of the link (Decision 0100). Tests only; nothing here is imported by the app. The pair that these records
// publish is `tests/fixtures/costing-link/pair.json`, which the Transit Analysis Tool's own test reads.
//
// Existing: route 10 hourly and route 5 hourly, on weekdays; route 10 hourly on Saturdays and, with the same Trips, on holidays. Fully
// blocked. Proposed: route 10 every half hour with one more stop, and the new route 20, one of whose timepoints has no location. One Trip
// is in no Block.

import type { ScenarioRecords } from '../../domain/project';
import type { BlockingBlock, Node, Project, Route, RouteDirection, RoutePattern, RouteStopSet, ServiceDayDefinition, Trip } from '../../domain/types';
import { createCostingContextQueries } from '../costingContext';
import { CostingApplicationService } from '../costingService';
import { CompareService } from '../compare/compareService';
import { memorySources, type TestRecords } from '../compare/compareTestSupport';
import { createCompareEngine } from '../compare/compareWorkerClient';
import type { AppliedRoute, CostingLink, LinkChanges, PublishedLink, SideName } from './linkRecord';
import { LinkService, type LinkSources, type LinkStore } from './linkService';
import { createLinkEngine } from './linkWorkerClient';

const META = { createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' } as const;
const at = (hours: number, minutes = 0): number => hours * 3600 + minutes * 60;

interface Line {
  id: string; number: string; name: string;
  /** From north to south, by node name. A place without a location is null. */
  places: Array<[name: string, latitude: number | null, longitude: number]>;
  /** Between the first and the second place, on the way south. */
  stops: Array<[name: string, latitude: number, longitude: number]>;
  /** By service day: the first and the last departure to the south, and the minutes between them. The way back leaves 30 minutes later. */
  runs: Record<string, [first: number, last: number, every: number]>;
}

function lineRecords(scenarioId: string, line: Line) {
  const own = { scenarioId, routeId: line.id, ...META };
  const nodes: Node[] = line.places.map(([name], index) => ({ id: `${line.id}-node-${index}`, name, kind: index === 0 || index === line.places.length - 1 ? 'terminal' as const : 'timepoint' as const, ...own }));
  const directions: RouteDirection[] = [
    { id: `${line.id}-south`, name: 'South', group: 'outbound', sequence: 0, columns: [], ...own }, { id: `${line.id}-north`, name: 'North', group: 'inbound', sequence: 1, columns: [], ...own },
  ];
  const last = line.places.length - 1;
  const patternOf = (way: 'south' | 'north', sequence: number): RoutePattern => ({
    id: `${line.id}-${way}bound`, name: way === 'south' ? 'Southbound' : 'Northbound', directionId: `${line.id}-${way}`, sequence, ...own,
    points: line.places.map((_, index) => ({ id: `${line.id}-${way}-${index}`, nodeId: `${line.id}-node-${way === 'south' ? index : last - index}`, sequence: index + 1, cumulativeMiles: index * 2.5 })),
  });
  const patterns = [patternOf('south', 1), patternOf('north', 2)];
  const locations = Object.fromEntries(patterns.map((pattern) => [pattern.id, Object.fromEntries(pattern.points.flatMap((point) => {
    const [, latitude, longitude] = line.places[nodes.findIndex((node) => node.id === point.nodeId)];
    return latitude === null ? [] : [[point.id, { latitude, longitude }] as const];
  }))]));
  const set: RouteStopSet = {
    id: `${line.id}-stops`, roundingSeconds: 60, ...own,
    stops: line.stops.map(([name, latitude, longitude], index) => ({ id: `${line.id}-stop-${index}`, name, latitude, longitude })),
    placementsByPatternId: { [patterns[0].id]: line.stops.map((_, index) => ({ id: `${line.id}-placement-${index}`, stopId: `${line.id}-stop-${index}`, afterPatternPointId: patterns[0].points[0].id, sequence: index + 1, timing: 'interpolate' as const })) },
    timepointLocationsByPatternId: locations,
  };
  const trips: Trip[] = Object.entries(line.runs).flatMap(([kind, [first, end, every]]) => patterns.flatMap((pattern, way) => {
    const departures: number[] = [];
    for (let time = first; time <= end; time += every * 60) departures.push(time + way * at(0, 30));
    return departures.map((time): Trip => ({
      id: `${pattern.id}-${kind}-${time / 60}`, scenarioId, routeId: line.id, serviceDayId: `${scenarioId}-${kind}`, patternId: pattern.id, tripProfileId: `${scenarioId}-profile`,
      stopTimes: pattern.points.map((point, index) => ({ patternPointId: point.id, sequence: index + 1, time: time + [0, 10, 25][index] * 60 })),
      provenance: { kind: 'manual', creationMethod: 'manual', manuallyChangedFields: [] }, ...META,
    }));
  }));
  const route: Route = { id: line.id, scenarioId, name: line.name, shortName: line.number, ...META };
  return { route, nodes, directions, patterns, set, trips };
}

/** One vehicle's day: the Trips in the order they leave, with ten minutes to and from the garage. */
function blockOf(scenarioId: string, label: string, serviceDayId: string, trips: Trip[], patterns: RoutePattern[]): BlockingBlock {
  const ordered = [...trips].sort((left, right) => left.stopTimes[0].time - right.stopTimes[0].time);
  const nodeAt = (trip: Trip, end: 0 | -1) => patterns.find((pattern) => pattern.id === trip.patternId)!.points.at(end)!.nodeId;
  return {
    id: `${scenarioId}-block-${label}`, scenarioId, blockingScenarioId: `${scenarioId}-blocks`, serviceDayId, label, ...META,
    activities: [
      { id: `${label}-out`, type: 'pullOut', sequence: 0, minutesBeforeFirstTrip: 10, toNodeId: nodeAt(ordered[0], 0) },
      ...ordered.map((trip, index) => ({ id: `${label}-${index}`, type: 'revenueTrip' as const, sequence: index + 1, tripId: trip.id })),
      { id: `${label}-in`, type: 'pullIn', sequence: ordered.length + 1, minutesAfterLastTrip: 10, fromNodeId: nodeAt(ordered.at(-1)!, -1) },
    ],
  };
}

function scenarioRecords(id: string, name: string, lines: Line[], blocksOf: (trips: Trip[]) => Array<[label: string, kind: string, trips: Trip[]]>): ScenarioRecords {
  const built = lines.map((line) => lineRecords(id, line));
  const [trips, patterns] = [built.flatMap((line) => line.trips), built.flatMap((line) => line.patterns)];
  const day = (kind: ServiceDayDefinition['kind'], annualServiceDays: number, sequence: number): ServiceDayDefinition =>
    ({ id: `${id}-${kind}`, scenarioId: id, kind, name: kind[0].toUpperCase() + kind.slice(1), annualServiceDays, sequence, ...META });
  return {
    scenario: { id, projectId: 'project', name, ...META },
    serviceDays: [day('weekday', 255, 0), day('saturday', 52, 1), day('sunday', 52, 2), day('holiday', 6, 3)],
    routes: built.map((line) => line.route), nodes: built.flatMap((line) => line.nodes), patterns, directions: built.flatMap((line) => line.directions),
    runtimeProfiles: [], runtimeAssignments: [], generationSets: [], trips,
    tripProfiles: [{ id: `${id}-profile`, scenarioId: id, name: 'Default', ...META }],
    blockingScenarios: [{ id: `${id}-blocks`, scenarioId: id, tripProfileId: `${id}-profile`, name: 'Blocks', ...META }],
    blocks: blocksOf(trips).map(([label, kind, own]) => blockOf(id, label, `${id}-${kind}`, own, patterns)),
    costingAssumptions: {
      id: `${id}-assumptions`, scenarioId: id, currencyCode: 'USD', enteredRate: 120, rateYear: 2025, sourceType: 'user', baseServiceYear: 2027, futureYearCount: 0, annualEscalation: 0.03,
      tripProfileEstimateFactors: [{ tripProfileId: `${id}-profile`, factors: { allDays: { layoverFraction: 0.18, deadheadFraction: 0.05 }, serviceDays: [] } }], ...META,
    },
    routeStopSets: built.map((line) => line.set),
  };
}

const MAIN: Line['places'] = [['North Station', 39.75, -105], ['Center', 39.715, -105], ['South Station', 39.68, -105]];

export interface PairRecords { project: Project; existing: ScenarioRecords; proposed: ScenarioRecords }

/** Fresh records on every call, so a test may change them. */
export function pairRecords(): PairRecords {
  const existing = scenarioRecords('existing', 'Today', [
    { id: 'existing-10', number: '10', name: 'Main Street', places: MAIN, stops: [['Main & 40th', 39.735, -105]], runs: { weekday: [at(6), at(18), 60], saturday: [at(8), at(18), 60], holiday: [at(8), at(18), 60] } },
    { id: 'existing-5', number: '5', name: 'Hill', places: [['Center', 39.715, -105], ['Hill Street', 39.715, -105.03], ['College', 39.715, -105.06]], stops: [], runs: { weekday: [at(7), at(17), 60] } },
  ], (trips) => {
    const of = (day: string, route: string) => trips.filter((trip) => trip.serviceDayId === `existing-${day}` && trip.routeId === route);
    return [['101', 'weekday', of('weekday', 'existing-10')], ['102', 'saturday', of('saturday', 'existing-10')], ['103', 'holiday', of('holiday', 'existing-10')], ['201', 'weekday', of('weekday', 'existing-5')]];
  });
  const proposed = scenarioRecords('proposed', 'Frequent', [
    { id: 'proposed-10', number: '10', name: 'Main Street', places: MAIN, stops: [['Main & 40th', 39.735, -105], ['Main & 25th', 39.725, -105]], runs: { weekday: [at(6), at(18), 30], saturday: [at(8), at(18), 60], holiday: [at(8), at(18), 60] } },
    { id: 'proposed-20', number: '20', name: 'Crosstown', places: [['West Station', 39.715, -105.04], ['Center', null, -105], ['East Station', 39.715, -104.96]], stops: [], runs: { weekday: [at(7), at(18), 60] } },
  ], (trips) => {
    const of = (day: string, route: string, from: (trip: Trip) => boolean = () => true) => trips.filter((trip) => trip.serviceDayId === `proposed-${day}` && trip.routeId === route && from(trip));
    // Two vehicles: one leaves the north end on the hour, the other on the half hour. Each is at the south end half an hour later.
    const onHour = (trip: Trip) => (trip.patternId.endsWith('southbound') ? trip.stopTimes[0].time % 3600 === 0 : trip.stopTimes[0].time % 3600 !== 0);
    return [
      ['101', 'weekday', of('weekday', 'proposed-10', onHour)], ['102', 'weekday', of('weekday', 'proposed-10', (trip) => !onHour(trip))],
      ['103', 'saturday', of('saturday', 'proposed-10')], ['104', 'holiday', of('holiday', 'proposed-10')],
      // The last Trip is left out.
      ['201', 'weekday', of('weekday', 'proposed-20').sort((left, right) => left.stopTimes[0].time - right.stopTimes[0].time).slice(0, -1)],
    ];
  });
  return { project: { id: 'project', name: 'Test Transit', distanceUnit: 'miles', currencyCode: 'USD', ...META }, existing, proposed };
}

export const PAIR = {
  existing: { scenarioId: 'existing', tripProfileId: 'existing-profile', blockingScenarioId: 'existing-blocks' as string | null },
  proposed: { scenarioId: 'proposed', tripProfileId: 'proposed-profile', blockingScenarioId: 'proposed-blocks' as string | null },
};

/** Reads the records as they are at each call, so a test may change them between two calls. */
export function pairSources(records: () => PairRecords): LinkSources {
  const tables = (): TestRecords => {
    const both = [records().existing, records().proposed];
    return {
      scenarios: both.map((side) => side.scenario), serviceDays: both.flatMap((side) => side.serviceDays), routes: both.flatMap((side) => side.routes),
      tripProfiles: both.flatMap((side) => side.tripProfiles ?? []), blockingScenarios: both.flatMap((side) => side.blockingScenarios ?? []),
      blocks: both.flatMap((side) => side.blocks as BlockingBlock[]), trips: both.flatMap((side) => side.trips), patterns: both.flatMap((side) => side.patterns),
      directions: both.flatMap((side) => side.directions ?? []), costingAssumptions: both.flatMap((side) => side.costingAssumptions ?? []),
    };
  };
  const scenarioOf = (id: string) => [records().existing, records().proposed].find((side) => side.scenario.id === id);
  return {
    getProject: async (id) => (records().project.id === id ? records().project : undefined),
    getScenario: async (id) => scenarioOf(id)?.scenario,
    getTripProfile: async (id) => tables().tripProfiles.find((profile) => profile.id === id),
    getScenarioRecords: async (id) => scenarioOf(id),
    isBlockingScenarioComplete: (scenarioId, blockingScenarioId) => new CostingApplicationService(createCostingContextQueries(memorySources(tables()))).isBlockingScenarioComplete(scenarioId, blockingScenarioId),
    costSides: (request) => new CompareService(memorySources(tables()), () => '1', () => createCompareEngine(() => undefined)).costSides(request),
  };
}

export class MemoryLinkStore implements LinkStore {
  readonly stored = new Map<string, { link: CostingLink; published: PublishedLink }>();
  saves = 0;
  async links() { return new Map([...this.stored].map(([id, { link }]) => [id, structuredClone(link)] as const)); }
  async published(id: string) { return structuredClone(this.stored.get(id)?.published); }
  async save(id: string, link: (current: CostingLink | undefined) => CostingLink | undefined, published: PublishedLink) {
    const next = link(this.stored.get(id)?.link);
    if (!next) return;
    this.saves += 1;
    this.stored.set(id, structuredClone({ link: next, published }));
  }
  subscribe() { return () => undefined; }
  /** By link id. */
  readonly sent = new Map<string, LinkChanges>();
  async changes(id: string) { return structuredClone(this.sent.get(id)); }
  async finish(id: string, changesId: string, sides: readonly SideName[], applied: readonly AppliedRoute[]) {
    const [sent, stored] = [this.sent.get(id), this.stored.get(id)];
    if (sent?.id === changesId) {
      const left = { ...sent, ...Object.fromEntries(sides.map((name) => [name, null])) } as LinkChanges;
      if (left.existing || left.proposed) this.sent.set(id, left); else this.sent.delete(id);
    }
    if (stored) stored.link.applied = [...stored.link.applied ?? [], ...applied];
  }
}

export function pairService(records: PairRecords) {
  const store = new MemoryLinkStore();
  let next = 1;
  const service = new LinkService(store, pairSources(() => records), () => createLinkEngine(() => undefined), () => `link-${next++}`, () => new Date('2027-01-01T12:00:00Z'));
  return { store, service };
}
