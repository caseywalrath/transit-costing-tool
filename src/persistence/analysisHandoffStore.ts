import Dexie from 'dexie';
import { type AnalysisHandoff, analysisHandoffOf, type AnalysisHandoffs } from '../application/gtfs/analysisHandoff';

/** The Transit Analysis Tool's own database and table for what it sends here (Decision 0098 item 2). That application creates them. */
export const HANDOFF_DATABASE = 'mat3:costing';
export const HANDOFF_TABLE = 'sent';

/**
 * Reads what the Transit Analysis Tool left in the browser. The database is opened as it is found, so this application never creates or
 * upgrades it, and it is closed after each use, so it never blocks the other application. A database that is missing or unreadable reads
 * as nothing sent.
 */
export class AnalysisHandoffStore implements AnalysisHandoffs {
  async read(id: string): Promise<AnalysisHandoff | undefined> {
    return this.use(async (db) => analysisHandoffOf(id, await db.table(HANDOFF_TABLE).get(id)));
  }

  async forget(id: string): Promise<void> {
    await this.use((db) => db.table(HANDOFF_TABLE).delete(id));
  }

  private async use<T>(work: (db: Dexie) => PromiseLike<T>): Promise<T | undefined> {
    const db = new Dexie(HANDOFF_DATABASE);
    try {
      await db.open();
      return await work(db);
    } catch {
      return undefined;
    } finally {
      db.close();
    }
  }
}
