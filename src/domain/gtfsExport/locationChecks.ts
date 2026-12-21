// Decision 0097 item 2: the warning for a stop or timepoint whose location is implausibly far from its neighbours on a pattern. It catches
// a mistyped coordinate (one wrong digit of a latitude moves a stop by many miles) that no other check sees when the stop has no stop ID
// to conflict with. Pure.

import { greatCircleMiles } from '../geo';

/** One stop of a pattern, in pattern order: its own location (absent when it has none) and its miles along the pattern. */
export interface PatternStopLocation {
  name: string;
  latitude?: number;
  longitude?: number;
  /** Cumulative miles along the pattern; NaN or absent when unknown. */
  miles?: number;
}

/** A stop that looks misplaced, by its index in the input, with the figures the warning states. */
export interface FarStop {
  index: number;
  neighborName: string;
  straightMiles: number;
  /** Present when the pattern's miles were used. */
  patternMiles?: number;
  /** Present when the neighbours were compared with each other instead (a pattern without miles). */
  directMiles?: number;
}

/**
 * With pattern miles: a leg is suspect when its straight-line length exceeds `LEG_FACTOR` times the miles the pattern runs over it, plus
 * `LEG_SLACK_MILES`. A straight line is never longer than the street path, so any excess means a wrong location or a wrong distance. The
 * factor and the slack absorb what is legitimately rough: entered timepoint miles, interpolated stop miles, and a location placed at the
 * far side of a station or park-and-ride. A wrong degree digit (0.1° of latitude is about 7 miles) still clears it easily.
 */
export const LEG_FACTOR = 2;
export const LEG_SLACK_MILES = 1;
/**
 * Without pattern miles: an inner stop is suspect when the path through it exceeds `DETOUR_FACTOR` times the distance between its
 * neighbours, plus `DETOUR_SLACK_MILES`. The slack is larger than with miles because a short out-and-back to a terminal or a loop has
 * neighbours close together; a real out-and-back leg of more than 1.5 miles without a stop is rare. The first and last stops have only
 * one neighbour, so they are not checked without miles.
 */
export const DETOUR_FACTOR = 3;
export const DETOUR_SLACK_MILES = 3;

interface Located {
  index: number;
  name: string;
  point: { latitude: number; longitude: number };
  miles: number;
}

/**
 * The stops of one pattern that look misplaced. Stops without a location are skipped (they are refused elsewhere). With usable miles
 * (finite and rising from the first to the last located stop), each suspect leg is blamed on the stop it shares with another suspect leg;
 * at the ends of the pattern, on the end stop; a lone suspect leg in the middle is reported on its later stop, naming the earlier one.
 * Each stop is reported once.
 */
export function farFromNeighbors(stops: readonly PatternStopLocation[]): FarStop[] {
  const located: Located[] = stops.flatMap((stop, index) =>
    stop.latitude === undefined || stop.longitude === undefined || !Number.isFinite(stop.latitude) || !Number.isFinite(stop.longitude)
      ? []
      : [{ index, name: stop.name, point: { latitude: stop.latitude, longitude: stop.longitude }, miles: stop.miles ?? Number.NaN }]);
  if (located.length < 2) return [];
  const usableMiles = located.every((stop) => Number.isFinite(stop.miles)) && located.at(-1)!.miles > located[0].miles;
  return usableMiles ? byPatternMiles(located) : byNeighbours(located);
}

function byPatternMiles(located: readonly Located[]): FarStop[] {
  const legs = located.slice(1).map((stop, k) => {
    const from = located[k];
    const straightMiles = greatCircleMiles(from.point, stop.point);
    const patternMiles = Math.max(0, stop.miles - from.miles);
    return { straightMiles, patternMiles, suspect: straightMiles > LEG_FACTOR * patternMiles + LEG_SLACK_MILES };
  });
  const out: FarStop[] = [];
  const reported = new Set<number>();
  const report = (stop: number, leg: number, neighbor: number): void => {
    if (reported.has(stop)) return;
    reported.add(stop);
    out.push({ index: located[stop].index, neighborName: located[neighbor].name, straightMiles: legs[leg].straightMiles, patternMiles: legs[leg].patternMiles });
  };
  legs.forEach((leg, k) => {
    // Leg k joins located stops k and k + 1.
    if (!leg.suspect) return;
    const nextSuspect = legs[k + 1]?.suspect === true;
    if (k > 0 && legs[k - 1].suspect) report(k, k - 1, k - 1); // both legs of stop k are suspect
    else if (nextSuspect) return; // stop k + 1 is blamed with the next leg
    else if (k === 0 && legs.length > 1) report(0, 0, 1); // the first stop, whose only leg is suspect
    else report(k + 1, k, k); // the last stop, or a lone suspect leg: its later stop
  });
  return out.sort((a, b) => a.index - b.index);
}

function byNeighbours(located: readonly Located[]): FarStop[] {
  const out: FarStop[] = [];
  for (let k = 1; k < located.length - 1; k += 1) {
    const before = located[k - 1];
    const stop = located[k];
    const after = located[k + 1];
    const straightMiles = greatCircleMiles(before.point, stop.point) + greatCircleMiles(stop.point, after.point);
    const directMiles = greatCircleMiles(before.point, after.point);
    if (straightMiles > DETOUR_FACTOR * directMiles + DETOUR_SLACK_MILES) {
      out.push({ index: stop.index, neighborName: `${before.name} and ${after.name}`, straightMiles, directMiles });
    }
  }
  return out;
}
