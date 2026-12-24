import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pairRecords } from '../application/link/linkPairFixture';
import { ANALYSIS_CHANGE_KINDS, applyAnalysisChanges, type AnalysisChangeKind, type SentRoute, type SentStop } from './analysisChanges';
import type { ScenarioRecords } from './project';

const NOW = '2027-02-01T00:00:00.000Z';
/** What the Transit Analysis Tool sent in its own test: the same file is in both repositories. */
const sentRoutes = (): SentRoute[] => (JSON.parse(readFileSync('tests/fixtures/costing-link/changes.json', 'utf8')) as { proposed: { routes: SentRoute[] } }).proposed.routes;
function apply(records: ScenarioRecords, sent = sentRoutes(), kinds: readonly AnalysisChangeKind[] = ANALYSIS_CHANGE_KINDS) {
  let next = 1;
  return applyAnalysisChanges(records, sent, (_, kind) => kinds.includes(kind), () => `made-${next++}`, NOW);
}
const [SOUTH, NORTH] = ['proposed-10-southbound', 'proposed-10-northbound'];
const setOf = (records: ScenarioRecords, routeId = 'proposed-10') => records.routeStopSets!.find((set) => set.routeId === routeId)!;
const namesOn = (records: ScenarioRecords, patternId = SOUTH) => (setOf(records).placementsByPatternId[patternId] ?? []).map(({ stopId, afterPatternPointId }) => [setOf(records).stops.find((stop) => stop.id === stopId)?.name, afterPatternPointId]);

