// Takes over what was changed and drawn in the Transit Analysis Tool and sent here (Decision 0102): a review of one Scenario at a time, and
// one write of what the planner chose, with a restore point. Trips, runtimes and Blocks that are here already never change.

import { ANALYSIS_CHANGE_KINDS, applyAnalysisChanges, type AnalysisChangeKind, type AnalysisRouteReview, type SentRoute } from '../../domain/analysisChanges';
import { planFeedDays } from '../../domain/gtfs/scenarioFromFeed';
import type { GtfsTables } from '../../domain/gtfs/feedTables';
import { newId } from '../../domain/ids';
import type { ScenarioRecords } from '../../domain/project';
import type { EntityId } from '../../domain/types';
import { addFeedRoutes, readFeedTables } from '../gtfs/gtfsImportService';
import type { RouteDefinitionRepository } from '../ports';
import { SIDE_NAMES, type AppliedRoute, type LinkChanges, type LinkSide, type SentName, type SideName } from './linkRecord';
import type { LinkStore } from './linkService';

/** What waits for one Scenario. */
export interface AnalysisChangesReview {
  linkId: string;
  /** Of what was sent. */
  changesId: string;
  scenario: { id: EntityId; name: string };
  /** The sides that are this Scenario: both, when they are two Trip profiles of it. */
  sides: SideName[];
  /** The Trip profile to open with it. */
  tripProfileId: EntityId;
  routes: AnalysisRouteReview[];
  drawn: SentName[];
}
/** By `from`, the id in the other application. */
export interface ChosenChanges {
  kinds: ReadonlyMap<string, ReadonlySet<AnalysisChangeKind>>;
  drawn: ReadonlySet<string>;
}
export interface TakenChanges {
  projectId: EntityId;
  scenarioId: EntityId;
  tripProfileId: EntityId;
  /** The first Route that changed. Undefined when nothing did. */
  routeId: EntityId | undefined;
  /** Whether another Scenario is still to be gone through. */
  more: boolean;
}

export interface AnalysisChangesCommands {
  /** The first Scenario that something waits for. Undefined when nothing does, or its Scenario is gone. */
  review(linkId: string): Promise<AnalysisChangesReview | undefined>;
  take(review: AnalysisChangesReview, chosen: ChosenChanges): Promise<TakenChanges>;
}

const STALE = 'The scenario or the changes are no longer as shown. Close this and open it again.';
/** What stays because Trips need it does not keep a change from being taken over whole. */
const isWhole = ({ changes, kept }: AnalysisRouteReview, kinds: ReadonlySet<AnalysisChangeKind>): boolean =>
  kept.every(({ reason }) => reason === 'timepoint') && changes.every(({ kind }) => kinds.has(kind) || kind === 'missingMiles' || kind === 'otherMiles');

export interface AnalysisWrite {
  scenarioId: EntityId;
  /** The Route that the restore point names. */
  routeId: EntityId | undefined;
  sent: SentRoute[];
  /** The review that the planner saw. */
  expected: AnalysisRouteReview[];
  chosen: ChosenChanges;
  feeds: Array<{ tripProfileId: EntityId; tables: GtfsTables; drawn: SentName[] }>;
}

/** The one write. It is a command of its own so that `restorePointCoverage.ts` can record it: the recorder's transaction cannot wait for a feed or for the shared database. */
export class AnalysisChangesWriter {
  constructor(private readonly repository: Pick<RouteDefinitionRepository, 'updateScenarioRecords'>, private readonly now: () => Date = () => new Date()) {}

  /** Gives what was taken over whole, for the other application, and the Routes that were added. */
  async applyAnalysisChanges(write: AnalysisWrite): Promise<{ applied: AppliedRoute[]; addedRouteIds: EntityId[] }> {
    const now = this.now().toISOString();
    let done: { applied: AppliedRoute[]; addedRouteIds: EntityId[] } | undefined;
    await this.repository.updateScenarioRecords(write.scenarioId, (current) => {
      const { routes } = applyAnalysisChanges(current, write.sent, () => true, newId, now);
      if (JSON.stringify(routes) !== JSON.stringify(write.expected)) throw new Error(STALE);
      const { records, made } = applyAnalysisChanges(current, write.sent, (from, kind) => write.chosen.kinds.get(from)?.has(kind) ?? false, newId, now);
      done = { applied: write.sent.flatMap(({ id, from, mark }, index) => (isWhole(routes[index], write.chosen.kinds.get(from) ?? new Set()) ? [{ route: id, from, mark, stops: made[from] ?? {} }] : [])), addedRouteIds: [] };
      let next: ScenarioRecords = records;
      for (const { tripProfileId, tables, drawn } of write.feeds) {
        // The Scenario keeps its own days per year. A holiday of the feed is no day of its own.
        const options = { tables, routeIds: drawn.map(({ id }) => id), fileName: 'Transit Analysis Tool', now, keepExtraHolidayDays: false };
        const added = addFeedRoutes(next, tripProfileId, undefined, options, planFeedDays(options));
        for (const { route } of added.report.translation.routes) {
          const own = drawn.find(({ id }) => id === route.gtfsRouteId);
          done.addedRouteIds.push(route.id);
          if (own) done.applied.push({ route: route.id, from: own.from, mark: own.mark, stops: {} });
        }
        next = added.records;
      }
      return next;
    });
    if (!done) throw new Error('The changes were not saved.');
    return done;
  }
}

