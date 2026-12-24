import { describe, expect, it } from 'vitest';
import { metadata } from './ids';
import type { BlockingBlock, BlockingScenario, RoutePattern, Trip } from './types';
import { applyTripAssignment, countMatchingConnections,assertStructurallyValidBlock, calculateBlockingScenarioDeletionImpact, classifyBlockingInsertion, createBlockingScenario, duplicateBlockingScenario, matchesBlockingFitFilter, normalizeBlockActivities, requiredLayoverSeconds, suggestChronologicalInsertionIndex, summarizeBlock, summarizeBlockingScenario, validateBlockingAssignments, validateBlockingBlock } from './blocking';

const scenario: BlockingScenario = { id: 'bs1', scenarioId: 'scenario', tripProfileId: 'profile', name: 'Weekday blocks', ...metadata() };
const pattern: RoutePattern = { id: 'pattern', scenarioId: 'scenario', routeId: 'route', name: 'Full', points: [{ id: 'p1', nodeId: 'A', sequence: 0, cumulativeMiles: 0 }, { id: 'p2', nodeId: 'B', sequence: 1, cumulativeMiles: 10 }], ...metadata() };
function trip(id: string, start: number, end: number, routeId = 'route'): Trip { return { id, scenarioId: 'scenario', routeId, serviceDayId: 'weekday', patternId: 'pattern', tripProfileId: 'profile', stopTimes: [{ patternPointId: 'p1', sequence: 0, time: start }, { patternPointId: 'p2', sequence: 1, time: end }], provenance: { kind: 'manual', creationMethod: 'manual', manuallyChangedFields: [] }, ...metadata() }; }
function block(id: string, activities: BlockingBlock['activities']): BlockingBlock { return { id, scenarioId: 'scenario', blockingScenarioId: 'bs1', serviceDayId: 'weekday', label: id, activities, ...metadata() }; }

