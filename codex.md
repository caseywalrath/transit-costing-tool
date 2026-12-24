# Project Guide

This file keeps the name `codex.md` (review decision 9) but applies to every coding agent. `AGENTS.md` requires every agent to read it.

## User Context

The user is a transit planner with a basic working understanding of GitHub and AI coding agents. Do not assume the user is a software developer or is operating through a traditional terminal workflow.

The agent should perform routine repository inspection, file editing, testing, and other authorized development work directly. Ask the user to perform a manual action only when the action requires their account, judgment, or approval.

When a user action is required, state:

1. what the user must do;
2. why it is required;
3. what result to expect.

## Product Context

This repository contains a local-first transit service planning application. It will define route patterns, generate scheduled trips, organize trips into vehicle blocks, calculate service quantities, and estimate costs.

The application is intended for planning rather than daily operations. It should use concepts familiar to users of scheduling systems such as Trapeze or Hastus without attempting to reproduce those products.

The initial application:

- works on one route at a time in the interface;
- supports multiple saved projects and scenarios;
- stores data locally in IndexedDB;
- is deployed as a static GitHub Pages site;
- supports weekday, Saturday, Sunday, and holiday service;
- supports service times greater than 24:00;
- uses miles;
- begins with manual blocking and manually entered costing assumptions.

## Communication

- Use direct, structured language.
- Lead with the result or decision.
- Explain implementation consequences when asking the user to choose between alternatives.
- Do not treat the reference workbook as a literal specification.
- Identify assumptions and unresolved decisions explicitly.
- Use transit-planning terms consistently with `docs/domain-glossary.md`.

## Repository Workflow

Before changing the repository:

1. Read `AGENTS.md`.
2. Read `architecture_overview.md`.
3. Read relevant decision records and implementation plans.
4. Inspect Git status.
5. Confirm that the requested work belongs to the current approved phase.

Repository facts, verified on 2026-10-23:

- Git is initialized. The remote `origin` is `https://github.com/caseywalrath/transit-costing-tool`. `main` is the stable branch, protected by the two CI checks described in "Checks and CI".
- The package manager is pnpm 10.28.0 on Node 22. The scripts are `pnpm dev`, `pnpm build`, `pnpm typecheck`, `pnpm test` (Vitest), and `pnpm test:ui` (Playwright).
- The site is deployed to GitHub Pages by `.github/workflows/deploy-pages.yml` after CI succeeds on `main`.
- Use one descriptive feature branch per meaningful implementation or revision package unless the user directs otherwise. Do not commit or push to a branch the user did not name, and do not open a pull request unless the user asks.

## Work Packages and Model Recommendations

Development plans must separate structural work from UI/UX work when both are present.

Packages are classified by capability class, as `AGENTS.md` states. The model names in parentheses are the names this project has used; an agent without those models recommends the closest model it can select.

- Recommend the structural class (Luna) for bounded domain, application, persistence, migration, serialization, and test work after the architecture is settled.
- The structural class may implement a simple UI or wire approved behavior when it reuses existing components and patterns. Give it precise instructions for placement, states, interactions, keyboard/accessibility behavior, and acceptance criteria; do not rely on it to invent a new visual or interaction system.
- Recommend the UI-design class (Sol) when UI work is novel, interaction-heavy, visually complex, or requires substantial usability/accessibility judgment.
- Keep structural packages from establishing UI conventions through placeholders, and keep UI packages from duplicating business rules that belong in domain commands or selectors.
- Place a user-verification gate between structural work and a separately owned UI/UX package when both are required.
- The primary agent remains responsible for architecture, integration, cross-layer consistency, and final verification.
- Every phased plan includes a "Verification per package" table with Run, Skip and Do-not-cut columns. The planning agent fills it by checking which files and screens each package touches and naming the browser specs in `tests/ui/` that cover them, following `AGENTS.md` (Verification). Be conservative: when unsure whether a spec covers touched code, include it. The full browser suite goes in the closeout package.

Plan-writing rules from the Decision 0093 run (2026-12-03):

- **Reproduce first.** Before writing a diagnosis into a plan, reproduce the problem: run the existing spec or a scratch one. The first diagnosis of the Runtimes Pattern field (DR2) was wrong, and the existing spec showed it.
- **Dependent tests, found by search.** Each package card lists the unit tests and browser specs that rely on what the package changes: a default, a menu's items, a label, a count of controls. Find them by searching `src/` and `tests/` for the selectors, visible text and functions the package changes, not by file names. DR1 and DR3 did not list the specs that relied on the old default cost basis or counted the menu's items: two sub-agents stopped at the gap, and two more specs failed only in the full run.
- **Shared names.** Before a package adds a method or field to an interface with more than one implementation or caller (a port, a context source), search for the name in all of them. DR5a's `listDirections` collided with Compare's method of the same name and signature; TypeScript accepted it.
- **High-risk packages.** The package table marks a package high-risk when it changes a default the app chooses, app startup, a shared menu or component, timing-dependent screen logic (`AGENTS.md`), or persistence across areas. A high-risk package runs the full browser suite in its own verification and gets a code review before the next package starts.

