# Decision 0100: Pairs linked with the Transit Analysis Tool

- Status: Accepted and implemented (2026-12-24)
- Date: 2026-12-24
- Extends: Decision 0098 (routes from the Transit Analysis Tool)
- Related: Decision 0051 (estimated cost basis), Decision 0090 (GTFS export), Decision 0091 (Compare), Decision 0037 (single writer), Decision 0097 (location checks)
- Plan: `v3/docs/plans/11-costing-link.md`, part 11b, in `caseywalrath/transit-analysis-tool`

## Context

This application has a project's trips, blocks and cost. The Transit Analysis Tool has its map, census figures and ridership. Until now the two exchanged files: routes could be sent here once (Decision 0098), and an exported feed could be added there. A change on one side was not known on the other, and the other application worked out its own cost.

Both are published at one web address, so they share the browser's storage.

## Decision

1. **A link is a pair of trip profiles**: an existing one and a proposed one, as the two sides of the Compare tab, or a proposed one alone. Each pair is one project in the Transit Analysis Tool. Everything else stays in the application that owns it. This application owns trips, blocks and cost. The other owns lines and what is analyzed.
2. **One small shared database, `mat3:link`**, with version 1 and three stores: `links` (what a pair is and what the other application last took), `published` (what this application says about it), and `changes` (for part 11c). Each application reads and writes only this database, never the other's own. `src/application/link/linkRecord.ts` has the shapes; `v3/src/project/costingRecord.ts` in the other repository has the same ones. A change to either is a change to both, with a new `version`. `tests/fixtures/costing-link/pair.json` is the same file in both repositories: a test here writes it and a test there reads it. After each write a `BroadcastChannel` of the same name says which link changed.
3. **Opening.** "Open in analysis tool" on the Compare tab opens the two chosen sides. In the Trip profile menu it opens that trip profile alone. A pair that was opened before keeps its link. In the other direction, `#open=route|blocking|costing&project=…&scenario=…&profile=…&route=…` in this application's address opens that place, so a warning shown there leads to the screen where it is dealt with. Each application gives its tab a name at start (`transit-costing-tool` here), so that the other one finds the open tab. A second tab of this application could only be read (Decision 0037).
4. **Trips go over as a GTFS feed**, built by the export's own code (Decision 0090) with one option, `recordIds`:

   | Rule | Why |
   |---|---|
   | `route_id` is the route's record ID and `shape_id` the pattern's | A route that is renamed or renumbered stays the same route there |
   | A stop without a stop ID is named by its record | Its name stays the same when another stop is added before it |
   | One stop ID at two places more than 30 m apart gives two stops | The export refuses this, because a feed for other software must not have it. Here it would hide the route from the map |
   | A route that the export refuses is left out and says why | The others still open |
   | No holidays, and the calendar is the first service year | Holidays are in the annual figures |
   | `block_id` only when the side is fully blocked | Partly blocked trips would give too few vehicles there |

   The feed is compressed, since it stays in the browser.
5. **Cost comes from Costing**, by the Compare tab's own service, and never from its cache, which does not know what another tab has saved: the baseline's rate and annual counts on both sides (Decision 0091 items 6 and 7). Where the baseline has no rate, the proposed side's is used. Both bases are published, by route and for the whole side: from blocks and as an estimate. A side has a cost from blocks only when every trip on every counted day is in a valid block. A partly blocked side would leave out trips and look cheaper than it is.
6. **Annual days for the other application's own estimates.** It knows weekdays, Saturdays and Sundays. A holiday or custom day counts there as the type of day with the same trips; otherwise a holiday counts as a Sunday, and a custom day as the type with the nearest number of trips.
7. **When a pair is published**, always from stored records and never from what is on screen:

   | Trigger | What must be loaded | What is published |
   |---|---|---|
   | "Open in analysis tool" is pressed | Nothing on screen. The route guard (unsaved changes) runs first | That pair |
   | The application starts, or another scenario is opened | The scenario's ID | Pairs with a side in the open scenario, and pairs with a side, scenario or project that is gone or renamed |
   | Saves have been quiet for 2 seconds after one was stored, or the page is hidden before that | The same | The same |

   Only in the tab that may write (Decision 0037). One at a time, in order. Nothing is written when nothing changed. The feed is built in a worker. A pair that fails does not keep the others from being published. A failure in the background is logged and not shown, because nothing the planner did has failed, and the next trigger tries again. A link that was deleted there meanwhile is not written again. A failure at the press is shown.

   The drawer reads the shared database at start, when the trip profile changes, after each publication, when the window gets focus, and when the other application says that it has written.
8. **A link icon beside the project name** when the open trip profile is in a pair. It opens a drawer.
9. **The drawer, "Analysis link"**, has the same rows and words as "Costing link" in the other application (`linkRows.ts`):
   - the two sides, and which basis the cost comes from;
   - for each route, whether the other application has its line and stops, its trips and its cost as they are here. Where a frequency changed, it says from what to what;
   - what keeps something from being there: no stop locations, no rate, no layover share, not fully blocked. Each opens the screen where it is dealt with.

   Routes with something to do come first. The basis is chosen in the other application; "Blocks" is on offer when both sides are fully blocked.
10. **A side that is gone** (its trip profile, scenario or project was deleted) keeps what it last said and is marked as removed. The other application keeps its project. Nothing there is deleted from here.
11. No stored-data change and no backup schema change. The shared database is not in a backup: opening the pair again makes it anew.

## Consequences

- A project with several thousand trips in five scenarios publishes in about two seconds, with no task on the page longer than 50 ms.
- The two applications have to agree on a record. The contract file and its two tests show when they do not.
- Deleting this browser's data for the site deletes the links with everything else. A project file of the other application brings its part of a link along, and opening the pair again here completes it.
- Trips cannot be edited in the Transit Analysis Tool for a linked route. Its copies of a route keep using its own estimate.
