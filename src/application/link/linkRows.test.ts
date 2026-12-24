import { describe, expect, it } from 'vitest';
import { placeOf } from './linkAddress';
import { PAIR, pairRecords, pairService, type PairRecords } from './linkPairFixture';
import type { CostingLink, LinkBasis, PublishedLink, TakenLink, TakenRoute } from './linkRecord';
import { basisOf, linkRows, notFullyBlocked } from './linkRows';

async function pairOf(change: (records: PairRecords) => void = () => undefined) {
  const records = pairRecords();
  change(records);
  const { service, store } = pairService(records);
  return structuredClone(store.stored.get(await service.open('project', PAIR))!);
}
/** What the other application stores once it has brought a pair in. */
function takenOf(published: PublishedLink, basis: LinkBasis = 'estimate', chosen = false): TakenLink {
  const side = (name: 'existing' | 'proposed') => published[name] && Object.fromEntries(published[name].routes.map((route): [string, TakenRoute] => [route.id, {
    number: route.number, name: route.name, line: route.marks.line, trips: route.marks.trips, cost: route.marks.cost[basis], every: route.every,
  }]));
  return { basis, chosen, existing: side('existing'), proposed: side('proposed') };
}
const takenPair = async (change?: (records: PairRecords) => void) => {
  const { link, published } = await pairOf(change);
  return { link: { ...link, taken: takenOf(published) } satisfies CostingLink, published };
};
const cellsOf = (link: CostingLink, published: PublishedLink, routeId: string) => {
  const row = linkRows(link, published).flatMap((side) => side.rows).find((candidate) => candidate.routeId === routeId)!;
  return [row.line, row.trips, row.cost];
};

describe('the basis of both sides', () => {
  it('is Blocks only where both are fully blocked, unless the estimate was chosen', async () => {
    const { link, published } = await pairOf();
    const basis = (pair: PublishedLink, taken: TakenLink | null) => basisOf({ ...link, taken }, pair);
    expect(basis(published, null)).toBe('estimate');
    expect(basis(published, takenOf(published, 'blocks', true))).toBe('estimate');
    const both = { ...published, proposed: published.existing };
    expect(basis(both, null)).toBe('blocks');
    expect(basis(both, takenOf(both, 'estimate', true))).toBe('estimate');
    expect(basis(both, takenOf(both, 'estimate', false))).toBe('blocks');
  });
  it('leaves out a side that the other application has let go of, although it is still published', async () => {
    const { link, published } = await pairOf();
    expect(basisOf({ ...link, proposed: null }, published)).toBe('blocks');
  });
  it('names the side that is not fully blocked', async () => {
    const { link, published } = await pairOf();
    expect(notFullyBlocked(link, published)).toBe('proposed');
  });
});

describe('the rows of a pair', () => {
  it('are new until the other application has them, and then the same', async () => {
    const { link, published } = await pairOf();
    expect(cellsOf(link, published, 'proposed-10')).toEqual(['new', 'new', 'new']);
    const taken = await takenPair();
    expect(cellsOf(taken.link, taken.published, 'proposed-10')).toEqual(['same', 'same', 'same']);
    expect(cellsOf(taken.link, taken.published, 'proposed-20')).toEqual(['locations', 'same', 'same']);
    expect(linkRows(taken.link, taken.published)[1].rows.map((row) => row.settled)).toEqual([true, false]);
  });

  it('say what changed since, with the frequency where that changed', async () => {
    const { link, published } = await takenPair();
    const taken = link.taken!.proposed!['proposed-10'];
    taken.trips = 'other';
    taken.every = 60;
    expect(cellsOf(link, published, 'proposed-10')).toEqual(['same', { from: 60, to: 30 }, 'same']);
    taken.every = 30;
    taken.line = 'other';
    taken.cost = 'other';
    expect(cellsOf(link, published, 'proposed-10')).toEqual(['changed', 'changed', 'changed']);
  });

  it('are all changed in cost once the basis is another', async () => {
    const { link, published } = await takenPair();
    expect(cellsOf(link, { ...published, proposed: published.existing }, 'existing-10')).toEqual(['same', 'same', 'changed']);
  });

  it('name a Route that is gone', async () => {
    const { link, published } = await takenPair();
    link.taken!.proposed!.gone = { number: '99', name: 'Gone', line: '', trips: '', cost: null, every: null };
    expect(linkRows(link, published)[1].rows.at(-1)).toMatchObject({ number: '99', name: 'Gone', line: 'removed', trips: 'none', cost: 'none', settled: false });
  });

  it('say what a whole side lacks once, beside its name', async () => {
    const noRate = await takenPair((records) => { for (const side of [records.existing, records.proposed]) delete side.costingAssumptions!.enteredRate; });
    expect(linkRows(noRate.link, noRate.published).map((side) => side.problems)).toEqual([['rate'], ['rate']]);
    expect(cellsOf(noRate.link, noRate.published, 'existing-10')).toEqual(['same', 'same', 'none']);
    const nowhere = await takenPair((records) => { for (const set of records.existing.routeStopSets!) set.timepointLocationsByPatternId = {}; });
    expect(linkRows(nowhere.link, nowhere.published)[0]).toMatchObject({ problems: ['locations'] });
    expect(cellsOf(nowhere.link, nowhere.published, 'existing-10')).toEqual(['none', 'same', 'same']);
    const gone = await takenPair();
    gone.published.existing!.removed = true;
    expect(linkRows(gone.link, gone.published)[0]).toMatchObject({ problems: ['removed'], rows: [] });
  });
});

describe('a place in the address', () => {
  it('needs all but the Route', () => {
    expect(placeOf('#open=route&project=p&scenario=s&profile=t&route=r%201')).toEqual({ tab: 'route', projectId: 'p', scenarioId: 's', tripProfileId: 't', routeId: 'r 1' });
    expect(placeOf('#open=costing&project=p&scenario=s&profile=t')).toEqual({ tab: 'costing', projectId: 'p', scenarioId: 's', tripProfileId: 't' });
    for (const other of ['', '#analysis=1', '#open=route&project=p', '#open=trips&project=p&scenario=s&profile=t']) expect(placeOf(other)).toBeUndefined();
  });
});
