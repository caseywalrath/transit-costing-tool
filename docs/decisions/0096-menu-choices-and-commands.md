# Decision 0096: Choices and commands in menus

- Status: Accepted and implemented (2026-12-04)
- Date: 2026-12-04
- Amends: Decision 0082 item 1 (what a switcher menu holds, and how it looks); `docs/ui-conventions.md` ("Choosers")
- Related: Decision 0095 (the sort row), Decision 0093 item 3 (list sorting)

## Context

In the Project and Scenario menus the "New …" commands sat inside the same group as the list of projects or scenarios, with no separator, and every row was the same bordered button. A planner could not tell a project name from a command except by its wording. The Trip profile and Blocking scenario menus already put their commands in a separate group. Review also found that the ✓ of the open item indented its label, so labels did not line up, and that "Export open scenario as GTFS feed…" ran past the edge of the menu.

## Decision

1. **Structure.** In every switcher menu the choices come first, then a separator, then the commands. The Project menu moves "New project…" and "New project from GTFS feed…" out of the Projects group into the command group with "Rename project…". The Scenario menu does the same for "New scenario…" and "New scenario from GTFS feed…".
2. **Look.** A choice (a `menuitemradio`) is a flat row: no border, a light hover tint, and the existing accent highlight for the open item. A command (`menuitem`) keeps the bordered button. The rule is by role, so it applies to every menu. The segmented sort row (Decision 0095) is unaffected. The highlight style keeps its accent bar.
3. **Aligned labels.** Every choice reserves the ✓ column (`menu-check`), empty when it is not checked, so labels line up. This also applies to checkbox items.
4. **Add icon.** `MenuItem.icon: 'add'` draws a "+" before a command's label. When any item of a group has an icon, every item of that group reserves the icon column. Used on the "New …" and "Add routes from GTFS feed…" commands of the Project, Scenario, Trip profile, Blocking scenario and Route menus.
5. **Scrolling list.** `MenuGroup.scroll` puts the group's items in a box of about eight rows (`max-height: min(280px, 40vh)`), so a ninth row shows in part. The group's label stays above the box and the commands below it stay in view. The checked item is scrolled to the middle of the box (the box only, never the page) when the menu opens and again when a re-sort moves it. Opening by ArrowDown or ArrowUp focuses the first or last entry, and the browser scrolls that entry into view. Arrow keys scroll the box through the browser's focus scrolling. The focus ring is drawn inside the rows (`outline-offset: -2px`) so the box does not clip it, a long name wraps, and the box never scrolls sideways. Set on the Projects, Scenarios, Profiles and Blocking scenarios groups.
6. **Long labels.** The GTFS commands and the two GTFS exports wrap (`wrapLabel`) instead of overflowing the menu.
7. No stored-data change.

## Consequences

- A spec that reads a list's items should scope to the list group or to `.action-menu-scroll`, not to the whole menu (`list-sort.spec.ts` shows both).
- Every menu changes look: choices lose their borders. A menu of choices only (the View menu's checkboxes, the Runtime actions radio items) keeps its structure.
- The Route list and other lists are not scrolling boxes yet. A group opts in with `scroll: true`.

## Rejected alternatives

- **Structure only (separator).** Choices and commands would still look alike.
- **Flat rows in the four sorted menus only.** It leaves the other menus inconsistent with them.
- **A wider menu for long labels.** The notes under "Back up project" would stretch the menu to its maximum width.
