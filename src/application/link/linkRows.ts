// What the drawer says about a pair (Decision 0100 items 8 and 9): per Route, whether the Transit Analysis Tool has what this application
// has, and what keeps something from being there. Pure. That application works the same out in `v3/src/project/costingRecord.ts`.

import { SIDE_NAMES, type CostingLink, type FigureGap, type LinkBasis, type LinkSide, type PublishedLink, type PublishedRoute, type PublishedSide, type RouteGap, type SideName, type TakenRoute } from './linkRecord';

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

/** `none`: there is nothing to have. */
export type LinkCell = 'same' | 'new' | 'changed' | 'removed' | 'none' | RouteGap | { from: number; to: number };
export interface LinkRow {
  routeId: string;
  number: string;
  name: string;
  /** Its line, stops, number and name. */
  line: LinkCell;
  trips: LinkCell;
  cost: LinkCell;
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

export function linkRows(link: CostingLink, published: PublishedLink): LinkSideRows[] {
  const basis = basisOf(link, published);
  return SIDE_NAMES.flatMap((name) => {
    const [side, own] = [link[name], published[name]];
    if (!side || !own) return [];
    return [{ name, side, problems: problemsOf(own, basis), rows: own.removed ? [] : rowsOf(own, link.taken?.[name] ?? null, link.taken?.basis, basis) }];
  });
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
    return { routeId: route.id, number: route.number, name: route.name, ...cells, settled: Object.values(cells).every((cell) => cell === 'same' || cell === 'none') };
  });
  const gone = Object.entries(taken ?? {}).filter(([id]) => !own.routes.some((route) => route.id === id));
  return [...rows, ...gone.map(([routeId, { number, name }]): LinkRow => ({ routeId, number, name, line: 'removed', trips: 'none', cost: 'none', settled: false }))];
}

function tripsCell(route: PublishedRoute, before: TakenRoute | undefined): LinkCell {
  if (!before) return 'new';
  if (before.trips === route.marks.trips) return 'same';
  return before.every !== null && route.every !== null && before.every !== route.every ? { from: before.every, to: route.every } : 'changed';
}
