# Closeout: December 2026 Review Fixes (DRX)

- Plan: `docs/implementation/december-review-fixes.md`
- Decision: `docs/decisions/0093-december-review-fixes.md` (Accepted and implemented)
- Branch: `claude/exciting-ptolemy-8ag3bh`
- Date: 2026-12-03

## Result

All six items of Decision 0093 are implemented. No Dexie or backup schema change.

| Package | Commit | Model | Result |
|---|---|---|---|
| DR4 Estimate factors subtitle | `d85b41d` | Haiku | As planned |
| DR6 New trip profile | `befd809` | Haiku | As planned |
| DR2 Runtimes Pattern field | `5d43bdc` | Haiku, Opus fix | The toolbar wraps at 390 px (not in the plan); `workflow-section-layout` updated by Opus |
| DR1 Default cost basis | `824a91d` | Haiku | `ports.ts` added to the file list; 5 costing tests choose Blocked |
| DR3 List sorting | `6a95f12` | Sonnet | 6 specs scoped to the list group; 2 more choose Blocked (DR1 follow-up) |
| DR5a Loop cycles (domain) | `491337d` | Haiku, Opus fix | Costing source renamed `listRouteDirections` to avoid Compare's scenario-wide `listDirections` |
| DR5b Loop rows (UI) | `7ca96e6` | Sonnet | As planned |
| DRX review fixes | `790b69d` and the closeout commit | Opus | See below |

## Code review (`/code-review`, high)

| # | Finding | Severity | Outcome |
|---|---|---|---|
| 1 | Changing the Trip profile or Blocking scenario on Costing unmounted the Costing workspace until a new completeness read finished (lost view year, typed calculator values, scroll) | important | Fixed: the basis is resolved once per visit; the workspace stays mounted |
| 2 | The basis could switch between Blocked and Estimated without the planner choosing, when the Blocking scenario was changed on Costing | important | Fixed by the same change; Decision 0093 item 1.3 reworded |
| 3 | A Blocking scenario whose calculation is invalid (for example a Block on a removed service day) counted as complete | important | Fixed: `costingSourceFindings` is shared by the calculation and the completeness rule; new unit test |
| 4 | With storage blocked, the sort choice cannot be changed | nit | Not fixed; hand-off below |
| 5 | Changing the Trip profile read the context of the previous profile's Blocking scenario once | nit | Fixed: the basis waits for a Blocking scenario of the working profile |
| 6 | Loop rows followed generated IDs, not direction order | nit | Fixed: loops follow `RouteDirection.sequence` |
| 7 | Status lines and progress log not updated | nit | Fixed |

The first version of fix 1 resolved a provisional Estimated basis before the Blocking scenario list loaded. `costing-trip-profile-factors` caught the resulting switch to Blocked. The basis now waits for the Scenario's list (`blockingScenarioListFor`) instead.

## Verification

- Typecheck passes.
- Unit tests: 161 files, 2634 tests.
- Build passes.
- Full browser suite on `7ca96e6` (before the review fixes): 445 passed, 3 skipped, 6 failed. All 6 (`moved-row-marker`, `onboarding`, `pattern-change-undo`, `project-context-menu`, two `recalculation-capacity`) passed when rerun at 2 workers, 15 of 15. They are load-flaky, not regressions.
- After the review fixes: 18 Costing, context and preference specs, 103 passed. The final full-suite run is recorded in the progress log.
- Visual gates: G-DR2 and G-DR5b screenshots were sent to the user. The open native Pattern list (DR2) can only be checked in the user's browser.

## Process notes

- Sub-agents used `sed` (DR1, no content change), shell heredocs and Python (DR3) for some file writes, against `AGENTS.md`. Opus used a Python one-liner once to update four test expectations (DRX). All of those diffs were reviewed.
- Two sub-agents stopped correctly at file-list gaps (DR1 `ports.ts`, DR3 spec files). The plan should have listed the browser specs that count menu radios.
- Lessons recorded after the run (2026-12-03):
  - `AGENTS.md`: timing-dependent screen logic is not structural-class work; a code review follows each high-risk package; the full browser suite runs for changed defaults and shared menus.
  - `codex.md`: plan-writing rules (reproduce first, dependent tests found by search, shared names, high-risk packages) and the list of load-sensitive specs.
  - Decision 0094: the rules that became checks.
  - The editing rule (no shell writes to source files) is unchanged and waits for the user's choice between a hook and a reworded rule.

## Hand-offs

- Review finding 4: keep an in-memory sort choice in `src/ui/listSort.ts` for browsers without storage.
- The user confirms that the open Runtimes Pattern list stays inside the panel (G-DR2).
- None for the loop fixture: `seedLoopCostingFixture` gives Clockwise sequence 0 and Counter-clockwise sequence 1, which is the order the spec expects.
