// Publishes pairs for the Transit Analysis Tool (Decision 0100): a baseline and a proposed Trip profile with their Trips as a feed, and
// their hours and cost as Costing works them out. Reads only this application's data and writes only the shared store.

import type { CompareSideRequest, SideComputation } from '../compare/compareTypes';
import type { CostedSide } from '../compare/compareService';
import { costingAppliedRates } from '../../domain/costing';
import { resolveDayFactors } from '../../domain/estimatedCosting';
import type { ScenarioRecords } from '../../domain/project';
import { rowStamp } from '../../domain/restorePoints';
import type { EntityId, Project, Scenario, ServiceDayDefinition, Trip, TripProfile } from '../../domain/types';
import { sideFigures, type SideFigures } from './linkFigures';
import { LINK_BASES, LINK_DAYS, LINK_VERSION, SIDE_NAMES, type AppliedRoute, type CostingLink, type FigureGap, type LinkBasis, type LinkChanges, type LinkCost, type LinkDay, type LinkSide, type Named, type PublishedLink, type PublishedSide, type SideName } from './linkRecord';
import { ordinaryDays } from './linkSide';
import type { LinkEngine } from './linkWorkerClient';
import type { PackedSide } from './packLinkSide';

/** The shared database (Decision 0100 item 2). */
export interface LinkStore {
  links(): Promise<Map<string, CostingLink>>;
  published(id: string): Promise<PublishedLink | undefined>;
  /** Writes both in one transaction. `link` gets the stored link, which may hold what the other application wrote. When it gives none, nothing is written. */
  save(id: string, link: (current: CostingLink | undefined) => CostingLink | undefined, published: PublishedLink): Promise<void>;
  /** What was sent from there and has not been gone through (Decision 0102). */
  changes(id: string): Promise<LinkChanges | undefined>;
  /** Deletes the sides that were gone through and says what was taken, in one transaction. What was sent since stays. */
  finish(id: string, changesId: string, sides: readonly SideName[], applied: readonly AppliedRoute[]): Promise<void>;
  /** Calls when the other application, or another tab, has written. */
  subscribe(listener: () => void): () => void;
}

/** What publishing reads. */
export interface LinkSources {
  getProject(id: EntityId): Promise<Project | undefined>;
  getScenario(id: EntityId): Promise<Scenario | undefined>;
  getTripProfile(id: EntityId): Promise<TripProfile | undefined>;
  getScenarioRecords(id: EntityId): Promise<ScenarioRecords | undefined>;
  isBlockingScenarioComplete(scenarioId: EntityId, blockingScenarioId: EntityId): Promise<boolean>;
  costSides(request: { baseline: CompareSideRequest | null; proposed: CompareSideRequest | null }): Promise<{ baseline: CostedSide | null; proposed: CostedSide | null }>;
}

export interface PairRequest { existing: CompareSideRequest | null; proposed: CompareSideRequest }

/** A pair as the drawer shows it. */
export interface LinkedPair { id: string; link: CostingLink; published: PublishedLink | undefined; sent?: LinkChanges | undefined }

/** Routes that a project of the other application handed over, and the Project they became (Decision 0102). */
export interface HandedProject {
  analysis: Named;
  projectId: EntityId;
  side: CompareSideRequest;
  applied: AppliedRoute[];
}

export interface LinkCommands {
  /** Publishes the pair and gives its link id: that of the link that these two Trip profiles already have, or a new one. */
  open(projectId: EntityId, pair: PairRequest): Promise<string>;
  /** Links a Project that was made of a handoff with the project that it came from. */
  link(handed: HandedProject): Promise<void>;
  /** Publishes the pairs that may have changed: those with a side in the open Scenario, and those that lost a side or gained a name. */
  refresh(openScenarioId: EntityId | undefined): Promise<void>;
  /** The pairs that a Trip profile is in. */
  pairsOf(tripProfileId: EntityId): Promise<LinkedPair[]>;
  subscribe(listener: () => void): () => void;
}

