import {
  hasCoordinates, normalizePlacements, normalizeStopLocation, normalizeTimepointLocations, normalizeTimepointStopCodes, normalizeTimepointStopNames, placementsBySegment,
  sortedPoints, STOP_TIMING_RANK, timepointStopName,
} from './stops';
import type { EntityId, Node, PatternStopPlacement, RouteDirection, RoutePattern, RouteStop, RouteStopSet, StopLocation, StopTimingRule } from './types';

/**
 * Decision 0099. Stops, stop IDs, stop names and locations that one Route takes from the patterns of another Scenario. Only what is empty is
 * filled. Nothing is matched by record ID, because a Scenario shares none with another: timepoints are matched by name, in order, in the same
 * direction. Pure and deterministic, so that the same records always give the same plan.
 */
export interface StopCopySide {
  patterns: readonly RoutePattern[];
  nodes: readonly Pick<Node, 'id' | 'name'>[];
  directions: readonly Pick<RouteDirection, 'id' | 'name' | 'group'>[];
  stopSets: readonly RouteStopSet[];
}
/** The values of a stop that the copy creates. */
export type CopiedStop = Omit<RouteStop, 'id'>;
/** One entry of a filled segment: a stop the Route already has, or the index of one that the copy creates. */
export interface CopiedPlacement { stopId?: EntityId; newStop?: number; timing: StopTimingRule }
export interface StopScenarioCopyPlan {
  newStops: CopiedStop[];
  segments: { patternId: EntityId; segmentIndex: number; entries: CopiedPlacement[] }[];
  points: { patternId: EntityId; patternPointId: EntityId; stopCode?: string; name?: string; location?: StopLocation }[];
  /** Values that stops the Route already has are missing. */
  stops: { stopId: EntityId; stopCode?: string; location?: StopLocation }[];
  /** Segments that stay without stops because no pattern there runs between the two timepoints. */
  unmatchedSegments: { patternId: EntityId; segmentIndex: number }[];
}

/** What stands at one place of a source pattern: a timepoint or a stop between two. */
interface Place { values: CopiedStop; timing: StopTimingRule; ownName?: string }
interface SourcePattern {
  pattern: RoutePattern;
  names: string[];
  points: Place[];
  /** The stops after each timepoint, up to the next. */
  between: Place[][];
  hasStops: boolean;
}