describe('changes from the Transit Analysis Tool', () => {
  it('names what they do, by kind, and what stays', () => {
    const { routes: [route] } = apply(pairRecords().proposed);
    expect(route).toMatchObject({ from: 'copy-10', routeId: 'proposed-10', number: '10' });
    expect(route.changes.map(({ kind, names }) => [kind, names.length > 0 && names[0]])).toEqual([
      ['line', 'Southbound'], ['moved', 'Center'], ['renamed', 'Center → Center Plaza'], ['added', 'Main & 5th'], ['gone', 'Main & 25th'], ['otherMiles', expect.stringMatching(/^North Station – Center/)],
    ]);
    // Northbound's own one, which was not renamed.
    expect(route.kept).toEqual([{ reason: 'timepoint', names: ['Center'] }]);
  });

  it('puts a new stop between the two that it is between, and takes a removed one off that pattern', () => {
    const { records, made } = apply(pairRecords().proposed);
    expect(namesOn(records)).toEqual([['Main & 40th', 'proposed-10-south-0'], ['Main & 5th', 'proposed-10-south-1']]);
    expect(setOf(records).stops.map((stop) => stop.name)).toEqual(['Main & 40th', 'Main & 5th']);
    const added = setOf(records).stops[1];
    expect(added).toMatchObject({ stopCode: '1005', latitude: 39.7, longitude: -105 });
    expect(made['copy-10']).toEqual({ 'point-0-3': `s:proposed-10:${added.id}` });
  });

  it('moves and renames a timepoint on every pattern of its direction, and leaves other Routes as they are', () => {
    const before = pairRecords().proposed;
    const full = before.patterns.find(({ id }) => id === SOUTH)!;
    before.patterns.push({ ...full, id: 'short', name: 'Short', points: full.points.slice(0, 2).map((point) => ({ ...point, id: `short-${point.id}` })) });
    const { records } = apply(before);
    expect(setOf(records).timepointLocationsByPatternId!.short['short-proposed-10-south-1']).toMatchObject({ latitude: 39.7148, longitude: -105.0004 });
    expect(setOf(records).timepointLocationsByPatternId![NORTH]['proposed-10-north-1']).toMatchObject({ latitude: 39.715, longitude: -105 });
    expect(setOf(records).timepointLocationsByPatternId![SOUTH]['proposed-10-south-1']).toMatchObject({ latitude: 39.7148, longitude: -105.0004 });
    expect(setOf(records).timepointStopNamesByPatternId![SOUTH]['proposed-10-south-1']).toBe('Center Plaza');
    expect(setOf(records, 'proposed-20')).toEqual(setOf(before, 'proposed-20'));
    expect(records.nodes).toEqual(before.nodes);
  });

  it('never changes Trips, runtimes, Blocks or the timepoints of a pattern', () => {
    const before = pairRecords().proposed;
    const { records } = apply(before);
    for (const key of ['trips', 'blocks', 'runtimeProfiles', 'runtimeAssignments', 'generationSets', 'tripProfiles', 'blockingScenarios', 'costingAssumptions'] as const) expect(records[key]).toBe(before[key]);
    const points = (own: ScenarioRecords) => own.patterns.map((pattern) => pattern.points.map(({ id, nodeId }) => [id, nodeId]));
    expect(points(records)).toEqual(points(before));
    expect(before).toEqual(pairRecords().proposed);
  });

  it('does only the kinds that were chosen, and nothing with none', () => {
    const before = pairRecords().proposed;
    expect(apply(before, sentRoutes(), []).records).toEqual(before);
    const { records } = apply(before, sentRoutes(), ['moved']);
    expect(namesOn(records)).toEqual(namesOn(before));
    expect(setOf(records).linesByPatternId).toBeUndefined();
    expect(records.patterns).toEqual(before.patterns);
    expect(setOf(records).timepointLocationsByPatternId![SOUTH]['proposed-10-south-1'].latitude).toBe(39.7148);
  });

  it('finds nothing left to change once it is done', () => {
    const once = apply(pairRecords().proposed);
    const again = apply(once.records);
    expect(again.routes[0].changes).toEqual([]);
    expect(again.records.routeStopSets).toEqual(once.records.routeStopSets);
    // The new stop is still known, so that the other application can be told.
    expect(again.made).toEqual(once.made);
  });

  it('fills in miles that are missing, and offers other miles apart', () => {
    const before = pairRecords().proposed;
    const pattern = before.patterns.find(({ id }) => id === SOUTH)!;
    pattern.points = pattern.points.map((point, index) => ({ ...point, cumulativeMiles: index === 0 ? 0 : 2.5 }));
    const { records, routes: [route] } = apply(before, sentRoutes(), ['missingMiles']);
    expect(route.changes.filter(({ kind }) => kind.endsWith('Miles')).map(({ kind }) => kind)).toEqual(['missingMiles', 'otherMiles']);
    expect(records.patterns.find(({ id }) => id === SOUTH)!.points.map(({ cumulativeMiles }) => Number(cumulativeMiles.toFixed(2)))).toEqual([0, 2.5, 4.9]);
  });

  it('says what it cannot place: a stop beyond the ends, a line elsewhere, a Route that is gone', () => {
    const [route] = sentRoutes();
    const beyond: SentStop = { id: 'far', records: [], name: 'Depot', code: '', at: [-105, 39.76], mi: 0, isNew: true, isMoved: false, isRenamed: false };
    route.patterns[0].stops = [beyond, ...route.patterns[0].stops];
    route.patterns[0].line = [[-104, 39.75], [-104, 39.68]];
    const { routes: [review], records } = apply(pairRecords().proposed, [route]);
    expect(review.kept).toEqual(expect.arrayContaining([{ reason: 'outside', names: ['Depot'] }, { reason: 'line', names: ['Southbound'] }]));
    expect(setOf(records).linesByPatternId).toBeUndefined();
    expect(apply(pairRecords().existing, [route]).routes[0]).toMatchObject({ changes: [], kept: [{ reason: 'missing', names: [] }] });
  });

  it('gives a stop without a stop ID there none here', () => {
    const [route] = sentRoutes();
    route.patterns[0].stops[3].code = 'proposed-10-stop-0';
    expect(setOf(apply(pairRecords().proposed, [route]).records).stops[1].stopCode).toBeUndefined();
  });

  it('keeps the northbound pattern apart: its timepoint stays though it was removed there', () => {
    const { records } = apply(pairRecords().proposed);
    expect(records.patterns.find(({ id }) => id === NORTH)!.points).toHaveLength(3);
  });
});
