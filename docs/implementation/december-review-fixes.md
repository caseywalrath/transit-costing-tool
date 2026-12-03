# Implementation Plan: December 2026 Review Fixes

- Decision: `docs/decisions/0093-december-review-fixes.md`
- Status: Implemented 2026-12-03 (closeout: `docs/implementation/december-review-fixes-closeout.md`)
- Branch: `claude/exciting-ptolemy-8ag3bh`, or the branch the session names
- Primary agent: Opus (architecture, integration review, visual checks, closeout)

All file paths and line numbers below were read from `main` at commit `e329ad6` (2026-12-03). The implementer re-reads every named function before editing it. A line number that has moved is not an error; a function that is missing or different is. Report it and stop.

## Part 1 — Summary

| Package | Item (Decision 0093) | Class (model) | Layer | Stored data |
|---|---|---|---|---|
| DR1 | 1. Default cost basis | Structural (Haiku `high`) | domain, application, UI wiring | none (device preference format only) |
| DR2 | 2. Runtimes Pattern field | Structural (Haiku `high`); Opus visual check | UI layout and CSS | none |
| DR3 | 3. List sorting | Broad structural (Sonnet) | UI helpers, preferences, menus | none (device preferences) |
| DR4 | 4. Estimate factors subtitle | Structural (Haiku `medium`) | UI | none |
| DR5a | 5. Loop cycles: derivation and solver | Structural (Haiku `xhigh`) | domain, application | none |
| DR5b | 5. Loop cycles: Vehicle requirement rows | Broad structural (Sonnet); Opus visual check | UI | none |
| DR6 | 6. New trip profile | Structural (Haiku `high`) | application, UI wiring | none |
| DRX | Closeout | Opus | all | — |

No Dexie version change. No backup schema change. Packages are independent except DR5b, which needs DR5a. DRX runs last.

## Part 2 — Run rules

The default rule of `AGENTS.md` applies: one package at a time. At each package's end the agent reports the result and recommends the next package and model. The agent does not start the next package until the user asks. The Opus-orchestrator exception of the GTFS and timepoint plans does not cover this plan unless the user approves it for this plan.

**User approval 2026-12-03:** the user asked Opus to orchestrate this plan, delegating each package to the named model and doing Opus packages directly. Opus runs the packages in order, reviews each diff, and stops only at the visual gates' user confirmation (reported, not waited on), at closeout, and on anything this plan does not decide.

Suggested order: DR4 and DR6 (small, independent), DR2, DR1, DR3, DR5a, DR5b, DRX.

- One commit per package, with the `Verified:` lines from `AGENTS.md`. Push after each package. No pull request until the user asks.
- Gates: **G-DR2** and **G-DR5b** are visual checks. Opus takes screenshots at 1024 and 1440 px and sends them to the user before the package is reported done.

## Part 3 — Shared rules for every package

- Read `AGENTS.md`, `codex.md`, Decision 0093, and this plan first. Use the file-edit tool, not shell redirection or `sed`.
- Edit only the files in the package's "Files" list. If a change elsewhere is needed, stop and report it.
- Every new comment that explains a rule cites "Decision 0093" and its item number (for example "Decision 0093 item 5.5").
- Interface text follows `docs/ui-conventions.md`: sentence case, and no explanatory text in the interface.
- While working, run only the test file being changed (`pnpm vitest run <file>` or one browser spec). At the end run `pnpm typecheck` and `pnpm test` once, then the browser specs in Part 5. Report summary lines and failures only.
- Browser specs in a Claude Code cloud session need `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium` (`codex.md`).

## Part 4 — Work packages

### DR1 — Default cost basis (Decision 0093 item 1)

**Files:** `src/domain/costing.ts`, `src/domain/costing.test.ts`, `src/application/costingService.ts`, `src/application/costingService.test.ts`, `src/application/ports.ts` (the `CostingQueries` method; added 2026-12-03), `src/ui/preferences.ts`, `src/ui/preferences.test.ts`, `src/ui/App.tsx`, `src/ui/costing/CostingWorkspace.tsx` (only if the Blocking-scenario choice must report back; see step 5), browser specs listed in Part 5 that assume Blocked, `tests/ui/support/ui.ts` (only to add a helper), `architecture_overview.md` (Summary and Cost Model: one sentence), `docs/ui-conventions.md` (working context memory: one sentence).

