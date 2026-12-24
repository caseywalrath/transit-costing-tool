// Decision 0102. Takes the lines and stops that were changed in the Transit Analysis Tool over into the patterns they came from. Pure. Trips,
// runtimes and Blocks are never changed, so a timepoint is never removed: Trips have times at it.

import { greatCircleMiles } from './geo';
import { stopRecordKey, STOP_MERGE_METERS } from './gtfsExport/stops';
import { setSegmentMiles } from './patterns';
import { patternLineFrom, type Coordinates } from './patternLines';
import type { ScenarioRecords } from './project';
import { DEFAULT_STOP_ROUNDING_SECONDS, hasCoordinates, normalizePlacements, placementsBySegment, sortedPoints, timepointStopName } from './stops';
import type { EntityId, LineCoordinate, PatternStopPlacement, RoutePattern, RouteStop, RouteStopSet } from './types';

/** One Route as it was sent. `src/application/link/linkRecord.ts` has the record that it is a part of. */
export interface SentRoute {
  /** The Route's id here. */
  id: EntityId;
  /** Its id in the other application, and a fingerprint of what is sent. */
  from: string;
  mark: string;
  number: string;
  name: string;
  patterns: SentPattern[];
}
export interface SentPattern {
  /** Those with this line and these stops. */
  ids: EntityId[];
  /** Null when it is the same as here. */
  line: LineCoordinate[] | null;
  /** In the order of the Trips. */
  stops: SentStop[];
  gone: Array<{ name: string; records: string[] }>;
}
export interface SentStop {
  /** Of the point in the other application. */
  id: string;
  /** The records here that it stands for, as published. Empty for a new one. */
  records: string[];
  name: string;
  code: string;
  at: LineCoordinate;
  /** Miles along the line. */
  mi: number;
  isNew: boolean;
  isMoved: boolean;
  isRenamed: boolean;
}

/** `missingMiles`: between timepoints that have none here. `otherMiles`: where the new line has another length. */
export const ANALYSIS_CHANGE_KINDS = ['line', 'moved', 'renamed', 'added', 'gone', 'missingMiles', 'otherMiles'] as const;
export type AnalysisChangeKind = (typeof ANALYSIS_CHANGE_KINDS)[number];
/** Why something cannot be taken over: a timepoint stays, a stop is outside the timepoints, a line passes them by, or the record is gone. */
export type AnalysisKept = 'timepoint' | 'outside' | 'line' | 'missing';

export interface AnalysisRouteReview {
  /** Its id in the other application. One Route can be sent twice: from both Trip profiles of one Scenario. */
  from: string;
  routeId: EntityId;
  number: string;
  name: string;
  /** What each kind changes: names of stops, or of the pairs of timepoints with miles. */
  changes: Array<{ kind: AnalysisChangeKind; names: string[] }>;
  kept: Array<{ reason: AnalysisKept; names: string[] }>;
}
export interface AnalysisChangesResult {
  records: ScenarioRecords;
  routes: AnalysisRouteReview[];
  /** By `from`: the record that each new stop became, by its id in the other application. */
  made: Record<string, Record<string, string>>;
}

/** Closer than this, a stop with the same name, or one on the same stretch, is the same stop. */
const SAME_STOP_MILES = 50 / 5280;
const MERGE_MILES = STOP_MERGE_METERS / 1609.344;
/** Miles are entered with two decimals. */
const MILES_STEP = 0.01;

const placeOf = ([longitude, latitude]: LineCoordinate): Coordinates => ({ latitude, longitude });
const nameKey = (name: string) => name.trim().toLowerCase();
const isAt = (value: { latitude?: number; longitude?: number } | undefined, place: Coordinates): boolean =>
  hasCoordinates(value) && Math.abs(value.latitude - place.latitude) < 1e-6 && Math.abs(value.longitude - place.longitude) < 1e-6;

/** A stop as it is stored: a Route stop, or a timepoint of one pattern. */
interface StoredStop {
  key: string;
  set: RouteStopSet;
  patternId?: EntityId;
  pointId?: EntityId;
  stop?: RouteStop;
  /** Two records of the same stop have the same one. */
  identity: string;
}

