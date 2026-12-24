// Miles between the points of a pattern. Miles come from the trips' shape when the shape describes the pattern,
// otherwise from great-circle distances between stops. The feed's shape_dist_traveled is never read.

import { greatCircleMiles } from '../geo';
import { type Coordinates, placeOnLine } from '../patternLines';
import { compareTripsByOrigin } from './directionsFromFeed';
import type { Row } from './feedTables';
import type { FeedShapePoint } from './routeFromFeed';
import type { FeedTrip } from './tripsOnDate';

export type { Coordinates };

const MILES_PER_HUNDREDTH = 100;

/**
 * The coordinates of a stop row, or undefined when latitude or longitude is missing, not a number, or out of range.
 * A stop that is not usable as a location is treated as having none rather than being guessed at.
 */
export function stopCoordinates(row: Row | undefined): Coordinates | undefined {
  const latitude = finiteNumber(row?.stop_lat);
  const longitude = finiteNumber(row?.stop_lon);
  if (latitude === undefined || longitude === undefined) return undefined;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return undefined;
  return { latitude, longitude };
}

function finiteNumber(text: string | undefined): number | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const value = Number(text.trim());
  return Number.isFinite(value) ? value : undefined;
}

/**
 * Decision 0089 item 29. The most common non-blank shape_id of the trips (pass the trips of the most common variant). A tie goes
 * to the earliest trip. Blank shape IDs are ignored.
 */
export function commonShapeId(trips: readonly FeedTrip[]): string | undefined {
  const tally = new Map<string, number>();
  for (const trip of [...trips].sort(compareTripsByOrigin)) {
    const shapeId = trip.shapeId?.trim();
    if (!shapeId) continue;
    tally.set(shapeId, (tally.get(shapeId) ?? 0) + 1);
  }
  // Insertion order is earliest trip first, so a tie keeps the shape of the earlier trip.
  let best: { id: string; count: number } | undefined;
  for (const [id, count] of tally) {
    if (best === undefined || count > best.count) best = { id, count };
  }
  return best?.id;
}

/** What a pattern needs to be measured. */
export interface PatternMeasureInput {
  /** Each stop of the pattern's most common variant, in stop order; undefined where the stop has no usable location. */
  stops: ReadonlyArray<Coordinates | undefined>;
  /** The index in `stops` of each pattern point, in point order. */
  pointAt: readonly number[];
  /** The shape the trips use, when the feed has it. */
  shape?: readonly FeedShapePoint[];
}

export interface PatternMeasure {
  /** Miles from the first point, one per pattern point, rounded to 0.01 mile. */
  cumulativeMiles: number[];
  /** 'shape': measured along the shape. 'straightLine': great-circle distances between stops. 'unmeasured': fewer than two located points. */
  method: 'shape' | 'straightLine' | 'unmeasured';
}

/**
 * Decision 0089 item 29. Timepoints are projected onto the shape in order, so a later point is never placed before an earlier one.
 * Stops without a location are left out of distance chains. A point without a location takes the value of the point before it,
 * so the cumulative miles never fall.
 */
export function measurePattern({ stops, pointAt, shape }: PatternMeasureInput): PatternMeasure {
  const located = pointAt.flatMap((position, point) => {
    const at = stops[position];
    return at ? [{ point, position, at }] : [];
  });
  if (located.length < 2) return { cumulativeMiles: pointAt.map(() => 0), method: 'unmeasured' };

  const along = shape ? placeOnLine(orderedShape(shape), located.map((entry) => entry.at))?.along : undefined;
  const relative = along ? along.map((value) => value - along[0]) : straightLineChain(stops, located);
  const method = along ? 'shape' : 'straightLine';

  const cumulativeMiles: number[] = [];
  let next = 0;
  pointAt.forEach((_, point) => {
    if (next < located.length && located[next].point === point) {
      cumulativeMiles.push(roundMiles(relative[next]));
      next += 1;
    } else {
      cumulativeMiles.push(point === 0 ? 0 : cumulativeMiles[point - 1]);
    }
  });
  return { cumulativeMiles, method };
}

function straightLineChain(
  stops: ReadonlyArray<Coordinates | undefined>,
  located: ReadonlyArray<{ position: number }>,
): number[] {
  const relative = [0];
  for (let index = 1; index < located.length; index += 1) {
    let miles = 0;
    let previous: Coordinates | undefined;
    for (let position = located[index - 1].position; position <= located[index].position; position += 1) {
      const at = stops[position];
      if (!at) continue;
      if (previous) miles += greatCircleMiles(previous, at);
      previous = at;
    }
    relative.push(relative[index - 1] + miles);
  }
  return relative;
}

/** A shape's points in the order of their sequence. */
export function orderedShape(shape: readonly FeedShapePoint[]): FeedShapePoint[] {
  return [...shape].sort((a, b) => a.sequence - b.sequence);
}

export function roundMiles(miles: number): number {
  return Math.round(miles * MILES_PER_HUNDREDTH) / MILES_PER_HUNDREDTH;
}
