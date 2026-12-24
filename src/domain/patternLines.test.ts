import { describe, expect, it } from 'vitest';
import { patternShapePoints } from './gtfsExport/shapes';
import { type Coordinates, normalizePatternLine, patternLineFrom, placeOnLine, reconcilePatternLine, remapPatternLine, segmentLinePoints } from './patternLines';
import { pruneRouteStopSets, remapRouteStopSet } from './stops';
import type { LineCoordinate, Node, Route, RoutePattern, RouteStopSet } from './types';

const META = { createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' };
const pattern: RoutePattern = {
  id: 'pat', scenarioId: 's', routeId: 'r', name: 'A to C',
  points: [
    { id: 'pa', nodeId: 'na', sequence: 0, cumulativeMiles: 0 },
    { id: 'pb', nodeId: 'nb', sequence: 1, cumulativeMiles: 2 },
    { id: 'pc', nodeId: 'nc', sequence: 2, cumulativeMiles: 6 },
  ],
  ...META,
};
const nodes: Node[] = ['a', 'b', 'c'].map((id) => ({ id: `n${id}`, scenarioId: 's', routeId: 'r', name: id.toUpperCase(), kind: 'timepoint', ...META }));
const at = (latitude: number, longitude: number): Coordinates => ({ latitude, longitude });
const places: Record<string, Coordinates> = { pa: at(39.70, -105), pb: at(39.72, -104.98), pc: at(39.74, -104.98) };
/** East along one street, then north along another: never the straight way from A to B. */
const street = [at(39.70, -105.01), at(39.70, -105), at(39.70, -104.99), at(39.70, -104.98), at(39.72, -104.98), at(39.74, -104.98), at(39.75, -104.98)];
const lineOf = (points: readonly Coordinates[], from = pattern) => patternLineFrom(from, points, (id) => places[id])!;

const setWith = (extra: Partial<RouteStopSet>): RouteStopSet => ({
  id: 'set', scenarioId: 's', routeId: 'r', roundingSeconds: 60, stops: [], placementsByPatternId: {},
  timepointLocationsByPatternId: { pat: places }, ...META, ...extra,
});

describe('patternLineFrom (Decision 0101)', () => {
  it('cuts a whole line where the timepoints are and leaves out what is before the first and after the last', () => {
    expect(lineOf(street)).toEqual({
      pa: { toPatternPointId: 'pb', line: [[-105, 39.7], [-104.98, 39.7], [-104.98, 39.72]] },
      pb: { toPatternPointId: 'pc', line: [[-104.98, 39.72], [-104.98, 39.74]] },
    });
  });

  it('keeps a line within 10 feet of the one given, with few points', () => {
    // 200 points on a gentle curve, moved by at most a foot from it.
    const curve = Array.from({ length: 200 }, (_, index) => at(39.7 + 0.02 * (index / 199), -105 + 0.02 * (index / 199) ** 2 + (index % 2) * 0.000002));
    const own = patternLineFrom({ ...pattern, points: pattern.points.slice(0, 2) }, curve, (id) => places[id])!.pa.line;
    expect(own.length).toBeLessThan(30);
    const kept = own.map(([longitude, latitude]) => at(latitude, longitude));
    for (const point of curve) expect(distanceFeet(kept, point)).toBeLessThan(11);
  });

  it('has none where a timepoint has no location or is not beside the line', () => {
    expect(patternLineFrom(pattern, street, (id) => (id === 'pb' ? undefined : places[id]))).toBeUndefined();
    expect(patternLineFrom(pattern, street, (id) => (id === 'pb' ? at(39.8, -105) : places[id]))).toBeUndefined();
    expect(patternLineFrom(pattern, [street[0]], (id) => places[id])).toBeUndefined();
  });
});

describe('a pattern that is edited or copied (Decision 0101)', () => {
  const line = lineOf(street);

  it('keeps the line of a segment between the same two timepoints', () => {
    expect(reconcilePatternLine(pattern, { ...pattern, name: 'Other' }, line)).toEqual(line);
  });

  it('drops the lines beside a timepoint that is removed, added, moved to another Node or put elsewhere', () => {
    const [a, b, c] = pattern.points;
    const without = { ...pattern, points: [a, c].map((point, sequence) => ({ ...point, sequence })) };
    const more = { ...pattern, points: [a, b, { id: 'px', nodeId: 'nx', sequence: 2, cumulativeMiles: 3 }, { ...c, sequence: 3 }] };
    const other = { ...pattern, points: [a, b, { ...c, nodeId: 'nx' }] };
    const turned = { ...pattern, points: [c, b, a].map((point, sequence) => ({ ...point, sequence })) };
    expect(reconcilePatternLine(pattern, without, line)).toEqual({});
    expect(Object.keys(reconcilePatternLine(pattern, more, line))).toEqual(['pa']);
    expect(Object.keys(reconcilePatternLine(pattern, other, line))).toEqual(['pa']);
    expect(reconcilePatternLine(pattern, turned, line)).toEqual({});
  });

  it('follows the ids of a copy, and leaves out a segment with a point that has none', () => {
    const mapped = remapPatternLine(line, new Map([['pa', 'qa'], ['pb', 'qb']]));
    expect(mapped).toEqual({ qa: { toPatternPointId: 'qb', line: line.pa.line } });
    const copy = remapRouteStopSet(setWith({ linesByPatternId: { pat: line } }), { id: 'set2', scenarioId: 's2', routeId: 'r2', patternIds: new Map([['pat', 'pat2']]), pointIds: new Map([['pa', 'qa'], ['pb', 'qb'], ['pc', 'qc']]) }, META.updatedAt);
    expect(Object.keys(copy.linesByPatternId!.pat2)).toEqual(['qa', 'qb']);
    expect(remapRouteStopSet(setWith({}), { id: 'x', scenarioId: 's2', routeId: 'r2', patternIds: new Map(), pointIds: new Map() }, META.updatedAt)).not.toHaveProperty('linesByPatternId');
  });

  it('keeps a stop set that has only lines, and drops those of a pattern that is gone', () => {
    const routes = [{ id: 'r', scenarioId: 's', name: 'R', ...META }] as Route[];
    const only = setWith({ timepointLocationsByPatternId: undefined, linesByPatternId: { pat: line } });
    const sets = [only];
    expect(pruneRouteStopSets(sets, { routes, patterns: [pattern] })).toBe(sets);
    expect(pruneRouteStopSets(sets, { routes, patterns: [] })).toEqual([]);
    const both = setWith({ linesByPatternId: { pat: line, gone: line } });
    expect(Object.keys(pruneRouteStopSets([both], { routes, patterns: [pattern] })[0].linesByPatternId!)).toEqual(['pat']);
  });

  it('is stored for segments of the pattern only', () => {
    expect(Object.keys(normalizePatternLine(pattern, { ...line, pc: line.pb, pb: { ...line.pb, toPatternPointId: 'pa' } }))).toEqual(['pa']);
  });
});

describe('segment lines in shapes.txt (Decision 0101)', () => {
  const line = lineOf(street);

  it('writes the line in place of the straight one, with miles that agree with the timepoints', () => {
    const points = patternShapePoints(pattern, nodes, setWith({ linesByPatternId: { pat: line } }));
    expect(points.map(({ latitude, longitude }) => [longitude, latitude])).toEqual([[-105, 39.7], [-104.98, 39.7], [-104.98, 39.72], [-104.98, 39.74]]);
    expect(points[0].miles).toBe(0);
    expect(points[2].miles).toBeCloseTo(2, 6);
    expect(points[3].miles).toBeCloseTo(6, 6);
    expect(points[1].miles).toBeGreaterThan(0.8);
    expect(points[1].miles).toBeLessThan(1);
  });

  it('is straight through the stops of a segment without a line, and of one whose stop is no longer beside it', () => {
    const stops = [{ id: 's1', name: 'Mid', latitude: 39.72, longitude: -105 }];
    const placementsByPatternId: RouteStopSet['placementsByPatternId'] = { pat: [{ id: 'p1', stopId: 's1', afterPatternPointId: 'pa', sequence: 0, timing: 'interpolate' }] };
    const far = patternShapePoints(pattern, nodes, setWith({ stops, placementsByPatternId, linesByPatternId: { pat: line } }));
    expect(far.map(({ latitude, longitude }) => [longitude, latitude])).toEqual([[-105, 39.7], [-105, 39.72], [-104.98, 39.72], [-104.98, 39.74]]);
    const near = patternShapePoints(pattern, nodes, setWith({ stops: [{ ...stops[0], latitude: 39.7001, longitude: -104.99 }], placementsByPatternId, linesByPatternId: { pat: line } }));
    expect(near).toHaveLength(4);
    // Halfway in time, so a mile along at the stop, and the corner lies after it.
    expect(near[1].miles).toBeGreaterThan(1);
    expect(near.every((point, index) => index === 0 || point.miles >= near[index - 1].miles)).toBe(true);
  });

  it('gives the points before the first place and after the last the miles of that place', () => {
    const points = segmentLinePoints([[-105.001, 39.7], [-105, 39.7], [-104.98, 39.7], [-104.979, 39.7]] as LineCoordinate[], [{ ...at(39.7, -105), miles: 3 }, { ...at(39.7, -104.98), miles: 5 }])!;
    expect(points.map((point) => Math.round(point.miles * 1e6) / 1e6)).toEqual([3, 3, 5, 5]);
  });
});

function distanceFeet(line: readonly Coordinates[], point: Coordinates): number {
  const x = (place: Coordinates) => place.longitude * Math.cos((39.71 * Math.PI) / 180) * 364_800;
  const y = (place: Coordinates) => place.latitude * 364_800;
  expect(placeOnLine(line, [point])).toBeDefined();
  return Math.min(...line.slice(1).map((end, index) => {
    const start = line[index];
    const [dx, dy] = [x(end) - x(start), y(end) - y(start)];
    const share = Math.min(1, Math.max(0, ((x(point) - x(start)) * dx + (y(point) - y(start)) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x(point) - x(start) - share * dx, y(point) - y(start) - share * dy);
  }));
}