/** Every record that is changed is a copy, so that the caller's stay as they are. */
class Draft {
  readonly sets = new Map<EntityId, RouteStopSet>();
  readonly patterns = new Map<EntityId, RoutePattern>();
  private readonly nodeNames: Map<EntityId, string>;
  private readonly internalIds = new Set<string>();

  constructor(private readonly records: ScenarioRecords, private readonly makeId: () => EntityId, now: string) {
    this.nodeNames = new Map(records.nodes.map((node) => [node.id, node.name] as const));
    for (const pattern of records.patterns) this.patterns.set(pattern.id, pattern);
    for (const route of records.routes) {
      const stored = records.routeStopSets?.find((set) => set.routeId === route.id);
      this.sets.set(route.id, structuredClone(stored) ?? {
        id: makeId(), scenarioId: route.scenarioId, routeId: route.id, roundingSeconds: DEFAULT_STOP_ROUNDING_SECONDS, stops: [], placementsByPatternId: {}, createdAt: now, updatedAt: now,
      });
      for (const stop of stored?.stops ?? []) this.internalIds.add(stop.id);
    }
    for (const node of records.nodes) for (const digit of [0, 1]) this.internalIds.add(`${node.id}-${digit}`);
  }

  patternsOf(routeId: EntityId): RoutePattern[] { return [...this.patterns.values()].filter((pattern) => pattern.routeId === routeId); }
  nameAt(pattern: RoutePattern, pointId: EntityId): string {
    const nodeId = pattern.points.find((point) => point.id === pointId)?.nodeId;
    return timepointStopName(this.sets.get(pattern.routeId)?.timepointStopNamesByPatternId?.[pattern.id]?.[pointId], nodeId && this.nodeNames.get(nodeId));
  }
  locationAt(pattern: RoutePattern, pointId: EntityId) { return this.sets.get(pattern.routeId)?.timepointLocationsByPatternId?.[pattern.id]?.[pointId]; }

  /** All stops of the Scenario. */
  stored(): StoredStop[] {
    return [...this.sets.values()].flatMap((set) => [
      ...set.stops.map((stop): StoredStop => ({ key: stopRecordKey.routeStop(set.routeId, stop.id), set, stop, identity: stop.stopCode ? `code:${stop.stopCode}` : `stop:${stop.id}` })),
      ...this.patternsOf(set.routeId).flatMap((pattern) => pattern.points.map((point): StoredStop => {
        const code = set.timepointStopCodesByPatternId?.[pattern.id]?.[point.id];
        return { key: stopRecordKey.timepoint(pattern.id, point.id), set, patternId: pattern.id, pointId: point.id, identity: code ? `code:${code}` : `node:${point.nodeId}:${pattern.directionId ?? ''}` };
      })),
    ]);
  }
  placeOf(one: StoredStop): { latitude?: number; longitude?: number } | undefined {
    return one.stop ?? one.set.timepointLocationsByPatternId?.[one.patternId!]?.[one.pointId!];
  }
  nameOf(one: StoredStop): string { return one.stop?.name ?? this.nameAt(this.patterns.get(one.patternId!)!, one.pointId!); }

  /** The stop on every pattern that has it. Records of the same stop count where they are at the same place, or have none. */
  sameStop(all: readonly StoredStop[], keys: readonly string[]): StoredStop[] {
    const own = all.filter((one) => keys.includes(one.key));
    const place = own.map((one) => this.placeOf(one)).find(hasCoordinates);
    return all.filter((one) => own.includes(one) || own.some(({ identity }) => {
      const other = this.placeOf(one);
      return identity === one.identity && (!hasCoordinates(other) || (place !== undefined && greatCircleMiles(place, other) <= MERGE_MILES));
    }));
  }
  move(one: StoredStop, place: Coordinates): void {
    if (one.stop) { Object.assign(one.stop, place); return; }
    const byPattern = (one.set.timepointLocationsByPatternId ??= {});
    (byPattern[one.patternId!] ??= {})[one.pointId!] = { ...byPattern[one.patternId!][one.pointId!], ...place };
  }
  rename(one: StoredStop, name: string): void {
    if (one.stop) { one.stop.name = name; return; }
    ((one.set.timepointStopNamesByPatternId ??= {})[one.patternId!] ??= {})[one.pointId!] = name;
  }