Older plans may contain Terra assignments from when that model was available. Treat those as historical recommendations; do not use Terra for new work.

Model recommendations are presented to the user between packages. They do not authorize automatic task creation, delegation, or continuation.

## Reference Material

The current reference workbook is:

`Federal Blvd Service Plan 11-20-2024.xlsx`

It illustrates:

- directional trip tables;
- short and full-length patterns;
- runtime bands;
- manual block assignments;
- pull-out and pull-in times;
- block-level revenue and platform hours;
- annual service calculations;
- hourly cost projections;
- vehicle-mile calculations.

Use it to understand terminology, relationships, and expected outputs. Do not copy its formula layout or assume every calculation belongs in the application.

## Documentation Map

- `architecture_overview.md`: stable system architecture and phased roadmap.
- `docs/domain-glossary.md`: canonical domain terminology.
- `docs/data-schema.md`: TypeScript entity shapes, IndexedDB tables and indexes, migrations, and backup rules.
- `docs/ui-conventions.md`: current interaction and layout conventions.
- `docs/decisions/`: accepted architectural decisions and consequences. Each record has a Status and a Date and names the decisions it supersedes.
- `docs/decisions/0094-agent-guards.md`: the rules from `AGENTS.md` that are now checks (Bash guard, worker agent, changed-files check, layer import and repository contract tests). See "Agent guards" below.
- `docs/decisions/0095-sort-row-in-list-menus.md`: the "Sort by" choice of the Project, Scenario, Trip profile, and Blocking scenario menus is a segmented row (`MenuGroup.segments`), not menu items.
- `docs/decisions/0096-menu-choices-and-commands.md`: menus put choices (flat rows, scrolling list) before a separator and commands (bordered, "+" on New) after it.
- `docs/decisions/0097-gtfs-export-location-checks.md`: the GTFS export's stop ID conflict names both locations, and a new warning flags a stop implausibly far from its pattern neighbours.
- `docs/decisions/0098-routes-from-the-analysis-tool.md`: Routes sent by the Transit Analysis Tool through the browser's shared storage. The stored record is an interface between two repositories: change it on both sides at once.
- `docs/decisions/0099-copy-stops-from-another-scenario.md`: the Stops section fills a route's missing stops, stop IDs, names and locations from another scenario, matched by timepoint names (`src/domain/stopScenarioCopy.ts`).
- `docs/decisions/0100-pairs-linked-with-the-analysis-tool.md`: a baseline and a proposed trip profile stay linked with a project of the Transit Analysis Tool, through the shared database `mat3:link`. `src/application/link/linkRecord.ts` is an interface between two repositories, with `tests/fixtures/costing-link/pair.json` as its contract file: change both on both sides at once.
- `docs/decisions/0101-pattern-lines.md`: a pattern keeps the line it follows on a map, by segment between timepoints (`RouteStopSet.linesByPatternId`, `src/domain/patternLines.ts`), from a GTFS import or the Transit Analysis Tool, and the GTFS export writes it. Backup schema 20.
- `docs/decisions/0102-changes-from-the-analysis-tool.md`: lines, stops and Routes changed in the Transit Analysis Tool are reviewed and taken into the Scenario (`src/domain/analysisChanges.ts`), with `tests/fixtures/costing-link/changes.json` as the contract file. Timepoints, Trips, runtimes and Blocks stay. An imported handoff becomes a link.
- `docs/implementation/`: phase-specific scope, work packages, and acceptance criteria.
- `docs/implementation/ui-revision-plan.md`: the approved interface revision (Phase UR, Decision 0047), split into one-agent packages UR-0 to UR-12, with mockups and screenshots in `docs/implementation/ui-revision/`.
- `docs/implementation/automatic-blocking.md`: the automatic blocking plan (Decision 0055), packages AB1 to AB5 for fresh-context implementers, with the approved mock-ups, screenshots, mock-up CSS, and a reference check script in `docs/implementation/automatic-blocking/`.
- `docs/implementation/stop-trips.md`: the Route stops and Stop trips plan (Decision 0079), packages ST1 to ST7 for Haiku (structural) and Opus (UI design and closeout). All packages are done; the closeout is `docs/implementation/stop-trips-closeout.md`.
- `docs/implementation/destructive-actions-inventory.md`: the inventory of actions that can lose work (2026-11-17), with each action's warning, undo, cross-tab effects, High or Low risk class, and the warning gaps that feed the fix step.
- `docs/implementation/undo-and-context.md`: the fix plan for that inventory (Decision 0081, accepted 2026-11-17): restore points with Undo, warning fixes, and the working-context line. Haiku executes FX1, FX2, FX3, and FX5 from exact, dry-run-checked instructions; Opus orchestrates and does FX2R, FX4, FX6, and FX10, and writes the FX7 and FX8 work orders later. The next package is FX1.
- `docs/implementation/december-review-fixes.md`: the plan for the user's 2026-12-03 review (Decision 0093), packages DR1 to DR6 and closeout DRX. Default cost basis, Runtimes Pattern field placement, list sorting, the Estimate factors subtitle, loop cycles in Vehicle requirement, and New trip profile. Implemented 2026-12-03; closeout `docs/implementation/december-review-fixes-closeout.md`.
- `docs/implementation/review-fixes.md`: the fix log of the October 2026 code review, with the next-sitting note. The review documents themselves are on the branch `claude/upbeat-ritchie-51mpy5` only.