const COMPARE_SIDE = { existing: 'baseline', proposed: 'proposed' } as const;
/** GTFS needs an address and a time zone of the agency. No one sees either. */
const AGENCY = { url: 'https://example.org/', timezone: 'Etc/UTC' };
const percent = (fraction: number | undefined): number | null => (fraction === undefined ? null : Number((fraction * 100).toFixed(8)));

const REFUSALS: Partial<Record<string, FigureGap>> = { rateMissing: 'rate', layoverFactorMissing: 'layover', noEligibleBlocks: 'blocks' };
/** Why a costed side has no figures. A side without Trips has none to miss. */
function gapOf(result: SideComputation): FigureGap | null {
  if (result.status === 'ok' || result.error.detail === 'noTrips') return null;
  return REFUSALS[result.error.detail ?? ''] ?? 'invalid';
}

interface ReadSide { side: LinkSide; records: ScenarioRecords; packed: PackedSide }
interface CostedFigures { figures: SideFigures | null; gap: FigureGap | null }

export class LinkService implements LinkCommands {
  private engine: LinkEngine | undefined;
  /** One at a time, so that a pair is never published twice at once and an older reading never lands on a newer one. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: LinkStore,
    private readonly sources: LinkSources,
    private readonly createEngine: () => LinkEngine,
    private readonly newId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  dispose(): void {
    this.engine?.dispose();
    this.engine = undefined;
  }

  subscribe(listener: () => void): () => void { return this.store.subscribe(listener); }

  open(projectId: EntityId, pair: PairRequest): Promise<string> {
    return this.queue(async () => {
      const [project, existing, proposed] = await Promise.all([this.sources.getProject(projectId), this.sideOf(pair.existing), this.sideOf(pair.proposed)]);
      if (!project || !proposed || (pair.existing && !existing)) throw new Error('The chosen Trip profiles are no longer in this Project.');
      const links = await this.store.links();
      const same = (left: LinkSide | null, right: LinkSide | null) => left?.tripProfile.id === right?.tripProfile.id && left?.scenario.id === right?.scenario.id;
      const known = [...links].find(([, link]) => link.costing.id === projectId && same(link.existing, existing) && same(link.proposed, proposed));
      const id = known?.[0] ?? this.newId();
      const link: CostingLink = { version: LINK_VERSION, analysis: null, taken: null, ...known?.[1], costing: { id: project.id, name: project.name }, existing, proposed };
      await this.publish(id, link, { analysis: null });
      return id;
    });
  }

  link({ analysis, projectId, side, applied }: HandedProject): Promise<void> {
    return this.queue(async () => {
      const [project, proposed] = await Promise.all([this.sources.getProject(projectId), this.sideOf(side)]);
      if (!project || !proposed) throw new Error('The imported Project could not be read.');
      await this.publish(this.newId(), { version: LINK_VERSION, analysis, costing: { id: project.id, name: project.name }, existing: null, proposed, taken: null, applied }, { analysis, applied });
    });
  }

  /** Publishes one pair as it is stored now. */
  republish(id: string): Promise<void> {
    return this.queue(async () => {
      const link = (await this.store.links()).get(id);
      if (link) await this.publish(id, link);
    });
  }

  refresh(openScenarioId: EntityId | undefined): Promise<void> {
    return this.queue(async () => {
      const errors: unknown[] = [];
      // A pair that cannot be published does not keep the others from it.
      for (const [id, link] of await this.store.links()) await this.refreshOne(id, link, openScenarioId).catch((error) => { errors.push(error); });
      if (errors.length) throw errors[0];
    });
  }