export class AnalysisChangesService implements AnalysisChangesCommands {
  constructor(
    private readonly store: Pick<LinkStore, 'links' | 'published' | 'changes' | 'finish'>,
    private readonly getScenarioRecords: (id: EntityId) => Promise<ScenarioRecords | undefined>,
    private readonly writer: Pick<AnalysisChangesWriter, 'applyAnalysisChanges'>,
    /** Publishes the pair again. The other application must never be told that something was taken before it can see it. */
    private readonly publish: (linkId: string) => Promise<void>,
  ) {}

  async review(linkId: string): Promise<AnalysisChangesReview | undefined> {
    const found = await this.next(linkId);
    if (found) return this.reviewOf(linkId, found);
    // Its Scenarios are gone. It would wait for ever, and it is still in the other application.
    const sent = await this.store.changes(linkId);
    if (sent) await this.store.finish(linkId, sent.id, SIDE_NAMES, []);
    return undefined;
  }

  async take(review: AnalysisChangesReview, chosen: ChosenChanges): Promise<TakenChanges> {
    const { linkId, sides, scenario } = review;
    const found = await this.next(linkId);
    if (!found || found.sent.id !== review.changesId || found.records.scenario.id !== scenario.id) throw new Error(STALE);
    const { sent, records } = found;
    const feeds = await Promise.all(found.sides.map(async ({ name, side }) => {
      const own = sent[name]!;
      const drawn = own.drawn.filter(({ from }) => chosen.drawn.has(from));
      return own.feed && drawn.length ? [{ tripProfileId: side.tripProfile.id, tables: await readFeedTables(new Uint8Array(own.feed), drawn.map(({ id }) => id)), drawn }] : [];
    }));
    const changed = review.routes.filter(({ from, changes }) => changes.some(({ kind }) => chosen.kinds.get(from)?.has(kind)));
    const { applied, addedRouteIds } = await this.writer.applyAnalysisChanges({
      scenarioId: scenario.id, routeId: changed.length === 1 && !feeds.flat().length ? changed[0].routeId : undefined,
      sent: found.sides.flatMap(({ name }) => sent[name]!.routes), expected: review.routes, chosen, feeds: feeds.flat(),
    });
    const taken = { projectId: records.scenario.projectId, scenarioId: scenario.id, tripProfileId: review.tripProfileId, routeId: changed[0]?.routeId ?? addedRouteIds[0], more: false };
    // The changes are saved from here on, so nothing below may say otherwise.
    try {
      const published = await this.publish(linkId).then(() => this.store.published(linkId)).catch((error: unknown) => { console.error('The pair could not be published after its changes were saved.', error); return undefined; });
      const lineOf = (routeId: string) => SIDE_NAMES.flatMap((name) => published?.[name]?.routes ?? []).find(({ id }) => id === routeId)?.marks.line;
      // An added Route is always told of: sent again, it would be added twice. A changed one that was not published can be sent again, and has nothing left to change.
      const told = applied.flatMap((one) => { const line = lineOf(one.route); return addedRouteIds.includes(one.route) ? [one] : line === undefined ? [] : [{ ...one, line }]; });
      await this.store.finish(linkId, sent.id, sides, told);
      return { ...taken, more: Boolean(await this.next(linkId)) };
    } catch (error) {
      console.error('The Transit Analysis Tool could not be told of the changes.', error);
      return taken;
    }
  }

  /** The sides of the first Scenario that something waits for and that is still here. */
  private async next(linkId: string): Promise<{ sent: LinkChanges; records: ScenarioRecords; sides: Array<{ name: SideName; side: LinkSide }> } | undefined> {
    const [link, sent] = [(await this.store.links()).get(linkId), await this.store.changes(linkId)];
    if (!link || !sent) return undefined;
    const waiting = SIDE_NAMES.flatMap((name) => { const side = link[name]; return side && sent[name] ? [{ name, side }] : []; });
    for (const { side } of waiting) {
      const records = await this.getScenarioRecords(side.scenario.id);
      const sides = waiting.filter((one) => one.side.scenario.id === side.scenario.id && records?.tripProfiles?.some((profile) => profile.id === one.side.tripProfile.id));
      if (records && sides.length) return { sent, records, sides };
    }
    return undefined;
  }

  private reviewOf(linkId: string, { sent, records, sides }: NonNullable<Awaited<ReturnType<AnalysisChangesService['next']>>>): AnalysisChangesReview {
    const routes = sides.flatMap(({ name }) => sent[name]!.routes);
    return {
      linkId, changesId: sent.id, scenario: { id: records.scenario.id, name: records.scenario.name }, sides: sides.map(({ name }) => name), tripProfileId: sides[0].side.tripProfile.id,
      routes: applyAnalysisChanges(records, routes, () => true, newId, '').routes, drawn: sides.flatMap(({ name }) => sent[name]!.drawn),
    };
  }
}

/** Everything but other miles between timepoints: those are the planner's own figures (Decision 0102). */
export function chosenAtFirst({ routes, drawn }: Pick<AnalysisChangesReview, 'routes' | 'drawn'>): ChosenChanges {
  return { kinds: new Map(routes.map(({ from }) => [from, new Set(ANALYSIS_CHANGE_KINDS.filter((kind) => kind !== 'otherMiles'))])), drawn: new Set(drawn.map(({ from }) => from)) };
}