describe('blocking domain contracts', () => {
  it('creates, normalizes, duplicates, and calculates deletion impact', () => {
    const created = createBlockingScenario({ scenarioId: 'scenario', tripProfileId: 'profile', name: '  Empty  ' });
    expect(created.name).toBe('Empty');
    const source = block('b1', [{ id: 'r', type: 'revenueTrip', sequence: 2, tripId: 't1' }, { id: 'po', type: 'pullOut', sequence: 0, startTime: 0, endTime: 60, toNodeId: 'A', miles: 1 }]);
    const normalized = normalizeBlockActivities(source);
    expect(normalized.activities.map((item) => [item.id, item.sequence])).toEqual([['po', 0], ['r', 1]]);
    const copy = duplicateBlockingScenario({ scenario, blocks: [normalized] }, 'Copy');
    expect(copy.scenario.id).not.toBe(scenario.id); expect(copy.scenario.tripProfileId).toBe(scenario.tripProfileId); expect(copy.blocks[0].activities[1].id).not.toBe(normalized.activities[1].id); expect(copy.blocks[0].activities[1].type).toBe('revenueTrip');
    const impact = calculateBlockingScenarioDeletionImpact(scenario, [source]);
    expect(impact).toMatchObject({ blockCount: 1, activityCount: 2, blockIds: ['b1'] });
  });

  it('enforces activity cardinality, placement, ownership, and duplicate assignment rules', () => {
    const trips = [trip('t1', 600, 1200), trip('t2', 1300, 1900)];
    const malformed = block('b1', [{ id: 'r', type: 'revenueTrip', sequence: 0, tripId: 't1' }, { id: 'po', type: 'pullOut', sequence: 1, startTime: 0, endTime: 60, toNodeId: 'A' }]);
    expect(validateBlockingBlock(malformed, { blockingScenario: scenario, trips, patterns: [pattern] }).map((item) => item.ruleId)).toContain('block.pullOutMustBeFirst');
    const duplicate = block('b2', [{ id: 'r2', type: 'revenueTrip', sequence: 0, tripId: 't1' }]);
    expect(validateBlockingAssignments(scenario, [malformed, duplicate], trips).map((item) => item.ruleId)).toContain('block.duplicateTripAssignment');
    expect(() => assertStructurallyValidBlock(malformed, { blockingScenario: scenario, trips, patterns: [pattern] })).toThrow();
  });

  it('derives same-terminal connections, hours, and complete miles', () => {
    const onward: RoutePattern = { ...pattern, id: 'onward', points: [{ id: 'q1', nodeId: 'B', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'C', sequence: 1, cumulativeMiles: 10 }] };
    const t1 = trip('t1', 600, 1200); const t2 = { ...trip('t2', 1300, 1900), patternId: onward.id, stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1300 }, { patternPointId: 'q2', sequence: 1, time: 1900 }] };
    const value = block('b1', [
      { id: 'po', type: 'pullOut', sequence: 0, startTime: 500, endTime: 600, toNodeId: 'A', miles: 1 },
      { id: 'r1', type: 'revenueTrip', sequence: 1, tripId: 't1' },
      { id: 'r2', type: 'revenueTrip', sequence: 2, tripId: 't2' },
      { id: 'pi', type: 'pullIn', sequence: 3, startTime: 1900, endTime: 2000, fromNodeId: 'B', miles: 2 },
    ]);
    const summary = summarizeBlock(value, { blockingScenario: scenario, trips: [t1, t2], patterns: [pattern, onward] });
    expect(summary.runningHours).toBeCloseTo((600 + 600) / 3600); expect(summary.layoverHours).toBeCloseTo(100 / 3600); expect(summary.revenueHours).toBeCloseTo((600 + 600 + 100) / 3600); expect(summary.platformHours).toBeCloseTo(1500 / 3600); expect(summary.revenueMiles).toBe(20); expect(summary.platformMiles).toBe(23); expect(summary.status).toBe('complete');
  });

  it('derives relative pull-out and pull-in timing from the adjacent revenue Trips', () => {
    const first = trip('t1', 600, 1200);
    const value = block('relative', [
      { id: 'po', type: 'pullOut', sequence: 0, minutesBeforeFirstTrip: 10, toNodeId: 'A', miles: 1 },
      { id: 'r', type: 'revenueTrip', sequence: 1, tripId: first.id },
      { id: 'pi', type: 'pullIn', sequence: 2, minutesAfterLastTrip: 20, fromNodeId: 'B', miles: 1 },
    ]);
    const summary = summarizeBlock(value, { blockingScenario: scenario, trips: [first], patterns: [pattern] });
    expect(summary.activityTimings).toEqual(expect.arrayContaining([{ activityId: 'po', startTime: 0, endTime: 600 }, { activityId: 'pi', startTime: 1200, endTime: 2400 }]));
    expect(summary.platformHours).toBeCloseTo(2400 / 3600);
    const shifted = summarizeBlock(value, { blockingScenario: scenario, trips: [{ ...first, stopTimes: [{ ...first.stopTimes[0], time: 900 }, { ...first.stopTimes[1], time: 1500 }] }], patterns: [pattern] });
    expect(shifted.activityTimings).toEqual(expect.arrayContaining([{ activityId: 'po', startTime: 300, endTime: 900 }, { activityId: 'pi', startTime: 1500, endTime: 2700 }]));
  });

  it('allows a relative boundary without a Trip but reports its platform timing as incomplete', () => {
    const value = block('empty-boundary', [{ id: 'po', type: 'pullOut', sequence: 0, minutesBeforeFirstTrip: 10, toNodeId: 'A', miles: 1 }]);
    expect(validateBlockingBlock(value, { blockingScenario: scenario, trips: [], patterns: [pattern] })).toEqual([]);
    expect(summarizeBlock(value, { blockingScenario: scenario, trips: [], patterns: [pattern] }).findings.map((item) => item.ruleId)).toContain('block.platformBoundaryMissing');
  });

  it('reports missing deadhead and retains fitting legacy explicit deadhead timing', () => {
    const otherPattern: RoutePattern = { ...pattern, id: 'other', points: [{ id: 'q1', nodeId: 'C', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'D', sequence: 1, cumulativeMiles: 5 }] };
    const first = trip('t1', 600, 1200); const second = { ...trip('t2', 1300, 1900), patternId: 'other', stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1300 }, { patternPointId: 'q2', sequence: 1, time: 1900 }] };
    const missing = block('missing', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }, { id: 'r2', type: 'revenueTrip', sequence: 1, tripId: second.id }]);
    expect(summarizeBlock(missing, { blockingScenario: scenario, trips: [first, second], patterns: [pattern, otherPattern] }).findings.map((item) => item.ruleId)).toContain('block.deadheadMissing');
    const fitted = block('fitted', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }, { id: 'dh', type: 'deadhead', sequence: 1, startTime: 1200, endTime: 1260, fromNodeId: 'B', toNodeId: 'C', miles: 1 }, { id: 'r2', type: 'revenueTrip', sequence: 2, tripId: second.id }]);
    const summary = summarizeBlock(fitted, { blockingScenario: scenario, trips: [first, second], patterns: [pattern, otherPattern] });
    expect(summary.deadheadHours).toBeCloseTo(60 / 3600); expect(summary.connections[0].usableLayoverSeconds).toBe(40); expect(summary.runningHours).toBeCloseTo(1200 / 3600); expect(summary.revenueHours).toBeCloseTo(1240 / 3600);
  });

  it('derives a new deadhead immediately after its preceding Trip and leaves the remaining gap as layover', () => {
    const otherPattern: RoutePattern = { ...pattern, id: 'other', points: [{ id: 'q1', nodeId: 'C', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'D', sequence: 1, cumulativeMiles: 5 }] };
    const first = trip('t1', 600, 1200); const second = { ...trip('t2', 1300, 1900), patternId: 'other', stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1300 }, { patternPointId: 'q2', sequence: 1, time: 1900 }] };
    const value = block('relative-deadhead', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }, { id: 'dh', type: 'deadhead', sequence: 1, minutesAfterPreviousTrip: 1, fromNodeId: 'B', toNodeId: 'C', miles: 1 }, { id: 'r2', type: 'revenueTrip', sequence: 2, tripId: second.id }]);
    const summary = summarizeBlock(value, { blockingScenario: scenario, trips: [first, second], patterns: [pattern, otherPattern] });
    expect(summary.activityTimings).toContainEqual({ activityId: 'dh', startTime: 1200, endTime: 1260 });
    expect(summary.deadheadHours).toBeCloseTo(60 / 3600); expect(summary.connections[0].usableLayoverSeconds).toBe(40);
  });

  it('classifies both sides of an insertion without mutation', () => {
    const first = trip('t1', 600, 1200); const candidate = trip('candidate', 1250, 1800); const last = trip('t2', 1900, 2500);
    const value = block('b1', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }, { id: 'r2', type: 'revenueTrip', sequence: 1, tripId: last.id }]);
    const result = classifyBlockingInsertion({ block: value, insertAt: 1, trip: candidate, trips: [first, candidate, last], patterns: [pattern] });
    expect(result.status).toBe('deadheadRequired'); expect(value.activities).toHaveLength(2);
  });

  it('uses the proposed chronological position and includes a retained preceding deadhead in compatibility', () => {
    const onward: RoutePattern = { ...pattern, id: 'onward', points: [{ id: 'q1', nodeId: 'B', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'A', sequence: 1, cumulativeMiles: 5 }] };
    const first = trip('first', 600, 900);
    const candidate = trip('candidate', 1000, 1100);
    const last = { ...trip('last', 1200, 1500), patternId: onward.id, stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1200 }, { patternPointId: 'q2', sequence: 1, time: 1500 }] };
    const value = block('time-order', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }, { id: 'dh', type: 'deadhead', sequence: 1, minutesAfterPreviousTrip: 1, fromNodeId: 'B', toNodeId: 'A' }, { id: 'r2', type: 'revenueTrip', sequence: 2, tripId: last.id }]);
    expect(suggestChronologicalInsertionIndex(value, candidate, [first, candidate, last])).toBe(1);
    expect(classifyBlockingInsertion({ block: value, trip: candidate, trips: [first, candidate, last], patterns: [pattern, onward] }).status).toBe('compatible');
  });

  it('applies fixed and percentage minimum layover rules to the preceding Trip', () => {
    const onward: RoutePattern = { ...pattern, id: 'onward', points: [{ id: 'q1', nodeId: 'B', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'C', sequence: 1, cumulativeMiles: 5 }] };
    const first = trip('first', 600, 1200);
    const candidate = { ...trip('candidate', 1260, 1800), patternId: onward.id, stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1260 }, { patternPointId: 'q2', sequence: 1, time: 1800 }] };
    const value = block('minimum-layover', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }]);
    const both = (rule: { mode: 'minutes' | 'percent'; value: number }) => ({ outbound: rule, inbound: rule });
    expect(classifyBlockingInsertion({ block: value, insertAt: 1, trip: candidate, trips: [first, candidate], patterns: [pattern, onward], minimumLayover: both({ mode: 'minutes', value: 2 }) }).status).toBe('insufficientLayover');
    expect(classifyBlockingInsertion({ block: value, insertAt: 1, trip: candidate, trips: [first, candidate], patterns: [pattern, onward], minimumLayover: both({ mode: 'percent', value: 10 }) }).status).toBe('compatible');
  });

  it('reports the layover gap and each issue separately, including a short layover on a Trip that needs a deadhead', () => {
    const first = trip('first', 600, 1200);
    const value = block('gaps', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }]);
    const two = { outbound: { mode: 'minutes', value: 2 }, inbound: { mode: 'minutes', value: 2 } } as const;
    // Same pattern again: it starts at A but the first Trip ends at B, so a deadhead is needed, and 60 seconds is short.
    const again = trip('again', 1260, 1800);
    const both = classifyBlockingInsertion({ block: value, insertAt: 1, trip: again, trips: [first, again], patterns: [pattern], minimumLayover: two });
    expect(both.status).toBe('deadheadRequired');
    expect(both.issues).toEqual({ conflict: false, incomplete: false, needsDeadhead: true, shortLayover: true });
    expect(both).toMatchObject({ layoverSeconds: 60, layoverToNext: false });
    expect(both.findings.map((item) => item.ruleId)).toEqual(['block.deadheadRequired']);
    const overlap = classifyBlockingInsertion({ block: value, insertAt: 1, trip: trip('overlap', 1100, 1500), trips: [first], patterns: [pattern] });
    expect(overlap).toMatchObject({ status: 'conflict', layoverSeconds: -100, issues: { conflict: true } });
    const opener = classifyBlockingInsertion({ block: value, trip: trip('early', 0, 300), trips: [first], patterns: [pattern] });
    expect(opener).toMatchObject({ layoverSeconds: 300, layoverToNext: true });
  });

  it('applies the Show filter options in order of strictness', () => {
    const fit = (issues: Partial<{ conflict: boolean; incomplete: boolean; needsDeadhead: boolean; shortLayover: boolean }>) => ({ status: 'compatible' as const, findings: [], issues: { conflict: false, incomplete: false, needsDeadhead: false, shortLayover: false, ...issues } });
    const cases = { clean: fit({}), short: fit({ shortLayover: true }), deadhead: fit({ needsDeadhead: true }), conflict: fit({ conflict: true }), review: fit({ incomplete: true }) };
    const shown = (filter: Parameters<typeof matchesBlockingFitFilter>[0]) => Object.entries(cases).filter(([, value]) => matchesBlockingFitFilter(filter, value)).map(([key]) => key);
    expect(shown('all')).toEqual(['clean', 'short', 'deadhead', 'conflict', 'review']);
    expect(shown('possible')).toEqual(['clean', 'short', 'deadhead']);
    expect(shown('noDeadheadWithLayover')).toEqual(['clean', 'short']);
    expect(shown('noDeadhead')).toEqual(['clean']);
    expect(shown('compatible')).toEqual(['clean']);
    expect(matchesBlockingFitFilter('possible', undefined)).toBe(false);
  });

  describe('minimum layover by direction (Decision 0050)', () => {
    const onward: RoutePattern = { ...pattern, id: 'onward', points: [{ id: 'q1', nodeId: 'B', sequence: 0, cumulativeMiles: 0 }, { id: 'q2', nodeId: 'C', sequence: 1, cumulativeMiles: 5 }] };
    // The preceding Trip runs 600 to 1200 (10 minutes) and the candidate leaves 60 seconds later.
    const first = trip('first', 600, 1200);
    const candidate = { ...trip('candidate', 1260, 1800), patternId: onward.id, stopTimes: [{ patternPointId: 'q1', sequence: 0, time: 1260 }, { patternPointId: 'q2', sequence: 1, time: 1800 }] };
    const value = block('by-direction', [{ id: 'r1', type: 'revenueTrip', sequence: 0, tripId: first.id }]);
    const classify = (minimumLayover: Parameters<typeof classifyBlockingInsertion>[0]['minimumLayover'], precedingDirection?: 'outbound' | 'inbound') =>
      classifyBlockingInsertion({ block: value, insertAt: 1, trip: candidate, trips: [first, candidate], patterns: [pattern, onward], minimumLayover, patternDirections: precedingDirection ? new Map([[pattern.id, precedingDirection]]) : undefined });
    const twoMinutes = { mode: 'minutes', value: 2 } as const;

    it('applies an outbound-only rule after outbound Trips and not after inbound Trips', () => {
      expect(classify({ outbound: twoMinutes }, 'outbound').status).toBe('insufficientLayover');
      expect(classify({ outbound: twoMinutes }, 'inbound').status).toBe('compatible');
    });

    it('applies an inbound-only rule after inbound Trips and not after outbound Trips', () => {
      expect(classify({ inbound: twoMinutes }, 'inbound').status).toBe('insufficientLayover');
      expect(classify({ inbound: twoMinutes }, 'outbound').status).toBe('compatible');
    });

    it('applies the rule of the preceding Trip when the two directions differ, and names the direction in the finding', () => {
      const rules = { outbound: { mode: 'minutes', value: 1 }, inbound: twoMinutes } as const;
      expect(classify(rules, 'outbound').status).toBe('compatible');
      const short = classify(rules, 'inbound');
      expect(short.status).toBe('insufficientLayover');
      expect(short.findings[0]).toMatchObject({ ruleId: 'block.minimumLayoverShort', parameters: { availableSeconds: 60, requiredSeconds: 120, direction: 'inbound' } });
    });

    it('measures a percentage rule against the preceding Trip for its own direction', () => {
      const rules = { outbound: { mode: 'percent', value: 10 }, inbound: { mode: 'percent', value: 20 } } as const;
      expect(classify(rules, 'outbound').status).toBe('compatible');
      expect(classify(rules, 'inbound').status).toBe('insufficientLayover');
    });

    it('applies the larger requirement when the direction of the preceding Trip is unknown', () => {
      expect(classify({ outbound: { mode: 'minutes', value: 0 }, inbound: twoMinutes }).status).toBe('insufficientLayover');
      expect(classify({ outbound: twoMinutes }).status).toBe('insufficientLayover');
      expect(classify({ outbound: { mode: 'minutes', value: 1 }, inbound: { mode: 'percent', value: 10 } }).status).toBe('compatible');
      expect(classify({}).status).toBe('compatible');
    });
  });

  it('returns known valid subtotals and counts invalid or incomplete blocks', () => {
    const complete = block('complete', [{ id: 'po', type: 'pullOut', sequence: 0, startTime: 500, endTime: 600, toNodeId: 'A', miles: 1 }, { id: 'r', type: 'revenueTrip', sequence: 1, tripId: 't1' }, { id: 'pi', type: 'pullIn', sequence: 2, startTime: 1200, endTime: 1300, fromNodeId: 'B', miles: 1 }]);
    const empty = block('empty', []); const summary = summarizeBlockingScenario(scenario, [complete, empty], { trips: [trip('t1', 600, 1200)], patterns: [pattern] });
    expect(summary.validBlockCount).toBe(1); expect(summary.incompleteBlockCount).toBe(1); expect(summary.revenueHours).toBeCloseTo(600 / 3600); expect(summary.complete).toBe(false);
  });

  it('indexes the Trips once for all blocks, so that a whole agency can be summarized', () => {
    const trips = [trip('t1', 600, 1200), trip('t2', 1300, 1900), trip('t3', 2000, 2600)];
    let indexed = 0;
    trips.map = function map<T>(this: Trip[], ...args: Parameters<typeof Array.prototype.map>) { indexed += 1; return Array.prototype.map.apply(this, args) as T[]; };
    const blocks = trips.map((item) => block(`b-${item.id}`, [{ id: `r-${item.id}`, type: 'revenueTrip', sequence: 0, tripId: item.id }]));
    indexed = 0;
    expect(summarizeBlockingScenario(scenario, blocks, { trips, patterns: [pattern] }).blockSummaries).toHaveLength(3);
    expect(indexed).toBe(1);
  });

  it('reports peak pullout as the largest overlap of pull-out to pull-in spans, ending before starting at a shared time', () => {
    const span = (id: string, tripId: string, start: number, end: number) => block(id, [{ id: id + 'po', type: 'pullOut', sequence: 0, startTime: start, endTime: start + 60, toNodeId: 'A', miles: 1 }, { id: id + 'r', type: 'revenueTrip', sequence: 1, tripId }, { id: id + 'pi', type: 'pullIn', sequence: 2, startTime: end - 60, endTime: end, fromNodeId: 'A', miles: 1 }]);
    const trips = [trip('a', 600, 900), trip('b', 700, 900), trip('c', 1000, 1100)];
    const peak = (blocks: ReturnType<typeof block>[]) => summarizeBlockingScenario(scenario, blocks, { trips, patterns: [pattern] }).peakPullout;
    expect(peak([])).toBe(0);
    expect(peak([span('x', 'a', 500, 1000)])).toBe(1);
    expect(peak([span('x', 'a', 500, 1000), span('y', 'b', 600, 1100)])).toBe(2);
    expect(peak([span('x', 'a', 500, 1000), span('y', 'c', 1000, 1200)])).toBe(1);
    expect(peak([span('x', 'a', 500, 1000), block('open', [{ id: 'r', type: 'revenueTrip', sequence: 0, tripId: 'b' }])])).toBeUndefined();
  });

  it('moves a Trip atomically and rejects a duplicate or cross-route assignment', () => {
    const selected = trip('move', 600, 1200); const source = block('source', [{ id: 'r', type: 'revenueTrip', sequence: 0, tripId: selected.id }]); const destination = block('destination', []);
    const moved = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: selected.id, sourceBlockId: source.id, destinationBlockId: destination.id, destinationIndex: 0 }, scenario, [source, destination], [selected]);
    expect(moved.find((value) => value.id === source.id)?.activities).toEqual([]); expect(moved.find((value) => value.id === destination.id)?.activities[0]).toMatchObject({ type: 'revenueTrip', tripId: selected.id });
    const duplicate = block('duplicate', [{ id: 'r2', type: 'revenueTrip', sequence: 0, tripId: selected.id }]);
    expect(() => applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: selected.id, destinationBlockId: destination.id }, scenario, [source, duplicate, destination], [selected])).toThrow('already assigned');
  });

  it('inserts a Trip by revenue-Trip connection rather than by raw activity position', () => {
    const first = trip('first', 600, 900); const candidate = trip('candidate', 1000, 1100); const last = trip('last', 1200, 1500);
    const value = block('connection-insert', [{ id: 'po', type: 'pullOut', sequence: 0, minutesBeforeFirstTrip: 5, toNodeId: 'A' }, { id: 'r1', type: 'revenueTrip', sequence: 1, tripId: first.id }, { id: 'dh', type: 'deadhead', sequence: 2, minutesAfterPreviousTrip: 1, fromNodeId: 'B', toNodeId: 'A' }, { id: 'r2', type: 'revenueTrip', sequence: 3, tripId: last.id }, { id: 'pi', type: 'pullIn', sequence: 4, minutesAfterLastTrip: 5, fromNodeId: 'B' }]);
    const updated = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: candidate.id, destinationBlockId: value.id, destinationIndex: 1 }, scenario, [value], [first, candidate, last]);
    expect(updated[0].activities.map((activity) => activity.id)).toEqual(['po', 'r1', 'dh', expect.any(String), 'r2', 'pi']);
  });

  it('preserves append and explicit insertion order when assigning Trips', () => {
    const first = trip('first', 600, 1200); const second = trip('second', 1300, 1800); const destination = block('ordered', []);
    const afterFirst = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: first.id, destinationBlockId: destination.id }, scenario, [destination], [first, second]);
    const afterSecond = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: second.id, destinationBlockId: destination.id }, scenario, afterFirst, [first, second]);
    expect(afterSecond[0].activities.map((activity) => activity.type === 'revenueTrip' ? activity.tripId : '')).toEqual(['first', 'second']);
    const inserted = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: second.id, destinationBlockId: destination.id, destinationIndex: 0 }, scenario, afterFirst, [first, second]);
    expect(inserted[0].activities.map((activity) => activity.type === 'revenueTrip' ? activity.tripId : '')).toEqual(['second', 'first']);
  });

  it('automatically inserts new Trips by From Time without changing existing manual order', () => {
    const earliest = trip('earliest', 600, 900);
    const candidate = trip('candidate', 900, 1200);
    const latest = trip('latest', 1200, 1500);
    const chronological = block('chronological', [{ id: 'latest-activity', type: 'revenueTrip', sequence: 0, tripId: latest.id }]);
    const inserted = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: candidate.id, destinationBlockId: chronological.id }, scenario, [chronological], [candidate, latest]);
    expect(inserted[0].activities.map((activity) => activity.type === 'revenueTrip' ? activity.tripId : '')).toEqual(['candidate', 'latest']);
    const manuallyOrdered = block('manual-order', [{ id: 'latest-activity', type: 'revenueTrip', sequence: 0, tripId: latest.id }, { id: 'earliest-activity', type: 'revenueTrip', sequence: 1, tripId: earliest.id }]);
    const manualInserted = applyTripAssignment({ blockingScenarioId: scenario.id, serviceDayId: 'weekday', tripId: candidate.id, destinationBlockId: manuallyOrdered.id }, scenario, [manuallyOrdered], [earliest, candidate, latest]);
    expect(manualInserted[0].activities.map((activity) => activity.type === 'revenueTrip' ? activity.tripId : '')).toEqual(['candidate', 'latest', 'earliest']);
  });

  it('handles a 100-Block, 500-Trip service day deterministically', () => {
    const trips = Array.from({ length: 500 }, (_, index) => trip(`trip-${index}`, index * 100, index * 100 + 60));
    const blocks = Array.from({ length: 100 }, (_, index) => block(`block-${index}`, []));
    const summary = summarizeBlockingScenario(scenario, blocks, { trips, patterns: [pattern] });
    expect(summary.blockSummaries).toHaveLength(100); expect(summary.incompleteBlockCount).toBe(100);
  });
});