1. **Domain.** In `src/domain/costing.ts`:
   - `buildCoverage` (line 574) reads no assumptions. Change its parameter type to `CostingCalculationContext`, if the compiler agrees. If it does read an assumption, stop and report.
   - Export `summarizeBlockedCoverage(context: CostingCalculationContext): { eligibleBlockCount: number; excludedBlockCount: number; unassignedTripCount: number }`, built from `buildCoverage` with the context's service-day IDs.
   - Export `isBlockedBasisComplete(summary)`: `eligibleBlockCount > 0 && excludedBlockCount === 0 && unassignedTripCount === 0`.
   - Tests: complete; one unassigned Trip; one excluded Block; no Blocks. Each test also states that the rate does not matter: a context with no rate still gives the right counts.
2. **Application.** `CostingService.isBlockingScenarioComplete(scenarioId, blockingScenarioId): Promise<boolean>`. It reads `getCostingCalculationContext` once and returns `false` when there is no context. Add it to the Costing port type the UI uses. Test both outcomes and the missing case.
3. **Preference.** In `src/ui/preferences.ts` (lines 79 to 87), replace `rememberedCostBasisKind` and `rememberCostBasisKind` with:
   - `type RememberedCostBasis = { kind: 'estimated' } | { kind: 'blocked'; blockingScenarioId: string }`
   - `rememberedCostBasis(scenarioId): RememberedCostBasis | undefined` reads `estimated` and `estimated:{id}` as Estimated, `blocked:{id}` as Blocked for that id, and plain `blocked`, a missing value, or anything else as `undefined`.
   - `rememberCostBasis(scenarioId, choice)` writes `estimated` or `blocked:{id}`.
   - `resolveCostBasisKind(remembered, workingBlockingScenarioId, complete: boolean): CostBasisKind`. This is the rule of item 1.3, as a pure function.
   - Tests for every reading and every branch of the rule.
4. **App.** In `src/ui/App.tsx` (state line 141, `chooseCostBasisKind` line 152, effect line 200):
   - Replace the effect with one that resolves the kind for (Scenario, working Trip profile, working Blocking scenario) when the Costing tab is active.
     - An explicit choice that decides the result needs no read.
     - Otherwise it calls `costingService.isBlockingScenarioComplete`. With no working Blocking scenario the answer is `false`.
   - Ignore an answer that arrives after the three IDs changed (follow the `live` flag pattern of the effect at line 196).
   - Keep a `resolvedCostBasisKey` and do not mount `CostingWorkspace` (line 582) until it matches the current key. Until then render nothing in its place.
   - `chooseCostBasisKind(kind)` stores `{ kind: 'estimated' }` or `{ kind: 'blocked', blockingScenarioId: workspaceBlockingScenarioId }`.
5. **Blocking scenario chosen on Costing.** The Costing breadcrumb menu (`costingBlockingMenu`, line 566) calls `setWorkspaceBlockingScenarioId`. When `activeTab === 'costing'` and the kind is Blocked, also store `blocked:{new id}` (item 1.4), so the new choice is not re-resolved to Estimated.
6. **Specs.** Search `tests/ui` for specs that open Costing and expect the Blocked basis. The costing fixture (`tests/ui/support/costingFixture.ts`) has one unassigned Trip, so those specs now open on Estimated. In each, choose Blocked with the existing `chooseCostBasis` helper before the first blocked assertion. Do not change a fixture to hide the new behaviour.
7. **New spec** `tests/ui/cost-basis-default.spec.ts`:
   - The fixture opens on Estimated.
   - After you choose Blocked and reload, it opens on Blocked.
   - After you assign the unassigned Trip, with no remembered choice, it opens on Blocked.
   - A stored plain `blocked` value reads as no choice.

**Acceptance:** item 1 of Decision 0093 holds; Costing never shows one basis and then the other on opening; existing costing specs pass with explicit Blocked choices only where they assumed the old default.

