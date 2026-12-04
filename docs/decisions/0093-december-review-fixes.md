# Decision 0093: December 2026 Review Fixes

- Status: Accepted and implemented (2026-12-03). Plan: `docs/implementation/december-review-fixes.md`; closeout: `docs/implementation/december-review-fixes-closeout.md`.
- Date: 2026-12-03
- Amends: Decision 0081 item D5 (how the Costing cost basis is chosen), Decision 0063 (Vehicle requirement rows for loops), Decision 0016 (Trip profiles can be created empty), Decision 0062 item 5 (the Estimate factors panel names its Trip profile)
- Related: Decisions 0051, 0077, 0082

## Context

The user reviewed the app on 2026-12-03 and raised six items. The agent's findings and the user's choices (all four recommendations accepted) are:

1. Costing opens on the Blocked basis even when the working Blocking scenario has unassigned trips, so the first figures shown are partial.
2. The Runtimes Pattern field can overrun its panel. The browser spec `runtimes-header-layout.spec.ts` shows that the closed select stays inside the header at 390 to 1700 px. The overrun is the select's open option list. The browser draws that list at least as wide as the longest pattern name, starting at the select's left edge. The field sits at the right edge of the Runtimes header, so the list extends past the panel. A page cannot style or narrow a native option list.
3. The Project, Scenario, Trip profile, and Blocking scenario lists have no sort. They appear in database key order, which is random for generated IDs. `updatedAt` on those records changes only when the record itself changes (for example a rename), not when its trips or blocks change, so it cannot give "most recently edited" without a write on every save.
4. Estimate factors are already owned by the Trip profile (Decision 0062) and can be set per Route (Decision 0077). The Estimate factors panel no longer names the Trip profile it edits.
5. The Vehicle requirement surface adds every direction of a Route into one running cycle and uses one headway. That is right for an out-and-back Route and for a Route with one loop direction. It is wrong for a Route whose directions are separate loops (for example clockwise in one direction and counter-clockwise in the other): the cycle is the sum of both loops, and with different headways no vehicles are calculated.
6. There is no way to create an empty Trip profile; the menus offer Rename, Copy, and Delete only.

## Decision

### 1. Default cost basis

1. A Blocking scenario is **complete** for this rule when its blocked calculation would be valid (its records belong together) and has at least one eligible Block, no excluded Blocks, and no unassigned Trips. The counts come from the blocked calculation's coverage. The rate and the other assumptions are not part of the rule.
2. The remembered choice (device-local, per Scenario, key `transit-costing-tool.costing-basis.v1`) has three readings:
   - `estimated`, or an older `estimated:{id}`: an explicit Estimated choice.
   - `blocked:{blockingScenarioId}`: an explicit Blocked choice that applies only to that Blocking scenario.
   - plain `blocked`, written between Decision 0081 and this decision: read as no choice.
3. The basis is resolved once per visit to Costing (and again when the Scenario changes). A Trip profile or Blocking scenario chosen while Costing is open keeps the visit's basis. Changes made on other tabs, such as assigning trips, count on the next visit. The basis is:
   - Estimated after an explicit Estimated choice;
   - Blocked after an explicit Blocked choice for the working Blocking scenario;
   - otherwise Blocked when the working Blocking scenario is complete, and Estimated when it is not.
4. Choosing Blocked in the Cost basis selector stores `blocked:{working Blocking scenario}`. Choosing Estimated stores `estimated`. Choosing another Blocking scenario on the Costing breadcrumb while the basis is Blocked stores `blocked:{that Blocking scenario}`.
5. No notice is shown. The Cost basis selector shows the basis in use.
6. The Costing workspace is not shown until the basis is resolved, so it never opens on one basis and then changes to the other.

### 2. Runtimes Pattern field

1. The Pattern field moves from the right end of the Runtimes header to the start of the Runtimes toolbar, before Runtime profile. The order reads from the larger item to the smaller (Pattern, Runtime profile, Actions), and the open option list extends over the panel instead of past its right edge.
2. It stays a native select in `ContextField` (Decision 0082 item 1). Its closed width is capped and a cut name ends in "…". The select's `title` holds the full pattern name.
3. With Runtimes open, the header holds only the title. With Runtimes closed, the header keeps its Edit runtimes button.

### 3. List sorting

