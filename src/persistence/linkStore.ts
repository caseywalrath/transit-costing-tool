import { CHANGES, costingLinkOf, LINK_DATABASE, LINK_STORES, linkChangesOf, LINKS, PUBLISHED, publishedLinkOf, type AppliedRoute, type CostingLink, type LinkChanges, type PublishedLink, type SideName } from '../application/link/linkRecord';
import type { LinkStore } from '../application/link/linkService';

/**
 * The database shared with the Transit Analysis Tool (Decision 0100 item 2). It is opened with plain IndexedDB, not Dexie: Dexie multiplies its
 * version numbers by ten, so the other application could not open what it had made. Whichever application comes first creates it, with
 * the same stores and keys kept apart from their values. A record of another version, or one that cannot be read, is as good as absent.
 */
export class IndexedDbLinkStore implements LinkStore {
  private opening: Promise<IDBDatabase> | undefined;
  private readonly channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(LINK_DATABASE);

  async links(): Promise<Map<string, CostingLink>> {
    const [ids, records] = await this.run([LINKS], 'readonly', (transaction) => [transaction.objectStore(LINKS).getAllKeys(), transaction.objectStore(LINKS).getAll()] as const);
    return new Map(ids.flatMap((id, index) => {
      const link = costingLinkOf(records[index]);
      return link ? [[String(id), link] as const] : [];
    }));
  }

  async published(id: string): Promise<PublishedLink | undefined> {
    const [record] = await this.run([PUBLISHED], 'readonly', (transaction) => [transaction.objectStore(PUBLISHED).get(id)] as const);
    return publishedLinkOf(record);
  }

  async save(id: string, link: (current: CostingLink | undefined) => CostingLink | undefined, published: PublishedLink): Promise<void> {
    let isWritten = false;
    await this.run([LINKS, PUBLISHED], 'readwrite', (transaction) => {
      const links = transaction.objectStore(LINKS);
      const reading = links.get(id);
      // Read and written in one transaction, so that what the other application writes meanwhile is not lost.
      reading.onsuccess = () => {
        const next = link(costingLinkOf(reading.result));
        if (!next) return;
        links.put(next, id);
        transaction.objectStore(PUBLISHED).put(published, id);
        isWritten = true;
      };
      return [] as const;
    });
    if (isWritten) this.channel?.postMessage(id);
  }

  async changes(id: string): Promise<LinkChanges | undefined> {
    const [record] = await this.run([CHANGES], 'readonly', (transaction) => [transaction.objectStore(CHANGES).get(id)] as const);
    return linkChangesOf(record);
  }

  async finish(id: string, changesId: string, sides: readonly SideName[], applied: readonly AppliedRoute[]): Promise<void> {
    await this.run([LINKS, CHANGES], 'readwrite', (transaction) => {
      const [links, changes] = [transaction.objectStore(LINKS), transaction.objectStore(CHANGES)];
      const reading = changes.get(id);
      reading.onsuccess = () => {
        const sent = linkChangesOf(reading.result);
        // Something was sent again since: that is still to be gone through.
        if (sent?.id !== changesId) return;
        const left = { ...sent, ...Object.fromEntries(sides.map((name) => [name, null])) } as LinkChanges;
        if (left.existing || left.proposed) changes.put(left, id); else changes.delete(id);
      };
      const linking = links.get(id);
      linking.onsuccess = () => {
        const link = costingLinkOf(linking.result);
        if (!link || !applied.length) return;
        const others = (link.applied ?? []).filter(({ from }) => !applied.some((one) => one.from === from));
        links.put({ ...link, applied: [...others, ...applied] }, id);
      };
      return [] as const;
    });
    this.channel?.postMessage(id);
  }

  subscribe(listener: () => void): () => void {
    this.channel?.addEventListener('message', listener);
    return () => this.channel?.removeEventListener('message', listener);
  }

  private open(): Promise<IDBDatabase> {
    this.opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(LINK_DATABASE, 1);
      request.onupgradeneeded = () => { for (const store of LINK_STORES) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store); };
      request.onsuccess = () => {
        const database = request.result;
        const forget = () => { this.opening = undefined; };
        database.onclose = forget;
        // The other application changes the database: let it.
        database.onversionchange = () => { database.close(); forget(); };
        resolve(database);
      };
      request.onerror = () => { this.opening = undefined; reject(request.error ?? new Error('The shared browser storage could not be opened.')); };
    });
    return this.opening;
  }

  /** Runs the requests of `work` in one transaction and gives their results once it is complete. */
  private async run<R extends readonly IDBRequest[]>(stores: string[], mode: IDBTransactionMode, work: (transaction: IDBTransaction) => R): Promise<{ [K in keyof R]: R[K] extends IDBRequest<infer T> ? T : never }> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(stores, mode);
      const requests = work(transaction);
      transaction.oncomplete = () => resolve(requests.map((request) => request.result) as { [K in keyof R]: R[K] extends IDBRequest<infer T> ? T : never });
      transaction.onabort = () => reject(transaction.error ?? new Error('The shared browser storage could not be used.'));
    });
  }
}
