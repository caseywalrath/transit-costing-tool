# Decision 0101: Pattern Lines

- Status: Accepted and implemented (2026-12-24; plan: `v3/docs/plans/11-costing-link.md` in the Transit Analysis Tool's repository, cards C1 and C2)
- Date: 2026-12-24
- Related: Decision 0085 (timepoint locations), Decision 0089 (GTFS import; item 29 measures miles along a feed's shape), Decision 0090 (GTFS export; straight-line shapes), Decision 0098 (handoff), Decision 0100 (linked pairs)

## Context

A pattern is an ordered list of timepoints with miles. The application has no map, so the GTFS import used a feed's `shapes.txt` only to measure miles and then dropped it. The export writes straight lines between stops. A route that comes from the Transit Analysis Tool, or from an agency's feed, therefore returns to a map as straight lines.

## Decision

1. **Storage.** `RouteStopSet.linesByPatternId?: Record<patternId, PatternLine>`. A `PatternLine` holds, for each timepoint except the last, the line to the next timepoint: `{ toPatternPointId, line: [longitude, latitude][] }`. The field is optional. A segment without a line has no entry.
2. **Why by segment.** An edit of one timepoint then affects only the segments beside it, and the lines of the others stay.
3. **Detail.** A stored line differs from the given line by at most 10 feet and is rounded to 6 decimal places. This keeps a route's record small: an agency's line has a point every few feet.
4. **Where lines come from.** The GTFS import (and so the handoff and **Add routes from GTFS feed**) stores a line for each pattern whose trips have a shape that passes within 0.25 miles of every timepoint, in order. The changes sent by the Transit Analysis Tool (Decision 0102) are the other source. A line is never drawn or typed here, and no screen shows it.
5. **Lifetime.** The lifetime is that of timepoint locations (Decision 0085). Copies of a pattern, Route or Scenario carry the line. A saved pattern edit keeps the line of a segment only while the segment still joins the same two points on the same two Nodes. A stop set that has only a line is kept.
6. **Export.** With map lines switched on, the GTFS export writes the stored line of each segment that has one, and straight lines through the stops of the others. `shape_dist_traveled` runs between the miles of the stops that the line passes. When a stop of the segment is more than 0.25 miles from its line, the segment is written as straight lines: the line no longer describes it.
7. **Link.** The `line` fingerprint of a published Route (Decision 0100) includes its stored lines.
8. **Backup.** JSON backup schema 20 carries the field. Import refuses a line for a pattern or segment that does not exist, a line with fewer than two points, and coordinates that are not valid. Versions 1 to 19 import without lines. The Dexie database version does not change: no store or index changes, and existing records need no upgrade.
9. **Restore points.** The restore point kind `applyAnalysisChanges` is added with this schema version, for Decision 0102.

## Consequences

- Feeds that were imported before this decision have no lines. Importing them again gives them.
- Miles between timepoints stay the planner's. A stored line does not change them.

## Alternatives considered

- **One line per pattern.** Simpler to store, but an edit of one timepoint would drop the whole line or leave it wrong.
- **A field on the pattern record.** The pattern editor writes whole pattern records from the screen, and an older draft would write an older line back. The stop set is a separate record for this reason (Decision 0079).
