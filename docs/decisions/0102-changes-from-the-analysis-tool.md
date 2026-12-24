# Decision 0102: Changes sent by the Transit Analysis Tool

- Status: Accepted and implemented (2026-12-24)
- Date: 2026-12-24
- Extends: Decision 0100 (linked pairs), Decision 0098 (routes from the Transit Analysis Tool)
- Related: Decision 0079 (stop sets), Decision 0085 (timepoint locations), Decision 0087 (Route stops), Decision 0089 (GTFS import), Decision 0101 (pattern lines), Decision 0037 (single writer)
- Plan: `v3/docs/plans/11-costing-link.md`, part 11c, in `caseywalrath/transit-analysis-tool`

## Context

With a linked pair (Decision 0100), trips and cost reach the Transit Analysis Tool, and nothing comes back. A planner changes lines and stops there, on a map, in a copy of a linked Route, and draws new Routes. Both had to be entered here again.

## Decision

1. **What is sent.** Send in the other application writes one record to the `changes` store of `mat3:link`, by link id. It replaces the record before it. For each side it holds:

   | Field | Content |
   |---|---|
   | `routes` | Each changed copy whole: per pattern its line (null when it is the same), its stops in order with miles and with marks for new, moved and renamed, and the stops that were removed. Each stop names the records here that it stands for |
   | `drawn` | Each Route that is not here: its `route_id` in the feed, number and name |
   | `feed` | Those Routes as a zipped GTFS file, or null |

   `linkRecord.ts` and `src/domain/analysisChanges.ts` have the shapes. `tests/fixtures/costing-link/changes.json` is the same file in both repositories.
2. **What changes here.** Lines and stops only. Trips, runtimes and Blocks that are here already never change.

   | Sent | Effect |
   |---|---|
   | A stop moved or renamed | The Route stop or timepoint changes on every pattern of the Scenario that has the same stop at the same place |
   | A stop added | It is placed between the two stops that it is between there. A Route stop that the Route has at that place is used again |
   | A stop removed | Its placement goes. A Route stop goes with its last placement. **A timepoint stays**, because Trips have times at it, and the review says so |
   | A line | It is stored by segment (Decision 0101) |
   | Miles between timepoints that have none | They are filled in |
   | Miles between timepoints that have some | Listed only where the line or one of the two timepoints changed, and off to begin with: miles are the planner's |
   | A new Route | It is added as **Add routes from GTFS feed** adds one (Decision 0089, level C). The Scenario keeps its days per year |

3. **When the review opens.**

   | Trigger | What must be loaded first |
   |---|---|
   | **Update** is pressed in the Analysis link drawer. It is there only while something was sent | The records of the Scenario it is for, read from storage |
   | The address has `#changes={link id}`, at start or on `hashchange`. The other application opens it on Send. The address is cleared as soon as it is read | The same |

   Both only in the tab that may write. A read-only tab leaves the address as it is, so a reload that makes the tab writable opens the review. The route guard (unsaved changes) runs before the dialog shows. When something else is asked for while the records are read, only the last one opens.
4. **The review.** One dialog for one Scenario, "Update {Scenario} from analysis tool". It lists each Route with a checkbox for each kind of change and the stops by name, then what stays as it is, then the new Routes. When the two sides are two Scenarios, the second review follows the first. When they are two Trip profiles of one Scenario, one review has both.
5. **Saving.** One write, with the restore point `applyAnalysisChanges`, so the notice has Undo. It works the review out again inside the transaction and refuses when it is not what the planner saw. After that, in this order:
   1. The pair is published again.
   2. In one transaction, what was sent for this Scenario is deleted, and the link says what was taken (`applied`): each Route that was taken whole, with the records that its new stops became and the `line` fingerprint it is now published with.

   The other application then shows the original again in place of its copy. It counts something as taken only while the pair is published with that fingerprint. After Undo here, the copy there is a change to send again.

   A Route of which a kind was left out does not count as taken. Miles that were left out and a timepoint that stayed do not keep it from counting.

   When the pair cannot be published, the changes are saved all the same. New Routes are still named as taken, so that they are not added twice. Changed ones can be sent again, and nothing is left to change in them.
6. **A handoff becomes a link.** The record of Decision 0098 may also have `analysis` (the project there) and `routes` (which Route of the feed is which there). When such a handoff is imported as a new Project, a link is made of the first Trip profile, as the proposed side, before the Project opens. When that fails, the Project is one like any other. A project there that already has a link sends neither field.
7. **Something that can never be taken.** When the Scenarios that changes are for are gone, opening the review deletes what was sent and says that nothing waits. The other application still has it.
8. No stored-data change beyond Decision 0101 and no backup change. `applied` and the two fields of the handoff are optional, so version 1 of both records stays.

## Consequences

- Stop times between timepoints follow by themselves, because they are derived.
- Miles that are taken over change miles and cost, not runtimes.
- Something that is changed on both sides is not merged. What was sent for a stop or a line takes the place of what is here. Whatever was not changed there is not touched.
- Added Routes have no Blocks, so a fully blocked side is not fully blocked any more until they are blocked, and its cost comes from the estimate.

## Verification

- `src/domain/analysisChanges.test.ts`: each kind, and what stays.
- `src/application/link/analysisChangesService.test.ts`: the contract file, order of writing, refusal, a pair that cannot be published, Scenarios that are gone, two sides in one Scenario.
- `src/persistence/linkStore.test.ts`: the transaction.
- `tests/ui/analysis-link.spec.ts`, `tests/ui/analysis-handoff.spec.ts`: the review from the drawer and from the address, Undo, and the link of a handoff.
- Both applications together at one address, by hand: change, Send, review, Update here, Update there, Undo here.
- A public feed of a whole agency, by hand: 142 Routes, 11 service days, 108,334 Trips. **Open in analysis tool** takes about 90 seconds, most of it reading the Trips several times. The longest pause while typing with a pair open was 0.9 seconds. Before, it did not finish: the Trips section searched all Trips of the Scenario for each Trip on a Block, and the Blocking summary built an index of all Trips for each Block. Both now use one index.

## Alternatives considered

- **Sending a whole feed and importing it over the Route.** Trips and Blocks would be replaced, and what the planner set here would be lost.
- **Removing a timepoint with its times.** Runtimes are entered between timepoints. Taking one out is a decision for the pattern editor.
- **Applying without a review.** A Scenario that someone has costed must not change on its own.
