import { describe, expect, it } from 'vitest';
import { alignTimepoints, applyStopScenarioCopy, isEmptyStopCopy, planStopScenarioCopy, type StopCopySide } from './stopScenarioCopy';
import { validateRouteStopSet } from './stops';
import type { PatternStopPlacement, RoutePattern, RouteStop, RouteStopSet, StopTimingRule } from './types';

const AT = '2026-12-24T00:00:00.000Z';
/** A side with one Route `r`. Patterns are written as lists of timepoint names; every record ID starts with the side's own letter. */
function side(letter: string, patterns: Record<string, { points: string[]; group?: 'outbound' | 'inbound' }>, stops: Omit<RouteStop, 'id'>[] = [], placed: Record<string, [segment: number, stop: number, timing?: StopTimingRule][]> = {}, extra: Partial<RouteStopSet> = {}) {
  const names = [...new Set(Object.values(patterns).flatMap(({ points }) => points))];
  const nodes = names.map((name) => ({ id: `${letter}-${name}`, name }));
  const directions = [{ id: `${letter}-out`, name: 'Outbound', group: 'outbound' as const }, { id: `${letter}-in`, name: 'Inbound', group: 'inbound' as const }];
  const list = Object.entries(patterns).map(([name, { points, group = 'outbound' }]): RoutePattern => ({
    id: `${letter}/${name}`, scenarioId: letter, routeId: `${letter}-r`, name, directionId: group === 'outbound' ? `${letter}-out` : `${letter}-in`, createdAt: AT, updatedAt: AT,
    points: points.map((point, sequence) => ({ id: `${letter}/${name}/${sequence}`, nodeId: `${letter}-${point}`, sequence, cumulativeMiles: sequence })),
  }));
  const set: RouteStopSet = {
    id: `${letter}-set`, scenarioId: letter, routeId: `${letter}-r`, roundingSeconds: 60, createdAt: AT, updatedAt: AT, ...extra,
    stops: stops.map((stop, index) => ({ id: `${letter}-s${index}`, ...stop })),
    placementsByPatternId: Object.fromEntries(Object.entries(placed).map(([name, items]) => [`${letter}/${name}`, items.map(([segment, stop, timing = 'interpolate'], index): PatternStopPlacement => ({
      id: `${letter}/${name}/p${index}`, stopId: `${letter}-s${stop}`, afterPatternPointId: `${letter}/${name}/${segment}`, sequence: index, timing,
    }))])),
  };
  const result: StopCopySide & { routeId: string; set: RouteStopSet } = { patterns: list, nodes, directions, stopSets: [set], routeId: `${letter}-r`, set };
  return result;
}
const at = (latitude: number) => ({ latitude, longitude: -100 });
/** Locations of a pattern's timepoints, in order. */
const located = (key: string, latitudes: (number | undefined)[]) => Object.fromEntries(latitudes.flatMap((latitude, index) => (latitude === undefined ? [] : [[`${key}/${index}`, at(latitude)]])));
const copy = (target: ReturnType<typeof side>, source: StopCopySide) => {
  const plan = planStopScenarioCopy({ target, source });
  let next = 0;
  const set = applyStopScenarioCopy(target.set, target.patterns, plan, () => `new${(next += 1)}`);
  expect(validateRouteStopSet(set, target.patterns).filter(({ severity }) => severity === 'error')).toEqual([]);
  const names = new Map(set.stops.map((stop) => [stop.id, stop.name]));
  return { plan, set, stopsOf: (pattern: string) => (set.placementsByPatternId[pattern] ?? []).map((item) => `${item.afterPatternPointId.split('/')[2]}:${names.get(item.stopId)}:${item.timing}`) };
};