### DR2 — Runtimes Pattern field (Decision 0093 item 2)

**Files:** `src/ui/trips/TripsWorkspace.tsx`, `src/ui/styles/trips.css`, `src/ui/styles/shell.css`, `tests/ui/runtimes-header-layout.spec.ts`, `docs/ui-conventions.md` (Runtimes: one sentence).

1. In `TripsWorkspace.tsx` (lines 978 to 983), the header actions render the Edit runtimes button only when Runtimes is closed, and nothing when it is open.
2. Move the `<ContextField label="Pattern">…</ContextField>` to be the first child of `.runtimes-toolbar` (line 986), before the Runtime profile `MenuButton`. Keep its `value`, `disabled`, and `onChange` exactly. Add `title={selectedPattern?.name}` to the select.
3. CSS:
   - Add `.runtimes-toolbar .context-field select` to the four select rules in `shell.css` (lines 61 to 64), so the field keeps the drawn select style (no native appearance).
   - In `trips.css`, replace the rule at line 123 with `.runtimes-toolbar .context-field { flex: 0 1 auto; min-width: 0; }` and `.runtimes-toolbar .context-field select { width: auto; min-width: min(180px, 100%); max-width: min(36ch, 100%); }`.
   - Check that the toolbar still wraps at 390 px without horizontal scroll.
4. Spec `runtimes-header-layout.spec.ts`:
   - Rename the test to "the Runtimes Pattern select stays inside the Runtimes toolbar with a long Pattern name".
   - Measure against `.runtimes-toolbar` and the `.work-surface` instead of the header.
   - Add an assertion that the select's left edge is at or before the Runtime profile trigger's left edge.
   - Keep the no-horizontal-scroll check at 1440, 1024, and 390 px.
5. **G-DR2 (Opus):** screenshots of the open Runtimes section at 1024 and 1440 px with the longest golden pattern name, sent to the user. The open native list cannot be captured headless; the user confirms it on their browser.

**Acceptance:** the select is the toolbar's first control, and the closed select stays inside the panel at every tested width. The user confirms that the open list no longer passes the panel edge.

### DR3 — List sorting (Decision 0093 item 3)

**Files:** new `src/ui/listSort.ts` and `src/ui/listSort.test.ts`, `src/ui/preferences.ts`, `src/ui/preferences.test.ts`, `src/ui/App.tsx`, `src/ui/trips/TripsWorkspace.tsx`, `src/ui/blocking/BlockingWorkspace.tsx`, new `tests/ui/list-sort.spec.ts`, `tests/ui/support/ui.ts` (helpers only), `architecture_overview.md` (UI Structure, working context memory), `docs/ui-conventions.md` (Choosers).

1. **`src/ui/listSort.ts`** (pure, no React except the hooks at the end):
   - `type ListKind = 'project' | 'scenario' | 'tripProfile' | 'blockingScenario'`; `type ListSortMode = 'name' | 'recent'`.
   - `compareNames(a, b)` with `new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })`.
   - `sortListItems<T>(items, mode, name: (item) => string, id: (item) => string, lastUsed: Readonly<Record<string, string>>): T[]`. Name mode: by name, then by ID. Recent mode: items with a time first, newest first. Then the rest, by name.
   - `useListSort(kind): [ListSortMode, (mode) => void]` and `useRecentUse(): Record<string, string>`. Both read the preferences below and re-render every subscriber when either changes (a module-level listener set; no React context).
2. **Preferences** (`src/ui/preferences.ts`, the working-context section):
   - `LIST_SORT_KEY = 'transit-costing-tool.list-sort.v1'`: `{ [ListKind]: ListSortMode }`. A missing or unknown value is `'name'`.
   - `RECENT_USE_KEY = 'transit-costing-tool.recent-use.v1'`: `{ [entityId]: ISO time }`.
   - `recordRecentUse(id, now)` keeps the 300 newest entries.
   - Every read and write uses the existing try/catch pattern. Tests for defaults, bad stored values, and the 300 cap.