  /** The Route stop for a new stop: one that the Route has, or a new one. */
  routeStopFor(set: RouteStopSet, sent: SentStop, known: EntityId | undefined): RouteStop {
    const place = placeOf(sent.at);
    const found = set.stops.find((stop) => stop.id === known)
      ?? set.stops.find((stop) => sent.records.includes(stopRecordKey.routeStop(set.routeId, stop.id)))
      ?? set.stops.find((stop) => nameKey(stop.name) === nameKey(sent.name) && hasCoordinates(stop) && greatCircleMiles(stop, place) <= SAME_STOP_MILES);
    if (found) return found;
    const code = sent.code.trim();
    const used = new Set([...set.stops.map((stop) => stop.stopCode), ...Object.values(set.timepointStopCodesByPatternId ?? {}).flatMap((codes) => Object.values(codes))].map((one) => one?.toLowerCase()));
    // The other application shows a stop without a stop ID by its record's id. That is not a stop ID.
    const isFree = code !== '' && !this.internalIds.has(code) && !used.has(code.toLowerCase());
    const stop: RouteStop = { id: this.makeId(), name: sent.name.trim() || 'Stop', ...(isFree ? { stopCode: code } : {}), ...place };
    set.stops.push(stop);
    return stop;
  }

  result(now: string): ScenarioRecords {
    const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
    const before = new Map((this.records.routeStopSets ?? []).map((set) => [set.routeId, set] as const));
    const sets = [...this.sets.values()].flatMap((set) => {
      const stored = before.get(set.routeId);
      if (stored && same(stored, set)) return [stored];
      const isEmpty = !set.stops.length && !Object.keys(set.timepointLocationsByPatternId ?? {}).length && !Object.keys(set.timepointStopNamesByPatternId ?? {}).length && !Object.keys(set.linesByPatternId ?? {}).length;
      return !stored && isEmpty ? [] : [{ ...set, updatedAt: now }];
    });
    const patterns = this.records.patterns.map((pattern) => { const next = this.patterns.get(pattern.id)!; return next === pattern ? pattern : { ...next, updatedAt: now }; });
    return { ...this.records, patterns, ...(sets.length || this.records.routeStopSets ? { routeStopSets: sets } : {}) };
  }
}

/** What a pattern passes, in order. */
type Passed = { pointId: EntityId; placement?: undefined } | { pointId?: undefined; placement: PatternStopPlacement };

/** `takes` says which kinds of change are taken over for a Route, by `from`. Everything is worked out again from the records on each call. */
export function applyAnalysisChanges(records: ScenarioRecords, sent: readonly SentRoute[], takes: (from: string, kind: AnalysisChangeKind) => boolean, makeId: () => EntityId, now: string): AnalysisChangesResult {
  const draft = new Draft(records, makeId, now);
  const made: AnalysisChangesResult['made'] = {};
  const routes = sent.map((route): AnalysisRouteReview => {
    const changes = new Map<AnalysisChangeKind, Set<string>>();
    const kept = new Map<AnalysisKept, Set<string>>();
    const change = (kind: AnalysisChangeKind, name: string) => { changes.set(kind, (changes.get(kind) ?? new Set()).add(name)); };
    const keep = (reason: AnalysisKept, name: string) => { kept.set(reason, (kept.get(reason) ?? new Set()).add(name)); };
    const set = draft.sets.get(route.id);
    const patterns = route.patterns.map((own) => ({ own, stored: own.ids.flatMap((id) => { const pattern = draft.patterns.get(id); return pattern?.routeId === route.id ? [pattern] : []; }) }));
    if (!set || patterns.every(({ stored }) => !stored.length)) keep('missing', '');
    else {
      const placedBefore = placedStops(set);
      const sentStops = [...new Map(route.patterns.flatMap(({ stops }) => stops).map((stop) => [stop.id, stop] as const)).values()];
      changeStops(draft, sentStops, (kind) => takes(route.from, kind), change, keep);
      const stopIds = new Map<string, EntityId>();
      for (const { own, stored } of patterns) for (const { id } of stored) {
        changePlacements(draft, set, draft.patterns.get(id)!, own, stopIds, makeId, (kind) => takes(route.from, kind), change, keep);
        changeLine(draft, set, draft.patterns.get(id)!, own, (kind) => takes(route.from, kind), change, keep);
      }
      made[route.from] = Object.fromEntries([...stopIds].map(([point, stopId]) => [point, stopRecordKey.routeStop(route.id, stopId)]));
      // A stop that no pattern has any more goes with its last placement.
      const placed = placedStops(set);
      set.stops = set.stops.filter((stop) => placed.has(stop.id) || !placedBefore.has(stop.id));
    }
    return {
      from: route.from, routeId: route.id, number: route.number, name: route.name,
      changes: ANALYSIS_CHANGE_KINDS.flatMap((kind) => { const names = changes.get(kind); return names ? [{ kind, names: [...names] }] : []; }),
      kept: [...kept].map(([reason, names]) => ({ reason, names: [...names].filter(Boolean) })),
    };
  });
  return { records: draft.result(now), routes, made };
}

