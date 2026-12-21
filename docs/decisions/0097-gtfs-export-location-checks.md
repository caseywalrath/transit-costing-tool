# Decision 0097: GTFS export location checks

- Status: Accepted and implemented (2026-12-21)
- Date: 2026-12-21
- Amends: Decision 0090 items 5, 19 and 20 (the `gtfsExport.stopIdConflict` refusal's content and wording; a new warning)
- Related: Decision 0085 (stop and timepoint locations), Decision 0092 item 8 (the other stop warning)

## Context

A planner's export of the "2026 FD Nov 2026 US36 Littleton" Scenario was refused with "Same stop ID at two places". The cause was a mistyped latitude: the Wagon Road timepoint on one pattern was entered at 39.733214 instead of 39.912268, about 12 miles away, under the same stop ID as the correct location on the opposite pattern. The refusal named the stop ID and a distance in metres, so it read as a stop ID problem rather than a location problem, and it did not say which record held which location.

When the same timepoint had no stop ID, the export was written. The generated stop sat in downtown Denver and nothing warned about it; the mistake showed up only when another tool drew the feed.

## Decision

1. **Conflict refusal names both locations.** `gtfsExport.stopIdConflict` carries the refused record's location and its stop ID's first record (stop name, pattern name when it is a timepoint, location). The Problems table says "Same stop ID entered at two locations more than 30 m apart". The stop cell reads, for example: "Wagon Road Park and Ride SB (stop ID 26103) at 39.733214, -104.994497 is 12.4 mi from Wagon Road Park and Ride NB on pattern *BRT: Englewood to Wagon Road at 39.912268, -104.994497. Correct the wrong location, or give one of them another stop ID." The problem list CSV and the report state the same. The code name is unchanged.
2. **New warning `gtfsExport.stopFarFromNeighbors`.** For each exported pattern, each stop and timepoint's own location (the timepoint's location on that pattern, or the Route stop's) is compared with its neighbours, in pattern order (`src/domain/gtfsExport/locationChecks.ts`):
   - With pattern miles (the located stops' miles are finite and rise along the pattern), a leg is suspect when its straight-line length is more than 2 × the pattern's miles over the leg + 1 mile. A straight line cannot be longer than the street path; the factor and the slack absorb rough entered miles, interpolated stop miles and a location at the far side of a station. A stop is blamed when both its legs are suspect; an end stop when its only leg is; a lone suspect leg in the middle is reported on its later stop.
   - Without pattern miles, an inner stop is flagged when the path through it is more than 3 × the distance between its neighbours + 3 miles. End stops are not checked.
   - It is a warning, not a refusal: a long express leg with wrong miles must not block an export. It is listed under the checks and in the report, with the location, the neighbour, the straight-line distance and the pattern's distance.
3. **Distances in the project unit.** These texts give distances in miles (the only project unit), in feet below a tenth of a mile, and locations to six decimals, as `stops.txt` writes them. The report's older "N m apart" wording stays for an issue without the new fields.
4. No stored-data change and no backup schema change.

## Consequences

- With the Wagon Road latitude mistyped and a stop ID entered, the export is refused with both locations named, and the far-from-neighbours warning points at the wrong one. Without a stop ID, the export is written and the warning lists it.
- Checked against the Federal Boulevard BRT backup: no warning on any other pattern of its Scenarios.