  private async refreshOne(id: string, link: CostingLink, openScenarioId: EntityId | undefined): Promise<void> {
    const [project, existing, proposed, published] = await Promise.all([this.sources.getProject(link.costing.id), this.current(link.existing), this.current(link.proposed), this.store.published(id)]);
    // A link that a project file brought to a browser without its Project: there is nothing to say, and nothing is lost.
    if (!project && !published) return;
    const isOpen = SIDE_NAMES.some((name) => link[name]?.scenario.id === openScenarioId);
    const moved = !published || SIDE_NAMES.some((name) => link[name] && Boolean(published[name]?.removed) !== !(project && { existing, proposed }[name]));
    const renamed = (project && project.name !== link.costing.name) || (existing && rowStamp(existing) !== rowStamp(link.existing)) || (proposed && rowStamp(proposed) !== rowStamp(link.proposed));
    if (isOpen || moved || renamed) await this.publish(id, link);
  }

  async pairsOf(tripProfileId: EntityId): Promise<LinkedPair[]> {
    const own = [...await this.store.links()].filter(([, link]) => SIDE_NAMES.some((name) => link[name]?.tripProfile.id === tripProfileId));
    return Promise.all(own.map(async ([id, link]) => ({ id, link, published: await this.store.published(id), sent: await this.store.changes(id) })));
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work, work);
    this.last = next.catch(() => undefined);
    return next;
  }

  /** The names of a side as they are now, or null when its Scenario or Trip profile is gone. A Blocking scenario that is gone is no longer part of it. */
  private async current(side: LinkSide | null): Promise<LinkSide | null> {
    return side && this.sideOf({ scenarioId: side.scenario.id, tripProfileId: side.tripProfile.id, blockingScenarioId: side.blockingScenario?.id ?? null });
  }
  private async sideOf(request: CompareSideRequest | null): Promise<LinkSide | null> {
    if (!request) return null;
    const [scenario, tripProfile] = await Promise.all([this.sources.getScenario(request.scenarioId), this.sources.getTripProfile(request.tripProfileId)]);
    if (!scenario || !tripProfile || tripProfile.scenarioId !== scenario.id) return null;
    const blocking = request.blockingScenarioId === null ? undefined
      : (await this.sources.getScenarioRecords(scenario.id))?.blockingScenarios?.find((item) => item.id === request.blockingScenarioId && item.tripProfileId === tripProfile.id);
    return {
      scenario: { id: scenario.id, name: scenario.name }, tripProfile: { id: tripProfile.id, name: tripProfile.name },
      blockingScenario: blocking ? { id: blocking.id, name: blocking.name } : null,
    };
  }

  /** `fresh` is the other application's part of a link that is not stored. Without it, such a link is not made. */
  private async publish(id: string, link: CostingLink, fresh?: Pick<CostingLink, 'analysis' | 'applied'>): Promise<void> {
    const before = await this.store.published(id);
    const project = await this.sources.getProject(link.costing.id);
    const sides = { existing: project ? await this.current(link.existing) : null, proposed: project ? await this.current(link.proposed) : null };
    const { costs, cost } = await this.costsOf(sides);
    const year = cost?.year ?? this.now().getFullYear();
    const published: PublishedLink = { version: LINK_VERSION, cost, existing: null, proposed: null };
    const read: Partial<Record<SideName, ReadSide>> = {};
    for (const name of SIDE_NAMES) {
      const side = sides[name];
      if (!side) {
        // It keeps what it last said, and says that it is gone.
        if (link[name]) published[name] = { ...before?.[name] ?? EMPTY_SIDE, removed: true };
        continue;
      }
      const records = await this.sources.getScenarioRecords(side.scenario.id);
      if (!records) throw new Error(`The Scenario ${side.scenario.name} could not be read.`);
      this.engine ??= this.createEngine();
      const packed = await this.engine.build(records, {
        tripProfileId: side.tripProfile.id, year, agency: { name: project?.name ?? '', ...AGENCY },
        blockingScenarioId: costs.blocks[name].figures ? side.blockingScenario?.id ?? null : null,
      });
      read[name] = { side, records, packed };
      published[name] = publishedSide(packed, { blocks: costs.blocks[name], estimate: costs.estimate[name] });
    }
    // Days of the year that this application counts apart are part of an ordinary type of day in the other one.
    const own = read.proposed ?? read.existing;
    if (cost && own) cost.days = daysOf(cost.serviceDays, own.records.trips.filter((trip) => trip.tripProfileId === own.side.tripProfile.id));
    published.cost = cost && { year: cost.year, perHour: cost.perHour, layoverPercent: cost.layoverPercent, deadheadPercent: cost.deadheadPercent, days: cost.days };

    const named: Pick<CostingLink, 'costing' | 'existing' | 'proposed'> = {
      costing: project ? { id: project.id, name: project.name } : link.costing, existing: sides.existing ?? link.existing, proposed: sides.proposed ?? link.proposed,
    };
    const stored = (await this.store.links()).get(id);
    if (before && stored && samePublication(before, published) && rowStamp({ costing: stored.costing, existing: stored.existing, proposed: stored.proposed }) === rowStamp(named)) return;
    // The other application may have written its part since `link` was read, or deleted the link with its project. Then only opening the
    // pair makes a link again, and a new one.
    await this.store.save(id, (now) => {
      if (now) return { ...now, ...named };
      return fresh && { version: LINK_VERSION, analysis: fresh.analysis, taken: null, ...named, ...(fresh.applied ? { applied: fresh.applied } : {}) };
    }, published);
  }

  /** Both bases of both sides, and what they were costed with (Decision 0100 item 5). */
  private async costsOf(sides: Record<SideName, LinkSide | null>): Promise<{ costs: Record<LinkBasis, Record<SideName, CostedFigures>>; cost: (LinkCost & { serviceDays: ServiceDayDefinition[] }) | null }> {
    const requestOf = (side: LinkSide | null, blockingScenarioId: EntityId | null): CompareSideRequest | null =>
      side && { scenarioId: side.scenario.id, tripProfileId: side.tripProfile.id, blockingScenarioId };
    const blocked = { existing: null as EntityId | null, proposed: null as EntityId | null };
    for (const name of SIDE_NAMES) {
      const side = sides[name];
      if (side?.blockingScenario && await this.sources.isBlockingScenarioComplete(side.scenario.id, side.blockingScenario.id)) blocked[name] = side.blockingScenario.id;
    }
    const none = (): Record<SideName, CostedFigures> => ({ existing: { figures: null, gap: null }, proposed: { figures: null, gap: null } });
    const costs: Record<LinkBasis, Record<SideName, CostedFigures>> = { blocks: none(), estimate: none() };
    let cost: (LinkCost & { serviceDays: ServiceDayDefinition[] }) | null = null;
    for (const basis of LINK_BASES) {
      if (basis === 'blocks' && !blocked.existing && !blocked.proposed) {
        for (const name of SIDE_NAMES) if (sides[name]) costs.blocks[name] = { figures: null, gap: 'blocks' };
        continue;
      }
      const costed = await this.sources.costSides({
        baseline: requestOf(sides.existing, basis === 'blocks' ? blocked.existing : null), proposed: requestOf(sides.proposed, basis === 'blocks' ? blocked.proposed : null),
      });
      for (const name of SIDE_NAMES) {
        const own = costed[COMPARE_SIDE[name]];
        if (!own) continue;
        // Never a cost that leaves out Trips: a side that is not fully blocked has none from Blocks.
        const isBlocked = basis === 'estimate' || blocked[name] !== null;
        const rate = own.assumptions.enteredRate === undefined ? undefined : costingAppliedRates(own.assumptions)[0]?.rate;
        costs[basis][name] = {
          figures: isBlocked && own.result.status === 'ok' && rate !== undefined ? sideFigures(own.serviceDays, own.result.days, rate) : null,
          gap: isBlocked ? gapOf(own.result) : 'blocks',
        };
        // The estimate comes second and the proposed side last, so the shares are those of the proposed side's Trip profile.
        if (basis === 'estimate' && rate !== undefined) {
          const weekday = ordinaryDays(own.serviceDays).weekday ?? own.serviceDays[0];
          const factors = resolveDayFactors(own.assumptions.estimateFactors, weekday?.id ?? '');
          cost = {
            year: own.assumptions.baseServiceYear, perHour: Number(rate.toFixed(8)), layoverPercent: percent(factors.layoverFraction), deadheadPercent: percent(factors.deadheadFraction),
            days: { weekday: 0, saturday: 0, sunday: 0 }, serviceDays: own.serviceDays,
          };
        }
      }
    }
    return { costs, cost };
  }
}

