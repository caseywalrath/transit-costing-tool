// What this application and the Transit Analysis Tool share (Decision 0100). Both are published at one web address, so they share the
// browser's storage. They meet in one small database, `mat3:link`, and neither reads or writes the other's own data.
//
// The other application keeps the same shapes in `v3/src/project/costingRecord.ts` of caseywalrath/transit-analysis-tool. Change both at once, with a
// new `version`. `tests/fixtures/costing-link/pair.json` and `changes.json` are the same files in both repositories, and a test on each side
// reads or writes them.

import type { SentRoute } from '../../domain/analysisChanges';

export const LINK_VERSION = 1;

/** The database, its stores, and the channel that says which link changed. */
export const LINK_DATABASE = 'mat3:link';
export const LINKS = 'links';
export const PUBLISHED = 'published';
export const CHANGES = 'changes';
export const LINK_STORES = [LINKS, PUBLISHED, CHANGES] as const;

export interface Named { id: string; name: string }

export type SideName = 'existing' | 'proposed';
export const SIDE_NAMES: readonly SideName[] = ['existing', 'proposed'];

/** Cost from the Blocks of both sides, or from their Trips with the layover and deadhead shares (Decision 0051). */
export type LinkBasis = 'blocks' | 'estimate';
export const LINK_BASES: readonly LinkBasis[] = ['blocks', 'estimate'];

/** What one side is. */
export interface LinkSide {
  scenario: Named;
  tripProfile: Named;
  /** Null when cost comes from the estimate alone. */
  blockingScenario: Named | null;
}

/**
 * One pair, by link id. This application writes `costing`, and `existing` and `proposed` with their names. The other writes `analysis` and
 * `taken`, and a side as null when its layer is deleted there. When only a project file brought the link along, it wrote all of it.
 */
export interface CostingLink {
  version: typeof LINK_VERSION;
  /** Null until the other application has made its project. */
  analysis: Named | null;
  costing: Named;
  existing: LinkSide | null;
  proposed: LinkSide | null;
  taken: TakenLink | null;
  /** What this application has taken of what was sent (Decision 0102). The other one clears it once it has seen to that. */
  applied?: AppliedRoute[];
}
export interface AppliedRoute {
  /** The Route's id here. */
  route: string;
  /** Its id in the other application, and what it was like when it was sent. */
  from: string;
  mark: string;
  /** The record here that each stop which was new has become, by its id there. */
  stops: Record<string, string>;
  /** Of a changed Route: its `line` fingerprint with the changes in it. While it is published with another one, as after Undo, it does not count as taken. */
  line?: string;
}

/**
 * What was changed or drawn in the other application and sent, by link id (Decision 0102). It replaces what was sent before. This
 * application deletes a side once the planner has gone through it.
 */
export interface LinkChanges {
  version: typeof LINK_VERSION;
  /** Of this time that something was sent. */
  id: string;
  existing: SentSide | null;
  proposed: SentSide | null;
}
export interface SentSide {
  /** Changed copies of Routes from here. */
  routes: SentRoute[];
  /** Those that are not here. Each `id` is a `route_id` in `feed`, a zipped GTFS file. */
  drawn: SentName[];
  feed: ArrayBuffer | null;
}
export type SentName = Omit<SentRoute, 'patterns'>;

/** What the other application last brought in, by Route id. */
export interface TakenLink {
  /** The basis its figures come from, and whether someone chose it there. If not, it follows `basisOf` (linkRows.ts). */
  basis: LinkBasis;
  chosen: boolean;
  existing: Record<string, TakenRoute> | null;
  proposed: Record<string, TakenRoute> | null;
}
export interface TakenRoute {
  number: string;
  name: string;
  line: string;
  trips: string;
  /** Null when there was no figure. */
  cost: string | null;
  /** Minutes between Trips at midday on weekdays. */
  every: number | null;
}

/** What this application says about a pair, by link id. */
export interface PublishedLink {
  version: typeof LINK_VERSION;
  /** Null without a rate. */
  cost: LinkCost | null;
  existing: PublishedSide | null;
  proposed: PublishedSide | null;
}

/** Both sides use the baseline's (Decision 0091 items 6 and 7), or the only side's. */
export interface LinkCost {
  /** The first service year, whose money every cost is in. */
  year: number;
  /** Per revenue hour. */
  perHour: number;
  /** Those of the proposed side, for the other application's own estimates. Null where none is entered. */
  layoverPercent: number | null;
  deadheadPercent: number | null;
  days: Record<LinkDay, number>;
}

