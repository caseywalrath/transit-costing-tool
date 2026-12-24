import { describe, expect, it } from 'vitest';
import { buildLinkSide } from './linkSide';
import { PAIR, pairRecords, pairService, type PairRecords } from './linkPairFixture';
import { costingLinkOf, publishedLinkOf, type PublishedLink, type PublishedRoute } from './linkRecord';
import { openZipEntry, readZipEntries } from '../../persistence/gtfs/zipReader';

async function filesOf(feed: ArrayBuffer): Promise<Record<string, string>> {
  const bytes = new Uint8Array(feed);
  return Object.fromEntries(await Promise.all(readZipEntries(bytes).map(async (entry) => [entry.name, await new Response(openZipEntry(bytes, entry)).text()] as const)));
}
/** A pair as its shared file holds it: the feeds as text, since two ZIPs of one text can differ. */
async function readable(published: PublishedLink) {
  const side = async (name: 'existing' | 'proposed') => {
    const own = published[name];
    return own && { ...own, feed: own.feed && await filesOf(own.feed) };
  };
  return { ...published, existing: await side('existing'), proposed: await side('proposed') };
}
async function published(change: (records: PairRecords) => void = () => undefined, pair = PAIR as Parameters<ReturnType<typeof pairService>['service']['open']>[1]) {
  const records = pairRecords();
  change(records);
  const own = pairService(records);
  const id = await own.service.open('project', pair);
  const entry = () => own.store.stored.get(id)!;
  return { ...own, records, id, entry };
}
const routeOf = (link: PublishedLink, side: 'existing' | 'proposed', id: string): PublishedRoute => link[side]!.routes.find((route) => route.id === id)!;

describe('publishing a pair', () => {
  it('writes the shared contract file, which the Transit Analysis Tool reads in its own test', async () => {
    const { id, entry } = await published();
    const pair = { id, link: entry().link, published: await readable(entry().published) };
    await expect(`${JSON.stringify(pair, null, 1)}\n`).toMatchFileSnapshot('../../../tests/fixtures/costing-link/pair.json');
  });

  it('passes its own checks', async () => {
    const { entry } = await published();
    expect(costingLinkOf(entry().link)).toBeDefined();
    expect(publishedLinkOf(entry().published)).toBeDefined();
    expect(costingLinkOf({ ...entry().link, version: 2 })).toBeUndefined();
    expect(publishedLinkOf({ ...entry().published, version: 2 })).toBeUndefined();
  });

  it('has the hours and cost of both bases, and none from Blocks for a side that is not fully blocked', async () => {
    const { existing, proposed, cost } = (await published()).entry().published;
    expect(cost).toMatchObject({ year: 2027, layoverPercent: 18, deadheadPercent: 5, days: { weekday: 255, saturday: 58, sunday: 52 } });
    expect(cost!.perHour).toBeCloseTo(120 * 1.03 ** 2, 6);
    // 26 Trips of 25 minutes on route 10 and 22 on route 5, at 18 percent layover.
    const hours = (48 * 25) / 60 / 0.82;
    expect(existing!.figures.estimate!.days.weekday).toMatchObject({ trips: 48, vehicles: null });
    expect(existing!.figures.estimate!.days.weekday!.hours).toBeCloseTo(hours, 6);
    expect(existing!.figures.estimate!.days.weekday!.cost).toBeCloseTo(hours * cost!.perHour, 4);
    expect(existing!.figures.blocks!.days.weekday).toMatchObject({ trips: 48, vehicles: 2 });
    expect(existing!.figures.estimate!.days.sunday).toBeNull();
    expect(existing!.gaps).toEqual({ blocks: null, estimate: null });
    // One Trip of route 20 is in no Block.
    expect(proposed!.figures.blocks).toBeNull();
    expect(proposed!.gaps).toEqual({ blocks: 'blocks', estimate: null });
    expect(routeOf((await published()).entry().published, 'proposed', 'proposed-10').figures.blocks).toBeNull();
  });

  it('adds the Routes up to the side', async () => {
    const { existing } = (await published()).entry().published;
    for (const basis of ['blocks', 'estimate'] as const) {
      const sum = existing!.routes.reduce((total, route) => total + route.figures[basis]!.year.cost, 0);
      expect(sum).toBeCloseTo(existing!.figures[basis]!.year.cost, 4);
    }
    // Holidays are in the year, and in no type of day.
    expect(existing!.figures.estimate!.year.trips).toBe(48 * 255 + 22 * 52 + 22 * 6);
    expect(existing!.figures.estimate!.year.miles).toBeCloseTo(existing!.figures.estimate!.year.trips * 5, 6);
  });

  it('gives the feed the calendar of the first service year and leaves out a Route that cannot be written', async () => {
    const { existing, proposed } = (await published()).entry().published;
    const files = await filesOf(proposed!.feed!);
    expect(files['calendar.txt'].trim().split('\n').slice(1).map((row) => row.split(',')[0]).sort()).toEqual(['saturday', 'weekday']);
    expect(files['calendar.txt']).toContain('20270101,20271231');
    expect(files['routes.txt']).toContain('proposed-10');
    expect(files['routes.txt']).not.toContain('proposed-20');
    expect(proposed!.routes.map((route) => [route.number, route.gaps])).toEqual([['10', []], ['20', ['locations']]]);
    // Its cost is known all the same.
    expect(routeOf((await published()).entry().published, 'proposed', 'proposed-20').figures.estimate!.year.cost).toBeGreaterThan(0);
    // Blocks are named only on a side that they cover.
    const blocksOf = async (feed: ArrayBuffer) => {
      const [head, ...rows] = (await filesOf(feed))['trips.txt'].trim().split('\n').map((row) => row.trim().split(','));
      return new Set(rows.map((row) => row[head.indexOf('block_id')] ?? ''));
    };
    expect((await blocksOf(existing!.feed!)).size).toBeGreaterThan(1);
    expect(await blocksOf(proposed!.feed!)).toEqual(new Set(['']));
  });

  it('says which records each stop stands for', async () => {
    const { proposed } = (await published()).entry().published;
    const known = new Set(pairRecords().proposed.routeStopSets!.flatMap((set) => set.stops.map((stop) => `s:${set.routeId}:${stop.id}`)));
    const keys = Object.values(proposed!.stops).flat();
    expect(keys.filter((key) => key.startsWith('s:')).every((key) => known.has(key))).toBe(true);
    expect(keys).toContain('p:proposed-10-southbound:proposed-10-south-0');
    const files = await filesOf(proposed!.feed!);
    const ids = files['stops.txt'].trim().split('\n').slice(1).map((row) => row.split(',')[0]);
    expect([...ids].sort()).toEqual(Object.keys(proposed!.stops).sort());
  });

  it('gives a side without a Blocking scenario, without a rate or without a layover share its reason', async () => {
    const noBlocking = await published(undefined, { ...PAIR, existing: { ...PAIR.existing, blockingScenarioId: null } });
    expect(noBlocking.entry().published.existing!.gaps).toEqual({ blocks: 'blocks', estimate: null });
    expect(noBlocking.entry().link.existing!.blockingScenario).toBeNull();

    const noRate = await published((records) => { for (const side of [records.existing, records.proposed]) delete side.costingAssumptions!.enteredRate; });
    expect(noRate.entry().published).toMatchObject({ cost: null, existing: { gaps: { blocks: 'rate', estimate: 'rate' }, figures: { estimate: null } } });
    expect(noRate.entry().published.existing!.feed).not.toBeNull();

    const noShare = await published((records) => { records.proposed.costingAssumptions!.tripProfileEstimateFactors = []; });
    expect(noShare.entry().published.proposed!.gaps.estimate).toBe('layover');
    expect(noShare.entry().published.cost!.layoverPercent).toBeNull();
  });

  it('uses the rate that was entered once for both sides', async () => {
    const { entry } = await published((records) => { delete records.existing.costingAssumptions!.enteredRate; });
    expect(entry().published.existing!.figures.estimate).not.toBeNull();
    expect(entry().published.cost!.perHour).toBeCloseTo(120 * 1.03 ** 2, 6);
  });

  it('publishes a proposed side alone', async () => {
    const { entry } = await published(undefined, { existing: null, proposed: PAIR.existing });
    expect(entry().published.existing).toBeNull();
    expect(entry().published.proposed!.figures.blocks).not.toBeNull();
    expect(entry().link.existing).toBeNull();
  });
});