const NO_FIGURES: Record<LinkBasis, null> = { blocks: null, estimate: null };
const EMPTY_SIDE: PublishedSide = { removed: false, feed: null, routes: [], stops: {}, figures: NO_FIGURES, gaps: NO_FIGURES };

function publishedSide(packed: PackedSide, costs: Record<LinkBasis, CostedFigures>): PublishedSide {
  const byBasis = <T>(value: (basis: LinkBasis) => T): Record<LinkBasis, T> => ({ blocks: value('blocks'), estimate: value('estimate') });
  return {
    removed: false,
    feed: packed.feed,
    routes: packed.routes.map((route) => {
      const figures = byBasis((basis) => costs[basis].figures?.byRoute.get(route.id) ?? null);
      return { ...route, marks: { ...route.marks, cost: byBasis((basis) => figures[basis] && rowStamp(figures[basis])) }, figures };
    }),
    stops: packed.stops,
    figures: byBasis((basis) => costs[basis].figures?.total ?? null),
    gaps: byBasis((basis) => costs[basis].gap),
  };
}

/**
 * Decision 0100 item 6. The annual count of each ordinary type of day, for the other application's own estimates. A holiday or a custom day
 * counts as the type with exactly its Trips. Otherwise a holiday counts as a Sunday, and a custom day as the type with the nearest
 * number of Trips.
 */
