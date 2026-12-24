import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ScenarioRecords } from '../../domain/project';
import { storedZip } from '../../testSupport/storedZip';
import { AnalysisChangesService, AnalysisChangesWriter, chosenAtFirst } from './analysisChangesService';
import { PAIR, pairRecords, pairService } from './linkPairFixture';
import { linkChangesOf, type LinkChanges } from './linkRecord';
import { linkRows } from './linkRows';

function sentChanges(): LinkChanges {
  const file = JSON.parse(readFileSync('tests/fixtures/costing-link/changes.json', 'utf8'));
  return { ...file, proposed: { ...file.proposed, feed: new Uint8Array(storedZip(file.proposed.feed)).buffer } };
}
async function linked(sent = sentChanges()) {
  const records = pairRecords();
  const own = pairService(records);
  const id = await own.service.open('project', PAIR);
  own.store.sent.set(id, sent);
  const sideOf = (scenarioId: string) => (['existing', 'proposed'] as const).find((name) => records[name].scenario.id === scenarioId)!;
  const updateScenarioRecords = vi.fn(async (scenarioId: string, change: (current: ScenarioRecords) => ScenarioRecords) => { const name = sideOf(scenarioId); records[name] = change(records[name]); return records[name]; });
  const publish = vi.fn((linkId: string) => own.service.republish(linkId));
  const changes = new AnalysisChangesService(own.store, async (scenarioId) => records[sideOf(scenarioId)], new AnalysisChangesWriter({ updateScenarioRecords } as never), publish);
  return { ...own, records, id, changes, publish, updateScenarioRecords, link: () => own.store.stored.get(id)!.link };
}

