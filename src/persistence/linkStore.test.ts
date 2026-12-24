import { beforeEach, describe, expect, it } from 'vitest';
import type { CostingLink, PublishedLink } from '../application/link/linkRecord';
import { IndexedDbLinkStore } from './linkStore';

const LINK: CostingLink = {
  version: 1, analysis: null, costing: { id: 'p', name: 'Project' }, existing: null, taken: null,
  proposed: { scenario: { id: 's', name: 'Scenario' }, tripProfile: { id: 't', name: 'Default' }, blockingScenario: null },
};
const NONE = { blocks: null, estimate: null };
const PUBLISHED: PublishedLink = { version: 1, cost: null, existing: null, proposed: { removed: false, feed: new Uint8Array([1, 2]).buffer, routes: [], stops: {}, figures: NONE, gaps: NONE } };

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
/** Opens the database as the Transit Analysis Tool does: version 1, every store it knows, keys apart from the values. */
function openAsTheOther(): Promise<IDBDatabase> {
  const request = indexedDB.open('mat3:link', 1);
  request.onupgradeneeded = () => { for (const name of ['links', 'published', 'changes']) request.result.createObjectStore(name); };
  return done(request);
}

describe('the shared database', () => {
  beforeEach(async () => { await done(indexedDB.deleteDatabase('mat3:link')); });

  it('is created so that the other application can open it', async () => {
    const store = new IndexedDbLinkStore();
    await store.save('one', () => LINK, PUBLISHED);
    const other = await openAsTheOther();
    expect(other.version).toBe(1);
    expect([...other.objectStoreNames]).toEqual(['changes', 'links', 'published']);
    expect(await done(other.transaction('links').objectStore('links').get('one'))).toEqual(LINK);
    other.close();
  });

  it('works in a database that the other application created, and keeps what it wrote', async () => {
    const other = await openAsTheOther();
    await done(other.transaction('links', 'readwrite').objectStore('links').put({ ...LINK, analysis: { id: 'a', name: 'Analysis' } }, 'one'));
    other.close();
    const store = new IndexedDbLinkStore();
    await store.save('one', (current) => ({ ...LINK, ...current, costing: { id: 'p', name: 'New name' } }), PUBLISHED);
    expect((await store.links()).get('one')).toMatchObject({ analysis: { id: 'a' }, costing: { name: 'New name' } });
    expect(new Uint8Array((await store.published('one'))!.proposed!.feed!)).toEqual(new Uint8Array([1, 2]));
  });

  it('writes nothing for a link that is no longer wanted', async () => {
    const store = new IndexedDbLinkStore();
    await store.save('one', (current) => current, PUBLISHED);
    expect((await store.links()).size).toBe(0);
    expect(await store.published('one')).toBeUndefined();
  });

  it('reads a record of another version as absent', async () => {
    const other = await openAsTheOther();
    const transaction = other.transaction(['links', 'published'], 'readwrite');
    transaction.objectStore('links').put({ ...LINK, version: 2 }, 'later');
    await done(transaction.objectStore('published').put({ ...PUBLISHED, version: 2 }, 'later'));
    other.close();
    const store = new IndexedDbLinkStore();
    expect((await store.links()).size).toBe(0);
    expect(await store.published('later')).toBeUndefined();
  });

  it('reads what was sent, and deletes only the sides that were gone through', async () => {
    const store = new IndexedDbLinkStore();
    await store.save('one', () => ({ ...LINK, taken: { basis: 'estimate', chosen: false, existing: null, proposed: null }, applied: [{ route: 'r0', from: 'f0', mark: 'old', stops: {} }] }), PUBLISHED);
    const side = { routes: [], drawn: [], feed: null };
    const other = await openAsTheOther();
    const put = (value: unknown) => done(other.transaction('changes', 'readwrite').objectStore('changes').put(value, 'one'));
    await put({ version: 1, id: 'sent-1', existing: side, proposed: side });
    expect((await store.changes('one'))?.id).toBe('sent-1');
    expect(await store.changes('two')).toBeUndefined();

    const applied = [{ route: 'r1', from: 'f1', mark: 'm', stops: {} }, { route: 'r0', from: 'f0', mark: 'new', stops: {} }];
    await store.finish('one', 'sent-1', ['existing'], applied);
    expect(await store.changes('one')).toMatchObject({ existing: null, proposed: side });
    // One entry for each, and nothing else of the link changes.
    expect((await store.links()).get('one')).toMatchObject({ taken: { basis: 'estimate' }, applied: [{ from: 'f1' }, { from: 'f0', mark: 'new' }] });

    await put({ version: 1, id: 'sent-2', existing: null, proposed: side });
    await store.finish('one', 'sent-1', ['proposed'], []);
    expect((await store.changes('one'))?.id).toBe('sent-2');
    await store.finish('one', 'sent-2', ['proposed'], []);
    expect(await store.changes('one')).toBeUndefined();
    other.close();
  });

  it('lets the other application delete or change the database, and opens it again', async () => {
    const store = new IndexedDbLinkStore();
    await store.save('one', () => LINK, PUBLISHED);
    await done(indexedDB.deleteDatabase('mat3:link'));
    expect((await store.links()).size).toBe(0);
  });
});