export function daysOf(serviceDays: ServiceDayDefinition[], trips: Trip[]): Record<LinkDay, number> {
  const ordinary = ordinaryDays(serviceDays);
  const days = Object.fromEntries(LINK_DAYS.map((type) => [type, ordinary[type]?.annualServiceDays ?? 0])) as Record<LinkDay, number>;
  const tripsOn = (day: ServiceDayDefinition | undefined) => (day ? trips.filter((trip) => trip.serviceDayId === day.id).map((trip) => `${trip.patternId}|${trip.stopTimes.map((stop) => stop.time).join('|')}`).sort() : []);
  const own = Object.fromEntries(LINK_DAYS.map((type) => [type, tripsOn(ordinary[type])])) as Record<LinkDay, string[]>;
  for (const day of serviceDays) {
    if (LINK_DAYS.some((type) => ordinary[type]?.id === day.id)) continue;
    const running = tripsOn(day);
    if (!running.length) continue;
    const same = LINK_DAYS.find((type) => own[type].join() === running.join());
    const nearest = [...LINK_DAYS].sort((left, right) => Math.abs(own[left].length - running.length) - Math.abs(own[right].length - running.length))[0];
    days[same ?? (day.kind === 'holiday' ? 'sunday' : nearest)] += day.annualServiceDays;
  }
  return days;
}

function samePublication(left: PublishedLink, right: PublishedLink): boolean {
  const said = ({ existing, proposed, ...rest }: PublishedLink) => rowStamp([rest, ...[existing, proposed].map((side) => side && { ...side, feed: null })]);
  const sameBytes = (one: ArrayBuffer | null | undefined, other: ArrayBuffer | null | undefined) => {
    if (!one || !other || one.byteLength !== other.byteLength) return !one && !other;
    const [first, second] = [new Uint8Array(one), new Uint8Array(other)];
    return first.every((byte, index) => byte === second[index]);
  };
  return said(left) === said(right) && SIDE_NAMES.every((name) => sameBytes(left[name]?.feed, right[name]?.feed));
}
