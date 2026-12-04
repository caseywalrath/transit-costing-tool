# Decision 0095: Sort row in list menus

- Status: Accepted and implemented (2026-12-04)
- Date: 2026-12-04
- Amends: Decision 0093 item 3.4 (where the sort choice is made); `docs/ui-conventions.md` ("List sorting")
- Related: Decision 0082 (choosers, menu type-ahead), Decision 0059 (segmented controls)

## Context

Decision 0093 item 3 added a "Sort by" group of two radio items (Name, Recently used) at the top of the Project, Scenario, Trip profile, and Blocking scenario menus. The user found the in-line items unrefined. Problems found in review:

1. Type-ahead (Decision 0082) matched the two sort items, so typing "R" or "N" could leave the list.
2. The sort items were the first arrow-key stops, and ArrowDown from the trigger landed on a setting.
3. Decision 0082 says a chooser holds the choices and the commands on the chosen item. A view setting is neither.
4. The group cost three rows in every menu.

## Decision

1. The sort choice is a **segmented row** at the top of each of the four menus: the caption "Sort by" and a two-segment control, **Name | Recent**. The segments' accessible names are "Name" and "Recently used".
2. The row is a menu capability, not a list feature: `MenuGroup.segments` (`MenuSegments` in `src/ui/menuItems.tsx`) draws a row of two to four exclusive choices. `sortByGroup` returns a group with no items and one `segments` value.
3. Choosing a segment keeps the menu open, so the list re-sorts in view. The menu closes by the usual routes (Escape, an outside click, choosing an item).
4. Semantics: the row is a `group` named "Sort by"; each segment is a `menuitemradio` button (`data-menu-segment`), so the menu's required children stay valid.
5. Keyboard:
   - ArrowDown from the trigger opens on the first listed item, not on the row (`menuEntries`). A menu with no enabled item besides the row (an empty list) opens on the row's checked segment.
   - The row is one arrow-key stop, its checked segment. ArrowUp from the first item reaches it, and ArrowDown leaves it.
   - Left and Right move to the other segment and choose it, wrapping. Home and End select the first and last segment while focus is in the row. From any other item, Home and End go to the first and last item of the menu (its commands included), not to the row.
   - Type-ahead skips the segments.
6. The stored data, `sortListItems`, `useListSort`, the device preferences (`list-sort.v1`, `recent-use.v1`), the default (Name), and the sort rules of Decision 0093 items 3.1 to 3.3 and 3.5 to 3.7 are unchanged.
7. No database, backup, or restore-point change.

## Consequences

- Specs that list a sorted menu's radios must skip `[data-menu-segment]` or scope to the list's group (`blockingScenarioNames`, the Project and Scenario menu spec in `app-shell.spec.ts`).
- A sort segment click does not close the menu, so a spec that chooses a sort and then reopens the menu presses Escape first (`chooseSort` in `list-sort.spec.ts`).
- Another menu can use `segments` for a view setting without adding fake items.

## Rejected alternatives

- **Recent items pinned above the full list, with no setting.** It reverses Decision 0093 item 3 and needs a threshold so short lists stay plain. Not chosen.
- **A sort icon that cycles or opens a popover.** Hidden state and low discoverability.
- **A "Sort by" submenu.** The app has no flyout primitive; flyouts are poor on touch and keyboard.
- **A filter box.** A separate feature; it would replace type-ahead. Not part of this change.
