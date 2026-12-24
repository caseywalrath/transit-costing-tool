// Decision 0101. The line a pattern follows on the map, kept for each segment between two timepoints, and placing points along a line. Pure.

import { greatCircleMiles } from './geo';
import type { EntityId, LineCoordinate, PatternLine, PatternPoint, RoutePattern } from './types';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** Decision 0089 item 29. A point farther than this from a line means that the line does not describe the pattern. */
export const MAX_LINE_OFFSET_MILES = 0.25;
/** A kept line differs from the one given by no more than this. An agency's lines have a point every few feet. */
const LINE_DETAIL_FEET = 10;
const FEET_PER_MILE = 5280;
/** About the width of a hand. The GTFS export writes as many decimals. */
const DECIMALS = 1e6;

const sorted = (pattern: RoutePattern): PatternPoint[] => [...pattern.points].sort((left, right) => left.sequence - right.sequence);
const placeOf = ([longitude, latitude]: LineCoordinate): Coordinates => ({ latitude, longitude });

export interface PlacedOnLine {
  /** Miles along the line of each point, in order. */
  along: number[];
  /** Miles along the line of each of its own points. */
  vertices: number[];
}

/**
 * Places points on a line in order: each takes the nearest place at or after the place of the one before it. Undefined when the line has
 * fewer than two points, or when a point is more than 0.25 miles from it.
 */
export function placeOnLine(line: readonly Coordinates[], points: readonly Coordinates[]): PlacedOnLine | undefined {
  if (line.length < 2) return undefined;
  const longitudeScale = Math.cos(toRadians(line.reduce((sum, point) => sum + point.latitude, 0) / line.length));
  const vertices: number[] = [0];
  const lengths: number[] = [];
  for (let index = 0; index < line.length - 1; index += 1) {
    const length = greatCircleMiles(line[index], line[index + 1]);
    lengths.push(length);
    vertices.push(vertices[index] + length);
  }

  const along: number[] = [];
  let segment = 0;
  let previousAlong = 0;
  for (const point of points) {
    let best: { distance: number; along: number; segment: number } | undefined;
    for (let index = segment; index < lengths.length; index += 1) {
      const start = line[index];
      const end = line[index + 1];
      const length = lengths[index];
      let fraction: number;
      if (length === 0) {
        if (vertices[index] < previousAlong) continue;
        fraction = 0;
      } else {
        // On the segment the previous point was on, a point may not be placed behind that point.
        const earliest = index === segment ? clamp((previousAlong - vertices[index]) / length, 0, 1) : 0;
        fraction = Math.max(earliest, closestFraction(start, end, point, longitudeScale));
      }
      const distance = greatCircleMiles(point, between(start, end, fraction));
      const candidateAlong = vertices[index] + fraction * length;
      const better = best === undefined
        || distance < best.distance - 1e-12
        || (Math.abs(distance - best.distance) <= 1e-12 && candidateAlong < best.along);
      if (better) best = { distance, along: candidateAlong, segment: index };
    }
    if (best === undefined || best.distance > MAX_LINE_OFFSET_MILES) return undefined;
    along.push(best.along);
    previousAlong = best.along;
    segment = best.segment;
  }
  return { along, vertices };
}

const between = (start: Coordinates, end: Coordinates, fraction: number): Coordinates => ({
  latitude: start.latitude + fraction * (end.latitude - start.latitude),
  longitude: start.longitude + fraction * (end.longitude - start.longitude),
});

// The nearest fraction along one segment, measured in a flat frame. Over a few hundred metres the flat frame is accurate enough
// to choose the place; the distance that is reported is still great-circle.
function closestFraction(start: Coordinates, end: Coordinates, point: Coordinates, longitudeScale: number): number {
  const startX = start.longitude * longitudeScale;
  const dx = end.longitude * longitudeScale - startX;
  const dy = end.latitude - start.latitude;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;
  const px = point.longitude * longitudeScale - startX;
  const py = point.latitude - start.latitude;
  return clamp((px * dx + py * dy) / lengthSquared, 0, 1);
}
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** The place at some miles along a line. */
function placeAt(line: readonly Coordinates[], vertices: readonly number[], miles: number): Coordinates {
  const index = vertices.findIndex((vertex, position) => position > 0 && vertex >= miles);
  if (index < 0) return line[line.length - 1];
  const length = vertices[index] - vertices[index - 1];
  return length > 0 ? between(line[index - 1], line[index], clamp((miles - vertices[index - 1]) / length, 0, 1)) : line[index];
}

/** The part of a line between two places along it, with only the points that it needs. */
function partOfLine(line: readonly Coordinates[], vertices: readonly number[], from: number, to: number): LineCoordinate[] {
  const inside = line.filter((_, index) => vertices[index] > from && vertices[index] < to);
  return simplified([placeAt(line, vertices, from), ...inside, placeAt(line, vertices, to)].map(({ latitude, longitude }): LineCoordinate => [
    Math.round(longitude * DECIMALS) / DECIMALS, Math.round(latitude * DECIMALS) / DECIMALS,
  ]));
}

