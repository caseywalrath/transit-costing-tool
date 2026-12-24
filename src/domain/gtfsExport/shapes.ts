// Decision 0090 item 17 and G-E3: one shape per exported pattern, a straight line through its located stops and timepoints in order. The
// shape's miles are the miles of the stop time rows (`rowMiles` in ./stopTimes.ts), so a shape and its stop times agree. Pure.
// Decision 0101: a segment that has a line of its own takes that line in place of the straight one, while its stops are beside it.

import { normalizePatternLine, segmentLinePoints } from '../patternLines';
import { stopTimeRows } from '../stopTimes';
import { hasCoordinates } from '../stops';
import type { Node, RoutePattern, RouteStopSet } from '../types';
import { compareCodeUnits, coordinateText, csvTable, milesText } from './csvText';
import { rowMiles } from './stopTimes';

/** One point of a shape: a located timepoint or Route stop, with its miles along the pattern. */
export interface ShapePoint {
  latitude: number;
  longitude: number;
  miles: number;
}

/** A shape as the feed holds it: its `shape_id` and its points in order (sequence 1 is the first). */
export interface ExportShape {
  shapeId: string;
  points: ShapePoint[];
}

/**
 * The points of a pattern's shape, in pattern order: for each segment its own line, or its timepoint and then its Route stops. The caller has refused unlocated
 * stops (Decision 0090 item 7), so a point without a location here is an invariant failure and throws.
 */
export function patternShapePoints(pattern: RoutePattern, nodes: readonly Node[], set: RouteStopSet | undefined): ShapePoint[] {
  const rows = stopTimeRows({ pattern, set, nodes });
  const miles = rowMiles(rows, pattern, set);
  const locations = set?.timepointLocationsByPatternId?.[pattern.id] ?? {};
  const stopById = new Map((set?.stops ?? []).map((stop) => [stop.id, stop] as const));
  const places = rows.map((row, index) => {
    const location = row.kind === 'timepoint' ? locations[row.patternPointId] : stopById.get(row.stopId ?? '');
    if (!hasCoordinates(location)) {
      throw new Error(`gtfsExport: ${row.kind === 'timepoint' ? `timepoint ${row.patternPointId}` : `stop ${row.stopId}`} of pattern ${pattern.id} has no location.`);
    }
    return { latitude: location.latitude, longitude: location.longitude, miles: miles[index] };
  });
  const lines = normalizePatternLine(pattern, set?.linesByPatternId?.[pattern.id]);
  if (Object.keys(lines).length === 0) return places;
  const timepoints = rows.flatMap((row, index) => (row.kind === 'timepoint' ? [index] : []));
  const points = timepoints.slice(0, -1).flatMap((from, position) => {
    const segment = places.slice(from, timepoints[position + 1] + 1);
    const line = lines[rows[from].patternPointId]?.line;
    return (line && segmentLinePoints(line, segment)) ?? segment;
  });
  // Where one segment ends the next begins.
  return points.filter((point, index) => index === 0 || point.latitude !== points[index - 1].latitude || point.longitude !== points[index - 1].longitude);
}

/** shapes.txt: shapes sorted by `shape_id`, then points by sequence (Decision 0090 item 12). Miles to three decimals, coordinates to six. */
export function shapesText(shapes: readonly ExportShape[]): string {
  const rows = [...shapes]
    .sort((left, right) => compareCodeUnits(left.shapeId, right.shapeId))
    .flatMap((shape) => shape.points.map((point, index) => ({
      shape_id: shape.shapeId,
      shape_pt_lat: coordinateText(point.latitude),
      shape_pt_lon: coordinateText(point.longitude),
      shape_pt_sequence: index + 1,
      shape_dist_traveled: milesText(point.miles),
    })));
  return csvTable(['shape_id', 'shape_pt_lat', 'shape_pt_lon', 'shape_pt_sequence', 'shape_dist_traveled'], rows);
}