const placedStops = (set: RouteStopSet) => new Set(Object.values(set.placementsByPatternId).flat().map((placement) => placement.stopId));

type Takes = (kind: AnalysisChangeKind) => boolean;
type Change = (kind: AnalysisChangeKind, name: string) => void;
type Keep = (reason: AnalysisKept, name: string) => void;

function changeStops(draft: Draft, stops: readonly SentStop[], takes: Takes, change: Change, keep: Keep): void {
  for (const stop of stops) {
    if (!stop.isMoved && !stop.isRenamed) continue;
    const found = draft.sameStop(draft.stored(), stop.records);
    if (!found.length) { keep('missing', stop.name); continue; }
    const before = draft.nameOf(found[0]);
    const name = stop.name.trim();
    if (stop.isMoved && found.some((one) => !isAt(draft.placeOf(one), placeOf(stop.at)))) {
      change('moved', before);
      if (takes('moved')) for (const one of found) draft.move(one, placeOf(stop.at));
    }
    if (stop.isRenamed && name && found.some((one) => draft.nameOf(one) !== name)) {
      change('renamed', `${before} → ${name}`);
      if (takes('renamed')) for (const one of found) draft.rename(one, name);
    }
  }
}

function changePlacements(draft: Draft, set: RouteStopSet, pattern: RoutePattern, sent: SentPattern, stopIds: Map<string, EntityId>, makeId: () => EntityId, takes: Takes, change: Change, keep: Keep): void {
  const points = sortedPoints(pattern);
  const segments = placementsBySegment(pattern, set.placementsByPatternId[pattern.id] ?? []);
  let passed: Passed[] = points.flatMap((point, index): Passed[] => [{ pointId: point.id }, ...(segments[index] ?? []).map((placement) => ({ placement }))]);
  const isOf = (one: Passed, keys: readonly string[]) => keys.includes(one.pointId ? stopRecordKey.timepoint(pattern.id, one.pointId) : stopRecordKey.routeStop(set.routeId, one.placement!.stopId));
  const stopOf = (one: Passed) => (one.pointId ? undefined : set.stops.find((stop) => stop.id === one.placement!.stopId));
  const placeAt = (one: Passed) => (one.pointId ? draft.locationAt(pattern, one.pointId) : stopOf(one));
  let isChanged = false;

  for (const { name, records } of sent.gone) {
    const found = passed.filter((one) => isOf(one, records));
    for (const one of found) if (one.pointId) keep('timepoint', draft.nameAt(pattern, one.pointId)); else change('gone', stopOf(one)?.name ?? name);
    if (!takes('gone') || !found.some((one) => !one.pointId)) continue;
    passed = passed.filter((one) => one.pointId || !found.includes(one));
    isChanged = true;
  }

  // Where each stop that both have is, so that a new one goes between the two that it is between there.
  let last = -1;
  sent.stops.forEach((stop, index) => {
    const after = (records: readonly string[]) => passed.findIndex((one, at) => at > last && isOf(one, records));
    const own = after(stop.records);
    if (!stop.isNew) { if (own >= 0) last = own; return; }
    const next = sent.stops.slice(index + 1).map(({ records }) => after(records)).find((at) => at >= 0) ?? -1;
    if (last < 0 || next < 0) { keep('outside', stop.name); return; }
    const place = placeOf(stop.at);
    const there = passed.findIndex((one, at) => at > last && at < next && !one.pointId && (isOf(one, stop.records) || (hasCoordinates(placeAt(one)) && greatCircleMiles(placeAt(one) as Coordinates, place) <= SAME_STOP_MILES)));
    if (there >= 0) {
      stopIds.set(stop.id, stopOf(passed[there])!.id);
      last = there;
      return;
    }
    change('added', stop.name);
    if (!takes('added')) return;
    // More than one gap is left where a stop was removed there and stays here. The new one goes where it is the least out of the way.
    let best = { at: last, detour: Infinity };
    for (let at = last; at < next; at += 1) {
      const [from, to] = [placeAt(passed[at]), placeAt(passed[at + 1])];
      if (!hasCoordinates(from) || !hasCoordinates(to)) continue;
      const detour = greatCircleMiles(from, place) + greatCircleMiles(place, to) - greatCircleMiles(from, to);
      if (detour < best.detour - 1e-9) best = { at, detour };
    }
    const routeStop = draft.routeStopFor(set, stop, stopIds.get(stop.id));
    stopIds.set(stop.id, routeStop.id);
    // The timing rules stand in order between two timepoints.
    const [before, behind] = [passed[best.at], passed[best.at + 1]];
    const timing = before.placement?.timing === 'next' ? 'next' as const : behind.placement?.timing === 'previous' ? 'previous' as const : 'interpolate' as const;
    passed.splice(best.at + 1, 0, { placement: { id: makeId(), stopId: routeStop.id, afterPatternPointId: points[0].id, sequence: 0, timing } });
    last = best.at + 1;
    isChanged = true;
  });
  if (!isChanged) return;

  let pointId = points[0].id;
  let sequence = 0;
  const placements = passed.flatMap((one): PatternStopPlacement[] => {
    if (one.pointId) { pointId = one.pointId; sequence = 0; return []; }
    return [{ ...one.placement!, afterPatternPointId: pointId, sequence: sequence++ }];
  });
  if (placements.length) set.placementsByPatternId[pattern.id] = normalizePlacements(pattern, placements);
  else delete set.placementsByPatternId[pattern.id];
}