/** Douglas and Peucker's rule: a point stays when the line without it would be off by more than the detail. */
function simplified(line: LineCoordinate[]): LineCoordinate[] {
  if (line.length < 3) return line;
  const kept = new Set([0, line.length - 1]);
  const scale = Math.cos(toRadians(line[0][1]));
  const open: Array<[number, number]> = [[0, line.length - 1]];
  while (open.length > 0) {
    const [first, last] = open.pop()!;
    const [start, end] = [placeOf(line[first]), placeOf(line[last])];
    let farthest = { index: -1, distance: LINE_DETAIL_FEET / FEET_PER_MILE };
    for (let index = first + 1; index < last; index += 1) {
      const point = placeOf(line[index]);
      const distance = greatCircleMiles(point, between(start, end, closestFraction(start, end, point, scale)));
      if (distance > farthest.distance) farthest = { index, distance };
    }
    if (farthest.index < 0) continue;
    kept.add(farthest.index);
    open.push([first, farthest.index], [farthest.index, last]);
  }
  return line.filter((_, index) => kept.has(index));
}

/**
 * A pattern's line from one whole line, cut where its timepoints are. Undefined when a timepoint has no location, or when the line does not
 * pass within 0.25 miles of every timepoint in order.
 */
export function patternLineFrom(pattern: RoutePattern, line: readonly Coordinates[], locationOf: (pointId: EntityId) => { latitude?: number; longitude?: number } | undefined): PatternLine | undefined {
  const points = sorted(pattern);
  const places = points.map((point) => locationOf(point.id));
  if (places.some((place) => place?.latitude === undefined || place.longitude === undefined)) return undefined;
  const placed = placeOnLine(line, places as Coordinates[]);
  if (!placed) return undefined;
  const result: PatternLine = {};
  points.slice(0, -1).forEach((point, index) => {
    const [from, to] = [placed.along[index], placed.along[index + 1]];
    if (to > from) result[point.id] = { toPatternPointId: points[index + 1].id, line: partOfLine(line, placed.vertices, from, to) };
  });
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * The points of a segment's line with their miles along the pattern. `places` are its two timepoints and the stops between them, in order,
 * with the miles they have; a point of the line between two of them has miles between theirs. Undefined when the line does not pass one of
 * them within 0.25 miles: a stop was moved or added elsewhere after the line was kept.
 */
export function segmentLinePoints(line: readonly LineCoordinate[], places: ReadonlyArray<Coordinates & { miles: number }>): Array<Coordinates & { miles: number }> | undefined {
  const points = line.map(placeOf);
  const placed = placeOnLine(points, places);
  if (!placed) return undefined;
  const { along, vertices } = placed;
  return points.map((point, index) => {
    const at = vertices[index];
    const after = along.findIndex((value) => value >= at);
    if (after === 0) return { ...point, miles: places[0].miles };
    if (after < 0) return { ...point, miles: places[places.length - 1].miles };
    const share = (at - along[after - 1]) / (along[after] - along[after - 1]);
    return { ...point, miles: places[after - 1].miles + share * (places[after].miles - places[after - 1].miles) };
  });
}

/** A pattern's line as it is stored: only the segments that the pattern still has, in point order. */
export function normalizePatternLine(pattern: RoutePattern, line: Readonly<PatternLine> | undefined): PatternLine {
  const result: PatternLine = {};
  if (!line) return result;
  const points = sorted(pattern);
  points.slice(0, -1).forEach((point, index) => {
    const own = line[point.id];
    if (own && own.toPatternPointId === points[index + 1].id && own.line.length > 1) result[point.id] = own;
  });
  return result;
}

/** After an edit of the pattern: a segment keeps its line only while it is between the same two points, on the same two Nodes. */
export function reconcilePatternLine(saved: RoutePattern, next: RoutePattern, line: Readonly<PatternLine>): PatternLine {
  const nodeOf = new Map(saved.points.map((point) => [point.id, point.nodeId] as const));
  const stays = new Set(next.points.filter((point) => nodeOf.get(point.id) === point.nodeId).map((point) => point.id));
  return normalizePatternLine(next, Object.fromEntries(Object.entries(line).filter(([pointId, own]) => stays.has(pointId) && stays.has(own.toPatternPointId))));
}

/** A pattern's line for a copy of the pattern with other point ids. */
export function remapPatternLine(line: Readonly<PatternLine>, pointIds: ReadonlyMap<EntityId, EntityId>): PatternLine {
  return Object.fromEntries(Object.entries(line).flatMap(([pointId, own]) => {
    const [from, to] = [pointIds.get(pointId), pointIds.get(own.toPatternPointId)];
    return from === undefined || to === undefined ? [] : [[from, { toPatternPointId: to, line: own.line.map(([longitude, latitude]): LineCoordinate => [longitude, latitude]) }]];
  }));
}
