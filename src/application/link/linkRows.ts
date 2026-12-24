// What the drawer says about a pair (Decision 0100 items 8 and 9): per Route, whether the Transit Analysis Tool has what this application
// has, and what keeps something from being there. Pure. That application works the same out in `v3/src/project/costingRecord.ts`.

import type { SentRoute, SentStop } from '../../domain/analysisChanges';
import { SIDE_NAMES, type CostingLink, type FigureGap, type LinkBasis, type LinkChanges, type LinkSide, type PublishedLink, type PublishedRoute, type PublishedSide, type RouteGap, type SentSide, type SideName, type TakenRoute } from './linkRecord';

/**
 * The basis of the link's sides: the one that was chosen, if both have it. Otherwise Blocks where both are fully blocked, and else the
 * estimate. What is published can still have a side that is gone from the link.
 */
export function basisOf({ taken, ...link }: Pick<CostingLink, SideName | 'taken'>, published: PublishedLink): LinkBasis {
  const sides = SIDE_NAMES.flatMap((name) => (link[name] && published[name]) || []);
  const blocks = sides.length > 0 && sides.every((side) => side.figures.blocks);
  if (!blocks) return 'estimate';
  return taken?.chosen ? taken.basis : 'blocks';
}

/** `none`: there is nothing to have. `notThere`: a transit route of the other application that this one does not have (Decision 0102). */
export type LinkCell = 'same' | 'new' | 'changed' | 'removed' | 'none' | 'notThere' | RouteGap | { from: number; to: number };
/** What was changed there and sent (Decision 0102). */
export type ChangeKind = 'line' | 'moved' | 'renamed' | 'added' | 'gone';
export interface LinkRow {
  routeId: string;
  number: string;
  name: string;
  /** Its line, stops, number and name. */
  line: LinkCell;
  trips: LinkCell;
  cost: LinkCell;
  changes: ChangeKind[];
  /** Nothing waits, and nothing is missing. */
  settled: boolean;
}
export type SideProblem = 'removed' | 'locations' | Exclude<FigureGap, 'blocks'>;
export interface LinkSideRows {
  name: SideName;
  side: LinkSide;
  /** Said once, and not at every Route. */
  problems: SideProblem[];
  rows: LinkRow[];
}

/** `sent` is what was sent and has not been gone through yet. */
export function linkRows(link: CostingLink, published: PublishedLink, sent?: LinkChanges): LinkSideRows[] {
  const basis = basisOf(link, published);
  return SIDE_NAMES.flatMap((name) => {
    const [side, own] = [link[name], published[name]];
    if (!side || !own) return [];
    return [{ name, side, problems: problemsOf(own, basis), rows: own.removed ? [] : withSent(rowsOf(own, link.taken?.[name] ?? null, link.taken?.basis, basis), sent?.[name]) }];
  });
}

function withSent(rows: LinkRow[], sent: SentSide | null | undefined): LinkRow[] {
  if (!sent) return rows;
  return [
    ...rows.map((row) => { const route = sent.routes.find(({ id }) => id === row.routeId); return route ? { ...row, changes: kindsOf(route), settled: false } : row; }),
    ...sent.drawn.map(({ from, number, name }): LinkRow => ({ routeId: from, number, name, line: 'notThere', trips: 'none', cost: 'none', changes: [], settled: false })),
  ];
}
function kindsOf({ patterns }: SentRoute): ChangeKind[] {
  const has = (is: (stop: SentStop) => boolean) => patterns.some(({ stops }) => stops.some(is));
  const found: Record<ChangeKind, boolean> = {
    line: patterns.some(({ line }) => line !== null), moved: has((stop) => stop.isMoved), renamed: has((stop) => stop.isRenamed), added: has((stop) => stop.isNew), gone: patterns.some(({ gone }) => gone.length > 0),
  };
  return (Object.keys(found) as ChangeKind[]).filter((kind) => found[kind]);
}

/** Whether a side is not fully blocked, so that the basis Blocks is not on offer. Gives the first such side. */
export function notFullyBlocked(link: CostingLink, published: PublishedLink): SideName | undefined {
  return SIDE_NAMES.find((name) => link[name] && published[name] && !published[name].removed && published[name].gaps.blocks === 'blocks');
}

function problemsOf(own: PublishedSide, basis: LinkBasis): SideProblem[] {
  if (own.removed) return ['removed'];
  const gap = own.gaps[basis];
  return [...(lacksEveryPlace(own) ? ['locations' as const] : []), ...(gap && gap !== 'blocks' ? [gap] : [])];
}
const lacksEveryPlace = (own: PublishedSide) => own.routes.length > 1 && own.routes.every((route) => route.gaps.includes('locations'));

function rowsOf(own: PublishedSide, taken: Record<string, TakenRoute> | null, takenBasis: LinkBasis | undefined, basis: LinkBasis): LinkRow[] {
  const rows = own.routes.map((route): LinkRow => {
    const before = taken?.[route.id];
    const cost = route.marks.cost[basis];
    const cells = {
      line: route.gaps[0] ? (route.gaps[0] === 'locations' && lacksEveryPlace(own) ? 'none' as const : route.gaps[0]) : !before ? 'new' as const : before.line === route.marks.line ? 'same' as const : 'changed' as const,
      trips: tripsCell(route, before),
      cost: cost === null ? 'none' as const : !before ? 'new' as const : takenBasis === basis && before.cost === cost ? 'same' as const : 'changed' as const,
    };
    return { routeId: route.id, number: route.number, name: route.name, ...cells, changes: [], settled: Object.values(cells).every((cell) => cell === 'same' || cell === 'none') };
  });
  const gone = Object.entries(taken ?? {}).filter(([id]) => !own.routes.some((route) => route.id === id));
  return [...rows, ...gone.map(([routeId, { number, name }]): LinkRow => ({ routeId, number, name, line: 'removed', trips: 'none', cost: 'none', changes: [], settled: false }))];
}

function tripsCell(route: PublishedRoute, before: TakenRoute | undefined): LinkCell {
  if (!before) return 'new';
  if (before.trips === route.marks.trips) return 'same';
  return before.every !== null && route.every !== null && before.every !== route.every ? { from: before.every, to: route.every } : 'changed';
}