describe('requiredLayoverSeconds and duplicating an automatic Blocking Scenario', () => {
  it('computes the required layover for each rule shape', () => {
    expect(requiredLayoverSeconds(undefined, 1800)).toBe(0);
    expect(requiredLayoverSeconds(undefined, undefined)).toBe(0);
    expect(requiredLayoverSeconds({ mode: 'minutes', value: 7 }, undefined)).toBe(420);
    expect(requiredLayoverSeconds({ mode: 'percent', value: 10 }, 1801)).toBe(181);
    expect(requiredLayoverSeconds({ mode: 'percent', value: 10 }, 1800)).toBe(180);
    expect(requiredLayoverSeconds({ mode: 'percent', value: 10 }, undefined)).toBeUndefined();
    expect(requiredLayoverSeconds({ mode: 'percent', value: 10 }, -1)).toBeUndefined();
  });

  it('keeps the autoBlocking record on duplicate with builtAt set to the duplicate time', () => {
    const record = { rules: { serviceDayIds: ['d'], patterns: [], garages: [], terminals: [], deadheads: [] }, builtAt: '2026-01-01T00:00:00.000Z', tripCount: 4, blockCount: 2, sourceBlockingScenarioId: 'src' };
    const source = { ...createBlockingScenario({ scenarioId: 'scenario', tripProfileId: 'profile', name: 'Auto' }), autoBlocking: record };
    const copy = duplicateBlockingScenario({ scenario: source, blocks: [] }, 'Auto copy', '2026-05-05T00:00:00.000Z');
    expect(copy.scenario.autoBlocking).toEqual({ ...record, builtAt: '2026-05-05T00:00:00.000Z' });
    expect(source.autoBlocking.builtAt).toBe('2026-01-01T00:00:00.000Z');
    const plain = duplicateBlockingScenario({ scenario: createBlockingScenario({ scenarioId: 'scenario', tripProfileId: 'profile', name: 'Plain' }), blocks: [] }, 'Plain copy');
    expect('autoBlocking' in plain.scenario).toBe(false);
  });
});