describe('alignTimepoints', () => {
  it('takes the longest run in order, and the nearer of two places of one name', () => {
    expect(alignTimepoints(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual({ at: [0, 2, 3], count: 3, gap: 1 });
    expect(alignTimepoints(['loop', 'b'], ['loop', 'side', 'loop', 'b']).at).toEqual([2, 3]);
    expect(alignTimepoints(['c', 'a'], ['a', 'c']).count).toBe(1);
    expect(alignTimepoints(['a'], ['b'])).toEqual({ at: [undefined], count: 0, gap: 0 });
  });
});

describe('planStopScenarioCopy (Decision 0099)', () => {
  it('fills stops, IDs, names and locations by timepoint names in the same direction, whatever the letter case', () => {
    const target = side('t', { Main: { points: ['North ', 'Center'] }, Back: { points: ['Center', 'North '], group: 'inbound' } });
    const source = side('s', { Any: { points: ['north', 'CENTER'] } }, [{ name: 'Elm', stopCode: '10', ...at(1.5) }], { Any: [[0, 0, 'previous']] }, {
      timepointLocationsByPatternId: { 's/Any': located('s/Any', [1, 2]) }, timepointStopCodesByPatternId: { 's/Any': { 's/Any/0': '1' } }, timepointStopNamesByPatternId: { 's/Any': { 's/Any/1': 'Center Station' } },
    });
    const { plan, set, stopsOf } = copy(target, source);
    expect(stopsOf('t/Main')).toEqual(['0:Elm:previous']);
    expect(set.timepointLocationsByPatternId).toEqual({ 't/Main': { 't/Main/0': at(1), 't/Main/1': at(2) } });
    expect(set.timepointStopCodesByPatternId).toEqual({ 't/Main': { 't/Main/0': '1' } });
    expect(set.timepointStopNamesByPatternId).toEqual({ 't/Main': { 't/Main/1': 'Center Station' } });
    // The other direction finds nothing, and says which segment.
    expect(plan.unmatchedSegments).toEqual([{ patternId: 't/Back', segmentIndex: 0 }]);
  });

  it('turns a timepoint in between into a stop, and keeps "previous" and "next" only at the ends', () => {
    const target = side('t', { Main: { points: ['A', 'C'] } });
    const source = side('s', { Main: { points: ['A', 'B', 'C'] } }, [{ name: '1', ...at(1.2) }, { name: '2', ...at(1.8) }, { name: '3', ...at(2.2) }, { name: '4', ...at(2.8) }],
      { Main: [[0, 0, 'previous'], [0, 1, 'next'], [1, 2, 'previous'], [1, 3, 'next']] }, { timepointLocationsByPatternId: { 's/Main': located('s/Main', [1, 2, 3]) } });
    expect(copy(target, source).stopsOf('t/Main')).toEqual(['0:1:previous', '0:2:interpolate', '0:B:interpolate', '0:3:interpolate', '0:4:next']);
  });

  it('lets the pattern with the most timepoints in common decide, and believes it where it has no stops', () => {
    const target = side('t', { Limited: { points: ['A', 'B', 'C', 'D'] } });
    const source = side('s', { Local: { points: ['A', 'B', 'C'] }, Limited: { points: ['A', 'B', 'C', 'D'] } }, [{ name: 'Local only', ...at(1.5) }, { name: 'Both', ...at(2.5) }],
      { Local: [[0, 0], [1, 1]], Limited: [[1, 1]] }, { timepointLocationsByPatternId: { 's/Local': located('s/Local', [9, 9, 9]), 's/Limited': located('s/Limited', [1, 2, 3, 4]) } });
    const { set, stopsOf } = copy(target, source);
    expect(stopsOf('t/Limited')).toEqual(['1:Both:interpolate']);
    expect(Object.values(set.timepointLocationsByPatternId!['t/Limited']).map(({ latitude }) => latitude)).toEqual([1, 2, 3, 4]);
  });

  it('prefers located stops only between patterns that fit equally well', () => {
    const stops = [{ name: 'Elm', ...at(1.5) }, { name: 'Pine' }];
    const target = () => side('t', { Main: { points: ['A', 'B', 'C'] } });
    const shorter = side('s', { Short: { points: ['A', 'B'] }, Main: { points: ['A', 'B', 'C'] } }, stops, { Short: [[0, 0]], Main: [[0, 0], [0, 1]] });
    expect(copy(target(), shorter).stopsOf('t/Main')).toEqual(['0:Elm:interpolate', '0:Pine:interpolate']);
    const equal = side('s', { Old: { points: ['A', 'B', 'C'] }, Used: { points: ['A', 'B', 'C'] } }, stops, { Old: [[0, 0], [0, 1]], Used: [[0, 0]] });
    expect(copy(target(), equal).stopsOf('t/Main')).toEqual(['0:Elm:interpolate']);
  });

  it('never changes a value that is there, and does not take from another place', () => {
    const target = side('t', { Main: { points: ['A', 'B', 'C'] } }, [{ name: 'Elm' }, { name: 'Oak', stopCode: '20', ...at(7) }], { Main: [[0, 0], [0, 1]] },
      { timepointStopCodesByPatternId: { 't/Main': { 't/Main/0': 'own' } }, timepointLocationsByPatternId: { 't/Main': { 't/Main/1': at(8) } } });
    const source = side('s', { Main: { points: ['A', 'B', 'C'] } }, [{ name: 'elm', stopCode: '10', ...at(1.2) }, { name: 'Oak', stopCode: '21', ...at(1.4) }], { Main: [[0, 0], [0, 1]] },
      { timepointStopCodesByPatternId: { 's/Main': { 's/Main/0': 'other', 's/Main/1': 'b', 's/Main/2': 'c' } }, timepointLocationsByPatternId: { 's/Main': located('s/Main', [1, 2, 3]) } });
    const { plan, set } = copy(target, source);
    expect(set.stops).toEqual([{ id: 't-s0', name: 'Elm', stopCode: '10', ...at(1.2) }, { id: 't-s1', name: 'Oak', stopCode: '20', ...at(7) }]);
    expect(plan.points).toEqual([{ patternId: 't/Main', patternPointId: 't/Main/2', stopCode: 'c', location: at(3) }]);
    expect(plan.segments).toEqual([]);
  });

  it('makes one stop of one that several patterns share, and reuses one the Route has', () => {
    const target = side('t', { One: { points: ['A', 'B'] }, Two: { points: ['A', 'B'] }, Three: { points: ['B', 'C'] } }, [{ name: 'Has it', stopCode: '10' }], { Three: [[0, 0]] });
    const source = side('s', { Main: { points: ['A', 'B'] } }, [{ name: 'Elm', stopCode: '10', ...at(1) }, { name: 'Oak', ...at(2) }], { Main: [[0, 0], [0, 1]] });
    const { set } = copy(target, source);
    expect(set.stops.map(({ name }) => name)).toEqual(['Has it', 'Oak']);
    expect(set.placementsByPatternId['t/One'].map(({ stopId }) => stopId)).toEqual(set.placementsByPatternId['t/Two'].map(({ stopId }) => stopId));
  });

  it('gives a stop its ID and uses that stop on the patterns that had none, whichever pattern comes first', () => {
    for (const has of ['One', 'Two']) {
      const target = side('t', { One: { points: ['A', 'B'] }, Two: { points: ['A', 'B'] } }, [{ name: 'Elm' }], { [has]: [[0, 0]] });
      const source = side('s', { Main: { points: ['A', 'B'] } }, [{ name: 'Elm', stopCode: '10', ...at(1.5) }], { Main: [[0, 0]] });
      const { set, stopsOf } = copy(target, source);
      expect(set.stops).toEqual([{ id: 't-s0', name: 'Elm', stopCode: '10', ...at(1.5) }]);
      expect([stopsOf('t/One'), stopsOf('t/Two')]).toEqual([['0:Elm:interpolate'], ['0:Elm:interpolate']]);
    }
  });

  it('adds no stop without a place from a scenario that has no stops', () => {
    const plan = planStopScenarioCopy({ target: side('t', { Main: { points: ['A', 'C'] } }), source: side('s', { Main: { points: ['A', 'B', 'C'] } }) });
    expect(isEmptyStopCopy(plan)).toBe(true);
    expect(plan.unmatchedSegments).toEqual([]);
  });
});