3. **Recording use** (`App.tsx`): one effect per ID calls `recordRecentUse` when `projectId`, `scenarioId`, `workspaceTripProfileId`, or `workspaceBlockingScenarioId` changes to a non-empty value.
4. **Menus.** Each list below is sorted with `sortListItems` and gets, as its first menu group, `{ label: 'Sort by', items: [{ id: 'sort-name', label: 'Name', checked }, { id: 'sort-recent', label: 'Recently used', checked }] }`. These are radio items (the default `kind`).
   - The command items that follow a list in the same group ("New project…", "New scenario…", and others) stay after the sorted items.
   - The lists:
     - `App.tsx` `projectActions` (line 460)
     - `App.tsx` `scenarioActions` (line 490)
     - `App.tsx` `tripProfileMenu` (line 557)
     - `App.tsx` `costingBlockingMenu` (line 566)
     - `TripsWorkspace.tsx` `tripProfileMenu` (line 857)
     - `TripsWorkspace.tsx` `tripBlockingScenarioMenu` (line 864): the "No blocking scenario" item stays first in its group
     - `BlockingWorkspace.tsx` Blocking scenarios group (line 414)
   - Do not sort the Runtime profile list (line 845) or any list not named here.
5. **Spec `list-sort.spec.ts`.**
   - Scenarios "Scenario 10", "Scenario 2", and "alpha" list as alpha, Scenario 2, Scenario 10 in Name order.
   - Open Scenario 10, then Scenario 2. In Recently used order the list starts Scenario 2, Scenario 10.
   - The choice survives a reload.
   - The Trip profile menu sorts the same way, and the header and Trips tab menus agree.
   - Add the open Scenario menu to the axe run in `keyboard.spec.ts` only if it is not already covered (check first; this is the one permitted edit to that file).

**Acceptance:** item 3 of Decision 0093 holds in every listed menu; full browser suite passes (header menus are shared).

### DR4 — Estimate factors subtitle (Decision 0093 item 4)

**Files:** `src/ui/costing/CostingWorkspace.tsx`, `tests/ui/costing-trip-profile-factors.spec.ts`.

1. On the Estimate factors `WorkSurface` (line 459), add `subtitle={factorProfileName ? \`Trip profile ${factorProfileName}\` : undefined}`. `factorProfileName` is the name of the Trip profile whose ID is `factorProfileId`, looked up in `tripProfiles`. Do not reuse `tripProfileName` unless it is proven to be the same profile for both bases.
2. Spec: after you change the working Trip profile, the panel subtitle names the new profile.

**Acceptance:** the subtitle always names the profile whose factors the grid edits, for both bases.

### DR5a — Loop cycles: derivation and solver (Decision 0093 items 5.1 to 5.5)

**Files:** `src/domain/estimatedCosting.ts`, `src/domain/estimatedCosting.test.ts`, `src/domain/cycleCalculator.ts`, `src/domain/cycleCalculator.test.ts`, `src/application/ports.ts`, `src/application/costingContext.ts`, `src/application/costingContext.test.ts`, `src/main.tsx` (one source line), `architecture_overview.md` (Summary and Cost Model).

1. **Directions in the estimated context.**
   - Add optional `listDirections?(routeId: string): Promise<RouteDirection[]>` to `CostingContextSources` in `ports.ts`. Supply it in `main.tsx` from the repository's `listDirections` (`dexieRepository.ts` line 222).
   - `buildEstimatedCostingContext` (`costingContext.ts` line 35) reads the directions of each Route in the context and adds `directions?: RouteDirection[]` to `EstimatedCostingContext` (`estimatedCosting.ts` line 306).
   - Keep the existing read-count assertions in `costingContext.test.ts` passing, and add one for directions: one read per Route.
2. **`ImpliedCycle`** in `estimatedCosting.ts`:
   - `{ kind: 'loop' | 'outAndBack'; directionKeys: string[]; label: string; runSeconds: number; headwaySeconds?: number; runningHours: number }`.
   - Add `cycles: ImpliedCycle[]` to `ImpliedRouteService` (line 222). The existing fields and their values do not change.