describe('countMatchingConnections', () => {
  const ab: RoutePattern = { id: 'ab', scenarioId: 'scenario', routeId: 'route', name: 'A-B', points: [{ id: 'ab-a', nodeId: 'A', sequence: 0, cumulativeMiles: 0 }, { id: 'ab-b', nodeId: 'B', sequence: 1, cumulativeMiles: 1 }], ...metadata() };
  const ba: RoutePattern = { id: 'ba', scenarioId: 'scenario', routeId: 'route', name: 'B-A', points: [{ id: 'ba-b', nodeId: 'B', sequence: 0, cumulativeMiles: 0 }, { id: 'ba-a', nodeId: 'A', sequence: 1, cumulativeMiles: 1 }], ...metadata() };
  const tripOn = (id: string, pattern: RoutePattern): Trip => ({ id, scenarioId: 'scenario', routeId: 'route', serviceDayId: 'weekday', patternId: pattern.id, tripProfileId: 'profile', stopTimes: [], provenance: { kind: 'manual', manuallyChangedFields: [] }, ...metadata() });
  const trips = [tripOn('t1', ab), tripOn('t2', ba), tripOn('t3', ab), tripOn('t4', ba)];
  const block = (ids: string[]): BlockingBlock => ({ id: 'block', scenarioId: 'scenario', blockingScenarioId: 'blocking', serviceDayId: 'weekday', label: '1', activities: ids.map((tripId, index) => ({ id: `act-${index}`, type: 'revenueTrip' as const, sequence: index, tripId })), ...metadata() });

  it('counts the consecutive Trip pairs that run from the From Node to the To Node', () => {
    // t1 ends at B and t2 starts at B (B to B); t2 ends at A and t3 starts at A (A to A); t3 ends at B and t4 starts at B (B to B).
    expect(countMatchingConnections(block(['t1', 't2', 't3', 't4']), 'B', 'B', trips, [ab, ba])).toBe(2);
  });

  it('gives 0 for an empty Block', () => {
    expect(countMatchingConnections(block([]), 'B', 'B', trips, [ab, ba])).toBe(0);
  });
});