## Verification and Closeout

Before closing an implementation package:

1. Review the applicable acceptance criteria.
2. Run checks appropriate to the changed layer.
3. Inspect Git status if Git is available.
4. Summarize changed files and verification results.
5. Confirm whether architecture or decision documentation must be updated.
6. Present the next work package and recommended model to the user.

Do not start the next package until the user requests it.

## Browser tests in environments with a preinstalled Chromium

`pnpm test:ui` launches the Chromium build bundled with the installed `@playwright/test` version. Some hosted environments, including Claude Code cloud sessions, provide a different preinstalled Chromium and block browser downloads. In those environments, point Playwright at the provided executable with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium pnpm test:ui
```

Verified on 2026-10-22 in a Claude Code cloud session with `@playwright/test` 1.63.0 and Chromium 141. When the variable is unset, Playwright uses its bundled browser and local behavior is unchanged.

Run the full browser suite at Playwright's default worker count (half the CPUs; 2 in a 4-CPU cloud session). Do not pass `--workers` for a full run: at 4 workers on 4 CPUs, six specs failed under load and passed when rerun at 2 (Decision 0093 closeout, Decision 0094 item 6).

Specs known to fail under load and pass on rerun (recorded 2026-12-03): `moved-row-marker`, `onboarding`, `pattern-change-undo`, `project-context-menu`, two tests in `recalculation-capacity`, and the two golden-project tests in `segment-runtime-fill`. When one of these fails in a full run, rerun that spec alone at the default worker count. A pass on rerun is load; a second failure is a fault. Treat a failure in any other spec as a fault until a rerun shows otherwise, and add a spec to this list only after it has failed under load and passed alone.

To prove that a new browser spec is not flaky, run it ten times over with eight workers (verified 2026-10-23):

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium pnpm exec playwright test tests/ui/<spec>.spec.ts --repeat-each=10 --workers=8
```

The visual tour (`tests/ui/visual-tour.spec.ts`, interface revision plan UR-0) captures five screenshots at 1024 px and five at 1440 px into `test-results/ui-tour/<width>/` for visual review. It skips itself unless `UI_TOUR=1`, so CI never runs it:

```bash
UI_TOUR=1 PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium pnpm exec playwright test tests/ui/visual-tour.spec.ts
```

Specs reach scope selectors, panels, and menu commands through `tests/ui/support/ui.ts` (`scopeField`, `region`, `runCommand`, `projectSelect`, `scenarioSelect`), so a package that moves a control edits that file and not every spec.

Assert counts (reads of a store, rows written) rather than elapsed time when a spec measures speed on the Vite development server: eight parallel browsers stretch times two to five times, and React `StrictMode` doubles every effect.

## Checks and CI

Verified on 2026-10-23 in a Claude Code cloud session (Node 22.22.0, pnpm 10.28.0):