describe('the fingerprints', () => {
  const REQUEST = { tripProfileId: 'proposed-profile', blockingScenarioId: null, year: 2027, agency: { name: 'Test Transit', url: 'https://example.org/', timezone: 'Etc/UTC' } };
  const marksOf = (change: (records: PairRecords) => void) => {
    const records = pairRecords();
    change(records);
    return buildLinkSide(records.proposed, REQUEST).routes.find((route) => route.id === 'proposed-10')!.marks;
  };
  const before = marksOf(() => undefined);
  const said = (change: (records: PairRecords) => void) => {
    const after = marksOf(change);
    return { line: after.line !== before.line, trips: after.trips !== before.trips };
  };

  it('change with what they stand for', () => {
    expect(said((records) => { records.proposed.trips[0].stopTimes[1].time += 60; })).toEqual({ line: false, trips: true });
    expect(said((records) => { records.proposed.trips.splice(0, 1); })).toEqual({ line: false, trips: true });
    expect(said((records) => { records.proposed.routeStopSets![0].stops[0].latitude = 39.736; })).toEqual({ line: true, trips: false });
    expect(said((records) => { records.proposed.routeStopSets![0].timepointLocationsByPatternId!['proposed-10-southbound']['proposed-10-south-1'].longitude = -105.001; })).toEqual({ line: true, trips: false });
    expect(said((records) => { records.proposed.routes[0].name = 'Main'; })).toEqual({ line: true, trips: false });
    expect(said((records) => { records.proposed.nodes[1].name = 'Middle'; })).toEqual({ line: true, trips: false });
  });

  it('stay the same for what does not matter', () => {
    const same = { line: false, trips: false };
    // Another Route, the order of the records, a new save, and Trips built again to the same times.
    expect(said((records) => { records.proposed.trips.filter((trip) => trip.routeId === 'proposed-20').forEach((trip) => { trip.stopTimes[0].time += 60; }); })).toEqual(same);
    expect(said((records) => { records.proposed.trips.reverse(); records.proposed.patterns.reverse(); })).toEqual(same);
    expect(said((records) => { records.proposed.trips.forEach((trip) => { trip.id = `again-${trip.id}`; trip.updatedAt = '2027-02-01T00:00:00.000Z'; }); })).toEqual(same);
  });
});