3. **`deriveImpliedService`** (line 254) takes optional `directions: RouteDirection[] = []` as a new last parameter. `calculateEstimatedCosting` passes `input.directions`. Per Route and day:
   - A direction is a loop when every Pattern with Trips in it has the same Node at its first and last point (by `sequence`). An unknown Pattern makes the direction not a loop.
   - Each loop direction gives one cycle: `runSeconds` = its mean run, `headwaySeconds` = its headway, and `runningHours` = its Trips' run time.
   - All other directions give one `outAndBack` cycle: `runSeconds` = the sum of their mean runs, and `headwaySeconds` = their headway when all have one and the values are equal, else undefined. Omit it when there are no such directions.
   - Order: out-and-back first, then loops in `directionKey` order.
   - `label`: a loop's direction name, else "Loop {n}". Out-and-back's label is "Out and back".
4. **`solveCycleGroup`** in `cycleCalculator.ts`, beside `solveCycle`:
   - `input: { cycles: { runningMinutes: number; headwayMinutes?: number; vehicles?: number }[]; layoverFraction?: number; totalVehicles?: number }`.
   - `solveFor` and `roundVehicles` as for `solveCycle`.
   - Returns `{ layoverFraction?: number; totalVehicles?: number; cycles: CycleResult[]; problem?: CycleProblem }`, with the formulas of item 5.5.
   - Add `calculatorGroupRevenueHours(cycles: { scheduleRunningHours: number; scheduleRunningMinutes: number; runningMinutes: number }[], layoverFraction)`. It scales each cycle's hours by typed ÷ scheduled running, sums them, and divides by (1 − layover).
5. **Tests.**
   - Out-and-back only: one cycle, values equal to today's `roundTripRunSeconds` and shared headway.
   - Two loops (CW 30 min at 30 min headway, CCW 30 min at 20): two cycles.
   - A loop plus a non-loop direction.
   - A legacy Pattern with no direction.
   - `solveCycleGroup` with one cycle equals `solveCycle` in all three modes, with and without rounding (property-style loop over sample inputs).
   - The two-loop case at *L* = 0.2:
     - vehicles 1.25 + 1.875 = 3.125;
     - Whole vehicles 2 + 2, layover 0.4;
     - typed total 4 gives layover 0.375;
     - Headway mode with 2 and 2 vehicles gives 18.75 and 18.75;
     - typed total 2 gives `cycleShorterThanRunning`.
   - `costingRouteCounts.golden.test.ts` and `estimatedCosting.test.ts` keep passing unchanged.

**Acceptance:** derived cycles match item 5.2 and 5.3; single-cycle results are identical to Decision 0063; nothing stored or exported changes.

### DR5b — Loop cycles: Vehicle requirement rows (Decision 0093 item 5.6)

**Files:** `src/ui/costing/CycleCalculator.tsx`, `src/ui/styles/` (the stylesheet that holds `.cycle-table`; find it with a search), new `tests/ui/vehicle-requirement-loops.spec.ts`, `tests/ui/support/costingFixture.ts` (a new exported loop fixture function; the existing one unchanged), `docs/ui-conventions.md` (one sentence).

Layout, approved with this plan:

- A Route and day whose `cycles` has one entry renders exactly as today.
- A Route and day with two or more cycles renders a **total row** and then one **cycle row** per cycle.

| Column | Total row | Cycle row |
|---|---|---|
| Service day (row header) | day name | cycle `label`, indented (class `cycle-row--cycle`) |
| Route (when shown) | Route name | empty |
| Cycle running, mean (min) | empty | input (schedule: `runSeconds` ÷ 60) |
| Layover % | input, or output when solved; with the source tag | empty |
| Cycle with layover (min) | empty | output |
| Headway, median (min) | output "a / b" of the cycle headways, read-only | input; output in Headway mode |
| Vehicles | Vehicles mode: output Σ; Layover mode: input (total); Headway mode: output Σ | Vehicles and Layover modes: output; Headway mode: input |
| Revenue (h/day) | output (group revenue) | empty |
| Annual cost | output | empty |
| Use | button (writes the group layover %, same rules as today) | empty |

