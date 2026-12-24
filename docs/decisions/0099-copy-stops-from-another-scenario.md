# Decision 0099: Copy stops from another scenario

- Status: Accepted and implemented (2026-12-24)
- Date: 2026-12-24
- Extends: Decision 0087 (the Stops section)
- Related: Decision 0058 item 9 (plans from another scenario), Decision 0080 (matching within a route), Decision 0081 (restore points), Decision 0090 (GTFS export refuses stops without a location)
- Plan: `v3/docs/plans/11-costing-link.md`, part 11a, in `caseywalrath/transit-analysis-tool`

## Context

A GTFS export, and the link with the Transit Analysis Tool that builds on it, needs a location for every stop and timepoint. In a project with several scenarios, one scenario often has them all and the others have none, because each was started at another time. The Stops drawer copies only between patterns of one route. Entering the same stops again, or importing a location file for each scenario, was the only other way.

## Decision

1. **One command in the Stops section of the Route tab.** "Copy stops from another scenario…" in its Actions menu, and a button where the route has no stops. It fills the open route.
2. **The planner chooses a scenario, not a route or pattern.** Every pattern of that scenario is a possible source. The scenario that fills the most is chosen to begin with.
3. **What is copied.** Stops with their timing rule, stop IDs, stop names, locations and speed limits. Never miles, runtimes, trips, rounding or interpolation.
4. **Only what is empty is filled.** A segment that has stops keeps them; its stops may get a location or stop ID that they are missing. A value that is there is never changed.
5. **Matching.** Scenarios share no record IDs, so matching is by name.

   | Rule | Detail |
   |---|---|
   | Direction | The same schedule group (Outbound or Inbound). Where a direction has no group, the same direction name |
   | Timepoints | The longest run of node names that both patterns have in the same order, ignoring letter case and extra spaces. Of two runs of one length, the more compact one, so a node that occurs twice takes the place nearer to its neighbors |
   | Segment | Two consecutive timepoints here, and the same two there. Timepoints between them there become stops here |
   | Timing | "Previous" and "next" stay only beside a timepoint that both patterns have. Others become "interpolate" |

6. **When several patterns fit, the one with the most timepoints in common decides.** Of two that have equally many, the one whose stops between the two timepoints all have locations. A pattern whose stops were entered is believed where it has none: a limited-stop pattern does not get the local stops.
7. **One place gives all values of a timepoint.** A source whose stop ID or location differs from what the timepoint already has is another place and is not used.
8. **One stop record for one stop.** A stop with a stop ID the route already has is that stop. Without a stop ID, name and location must be the same.
9. **Review, then one write.** The dialog lists the patterns that change and the segments that were not found. The plan is built again inside the write and refused when it differs from the review (Decision 0036). It stores a restore point, `copyStopsFromScenario`.
10. No stored-data change and no backup schema change.

## Consequences

- A baseline whose timepoints have other names finds few matches. The review lists them.
- The matching is quadratic in the timepoints of a pattern pair. A project with 46 patterns in five scenarios is read and planned in under 30 ms for each scenario.
- `src/domain/stopScenarioCopy.ts` is pure. `alignTimepoints` can serve other commands that match patterns across scenarios.