- `pnpm typecheck` covers `src`, `tests` (including `tests/ui`), `vite.config.ts`, `vitest.config.ts`, and `playwright.config.ts`. `@types/node` 22 supplies the Node types.
- `pnpm test`, `pnpm build`, and `pnpm test:ui` as above. `pnpm build` runs `tsc -b`, which uses the same configuration.
- Node 22 LTS is pinned in `.nvmrc`, in `engines` (`>=22.12.0 <23`), and in CI (`node-version-file: .nvmrc`). pnpm 10.28.0 is pinned by `packageManager`; CI reads it from there.
- `.github/workflows/ci.yml` runs on pull requests and on pushes to `main`: a `verify` job (install with the frozen lockfile, typecheck, unit tests, build) and the browser tests (`pnpm exec playwright install --with-deps chromium`, with the Chromium download cached by Playwright version; do not set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` on a GitHub runner). The browser tests run as three parallel `browser-shard` jobs (`pnpm test:ui --shard=N/3`). The job named `Browser tests` is the one required check: it passes when all shards pass or were skipped, and fails otherwise. A `changes` job skips the shards only when every changed file is on its documentation list (`docs/`, `*.md`, `LICENSE`, issue and pull-request templates); any other file runs the full suite. Branch protection must require `Typecheck, unit tests, build` and `Browser tests`, and must not require the shard jobs or `Detect browser-test scope`. `.github/workflows/deploy-pages.yml` runs only after a successful CI run for a push to `main`.
- The workflows have run on pull requests #22 to #24, and branch protection on `main` requires the two checks. Reading each CI run stays with the user.
- `pnpm audit` reports no known vulnerabilities (verified 2026-10-23, after the Vitest 4.1.12 upgrade of review package P18; the five advisories of the Vitest 3 chain are gone).

## Agent guards

Decision 0094. Verified on 2026-12-03 in a Claude Code cloud session (Node 22.23.5):

- `.claude/settings.json` runs `tools/agent-guard/bash-guard.mjs` before every Bash tool call and lists deny rules for the simplest destructive commands. The guard refuses destructive Git and `rm` forms and asks the user about `git push --force-with-lease`, recursive `rm` outside build, test-output and temporary folders, and `find -delete`. It also refuses shell writes to repository files (redirection, `sed -i`, `perl -i`, `tee`, `cp` into the repository and similar) and asks about scripts that appear to write them; output to `/tmp`, the scratchpad, `dist`, `coverage`, `test-results` and `playwright-report` passes. The rules and their tests are in `tools/agent-guard/bashGuard.mjs` and `bashGuard.test.mjs`. To see the guard's answer for one command without running it:

  ```bash
  echo '{"tool_input":{"command":"git reset --hard"}}' | node tools/agent-guard/bash-guard.mjs
  ```

  It prints a deny or ask decision as JSON, or nothing when it has no objection. A session picks up a change to `.claude/settings.json` when the file existed at session start; otherwise restart the session or open `/hooks`.
- `.claude/agents/package-worker.md` is the agent for delegated packages: Read, Edit, Write, Glob, Grep and Bash only.
- `node tools/check-changed-files.mjs [--base <commit>] [--list <file>] <pattern> ...` lists the changed files (uncommitted, plus commits since `<commit>`) that no pattern allows; exit 1 when there is one. `*` stays inside one folder, `**` crosses folders. Example for a package with one source file and its specs: `node tools/check-changed-files.mjs src/ui/listSort.ts 'tests/ui/*.spec.ts'`.
- `pnpm test` also runs `tools/**/*.test.mjs`.

## Unit tests that need IndexedDB

`pnpm test` runs in a Node environment with `fake-indexeddb/auto` loaded before every test file (`vitest.config.ts`), so a unit test can open a real Dexie database, run its upgrades, and run `DexieRouteDefinitionRepository`. Verified on 2026-10-22 with `fake-indexeddb` 6.2.6 and Vitest 3.2.7, and again on 2026-10-23 with Vitest 4.1.12 (P18; no change to `vitest.config.ts` or to a test was needed).

- `src/persistence/repositoryContract.test.ts` runs every test against both the in-memory and the Dexie repository. Add each new repository method there; `src/persistence/repositoryContractCoverage.test.ts` fails when a public method of the Dexie repository is not called in that file (Decision 0094). Both repositories return rows in primary-key order, which is random for generated identifiers, so do not assert the order of a repository list that the code did not sort.
- `src/persistence/database.test.ts` upgrades seeded databases of Dexie versions 1 to 11 (version 12 is the current one). Use a unique database name per test and delete it afterwards (`Dexie.delete`).
- `fake-indexeddb` is slow when it overwrites rows that have several indexes. Do not load the full Federal BRT project into a write test; use the trimmed fixture in the contract file, or a browser spec.
- Line coverage is not part of the scripts. To measure it, install `@vitest/coverage-v8@4.1.12` (the same version as `vitest`) temporarily and do not commit the change (sitting 4D measured `dexieRepository.ts` at 86.54% of lines, from 0%).

## Current implementation status

Phases 1 through 4 are implemented and user-accepted: route definition (Package 1C), runtime and trip generation (Package 2G) and the Phase 2R replacement of the Trips workflow (direct Trips, safe route editing, Trip profiles), service-day workflows (Package 3C), unified action layers and the staged Shift drawer (Package 3R-C), and manual blocking (Package 4D). Closeouts are in `docs/implementation/phase-*-closeout.md`; the stage-by-stage history is in the decision records and `docs/implementation/`. The Runtime table paste recorded in `docs/implementation/runtime-table-paste.md` was removed by Decision 0045, which also makes every Runtime profile of a Route use one calculation method; full Excel schedule and workbook import remains deferred.

Phase 5 Packages 5A through 5C (Costing) are implemented, and the user accepted the Costing workspace on 2026-10-22. The October 2026 code review replaces Package 5D except user acceptance (`docs/implementation/phase-05-costing.md`).

Code review Stage 4 (issue resolution): sittings 4A to 4J and 4K part 1 landed packages P01 to P17, X01, B01, and U01 to U08 in `main`. Sitting 4K part 2 (branch `claude/stage-4k-review-fixes`) finished D01 (documentation-only remainder: ten documentation contradictions resolved, every decision record has a Status and a Date and annotates its supersessions, new Decision 0042 records the minimum-layover display preference, `AGENTS.md` and this file use agent-neutral wording, and the fix log ends with a map from every register issue to its package and commit), U09 (the "Run Times Have Changed" indicator has a status line that says why a Trip cannot be recalculated, for example that no Runtime band covers its first departure), and P18 (Vitest 3.2.7 to 4.1.12; `pnpm audit` reports no vulnerabilities). Unit tests: 52 files, 752 tests; browser suite: 153 tests. U10 (the Shift drawer is now a compact lower-right panel with step buttons that name their size and preset step sizes of 1, 5, 10, and 15 minutes) followed on the same branch name after PR #25 and completes Stage 4; browser suite: 155 tests. Package F1 (UI follow-up fixes, same branch) followed: an entered Add-trip row asks before the service day, Direction, Trip Profile, or tab changes; "Add pattern" is disabled while a Node or Pattern save runs; the Runtime profile and Trips delete dialogs close after a refusal; the Node save review lists the pull-out, pull-in, and deadhead activities it removes and the Trip Profile delete confirmation names the Blocking Scenarios it deletes; the Project menu warns when the browser did not grant persistent storage. Package F2 (structural follow-up and maintenance, same branch) followed: Dexie version 8 adds the `[scenarioId+tripProfileId]` index on `trips` and deletes placeholder Blocks without a Blocking Scenario (Decision 0043), `saveBlocks` and `makePatternPoint` are deleted, the generation-set methods and a JSON backup round trip are in the repository contract suite, the U09 stale check was timed (about 60 ms for 500 Trips, no change), and the CSV importer rule is in `architecture_overview.md`. Unit tests: 52 files, 761 tests; browser suite: 171 tests. No work package is open; the fix log lists the deferred hand-offs. The fix log `docs/implementation/review-fixes.md` records each package's issues, tests, deliberate breaks, verification, and hand-offs, and carries the next-sitting note.

Interface revision (Phase UR): the user approved the design on 2026-10-27 (Decision 0047). The plan `docs/implementation/ui-revision-plan.md` divides the work into packages UR-0 to UR-12 with model recommendations (Haiku, Sonnet, Opus). UR-0 (test seams and visual tour) and UR-1 (`App.tsx` and `styles.css` split into one file per workspace and one stylesheet per area, with no behaviour change; the tour screenshots are byte-identical to UR-0) are done. `src/styles.css` is replaced by `src/ui/styles/index.css`, which imports the area files in the original cascade order. UR-2 (tokens and bundled Source Sans 3) is implemented and awaits the user's visual review gate: `src/ui/styles/tokens.css` holds every colour, size, and radius, and `@fontsource-variable/source-sans-3` 5.3.1 is imported in `src/main.tsx`. UR-3 (display formatters F1-F8 in `src/ui/format.ts`, used by the Trips, Blocking, and Costing screens; CSV output is unchanged) is done. Blocking table cells drop the unit and the Blocks headings name it ("Running (h)"); Costing daily hours show two decimals, annual hours are whole, and the applied rate shows cents; display-only durations of an hour or more read `1:01`. UR-4 (shared primitives) and UR-5 (two-row header) are done; UR-5 awaits its visual gate. UR-6a (Route tab: supporting panels, Nodes and Patterns work surfaces, save bars, Pattern actions menu) and UR-6b (Costing tab: work surfaces, save bar with a new Discard, supporting panels) are implemented and await their shared gate. `src/application/draftChangeCounts.ts` counts the edits that the save bars report. UR-6c (Trips tab: collapsible Runtimes section with its open state in `transit-costing-tool.runtimes-open.v1`, View, Add trip, Build trips…, a selection bar for the selected-Trip commands, Pattern chip, Block pill, and a single-Trip Change pattern review) is implemented and awaits its gate, which includes the O-2 answer. UR-6d (Blocking tab BL-A: side/rail Unassigned trips panel with its collapse in `transit-costing-tool.blocking-unassigned-collapsed.v1`, selection bars, boundary rows, InlineNote findings, stat-strip day summary) is implemented and awaits its gate. UR-7 (spreadsheet grid: `src/ui/shared/useGridNavigation.ts`, applied to the Runtimes editor's From, To, and segment cells; edited cells carry a corner mark and the save bar reads "N unsaved changes in Runtimes") is implemented and awaits its gate; browser specs edit a cell with `editRuntimeCell` and read it with `runtimeCell` from `tests/ui/support/ui.ts`. UR-7b applies the grid to the Route tab (`src/ui/route/RouteGrids.tsx`: Nodes Name, Short, Notes; Pattern points' Cumulative mi). Type and each point's Node stay selects inside grid cells marked `data-grid-control`, which Tab reaches. Service-day count fields show an inline "Saved" note for 1.8 s after a saved commit. Specs edit these cells with `gridCell` and `editGridCell`. UR-8 (headways HW-B and HW-X) is implemented and awaits its gate: `markHeadwayChanges` in `src/application/tripsWorkspaceView.ts` gives each headway cell `changed` (its headway and the previous one in the same column are both defined and differ), shown with the `trip-headway-changed` class. With Show headways on, a bold Departs column follows Pattern. Selection (left 0), Pattern (left 56 px), and Departs (left 244 px) are pinned in the table and in the duplicate heading row; the last pinned column carries `trip-pinned-last`. UR-9 (trip selection SEL-1 and SEL-2) is implemented and awaits its gate: `src/application/tripSelection.ts` holds `tripIdsMatching`, `invertSelection`, and `combineSelection`. A caret beside the header checkbox opens "Select trips by…" (all, none, invert, by pattern, by status); a click replaces the selection and Ctrl or ⌘ adds. Each Pattern chip is a menu button (select, add, or remove that pattern's trips) and Ctrl or ⌘ with the click adds without opening it. `MenuButton` passes a `MenuSelectEvent` to `onSelect`, and its `fixedMenu` option places a menu by window position so the pinned duplicate heading row cannot clip it. Every change goes through `requestShiftScopeChange`. UR-10 (sentence-case sweep) is implemented: every user-visible string in `src/ui/**` uses sentence case with lower-case domain terms (trip, block, pattern, node, route, scenario, runtime, shift) except tab names (Route, Trips, Blocking, Costing), which stay capitalized. Persistence error messages, CSV headers, message keys, and `ruleId`s are unchanged. The Blocking "Reassign" dialog is now "Move trips to block", and the Route actions menu item "Delete route" is "Delete route…". UR-11 (accessibility quick wins) is implemented: a 2 px offset-2 px `:focus-visible` outline on every interactive element (grid cells keep the inset ring), Trips header checkbox and menu trigger and the Blocking column-filter buttons are at least 24 px with spacing, and the axe run in `keyboard.spec.ts` now includes `color-contrast` and `target-size` on all four tabs and the open dialogs. UR-12 (integration review and closeout) is done: `docs/implementation/ui-revision-closeout.md` records the review, the tour comparison, three fixes (Unassigned trips heading labels no longer overlapped by sort icons at 1440 px; Cumulative mi shows two decimals at rest; Node type options in sentence case), and six findings. The user approved every open gate and accepted Phase UR on 2026-10-27. UR-13 implements the decisions made at acceptance: role tokens (`--space-inline`, `--inset-tight`, `--inset-panel`, `--font-size-chip`); Pattern and Node short names in the Trips and Blocking tables, generated by `src/application/shortNames.ts` when not entered (the Pattern "Label" field is now "Pattern short name", still stored as `directionLabel`); Blocking sort icons only on the sorted column, beside the label; and stacked Route details. UR-14 fixes the user's post-acceptance list (plan, UR-14): a Node save no longer leaves a Pattern save bar; Tab in the grids runs through a row's cells and buttons to the next row's first cell (`useGridNavigation` `rowProps`); Pattern list cards; the Runtimes summary line, the Runtimes Close button, and the service-days note are removed. UR-15 makes Shift a mode of the Trips selection bar (toolbar "Shift selected trips"; specs use `shiftBar`). UR-16 adds onboarding: empty-state buttons, a "+ New route" option in the Route selector, the Route setup line, and primary first-add buttons. Decision 0047 is "Accepted (implemented)", and `docs/ui-conventions.md` starts with a consolidated "Interface revision" section. Phase UR is complete. The plan is based on `main` at PR #30 (Decision 0046, separate Regenerate and Undo items) and keeps that behaviour.

Package S1 (segment runtime copy and fill, `docs/implementation/segment-runtime-fill.md`, Decision 0049) is implemented on branch `claude/segment-based-runtimes-h47wi7`: the Runtime profile menu has "Copy segments to other patterns…", "Fill from other patterns…", and "Undo last segment copy". Matching is derived (`src/domain/segmentRuntimeMatching.ts`); no storage, backup, or Dexie change. Unit tests: 59 files, 839 tests; browser suite: 225 tests (`tests/ui/segment-runtime-fill.spec.ts`). It awaits the user's review.

A new Scenario now also starts with an empty "Default" Blocking Scenario on its Default Trip Profile (`createScenarioRecords`; Decision 0019 item 3, amended). Existing Scenarios are not backfilled. Unit tests: 59 files, 840 tests.

Unsaved-change prompts now follow the Costing model (Cancel, Discard, Save): the pattern-edit, staged-shift, and new-trip prompts gained Save. A new Pattern still being built has no Save. The activity minutes field has no placeholder, and a blank is still refused. A Blocking Scenario created on the Blocking tab becomes the Trips tab choice too. Browser suite: 229 tests.

- 2026-10-30: A blank Annual Service Days field on the Route tab is recorded as 0 (`NumericCommit` option `blankAsZero`). Other numeric fields still refuse a blank.

- 2026-10-30: The Pattern point or Blocking trip moved last with the ↑/↓ buttons stays marked (`row-moved` in `tables.css`: accent bar, shading, and a short flash unless reduced motion is requested), so it can be followed to its new place. The marker is view state only.

- 2026-10-31: Estimated cost basis (Decision 0051) is implemented and awaits user acceptance. The plan `docs/implementation/estimated-cost-basis.md` (packages E1 to E5, mockups in `docs/implementation/estimated-cost-basis/`) is complete: the estimate calculation and ports (`src/domain/estimatedCosting.ts`), backup schema 7 with copy remapping and both-basis Costing CSV, the Trips totals row and day line, the Blocking Layover % and Deadhead % tiles, and the Costing Cost basis selector, Estimate factors grid, and Estimate basis panel. Verified at closeout: typecheck, 917 unit tests, build, and 245 browser tests (2 skipped). Golden round trip: Trip Profile Default with the Blocking summary's factors (All days 18.2% / 5.6%, Weekday 17.8% / 5.5%) estimates 108,338 annual revenue hours against the blocked 108,327 (0.01%).

- 2026-11-02: Copy blocks from another day (Decision 0052; plan `docs/implementation/blocking-day-copy.md`, packages BC1 to BC5) is implemented and awaits user acceptance. Blocking actions → "Copy blocks from another day…" copies one Blocking Scenario's Blocks from a source day into the selected Day. Trips are matched by content (exact, then same first departure). Below a 50% match the copy is refused, and a partial match needs a checkbox. Unmatched Trips and the deadheads next to them are dropped, and Blocks left without Trips are kept. There is no schema change. Browser spec: `tests/ui/blocking-day-copy.spec.ts` (golden project: Sunday→Holiday exact, Saturday→Holiday 193 of 260, Weekday→Holiday 37 of 276).

- 2026-11-04: Automatic blocking (Decision 0055) is implemented (AB1 to AB5) and awaits user acceptance. AB5 added `tests/ui/automatic-blocking.spec.ts` (build with the default rules on the golden project, the new scenario selected, no unassigned trips, the "Built automatically" note, and "Blocked · {name}" in the Cost basis list), put the dialog in the axe run of `tests/ui/keyboard.spec.ts`, and documented the feature in `architecture_overview.md`, `docs/ui-conventions.md` and `docs/domain-glossary.md`. Unit tests: 66 files, 1010 tests; browser suite: 249 passed, 2 skipped. No work package is open.
- 2026-11-04: Decision 0056 (plan `docs/implementation/most-recently-ready.md`, packages MR1 to MR4) is accepted and implemented, and awaits user review. It changed automatic blocking to give each Trip to the most recently ready vehicle, direct before deadhead, and added peak vehicles to the preview and an optional maximum-vehicles limit (a day over the limit is rebuilt with the ready-longest choice; never a hard constraint); on Golden the automatic Blocks now match the hand-built Blocks' hours (`src/domain/autoBlocking.golden.test.ts`). "Read rules from built blocks" no longer lets a short Block hide the break. Backup files are schema version 9 (versions 1 to 8 still import); the IndexedDB stores are unchanged. `synthetic-check.py` and its tests have new numbers. Unit tests: 67 files, 1032 tests; browser suite: 251 passed, 2 skipped (`tests/ui/automatic-blocking-backup.spec.ts` round trips `maxVehicles` through export and import). No work package is open.
- 2026-11-03: Automatic blocking (Decision 0055) is accepted and planned. The plan `docs/implementation/automatic-blocking.md` (packages AB1 to AB5) adds "Build blocks automatically…" to the Blocking actions menu. It creates a new, ordinary Blocking Scenario from per-Pattern minimum layovers, start and end permissions, one break rule, block limits, per-terminal pull-out and pull-in, and deadhead connections. The rules are stored on the Blocking Scenario (`autoBlocking`, backup schema 8). Costing is unchanged. AB1 is done: types and `validateAutoBlockingRules` in `src/domain/autoBlocking.ts`, `requiredLayoverSeconds` in `blocking.ts`, `autoBlocking` on `BlockingScenario`, backup schema 8 (versions 1 to 7 still import), and ID remapping in Scenario copy, duplicate and import. AB2 is done: the pure engine in `src/domain/autoBlocking.ts` (`defaultAutoBlockingRules`, `buildAutoBlocks`, `describeBreakRule`, `summarizeAutoBlockingRules`, `measureBuiltBlocks`, `checkAgainstBuiltBlocks`, `autoBlockingEditedCount`); its tests reproduce `synthetic-check.py`. AB3 is done: `BlockingApplicationService` has `getAutoBlockingSetup`, `previewAutoBlocking`, `measureAutoBlockingSource`, `getAutoBlockingStatus` and `createAutoBlockingScenario` (ports in `ports.ts`), and `main.tsx` supplies `listNodes`, `listRoutes` and `listProjectScenarios`. AB4 is done: "Build blocks automatically…" in the Blocking actions menu opens `src/ui/blocking/AutoBlockingDialog.tsx`; a Blocking Scenario with `autoBlocking` shows the "Built automatically" note with "Build again…".

- 2026-11-11: Trip review and runtime reconciliation (Decisions 0071 to 0075; plan `docs/implementation/trip-review-and-runtime-reconciliation.md`, R1 to R12) is implemented: one review table for Regenerate and Change pattern with per-trip outcomes, Skip, a Why panel and fixes with their cost (`diagnoseAnchor`, `explainTripProblem`); changed-trip marks and status line; reviewed band pairing for Fill and Copy; Compare patterns with Use this value for. Interface text follows the no-explanatory-text rule in `docs/ui-conventions.md`. Two golden-project specs in `segment-runtime-fill.spec.ts` time out under eight parallel workers (also before this work); run them at four workers or fewer.
- 2026-11-21: Direction names (Decision 0088; plan `docs/implementation/direction-names.md`; closeout `docs/implementation/direction-names-closeout.md`) is implemented through DX on branch `claude/sweet-allen-m3vw3x`; Gate C (user naming of the Federal BRT directions) is open. Unit tests: 105 files, 1781 tests; browser suite: 406 passed, 3 skipped. Route details has Outbound name and Inbound name fields; the name is display text in `RouteDirection.name` and the group stays the identity. No stored-data change.
- 2026-11-20: Route stops table (Decision 0087; plan `docs/implementation/route-stops-table.md`; closeout `docs/implementation/route-stops-table-closeout.md`) is implemented through RX on branch `claude/sweet-allen-m3vw3x`; Gate C (user split of the Federal BRT stops) is open. Unit tests: 105 files, 1775 tests; browser suite: 404 passed, 3 skipped. A Stops section on the Route tab lists the Route's stop records with direction usage, and adds Split by direction, Split all shared stops, Delete, Merge, a Route-wide location import, and a link notice with Undo link in the Stops drawer. No stored-data change.
- 2026-11-20: Stop schedule export and stop locations (Decisions 0084 to 0086; plan `docs/implementation/stop-schedule-and-locations.md`; closeout `docs/implementation/stop-schedule-and-locations-closeout.md`) are implemented on branch `claude/sweet-allen-m3vw3x` and await user acceptance. Trips Actions → Export stop schedule CSV… writes the wide STOPS-style file; the Stops drawer's Show locations expansion and Import stop locations… add stop and timepoint locations; the Stop trips drawer adds Spacing (Equal / By distance) and 1 s rounding. Backup schema 16; Dexie stays 15. Unit tests: 103 files, 1746 tests; browser suite: 397 passed, 2 skipped. Gate B (user review of Federal locations and the export) is still open.
- 2026-11-16: Route stops and stop trips (Decision 0079; plan `docs/implementation/stop-trips.md`, ST1 to ST7; closeout `docs/implementation/stop-trips-closeout.md`) is implemented and awaits user acceptance. Routes have stops between timepoints (`RouteStopSet`, Dexie 11 table `routeStopSets`, backup schema 13 with `Node.stopCode`); stop times are derived from Trip timepoint times by timing rule and rounded down, never stored. Route tab: pattern Actions → Stops… drawer. Trips tab: Actions → Stop trips… drawer and Export trips with stops CSV. Unit tests: 93 files, 1526 tests; browser suite: 372 passed, 2 skipped.
- 2026-11-16: Timepoint stop IDs per pattern (Decision 0080, supersedes Decision 0079 item 12). `Node.stopCode` and the Nodes table's Stop ID column are removed; a timepoint's stop ID is stored per pattern point in `RouteStopSet.timepointStopCodesByPatternId`, edited on the timepoint rows of the Stops drawer, and filled or copied between patterns of the same direction. Dexie 12 (no store change; moves existing Node stop IDs onto the pattern points), backup schema 14 (a version 13 file's Node stop IDs are moved on import).
- 2026-11-18: Undo and working context (Decision 0081; plan `docs/implementation/undo-and-context.md`; closeout `docs/implementation/undo-and-context-closeout.md`) is implemented through FX6 and closed out (FX10) on branch `claude/vibrant-sagan-6v2g57`. Every High-risk destructive command stores a restore point (Dexie 13, tables `restorePoints` and `restorePointPayloads`, not in backups; backup schema stays 14) and can be undone from its notice, the Project menu, or Undo history; a deleted project can be restored from the empty state. The scope bar carries the context line Project › Scenario › Trip profile › Blocking scenario; Trips, Blocking, and Costing share one working Trip profile and Blocking scenario, remembered on the device; Costing's basis is Blocked or Estimated. FX7 followed: Trips record a runtime inputs signature and are stale only when the assigned profile's inputs differ (Dexie 14, backup schema 15). FX8 followed: Regenerate, the start-time edit, Change pattern, and Shift Done store restore points in their own retention group, the Trips menu offers "Undo/Redo {label}" for the newest one in view, and the one-step regeneration undo store is deleted (Dexie 15). Next: FX9 (scenario lock) is decided after the context line has been in use.
- 2026-11-12: Blocking summary surface (Decision 0076; plan `docs/implementation/blocking-summary-surface.md`, BSS1 to BSS5) is implemented and awaits user acceptance. Blocking summary (collapsible, first on the Blocking tab) holds the day figures and Blocks table and carries the Blocking scenario field menu (scenario list and commands) and Blocks actions; the Blocking scope bar is Route, Trip profile, Day with no Actions menu. The Trips Blocking scenario menu gained New, Duplicate, Rename, and Delete through the shared `useBlockingScenarioCommands` (`src/ui/blocking/blockingScenarioCommands.tsx`). Specs reach these controls through `tests/ui/support/ui.ts` (`blockingScenarioMenu`, `chooseBlockingScenario`, `selectedBlockingScenarioName`, `blockingScenarioNames`, `region(page, 'blockingSummary')`).

- 2026-10-30: The Blocking minimum layover can be set per direction (Decision 0050): `MinimumLayoverRules` (`outbound`/`inbound`), the direction of the preceding Trip picks the rule, an unknown direction takes the larger requirement, and a stored single rule reads as both directions. The dialog opens with "Same for both directions" checked.