- Overrides are keyed `${serviceDayId}:${routeId}` for total-row fields and `${serviceDayId}:${routeId}:${cycleIndex}` for cycle-row fields.
- `changeSolveFor` freezes solved values into typed values for both row kinds, as it does today.
- Accessible names: total-row inputs as today. Cycle-row inputs add the label, for example "Weekday Westracks Clockwise headway minutes".
- The footer total sums the total rows and single rows.
- The "cycle shorter than the running cycle" alert covers group results.
- Starting vehicles for a cycle row: its implied vehicles rounded up. The total row starts from the sum of those.

Spec:

- Seed a Scenario with one Route of two loop directions (CW and CCW, one Pattern each, first Node = last Node), Weekday Trips at 30 and 20 minutes, run time 30 minutes each, and an All days layover of 20%.
- Check: two cycle rows; vehicles 1.25 and 1.88 (two decimals) with total 3.13; Whole vehicles gives 2, 2, total 4 and layover 40.00; Use writes 40% into the Weekday layover cell.
- The existing out-and-back Vehicle requirement assertions in `costing-trip-profile-factors.spec.ts` and `costing-route-breakdown.spec.ts` pass unchanged.

**G-DR5b (Opus):** screenshots at 1024 and 1440 px of the loop fixture's Vehicle requirement, sent to the user.

### DR6 — New trip profile (Decision 0093 item 6)

**Files:** `src/application/tripGenerationService.ts`, `src/application/tripGenerationService.test.ts` (or `tripProfile.test.ts`, whichever holds the copy tests), `src/application/restorePointCoverage.ts` (only if its coverage test lists every service write method; record `createTripProfile` as not needing a restore point), `src/ui/App.tsx`, `src/ui/trips/TripsWorkspace.tsx`, `tests/ui/trip-profile.spec.ts`, `architecture_overview.md` (Trip-profile boundary: one sentence), `docs/domain-glossary.md` (Trip profile entry, if it says profiles are made only by copy).

1. `TripGenerationService.createTripProfile(scenarioId, name): Promise<TripProfile>`, beside `copyTripProfile` (line 103):
   - The same trim, blank, and duplicate-name checks.
   - It writes `{ id: newId(), scenarioId, name, ...metadata(now) }` with `repository.saveTripProfile`. If `saveTripProfile` is missing, it throws "Trip profile persistence is unavailable.".
   - Add `'createTripProfile'` to the `TripGenerationApplication` pick (line 854). `saveTripProfile` is already in the write-publishing list (line 83).
   - Tests: created with no Trips; duplicate name refused case-insensitively; blank refused; no estimate-factor entry written.
2. `App.tsx`:
   - `createTripProfile(name)`, modelled on `copyTripProfile` (line 427): busy flag, then reload, then make it the working Trip profile, with error text "Unable to create trip profile.".
   - `openTripProfileNew` opens the name dialog with title "New trip profile", label "Name", no initial value, and submit label "Create".
   - Add `{ id: 'new', label: 'New trip profile…', disabled: tripProfileBusy, onSelect: () => requestRouteNavigation(openTripProfileNew) }` as the first item of the commands group of `tripProfileMenu` (line 558).
3. `TripsWorkspace.tsx`: a new `onTripProfileCreate: () => void` prop. The same item heads the commands group of its `tripProfileMenu` (line 858), wrapped in `requestShiftAndDraftScopeChange`. `App.tsx` passes it where it passes `onTripProfileCopy`.
4. Spec in `trip-profile.spec.ts`:
   - Create "Alternative".
   - It is the working profile, and the Trips table is empty.
   - The Default profile's Trips are unchanged.
   - A duplicate name shows the existing error.

### DRX — Closeout (Opus)

1. Re-read Decision 0093 against the result. Set its Status to "Accepted and implemented".
2. Update `architecture_overview.md`, `docs/ui-conventions.md`, and the `codex.md` status line where the packages did not already.
3. Run the full unit suite, typecheck, build, and the full browser suite.
4. Run `/code-review` at `high` effort.
5. Write `docs/implementation/december-review-fixes-closeout.md`: per package, the commits, the tests, the findings, and the hand-offs.

## Part 5 — Verification per package