const nameKey = (name: string | undefined): string => (name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const codeKey = (code: string | undefined): string => (code ?? '').trim().toLocaleLowerCase();

/** Two directions are the same when both belong to the same schedule group, or have the same name where one has no group. */
function directionMatcher(target: StopCopySide, source: StopCopySide): (left: RoutePattern, right: RoutePattern) => boolean {
  const byId = (side: StopCopySide) => new Map(side.directions.map((direction) => [direction.id, direction] as const));
  const [targets, sources] = [byId(target), byId(source)];
  return (left, right) => {
    const a = left.directionId === undefined ? undefined : targets.get(left.directionId);
    const b = right.directionId === undefined ? undefined : sources.get(right.directionId);
    if (!a || !b) return !a && !b;
    return a.group && b.group ? a.group === b.group : nameKey(a.name) === nameKey(b.name);
  };
}

function readSource(side: StopCopySide): SourcePattern[] {
  const nodeName = new Map(side.nodes.map((node) => [node.id, node.name] as const));
  const setOf = new Map(side.stopSets.map((set) => [set.routeId, set] as const));
  return side.patterns.map((pattern) => {
    const set = setOf.get(pattern.routeId);
    const points = sortedPoints(pattern);
    const codes = normalizeTimepointStopCodes(pattern, set?.timepointStopCodesByPatternId?.[pattern.id]);
    const names = normalizeTimepointStopNames(pattern, set?.timepointStopNamesByPatternId?.[pattern.id]);
    const locations = normalizeTimepointLocations(pattern, set?.timepointLocationsByPatternId?.[pattern.id]);
    const stopById = new Map((set?.stops ?? []).map((stop) => [stop.id, stop] as const));
    const between = placementsBySegment(pattern, set?.placementsByPatternId[pattern.id] ?? []).map((segment) => segment.flatMap((placement): Place[] => {
      const stop = stopById.get(placement.stopId);
      if (!stop) return [];
      const { id: _id, ...values } = stop;
      return [{ values, timing: placement.timing }];
    }));
    return {
      pattern,
      names: points.map((point) => nameKey(nodeName.get(point.nodeId))),
      points: points.map((point) => ({
        values: { name: timepointStopName(names[point.id], nodeName.get(point.nodeId)), ...(codes[point.id] ? { stopCode: codes[point.id] } : {}), ...locations[point.id] },
        timing: 'interpolate' as const,
        ...(names[point.id] ? { ownName: names[point.id] } : {}),
      })),
      between,
      hasStops: between.some((segment) => segment.length > 0),
    };
  });
}

/**
 * The longest run of timepoints that two patterns share, in order: for each target point, the index of the source point it stands for. Of
 * runs of one length, the most compact in the source wins, so a name that occurs twice takes the place nearer to its neighbors.
 */
export function alignTimepoints(target: readonly string[], source: readonly string[]): { at: (number | undefined)[]; count: number; gap: number } {
  const best: { count: number; gap: number; previous?: [number, number] }[][] = target.map(() => []);
  let end: [number, number] | undefined;
  const better = (count: number, gap: number, than: { count: number; gap: number } | undefined) => !than || count > than.count || (count === than.count && gap < than.gap);
  target.forEach((name, i) => source.forEach((other, j) => {
    if (name === '' || name !== other) return;
    let cell: { count: number; gap: number; previous?: [number, number] } = { count: 1, gap: 0 };
    for (let k = 0; k < i; k += 1) for (let l = 0; l < j; l += 1) {
      const before = best[k][l];
      if (before && better(before.count + 1, before.gap + (j - l - 1), cell)) cell = { count: before.count + 1, gap: before.gap + (j - l - 1), previous: [k, l] };
    }
    best[i][j] = cell;
    if (better(cell.count, cell.gap, end && best[end[0]][end[1]])) end = [i, j];
  }));
  const at: (number | undefined)[] = target.map(() => undefined);
  const { count, gap } = end ? best[end[0]][end[1]] : { count: 0, gap: 0 };
  for (let cell = end; cell; cell = best[cell[0]][cell[1]].previous) at[cell[0]] = cell[1];
  return { at, count, gap };
}

/** The stops of a source pattern from one timepoint to a later one. A timepoint in between becomes a stop. */
function placesBetween(source: SourcePattern, from: number, to: number): Place[] {
  const places: Place[] = [];
  for (let index = from; index < to; index += 1) {
    if (index > from) places.push(source.points[index]);
    // The rules "same time as the previous timepoint" and "as the next" hold only beside a timepoint that both patterns have.
    places.push(...source.between[index].map((place) => ({
      ...place,
      timing: (place.timing === 'previous' && index > from) || (place.timing === 'next' && index < to - 1) ? 'interpolate' as const : place.timing,
    })));
  }
  return places;
}

/** A value there that differs from one here means that the two are different places. */
const contradicts = (own: { stopCode?: string } & StopLocation, other: { stopCode?: string } & StopLocation): boolean =>
  (codeKey(own.stopCode) !== '' && codeKey(other.stopCode) !== '' && codeKey(own.stopCode) !== codeKey(other.stopCode))
  || (hasCoordinates(own) && hasCoordinates(other) && (own.latitude !== other.latitude || own.longitude !== other.longitude));

/** The location fields that `own` is missing and `other` has. Latitude and longitude go together. */
function missingLocation(own: StopLocation, other: StopLocation): StopLocation | undefined {
  return normalizeStopLocation({
    ...(!hasCoordinates(own) && hasCoordinates(other) ? { latitude: other.latitude, longitude: other.longitude } : {}),
    ...(own.speedLimitMph === undefined ? { speedLimitMph: other.speedLimitMph } : {}),
  });
}

export function planStopScenarioCopy(input: { target: StopCopySide & { routeId: EntityId }; source: StopCopySide }): StopScenarioCopyPlan {
  const { target } = input;
  const patterns = target.patterns.filter((pattern) => pattern.routeId === target.routeId);
  const set = target.stopSets.find((candidate) => candidate.routeId === target.routeId);
  const nodeName = new Map(target.nodes.map((node) => [node.id, node.name] as const));
  const sources = readSource(input.source);
  const sameDirection = directionMatcher(target, input.source);
  const plan: StopScenarioCopyPlan = { newStops: [], segments: [], points: [], stops: [], unmatchedSegments: [] };

  // A stop ID is unique on a Route. A stop without one is the same stop when its name and place are the same.
  const identity = (stop: CopiedStop) => (codeKey(stop.stopCode) ? `code:${codeKey(stop.stopCode)}` : `place:${JSON.stringify([nameKey(stop.name), stop.latitude, stop.longitude])}`);
  const known = new Map<string, { stopId?: EntityId; newStop?: number }>();
  for (const stop of set?.stops ?? []) if (!known.has(identity(stop))) known.set(identity(stop), { stopId: stop.id });
  const stopOf = (values: CopiedStop): { stopId?: EntityId; newStop?: number } => {
    const key = identity(values);
    const found = known.get(key) ?? { newStop: plan.newStops.push(values) - 1 };
    known.set(key, found);
    return found;
  };
  const filledStops = new Set<EntityId>();
  const usedCodes = new Set((set?.stops ?? []).map((stop) => codeKey(stop.stopCode)).filter(Boolean));
  const stopById = new Map((set?.stops ?? []).map((stop) => [stop.id, stop] as const));
  /** Run last: a stop that the Route has may get its stop ID on any pattern, and an empty segment of another one then uses that stop. */
  const emptySegments: (() => void)[] = [];

  for (const pattern of patterns) {
    const points = sortedPoints(pattern);
    const names = points.map((point) => nameKey(nodeName.get(point.nodeId)));
    const candidates = sources
      .filter((source) => sameDirection(pattern, source.pattern) && source.names.filter((name) => names.includes(name)).length > 0)
      .map((source) => ({ source, ...alignTimepoints(names, source.names) }))
      .sort((left, right) => right.count - left.count || left.gap - right.gap
        || left.source.pattern.name.localeCompare(right.source.pattern.name, undefined, { numeric: true, sensitivity: 'base' }) || (left.source.pattern.id < right.source.pattern.id ? -1 : 1));

    // Timepoints. One place of one pattern gives everything a timepoint takes, so that an ID never comes with another place's location.
    const codes = normalizeTimepointStopCodes(pattern, set?.timepointStopCodesByPatternId?.[pattern.id]);
    const ownNames = normalizeTimepointStopNames(pattern, set?.timepointStopNamesByPatternId?.[pattern.id]);
    const locations = normalizeTimepointLocations(pattern, set?.timepointLocationsByPatternId?.[pattern.id]);
    points.forEach((point, index) => {
      const own = { stopCode: codes[point.id], ...locations[point.id] };
      const places = candidates.flatMap(({ source, at }) => (at[index] === undefined ? [] : [source.points[at[index]!]])).filter((place) => !contradicts(own, place.values));
      const place = places.find((candidate) => hasCoordinates(candidate.values)) ?? places.find((candidate) => candidate.values.stopCode || candidate.ownName);
      if (!place) return;
      const location = missingLocation(own, place.values);
      const taken = {
        ...(!own.stopCode && place.values.stopCode ? { stopCode: place.values.stopCode } : {}),
        ...(!ownNames[point.id] && place.ownName ? { name: place.ownName } : {}),
        ...(location ? { location } : {}),
      };
      if (Object.keys(taken).length) plan.points.push({ patternId: pattern.id, patternPointId: point.id, ...taken });
    });

    // Stops between two timepoints.
    placementsBySegment(pattern, set?.placementsByPatternId[pattern.id] ?? []).forEach((segment, segmentIndex) => {
      const ranges = candidates.flatMap(({ source, at, count }) => {
        const [from, to] = [at[segmentIndex], at[segmentIndex + 1]];
        return from === undefined || to === undefined ? [] : [{ source, count, places: placesBetween(source, from, to) }];
      });
      if (segment.length > 0) {
        for (const placement of segment) {
          const stop = stopById.get(placement.stopId);
          if (!stop || filledStops.has(stop.id) || (hasCoordinates(stop) && stop.stopCode)) continue;
          const other = ranges.flatMap(({ places }) => places).find(({ values }) => !contradicts(stop, values)
            && (codeKey(stop.stopCode) && codeKey(values.stopCode) ? codeKey(stop.stopCode) === codeKey(values.stopCode) : nameKey(stop.name) === nameKey(values.name))
            && (hasCoordinates(values) || !hasCoordinates(stop)));
          if (!other) continue;
          const location = missingLocation(stop, other.values);
          const stopCode = !stop.stopCode && other.values.stopCode && !usedCodes.has(codeKey(other.values.stopCode)) ? other.values.stopCode : undefined;
          if (!location && !stopCode) continue;
          filledStops.add(stop.id);
          if (stopCode) usedCodes.add(codeKey(stopCode));
          plan.stops.push({ stopId: stop.id, ...(stopCode ? { stopCode } : {}), ...(location ? { location } : {}) });
          const filled = identity({ ...stop, ...(stopCode ? { stopCode } : {}), ...location });
          if (!known.has(filled)) known.set(filled, { stopId: stop.id });
        }
        return;
      }
      if (ranges.length === 0) { plan.unmatchedSegments.push({ patternId: pattern.id, segmentIndex }); return; }
      // A pattern whose stops were entered is believed where it has none: it runs past them. One without any says nothing about stops, so
      // it gives only the timepoints in between that have a place.
      const located = ({ places }: { places: Place[] }) => places.every(({ values }) => hasCoordinates(values));
      const first = ranges.find((candidate) => candidate.source.hasStops);
      const range = first
        ? ranges.find((candidate) => candidate.source.hasStops && candidate.count === first.count && located(candidate)) ?? first
        : ranges.find((candidate) => candidate.places.length > 0 && located(candidate));
      if (!range) return;
      emptySegments.push(() => {
        const entries: CopiedPlacement[] = [];
        for (const { values, timing } of range.places) {
          const stop = stopOf(values);
          // A stop stands once between two timepoints.
          if (entries.some((entry) => entry.stopId === stop.stopId && entry.newStop === stop.newStop)) continue;
          entries.push({ ...stop, timing });
        }
        entries.sort((left, right) => STOP_TIMING_RANK[left.timing] - STOP_TIMING_RANK[right.timing]);
        if (entries.length) plan.segments.push({ patternId: pattern.id, segmentIndex, entries });
      });
    });
  }
  for (const fill of emptySegments) fill();
  return plan;
}

export const isEmptyStopCopy = (plan: StopScenarioCopyPlan): boolean => !plan.segments.length && !plan.points.length && !plan.stops.length;

/** The Route's stop set with the plan applied. `set` is a complete set, empty for a Route that has none. */
export function applyStopScenarioCopy(set: RouteStopSet, patterns: readonly RoutePattern[], plan: StopScenarioCopyPlan, makeId: () => EntityId): RouteStopSet {
  const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern] as const));
  const patternOf = (id: EntityId) => { const pattern = patternById.get(id); if (!pattern) throw new Error('Pattern not found.'); return pattern; };
  const created = plan.newStops.map((values): RouteStop => ({ id: makeId(), ...values }));
  const fills = new Map(plan.stops.map((fill) => [fill.stopId, fill] as const));
  const placementsByPatternId: Record<EntityId, PatternStopPlacement[]> = { ...set.placementsByPatternId };
  for (const { patternId, segmentIndex, entries } of plan.segments) {
    const pattern = patternOf(patternId);
    const point = sortedPoints(pattern)[segmentIndex];
    placementsByPatternId[patternId] = normalizePlacements(pattern, [
      ...(placementsByPatternId[patternId] ?? []),
      ...entries.map((entry, sequence): PatternStopPlacement => ({ id: makeId(), stopId: entry.stopId ?? created[entry.newStop!].id, afterPatternPointId: point.id, sequence, timing: entry.timing })),
    ]);
  }
  const codes = { ...set.timepointStopCodesByPatternId };
  const names = { ...set.timepointStopNamesByPatternId };
  const locations = { ...set.timepointLocationsByPatternId };
  for (const { patternId, patternPointId, stopCode, name, location } of plan.points) {
    const pattern = patternOf(patternId);
    if (stopCode) codes[patternId] = normalizeTimepointStopCodes(pattern, { ...codes[patternId], [patternPointId]: stopCode });
    if (name) names[patternId] = normalizeTimepointStopNames(pattern, { ...names[patternId], [patternPointId]: name });
    if (location) locations[patternId] = normalizeTimepointLocations(pattern, { ...locations[patternId], [patternPointId]: { ...locations[patternId]?.[patternPointId], ...location } });
  }
  const filled = <T,>(record: Record<EntityId, T>) => Object.keys(record).length > 0;
  return {
    ...set,
    stops: [...set.stops.map((stop) => { const fill = fills.get(stop.id); return fill ? { ...stop, ...(fill.stopCode ? { stopCode: fill.stopCode } : {}), ...fill.location } : stop; }), ...created],
    placementsByPatternId,
    ...(filled(codes) ? { timepointStopCodesByPatternId: codes } : {}),
    ...(filled(locations) ? { timepointLocationsByPatternId: locations } : {}),
    ...(filled(names) ? { timepointStopNamesByPatternId: names } : {}),
  };
}