function changeLine(draft: Draft, set: RouteStopSet, pattern: RoutePattern, sent: SentPattern, takes: Takes, change: Change, keep: Keep): void {
  const points = sortedPoints(pattern);
  if (sent.line) {
    const line = patternLineFrom(pattern, sent.line.map(placeOf), (pointId) => draft.locationAt(pattern, pointId));
    if (!line) keep('line', pattern.name);
    else if (JSON.stringify(line) !== JSON.stringify(set.linesByPatternId?.[pattern.id])) {
      change('line', pattern.name);
      if (takes('line')) (set.linesByPatternId ??= {})[pattern.id] = line;
    }
  }
  // A timepoint that was moved, or a line that was drawn otherwise, changes the miles. Elsewhere the two applications only measure apart.
  const milesAt = new Map(points.flatMap((point) => { const stop = sent.stops.find(({ records }) => records.includes(stopRecordKey.timepoint(pattern.id, point.id))); return stop ? [[point.id, stop] as const] : []; }));
  points.slice(1).forEach((point, index) => {
    const [from, to] = [milesAt.get(points[index].id), milesAt.get(point.id)];
    if (!from || !to || to.mi <= from.mi) return;
    const current = point.cumulativeMiles - points[index].cumulativeMiles;
    const miles = Number((to.mi - from.mi).toFixed(2));
    const isMissing = !(current > 0);
    if (isMissing ? miles <= 0 : !(sent.line || from.isMoved || to.isMoved) || Math.abs(miles - current) <= MILES_STEP) return;
    const kind = isMissing ? 'missingMiles' : 'otherMiles';
    const span = `${draft.nameAt(pattern, points[index].id)} – ${draft.nameAt(pattern, point.id)}`;
    change(kind, isMissing ? `${span} ${miles.toFixed(2)}` : `${span} ${current.toFixed(2)} → ${miles.toFixed(2)}`);
    if (takes(kind)) draft.patterns.set(pattern.id, setSegmentMiles(draft.patterns.get(pattern.id)!, index, miles));
  });
}