1. The Project, Scenario, Trip profile, and Blocking scenario lists can be sorted by **Name** or by **Recently used**. Name is the default.
2. Name sorting compares names without regard to case and compares digits as numbers ("Scenario 2" before "Scenario 10"). Equal names are ordered by ID.
3. Recently used is the time this device last made the item the working item: the open Project, the open Scenario, the working Trip profile, or the working Blocking scenario. Used items come first, newest first. Items never used on this device follow in Name order.
4. Each list kind has one sort choice on the device, shared by every menu that lists that kind. It is chosen in a "Sort by" group at the top of the menu. (Amended by Decision 0095: the group is a segmented Name | Recent row, not two radio items.)
5. Both the sort choice and the use times are device-local preferences. They are not Scenario data and are not in backups.
6. True "most recently edited" (a stored `lastEditedAt` touched by every write) is not built. It would need a database upgrade, a backup schema change, and a write in every save path.
7. Out of scope: the Route list, Runtime profile list, Compare tab pickers, and the Cost basis list.

### 4. Estimate factors panel

The Estimate factors panel shows the subtitle "Trip profile {name}", naming the Trip profile whose factors it edits. Ownership is unchanged.

### 5. Vehicle requirement for loops

1. A direction is a **loop** on a service day when every Pattern with Trips in that direction on that day starts and ends at the same Node (first and last pattern points by sequence). A legacy Pattern without a direction is its own direction for this test.
2. A Route's directions on a day form **cycles**. Each loop direction is its own cycle, listed in the Route's direction order. All other directions together form one out-and-back cycle. This is derived; nothing is stored.
3. A cycle has a running time (the mean run of a loop, or the sum of the mean runs of the out-and-back directions), a headway (the loop's median headway, or the out-and-back directions' headway when they all share one), and its share of the Route's running hours.
4. All cycles of a Route and day share that Route's one layover % (factors stay per Trip profile × Route × day, Decision 0077).
5. Solving a Route and day with cycles *c* (running *r*, headway *h*, vehicles *v*) and layover *L*:
   - **Vehicles:** *v_c* = *r_c* ÷ (1 − *L*) ÷ *h_c*; the Route needs Σ *v_c*. With Whole vehicles, each *v_c* rounds up, and the layover becomes 1 − Σ *r_c* ÷ Σ(*v_c* × *h_c*).
   - **Layover %:** from typed total vehicles *V*, 1 − *L* = Σ(*r_c* ÷ *h_c*) ÷ *V*. A result of *L* ≤ 0 or no valid result is reported as a cycle shorter than the running cycle.
   - **Headway:** from typed vehicles per cycle, *h_c* = *r_c* ÷ (1 − *L*) ÷ *v_c*.
   - With one cycle, every result equals the Decision 0063 calculation.
6. A Route and day with one cycle keeps its single row. One with two or more cycles shows a total row and one row per cycle under it. Use stays on the total row and writes the one layover %.
7. Separate layover % per loop is not provided. It needs per-direction factors, which is a larger stored-data change. A planner who needs it can put each loop in its own Route.

### 6. New trip profile

1. "New trip profile…" is added to every Trip profile menu, before Rename. It opens the existing name dialog, refuses a blank or duplicate name (the Copy rules), and creates a Trip profile with no Trips, which becomes the working Trip profile.
2. It writes no estimate factors, so the new profile uses the Scenario's shared factors until its own are saved (Decision 0062 item 2).
3. It creates no Blocking scenario. The Blocking tab creates the empty "Default" one when the profile is first opened there (Decision 0057).
4. No database, backup, or restore-point change. Creating a profile loses nothing, so it stores no restore point.

## Consequences

- Costing shows estimated figures for a Scenario whose blocking is unfinished, and blocked figures once it is complete, without the planner switching.
- Browser specs that open Costing on a fixture with unassigned Trips must choose Blocked explicitly.
- The four lists have a stable, readable order. "Recently used" reflects work on this device only.
- The Vehicle requirement surface gives correct vehicles for two-loop Routes, including loops at different headways.
- A planner can start a timetable alternative from nothing, without copying and deleting Trips.

## Rejected alternatives

- **The remembered choice always wins (item 1).** Scenarios already set to Blocked would never benefit from the rule.
- **Replace the Pattern select with a menu button (item 2).** Decision 0082 keeps a chooser without commands as a native select.
- **A stored `lastEditedAt` (item 3).** See item 3.6.
- **A Route setting for loops (item 5).** Detection needs no stored data and no backup change. It can be added later if detection misfires.
- **Empty estimate factors for a new profile (item 6).** That differs from every other profile without an entry.