describe('keeping a pair up to date', () => {
  it('uses one link for one pair of Trip profiles, and keeps what the other application wrote', async () => {
    const { service, store, id } = await published();
    store.stored.get(id)!.link.analysis = { id: 'a1', name: 'Analysis' };
    expect(await service.open('project', { ...PAIR, existing: { ...PAIR.existing, blockingScenarioId: null } })).toBe(id);
    expect(store.stored.get(id)!.link).toMatchObject({ analysis: { id: 'a1' }, existing: { blockingScenario: null } });
    expect(await service.open('project', { existing: null, proposed: PAIR.proposed })).not.toBe(id);
  });

  it('writes nothing when nothing changed', async () => {
    const { service, store } = await published();
    expect(store.saves).toBe(1);
    await service.refresh('proposed');
    expect(store.saves).toBe(1);
  });

  it('publishes a change of the open Scenario, and leaves the pairs of other Scenarios alone', async () => {
    const { service, store, records, entry } = await published();
    const before = routeOf(entry().published, 'proposed', 'proposed-10').marks;
    records.proposed.trips.splice(0, 1);
    await service.refresh('elsewhere');
    expect(store.saves).toBe(1);
    await service.refresh('proposed');
    expect(store.saves).toBe(2);
    const after = routeOf(entry().published, 'proposed', 'proposed-10').marks;
    expect(after).toMatchObject({ line: before.line });
    expect(after.trips).not.toBe(before.trips);
    expect(after.cost.estimate).not.toBe(before.cost.estimate);
  });

  it('follows a new name, wherever it was given', async () => {
    const { service, records, entry } = await published();
    records.project.name = 'Renamed Transit';
    records.existing.scenario.name = 'Now';
    await service.refresh(undefined);
    expect(entry().link).toMatchObject({ costing: { name: 'Renamed Transit' }, existing: { scenario: { name: 'Now' } } });
  });

  it('says that a side is gone, and keeps its last figures', async () => {
    const { service, store, records, entry } = await published();
    records.proposed.tripProfiles = [];
    await service.refresh(undefined);
    expect(entry().published.proposed).toMatchObject({ removed: true, figures: { estimate: { year: {} } } });
    expect(entry().published.existing!.removed).toBe(false);
    expect(entry().link.proposed!.tripProfile.name).toBe('Default');
    const { saves } = store;
    await service.refresh(undefined);
    expect(store.saves).toBe(saves);
  });

  it('marks both sides when the Project is gone', async () => {
    const { service, records, entry } = await published();
    records.project = { ...records.project, id: 'another' };
    await service.refresh(undefined);
    expect([entry().published.existing!.removed, entry().published.proposed!.removed]).toEqual([true, true]);
    expect(entry().link.costing).toEqual({ id: 'project', name: 'Test Transit' });
  });

  it('does not bring back a link that is deleted while it is being published, until the pair is opened again', async () => {
    const { service, store, records, id } = await published();
    store.stored.get(id)!.link.analysis = { id: 'a1', name: 'Analysis' };
    records.proposed.trips.splice(0, 1);
    const [links, reading] = [store.links.bind(store), { calls: 0 }];
    // The second reading of a refresh is the one right before it writes.
    store.links = async () => { reading.calls += 1; if (reading.calls === 2) store.stored.delete(id); return links(); };
    await service.refresh('proposed');
    expect(store.stored.size).toBe(0);
    const again = await service.open('project', PAIR);
    expect(store.stored.get(again)!.link).toMatchObject({ analysis: null, taken: null });
  });

  it('publishes the other pairs when one cannot be published', async () => {
    const { service, store, records, id } = await published();
    const alone = await service.open('project', { existing: null, proposed: PAIR.proposed });
    const before = store.stored.get(alone)!.published;
    // A pattern without its timepoints' records cannot be written in a feed.
    records.existing.nodes = [];
    records.proposed.trips.splice(0, 1);
    await expect(service.refresh('proposed')).rejects.toThrow();
    expect([...store.stored.keys()]).toEqual([id, alone]);
    expect(store.stored.get(alone)!.published).not.toEqual(before);
  });

  it('lists the pairs of a Trip profile', async () => {
    const { service, id } = await published();
    expect((await service.pairsOf('existing-profile')).map((pair) => pair.id)).toEqual([id]);
    expect((await service.pairsOf('proposed-profile'))[0].published!.proposed!.routes).toHaveLength(2);
    expect(await service.pairsOf('another')).toEqual([]);
  });
});