describe('taking changes over', () => {
  it('reads what was sent, and refuses anything else', () => {
    expect(linkChangesOf(sentChanges())).toBeDefined();
    expect(linkChangesOf({ ...sentChanges(), version: 2 })).toBeUndefined();
    expect(linkChangesOf({ ...sentChanges(), proposed: { routes: [], drawn: [], feed: 'text' } })).toBeUndefined();
  });

  it('shows what was sent in the rows of the drawer', async () => {
    const { store, id, link } = await linked();
    const rows = linkRows(link(), (await store.published(id))!, sentChanges()).find(({ name }) => name === 'proposed')!.rows;
    expect(rows.find(({ routeId }) => routeId === 'proposed-10')).toMatchObject({ changes: ['line', 'moved', 'renamed', 'added', 'gone'], settled: false });
    expect(rows.at(-1)).toMatchObject({ number: '10', name: 'Airport', line: 'notThere', settled: false });
  });

  it('changes the Scenario, adds the drawn Route with its Trips, publishes, and then says what was taken', async () => {
    const own = await linked();
    const tripsBefore = own.records.proposed.trips;
    const review = (await own.changes.review(own.id))!;
    expect(review).toMatchObject({ scenario: { name: 'Frequent' }, sides: ['proposed'], tripProfileId: 'proposed-profile', drawn: [{ name: 'Airport' }] });
    const taken = await own.changes.take(review, chosenAtFirst(review));
    expect(taken).toEqual({ projectId: 'project', scenarioId: 'proposed', tripProfileId: 'proposed-profile', routeId: 'proposed-10', more: false });

    const airport = own.records.proposed.routes.find((route) => route.name === 'Airport')!;
    const added = own.records.proposed.trips.filter((trip) => trip.routeId === airport.id);
    expect(added.length).toBeGreaterThan(0);
    expect(new Set(added.map((trip) => trip.tripProfileId))).toEqual(new Set(['proposed-profile']));
    expect(own.records.proposed.trips.filter((trip) => trip.routeId !== airport.id)).toEqual(tripsBefore);
    expect(own.records.proposed.serviceDays).toHaveLength(4);
    expect(own.records.proposed.blocks).toEqual(pairRecords().proposed.blocks);

    expect(own.store.sent.has(own.id)).toBe(false);
    expect(own.link().applied).toEqual([
      { route: 'proposed-10', from: 'copy-10', mark: 'mark', stops: { 'point-0-3': expect.stringMatching(/^s:proposed-10:/) }, line: (await own.store.published(own.id))!.proposed!.routes.find(({ id }) => id === 'proposed-10')!.marks.line },
      { route: airport.id, from: 'drawn-airport', mark: 'mark', stops: {} },
    ]);
    const published = (await own.store.published(own.id))!;
    expect(published.proposed!.routes.map(({ id }) => id)).toContain(airport.id);
    expect(Object.values(published.proposed!.stops).flat()).toContain(own.link().applied![0].stops['point-0-3']);
  });

  it('does not call a Route taken when a kind was left out, and never adds a drawn one that was not chosen', async () => {
    const own = await linked();
    const review = (await own.changes.review(own.id))!;
    await own.changes.take(review, { kinds: new Map([['copy-10', new Set(['moved'] as const)]]), drawn: new Set() });
    expect(own.link().applied ?? []).toEqual([]);
    expect(own.records.proposed.routes).toHaveLength(2);
    expect(own.store.sent.has(own.id)).toBe(false);
  });

  it('refuses when the Scenario is no longer as it was shown', async () => {
    const own = await linked();
    const review = (await own.changes.review(own.id))!;
    own.records.proposed.routeStopSets!.find((set) => set.routeId === 'proposed-10')!.timepointLocationsByPatternId!['proposed-10-southbound']['proposed-10-south-1'] = { latitude: 39.7148, longitude: -105.0004 };
    await expect(own.changes.take(review, chosenAtFirst(review))).rejects.toThrow('no longer as shown');
    expect(own.records.proposed.routes).toHaveLength(2);
    expect(own.store.sent.has(own.id)).toBe(true);
  });

  it('refuses when something else was sent since, and keeps that', async () => {
    const own = await linked();
    const review = (await own.changes.review(own.id))!;
    own.store.sent.set(own.id, { ...sentChanges(), id: 'sent-2' });
    await expect(own.changes.take(review, chosenAtFirst(review))).rejects.toThrow('no longer as shown');
    expect(own.store.sent.get(own.id)!.id).toBe('sent-2');
  });

  it('never adds a Route twice when the pair cannot be published, and finds nothing left to change in what is sent again', async () => {
    const own = await linked();
    const review = (await own.changes.review(own.id))!;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    own.publish.mockRejectedValueOnce(new Error('No'));
    await own.changes.take(review, chosenAtFirst(review));
    quiet.mockRestore();
    expect(own.link().applied).toMatchObject([{ from: 'drawn-airport' }]);
    expect(await own.changes.review(own.id)).toBeUndefined();

    own.store.sent.set(own.id, { ...sentChanges(), id: 'sent-2', proposed: { ...sentChanges().proposed!, drawn: [], feed: null } });
    const again = (await own.changes.review(own.id))!;
    expect(again.routes[0].changes.map(({ kind }) => kind)).toEqual(['otherMiles']);
    await own.changes.take(again, chosenAtFirst(again));
    expect(own.link().applied).toMatchObject([{ from: 'drawn-airport' }, { from: 'copy-10' }]);
  });

  it('goes through one Scenario after the other, and passes one by that is gone', async () => {
    const [sent] = [sentChanges()];
    const own = await linked({ ...sent, existing: { routes: [], drawn: sent.proposed!.drawn, feed: sent.proposed!.feed } });
    const first = (await own.changes.review(own.id))!;
    expect(first.scenario.name).toBe('Today');
    expect(await own.changes.take(first, chosenAtFirst(first))).toMatchObject({ scenarioId: 'existing', more: true });
    expect(own.store.sent.get(own.id)).toMatchObject({ existing: null, proposed: { routes: [{ from: 'copy-10' }] } });
    own.records.proposed.tripProfiles = [];
    expect(await own.changes.review(own.id)).toBeUndefined();
    // Nothing keeps waiting for a Scenario that is gone.
    expect(own.store.sent.has(own.id)).toBe(false);
  });

  it('does not go on to a Scenario that is gone', async () => {
    const sent = sentChanges();
    const own = await linked({ ...sent, existing: { routes: [], drawn: sent.proposed!.drawn, feed: sent.proposed!.feed } });
    const first = (await own.changes.review(own.id))!;
    own.records.proposed.tripProfiles = [];
    expect(await own.changes.take(first, chosenAtFirst(first))).toMatchObject({ more: false });
  });

  it('shows both sides together when they are two Trip profiles of one Scenario', async () => {
    const own = await linked();
    const stored = own.store.stored.get(own.id)!;
    stored.link.existing = { ...stored.link.proposed! };
    const sent = sentChanges().proposed!;
    own.store.sent.set(own.id, { ...sentChanges(), existing: { routes: sent.routes.map((route) => ({ ...route, from: 'other-copy' })), drawn: [], feed: null } });
    const review = (await own.changes.review(own.id))!;
    expect(review.sides).toEqual(['existing', 'proposed']);
    expect(review.routes.map(({ from }) => from)).toEqual(['other-copy', 'copy-10']);
    await own.changes.take(review, chosenAtFirst(review));
    expect(own.link().applied!.map(({ from }) => from)).toEqual(['other-copy', 'copy-10', 'drawn-airport']);
  });
});

describe('a handoff', () => {
  it('becomes a link of the imported Project', async () => {
    const own = pairService(pairRecords());
    const applied = [{ route: 'proposed-10', from: 'drawn-1', mark: 'mark', stops: {} }];
    await own.service.link({ analysis: { id: 'a', name: 'Analysis' }, projectId: 'project', side: PAIR.proposed, applied });
    expect(own.store.stored.get('link-1')).toMatchObject({ link: { analysis: { id: 'a' }, existing: null, taken: null, applied }, published: { proposed: { removed: false } } });
  });
});
