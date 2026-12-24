import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { analysisHandoffOf, handoffIdOf } from '../application/gtfs/analysisHandoff';
import { AnalysisHandoffStore, HANDOFF_DATABASE, HANDOFF_TABLE } from './analysisHandoffStore';

const FEED = new Uint8Array([80, 75, 3, 4]).buffer;
const RECORD = { version: 1, name: 'Colfax study', feed: FEED, annualDays: { weekday: 255, saturday: 52, sunday: 58 } };

/** Writes a record the way the Transit Analysis Tool does: with IndexedDB alone, version 1, and the id beside the value. */
function send(id: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(HANDOFF_DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(HANDOFF_TABLE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction(HANDOFF_TABLE, 'readwrite');
      transaction.objectStore(HANDOFF_TABLE).put(value, id);
      transaction.oncomplete = () => { request.result.close(); resolve(); };
    };
  });
}

afterEach(() => Dexie.delete(HANDOFF_DATABASE));

describe('AnalysisHandoffStore', () => {
  it('reads what the other application stored, and forgets it', async () => {
    const store = new AnalysisHandoffStore();
    await send('a1', RECORD);
    const handoff = await store.read('a1');
    expect(handoff).toMatchObject({ id: 'a1', name: 'Colfax study', annualDays: { weekday: 255, saturday: 52, sunday: 58 } });
    expect(handoff?.file.name).toBe('Colfax study.zip');
    expect(new Uint8Array(await handoff!.file.arrayBuffer())).toEqual(new Uint8Array(FEED));
    await store.forget('a1');
    expect(await store.read('a1')).toBeUndefined();
  });

  it('reads nothing where nothing was sent, and does not create the other application\'s database', async () => {
    const store = new AnalysisHandoffStore();
    expect(await store.read('a1')).toBeUndefined();
    await store.forget('a1');
    expect(await Dexie.exists(HANDOFF_DATABASE)).toBe(false);
  });

  it('closes the database, so the other application can delete or upgrade it', async () => {
    await send('a1', RECORD);
    await new AnalysisHandoffStore().read('a1');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(HANDOFF_DATABASE);
      request.onsuccess = () => resolve();
      request.onblocked = () => reject(new Error('The database is still open.'));
    });
  });
});

describe('analysisHandoffOf', () => {
  it('reads the link where there is a whole one, and does without it otherwise', () => {
    const [analysis, routes] = [{ id: 'study', name: 'Colfax study' }, [{ id: '1', from: 'drawn', mark: 'm', number: '1', name: 'One' }]];
    expect(analysisHandoffOf('a1', { ...RECORD, analysis, routes })?.link).toEqual({ analysis, routes });
    expect(analysisHandoffOf('a1', RECORD)).not.toHaveProperty('link');
    expect(analysisHandoffOf('a1', { ...RECORD, analysis, routes: [{ id: '1' }] })).toBeDefined();
    expect(analysisHandoffOf('a1', { ...RECORD, analysis, routes: [{ id: '1' }] })).not.toHaveProperty('link');
  });

  it('refuses a record of another version or without what it needs', () => {
    expect(analysisHandoffOf('a1', undefined)).toBeUndefined();
    expect(analysisHandoffOf('a1', { ...RECORD, version: 2 })).toBeUndefined();
    expect(analysisHandoffOf('a1', { ...RECORD, feed: 'text' })).toBeUndefined();
    expect(analysisHandoffOf('a1', { ...RECORD, annualDays: { weekday: 255, saturday: 52 } })).toBeUndefined();
    expect(analysisHandoffOf('a1', { ...RECORD, annualDays: { weekday: 255.5, saturday: 52, sunday: 58 } })).toBeUndefined();
  });

  it('names the file after the project, without characters that a file name cannot hold', () => {
    expect(analysisHandoffOf('a1', { ...RECORD, name: 'Lines 15/24: "new"' })?.file.name).toBe('Lines 15-24- -new-.zip');
    expect(analysisHandoffOf('a1', { ...RECORD, name: '  ' })?.name).toBe('Analysis project');
  });
});

describe('handoffIdOf', () => {
  it('reads the id from the address, and nothing from other fragments', () => {
    expect(handoffIdOf('#analysis=3f2a')).toBe('3f2a');
    expect(handoffIdOf('')).toBeUndefined();
    expect(handoffIdOf('#analysis=')).toBeUndefined();
    expect(handoffIdOf('#route')).toBeUndefined();
  });
});
