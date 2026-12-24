# Decision 0098: Routes sent by the Transit Analysis Tool

- Status: Accepted and implemented (2026-12-24)
- Date: 2026-12-24
- Extends: Decision 0089 (GTFS import), level A
- Related: Decision 0037 (one tab writes), Decision 0090 (GTFS export)
- Other side: `v3/src/costingTool.ts` in `caseywalrath/transit-analysis-tool`

## Context

A planner draws Routes and their frequencies in the Transit Analysis Tool and costs them here. A GTFS file already carries them, but the planner had to export it, find it, choose it in this application, select every Route and go through five steps. The annual service days were lost on the way: a feed holds dates, so 255 Weekdays came back as 261.

Both applications are published at one web address (`caseywalrath.github.io`). A browser gives pages of one address the same storage, so one can leave data for the other without a server.

## Decision

1. **One command there, one button here.** "Costing tool" in the other application's Export menu opens this application with the Routes in the GTFS import dialog, at its Review step. The planner presses Import. Nothing is written before that.
2. **What is passed (version 1).** The other application owns an IndexedDB database `mat3:costing` with one table, `sent`. The key is a random id. The value is:

   | Field | Content |
   |---|---|
   | `version` | `1` |
   | `name` | The name of the project there |
   | `feed` | The Routes as a zipped GTFS feed (`ArrayBuffer`) |
   | `annualDays` | `weekday`, `saturday`, `sunday`: whole numbers, 0 or more |

   It keeps one record at a time and then opens `/transit-costing-tool/#analysis={id}`. This application opens the database as it finds it. It never creates or upgrades it. A change to the record needs a new `version` and a change on both sides. A record of another version reads as absent.
3. **When a handoff is picked up.**

   | Step | Trigger | Must be loaded first |
   |---|---|---|
   | Look for the id in the address | The application is shown, or `hashchange`, or the tab becomes the writing one. Once per id | The session status is "active" (Decision 0037) |
   | Open the dialog | The record is read. Unsaved edits on the open tab ask first, as every other navigation does | The record |
   | Say that it is gone | No usable record under the id | — |
   | Clear the address and delete the record | The dialog closes, by Import or by Cancel | — |

   Until the dialog closes, a reload brings it back. A read-only tab does nothing and leaves the id in its address, so closing the other tab and reloading picks the Routes up. A handoff that arrives while a dialog is open gets a dialog of its own; an import that is being saved at that moment finishes and does not close the new dialog.
4. **How the dialog reaches Review by itself.** It passes the steps with every Route selected, the sender's annual days, Holiday at 0, and the usual options.

   | Step | Goes on when | Stops when |
   |---|---|---|
   | 1 Feed | The overview is read | The feed cannot be read |
   | 2 Routes | Skipped | The feed has no Routes |
   | 3 Days | The stop times are read and the plan is built | The stop times cannot be read, there is no plan, or the days have a problem (more than 365 in total) |
   | 4 Options | Skipped | The options have a problem |

   Back, Cancel reading, or choosing another file ends this. Another file makes it an ordinary import.
5. **Names.** The Project takes the sender's project name; " 2", " 3", … is added when a Project has that name, because the same Routes are sent again after each change. The Scenario is "Scenario 1", as in a new Project, not "Existing service": the Routes may be proposals.
6. **Always a new Project.** Updating Routes that were sent before would need Route ids that stay the same on both sides and a rule for edits made here. It is not part of this decision.
7. **Not passed.** Layover, deadhead and rates. The two applications define the percentages alike for layover (of revenue hours) and deadhead (of platform hours), but the Costing assumptions stay this application's input.
8. No stored-data change and no backup schema change.

## Consequences

- The estimated and blocked cost bases work on sent Routes as on any imported ones.
- It works only where both applications are published at one address. On a local development server, an address with `#analysis=` shows the notice that nothing is stored.
- The layout of the record is an interface between two repositories. `src/persistence/analysisHandoffStore.test.ts` and `tests/ui/analysis-handoff.spec.ts` write it the way the other application does, and that application's `v3/test/e2e/costingTool.spec.ts` checks what it writes.

## Verification

Both production builds were served from one local address. Five Routes with 1,330 trips went from the other application to an imported Project here: the same trips, and 255, 52 and 58 days. Sending again used the same browser tab.
