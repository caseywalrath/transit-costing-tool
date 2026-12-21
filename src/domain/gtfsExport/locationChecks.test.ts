// Decision 0097 item 2: stops implausibly far from their pattern neighbors.
import { describe, expect, it } from 'vitest';
import { farFromNeighbors, type PatternStopLocation } from './locationChecks';

/** A stop on Federal Boulevard (longitude -105.025), `miles` north of 39.7 along a straight street. */
const onFederal = (name: string, miles: number): PatternStopLocation => ({ name, latitude: 39.7 + miles / 69.05, longitude: -105.025, miles });

describe('farFromNeighbors with pattern miles', () => {
  it('finds nothing on a pattern whose locations agree with its miles', () => {
    expect(farFromNeighbors([0, 0.5, 1, 1.6, 2.2].map((miles, i) => onFederal(`S${i}`, miles)))).toEqual([]);
  });

  it('flags the first stop of the Wagon Road case: a mistyped latitude 11 miles from a stop the pattern reaches in 2.6 miles', () => {
    const stops: PatternStopLocation[] = [
      { name: 'Wagon Road', latitude: 39.733214, longitude: -104.994497, miles: 0 },
      { name: '112th Ave & Federal Blvd SB', latitude: 39.898923, longitude: -105.025169, miles: 2.625 },
      { name: 'Federal Blvd & W 104th Ave SB', latitude: 39.884373, longitude: -105.025314, miles: 3.59 },
      { name: '100th Ave SB', latitude: 39.877882, longitude: -105.025327, miles: 4.052 },
    ];
    const far = farFromNeighbors(stops);
    expect(far).toHaveLength(1);
    expect(far[0]).toMatchObject({ index: 0, neighborName: '112th Ave & Federal Blvd SB', patternMiles: 2.625 });
    expect(far[0].straightMiles).toBeGreaterThan(11);
    expect(far[0].straightMiles).toBeLessThan(12);
  });

  it('flags the last stop when only its leg is suspect', () => {
    const stops = [onFederal('A', 0), onFederal('B', 1), { ...onFederal('C', 2), latitude: 39.7 + 12 / 69.05 }];
    expect(farFromNeighbors(stops)).toMatchObject([{ index: 2, neighborName: 'B' }]);
  });

  it('flags an inner stop once when both of its legs are suspect', () => {
    const stops = [onFederal('A', 0), onFederal('B', 1), { ...onFederal('C', 2), longitude: -105.3 }, onFederal('D', 3), onFederal('E', 4)];
    expect(farFromNeighbors(stops)).toMatchObject([{ index: 2, neighborName: 'B' }]);
  });

  it('allows a straight line up to twice the pattern miles plus one mile', () => {
    // 2.4 straight-line miles over a 0.8-mile leg: 2.4 < 2 × 0.8 + 1 = 2.6.
    const stops = [onFederal('A', 0), { name: 'B', latitude: 39.7 + 2.4 / 69.05, longitude: -105.025, miles: 0.8 }, onFederal('C', 3.2)];
    expect(farFromNeighbors(stops)).toEqual([]);
  });

  it('skips stops without a location and still compares the located ones around them', () => {
    const stops = [onFederal('A', 0), { name: 'Unlocated', miles: 0.5 }, onFederal('B', 1), { ...onFederal('C', 1.5), latitude: 40.5 }];
    expect(farFromNeighbors(stops)).toMatchObject([{ index: 3, neighborName: 'B' }]);
  });
});

describe('farFromNeighbors without pattern miles', () => {
  const noMiles = (stop: PatternStopLocation): PatternStopLocation => ({ ...stop, miles: Number.NaN });

  it('flags an inner stop whose detour is far longer than the distance between its neighbors', () => {
    const stops = [onFederal('A', 0), { ...onFederal('B', 1), longitude: -105.3 }, onFederal('C', 2)].map(noMiles);
    const far = farFromNeighbors(stops);
    expect(far).toMatchObject([{ index: 1, neighborName: 'A and C' }]);
    expect(far[0].patternMiles).toBeUndefined();
    expect(far[0].directMiles).toBeCloseTo(2, 1);
  });

  it('does not check the end stops, which have one neighbor', () => {
    const stops = [{ ...onFederal('A', 0), latitude: 38 }, onFederal('B', 1), onFederal('C', 2)].map(noMiles);
    expect(farFromNeighbors(stops)).toEqual([]);
  });

  it('uses the neighbor test when the miles do not rise along the pattern', () => {
    const stops = [onFederal('A', 0), onFederal('B', 1), onFederal('C', 2)].map((stop) => ({ ...stop, miles: 0 }));
    expect(farFromNeighbors(stops)).toEqual([]);
  });
});