| Package | Run | Skip | Do not cut |
|---|---|---|---|
| DR1 | `costing.test.ts`, `costingService.test.ts`, `preferences.test.ts`; typecheck; full unit suite; build; browser specs `cost-basis-default` (new), `costing-workspace`, `costing-estimated`, `costing-trip-profile-factors`, `costing-route-breakdown`, `costing-summary`, `costing-copy-table`, `costing-rules-from-service`, `automatic-blocking`, `context-line`, `working-context`, `app-shell`, `compare`, `drafts-and-preferences` | Other browser specs: no other screen reads the cost basis | Existing costing specs (only an explicit Blocked choice may be added) |
| DR2 | Typecheck; full unit suite; build; browser specs `runtimes-header-layout`, `runtime-grid`, `runtime-table-layout`, `runtime-gap-shading`, `trips-runtime-presentation`, `trips-layout`, `workflow-section-layout`, `segment-runtime-fill` (at 4 workers or fewer, `codex.md`), `keyboard`; G-DR2 visual check | Full browser suite: one panel's layout | `runtimes-header-layout` no-scroll checks at 390 px |
| DR3 | `listSort.test.ts`, `preferences.test.ts`; typecheck; full unit suite; build; full browser suite (shared header menus) | — | Specs that pick Projects, Scenarios, Trip profiles, or Blocking scenarios by name |
| DR4 | Typecheck; full unit suite; browser specs `costing-trip-profile-factors`, `costing-estimated` | Build and other specs: one subtitle | — |
| DR5a | `estimatedCosting.test.ts`, `cycleCalculator.test.ts`, `costingContext.test.ts`, `costingRouteCounts.golden.test.ts`; typecheck; full unit suite | Browser suite: no UI change; DR5b runs the costing specs | Single-cycle equality tests; golden costing test unchanged |
| DR5b | Typecheck; full unit suite; build; browser specs `vehicle-requirement-loops` (new), `costing-trip-profile-factors`, `costing-route-breakdown`, `costing-estimated`, `keyboard`; G-DR5b visual check | Full browser suite: run in DRX | Existing out-and-back Vehicle requirement assertions |
| DR6 | Service test file; typecheck; full unit suite; build; browser specs `trip-profile`, `context-line`, `working-context`, `side-by-side-trips`, `blocking-defaults`, `impact-dialogs` | Other browser specs | Trip profile copy and delete tests |
| DRX | Full unit suite; typecheck; build; full browser suite; `/code-review` high | — | Everything in this row |

## Part 6 — Progress log

Each package appends: date, package, commit hash, test summary lines, problems, and the recommended next package.

- 2026-12-03: plan and Decision 0093 written (documentation only), `25d8b35`.
- 2026-12-03, orchestrated run (user approval). Baseline: typecheck passes, 2594 unit tests.
  - DR4 `d85b41d` (Haiku): 2594 tests; costing-trip-profile-factors, costing-estimated 10 passed.
  - DR6 `befd809` (Haiku): 2595 tests; build; 6 specs 25 passed.
  - DR2 `5d43bdc` (Haiku): toolbar `flex-wrap` added (not in the plan; needed at 390 px); Opus fixed `workflow-section-layout`; G-DR2 screenshots sent.
  - DR1 `824a91d` (Haiku): `ports.ts` added to the file list (`2ed1d62`); 2607 tests; 14 specs 80 passed; 5 costing tests choose Blocked explicitly.
  - DR3 `6a95f12` (Sonnet): 2618 tests; full browser suite showed 7 DR3 and 2 DR1 spec failures, fixed by scoping locators to the list group and choosing Blocked; reruns 49 passed.
  - DR5a `491337d` (Haiku): 2633 tests; Opus renamed the Costing source to `listRouteDirections` (Compare's sources already had a scenario-wide `listDirections`).
  - DR5b `7ca96e6` (Sonnet): new spec passes; G-DR5b screenshots sent.
  - DRX `790b69d`, `238e9a5`: see the closeout. Final run on `238e9a5`: 2634 unit tests; full browser suite 451 passed, 3 skipped, 0 failed.