/** The types of day the other application has. Holidays and custom days are only in the annual figures. */
export type LinkDay = 'weekday' | 'saturday' | 'sunday';
export const LINK_DAYS: readonly LinkDay[] = ['weekday', 'saturday', 'sunday'];

/** Why a Route is not in the feed. */
export type RouteGap = 'locations' | 'direction' | 'times';
/** Why a side has no figures: no rate, a layover share missing, not every Trip in a valid Block, or a Costing entry that is not valid. */
export type FigureGap = 'rate' | 'layover' | 'blocks' | 'invalid';

export interface PublishedSide {
  /** The Trip profile, its Scenario or the Project is gone. The rest is as it last was. */
  removed: boolean;
  /** Zipped GTFS with record ids (Decision 0100 item 4). Null when no Route could be written. */
  feed: ArrayBuffer | null;
  /** Those with Trips in the Trip profile, in Route order. */
  routes: PublishedRoute[];
  /** Which records each `stop_id` of the feed stands for. The other application hands them back as they are. */
  stops: Record<string, string[]>;
  /** Of the whole side, since Routes can share Blocks. */
  figures: Record<LinkBasis, LinkFigures | null>;
  /** Why a basis has none. */
  gaps: Record<LinkBasis, FigureGap | null>;
}

export interface PublishedRoute {
  /** Also its `route_id`. */
  id: string;
  number: string;
  name: string;
  /** Those with Trips. A `shape_id` is a pattern's id. */
  patterns: Named[];
  gaps: RouteGap[];
  /** Short fingerprints. Where one differs from the one last taken, something waits. */
  marks: { line: string; trips: string; cost: Record<LinkBasis, string | null> };
  /** Minutes between Trips at midday on weekdays. */
  every: number | null;
  figures: Record<LinkBasis, LinkFigures | null>;
}

/** Hours are revenue hours. */
export interface LinkFigures {
  /** One day of each type. Null on a type of day without Trips. */
  days: Record<LinkDay, LinkDayFigures | null>;
  /** Every service day, holidays and custom days included. */
  year: { trips: number; hours: number; miles: number | null; cost: number };
}
export interface LinkDayFigures {
  trips: number;
  hours: number;
  cost: number;
  /** At the busiest moment, from the Blocks. Null on an estimate. */
  vehicles: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isNamed = (value: unknown): value is Named => isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string';
const isSide = (value: unknown): boolean => value === null
  || (isRecord(value) && isNamed(value.scenario) && isNamed(value.tripProfile) && (value.blockingScenario === null || isNamed(value.blockingScenario)));

/** A stored link, or undefined for anything that is not a version 1 record. */
export function costingLinkOf(record: unknown): CostingLink | undefined {
  if (!isRecord(record) || record.version !== LINK_VERSION || !isNamed(record.costing) || !isSide(record.existing) || !isSide(record.proposed)) return undefined;
  if (record.analysis !== null && !isNamed(record.analysis)) return undefined;
  if (record.taken !== null && !isRecord(record.taken)) return undefined;
  if (record.applied !== undefined && !Array.isArray(record.applied)) return undefined;
  return record as unknown as CostingLink;
}

/** What was sent, or undefined for anything that is not a version 1 record. */
export function linkChangesOf(record: unknown): LinkChanges | undefined {
  if (!isRecord(record) || record.version !== LINK_VERSION || typeof record.id !== 'string') return undefined;
  const holds = (side: unknown) => side === null || (isRecord(side) && Array.isArray(side.routes) && Array.isArray(side.drawn) && (side.feed === null || side.feed instanceof ArrayBuffer));
  return holds(record.existing) && holds(record.proposed) ? record as unknown as LinkChanges : undefined;
}

/** A stored publication, or undefined for anything that is not a version 1 record. */
export function publishedLinkOf(record: unknown): PublishedLink | undefined {
  if (!isRecord(record) || record.version !== LINK_VERSION) return undefined;
  const holds = (side: unknown) => side === null || (isRecord(side) && Array.isArray(side.routes) && isRecord(side.figures));
  return holds(record.existing) && holds(record.proposed) ? record as unknown as PublishedLink : undefined;
}
