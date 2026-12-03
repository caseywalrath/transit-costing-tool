// Review package U03 (I-026, finding 4-010): a stored value of the wrong shape must read as "nothing stored".
import { describe, expect, it, vi } from 'vitest';
import { readRateHistory, readStoredRecord, rememberRate, storedText, storedTextMap } from './preferences';

const store = (value: string | null) => ({ getItem: () => value });

describe('readStoredRecord', () => {
  it('reads a stored object', () => { expect(readStoredRecord('k', store('{"projectId":"p1"}'))).toEqual({ projectId: 'p1' }); });
  it.each(['null', '[]', '[1,2]', '5', '"text"', 'true', '{broken', '', null])('reads %s as an empty record', (stored) => {
    expect(readStoredRecord('k', store(stored))).toEqual({});
  });
  it('reads a missing storage or a throwing storage as an empty record', () => {
    expect(readStoredRecord('k', undefined)).toEqual({});
    expect(readStoredRecord('k', { getItem: () => { throw new Error('blocked'); } })).toEqual({});
  });
});

describe('storedText and storedTextMap', () => {
  it('keep only non-empty strings', () => {
    expect(storedText('a')).toBe('a');
    for (const value of ['', 5, null, undefined, {}, ['a']]) expect(storedText(value)).toBeUndefined();
    expect(storedTextMap({ a: 'x', b: 5, c: '', d: null })).toEqual({ a: 'x' });
    for (const value of [null, [], 'a', 5, {}, { a: 1 }]) expect(storedTextMap(value)).toBeUndefined();
  });
});

describe('side-by-side Trips preference', () => {
  it('reads off when nothing or a wrong shape is stored', async () => {
    const { readSideBySidePreference } = await import('./preferences');
    const off = { on: false, leftDirectionId: undefined, rightDirectionId: undefined };
    expect(readSideBySidePreference(store(null))).toEqual(off);
    expect(readSideBySidePreference(store('[]'))).toEqual(off);
    expect(readSideBySidePreference(store('{"on":"yes","leftDirectionId":5}'))).toEqual(off);
    expect(readSideBySidePreference(store('{"on":true,"leftDirectionId":"d2","rightDirectionId":"d1"}'))).toEqual({ on: true, leftDirectionId: 'd2', rightDirectionId: 'd1' });
  });
  it('picks the stored left direction, or the first by sequence, and the first other direction on the right', async () => {
    const { sideBySideDirectionIds } = await import('./preferences');
    const directions = [{ id: 'b', sequence: 2 }, { id: 'a', sequence: 1 }, { id: 'c', sequence: 3 }];
    expect(sideBySideDirectionIds(directions, undefined)).toEqual(['a', 'b']);
    expect(sideBySideDirectionIds(directions, 'b')).toEqual(['b', 'a']);
    expect(sideBySideDirectionIds(directions, 'gone')).toEqual(['a', 'b']);
    expect(sideBySideDirectionIds([{ id: 'a', sequence: 1 }], 'a')).toBeUndefined();
    expect(sideBySideDirectionIds(directions, 'a', 'c')).toEqual(['a', 'c']);
    expect(sideBySideDirectionIds(directions, 'c', 'c')).toEqual(['c', 'a']);
  });
});

describe('recent operating cost rates (Decision 0061)', () => {
  const entry = (rate: number, rateYear = 2024, sourceType: 'user' | 'ntd' = 'user') => ({ rate, rateYear, sourceType });
  it('puts the newest first, moves an identical entry to the top, and keeps ten', () => {
    expect(rememberRate([entry(1), entry(2)], entry(2))).toEqual([entry(2), entry(1)]);
    expect(rememberRate([entry(1)], entry(1, 2025))).toEqual([entry(1, 2025), entry(1)]);
    const full = Array.from({ length: 10 }, (_, index) => entry(index + 1));
    const next = rememberRate(full, entry(99));
    expect(next).toHaveLength(10);
    expect(next[0]).toEqual(entry(99));
    expect(next).not.toContainEqual(entry(10));
  });
  it('reads well-formed entries and drops the rest', () => {
    const stored = JSON.stringify([entry(150.5), { rate: -1, rateYear: 2024, sourceType: 'user' }, { rate: 'x', rateYear: 2024, sourceType: 'user' }, { rate: 1, rateYear: 2024, sourceType: 'other' }, { rate: 1, rateYear: 0, sourceType: 'user' }, null, entry(150.5)]);
    expect(readRateHistory(store(stored))).toEqual([entry(150.5)]);
  });
  it.each(['{"a":1}', '5', '{broken', '', null])('reads %s as an empty list', (stored) => { expect(readRateHistory(store(stored))).toEqual([]); });
});

describe('readWorkingContext', () => {
  it('reads a stored context back unchanged', async () => {
    const { readWorkingContext } = await import('./preferences');
    const context = { scenarios: { s1: { tripProfileId: 'p1', serviceDayId: 'd1' } }, routes: { r1: { directionId: 'dir1' } } };
    expect(readWorkingContext(store(JSON.stringify(context)))).toEqual(context);
  });
  it.each([null, 'null', '[]', '5'])('reads %s as an empty context', async (stored) => {
    const { readWorkingContext } = await import('./preferences');
    expect(readWorkingContext(store(stored))).toEqual({ scenarios: {}, routes: {} });
  });
  it('reads wrong-shaped and empty entries as not stored', async () => {
    const { readWorkingContext } = await import('./preferences');
    expect(readWorkingContext(store('{"scenarios":{"s1":"x","s2":[1],"s3":{"tripProfileId":5,"serviceDayId":null}},"routes":{"r1":5,"r2":{"directionId":""}}}'))).toEqual({ scenarios: {}, routes: {} });
    expect(readWorkingContext(store('{"scenarios":{"s1":{"tripProfileId":"","serviceDayId":""}},"routes":{"r1":{"directionId":""}}}'))).toEqual({ scenarios: {}, routes: {} });
  });
  it('keeps the good entries when one entry is bad', async () => {
    const { readWorkingContext } = await import('./preferences');
    expect(readWorkingContext(store('{"scenarios":{"bad":null,"good":{"tripProfileId":"p1"}},"routes":{"bad":[],"r1":{"directionId":"d1"}}}'))).toEqual({ scenarios: { good: { tripProfileId: 'p1' } }, routes: { r1: { directionId: 'd1' } } });
  });
});

// Decision 0093 item 1.2 and 1.3: the remembered cost basis and the rule that resolves it when Costing opens.
describe('Decision 0093 item 1: remembered cost basis', () => {
  it('reads estimated and an older estimated:{id} as an explicit Estimated choice', async () => {
    const { rememberedCostBasis, COST_BASIS_KIND_KEY } = await import('./preferences');
    const fake = { items: new Map<string, string>(), getItem(key: string) { return this.items.get(key) ?? null; }, setItem(key: string, value: string) { this.items.set(key, value); } };
    vi.stubGlobal('localStorage', fake);
    try {
      for (const value of ['estimated', 'estimated:profile-1']) {
        fake.items.set(COST_BASIS_KIND_KEY, JSON.stringify({ scenario: value }));
        expect(rememberedCostBasis('scenario')).toEqual({ kind: 'estimated' });
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it('reads blocked:{id} as Blocked for that Blocking scenario only', async () => {
    const { rememberedCostBasis, COST_BASIS_KIND_KEY } = await import('./preferences');
    const fake = { items: new Map<string, string>([[COST_BASIS_KIND_KEY, JSON.stringify({ scenario: 'blocked:blocking-a' })]]), getItem(key: string) { return this.items.get(key) ?? null; }, setItem() { /* unused */ } };
    vi.stubGlobal('localStorage', fake);
    try {
      expect(rememberedCostBasis('scenario')).toEqual({ kind: 'blocked', blockingScenarioId: 'blocking-a' });
    } finally { vi.unstubAllGlobals(); }
  });

  it('reads a plain blocked, a missing value, an empty id, and any other value as no choice', async () => {
    const { rememberedCostBasis, COST_BASIS_KIND_KEY } = await import('./preferences');
    const cases: Array<string | undefined> = ['blocked', 'blocked:', 'other', '', undefined];
    for (const value of cases) {
      const stored = value === undefined ? {} : { scenario: value };
      const fake = { items: new Map<string, string>([[COST_BASIS_KIND_KEY, JSON.stringify(stored)]]), getItem(key: string) { return this.items.get(key) ?? null; }, setItem() { /* unused */ } };
      vi.stubGlobal('localStorage', fake);
      try {
        expect(rememberedCostBasis('scenario')).toBeUndefined();
      } finally { vi.unstubAllGlobals(); }
    }
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem() { /* unused */ } });
    try {
      expect(rememberedCostBasis('scenario')).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it('writes estimated or blocked:{id} and keeps the other Scenarios', async () => {
    const { rememberCostBasis, COST_BASIS_KIND_KEY } = await import('./preferences');
    const fake = { items: new Map<string, string>([[COST_BASIS_KIND_KEY, JSON.stringify({ other: 'estimated' })]]), getItem(key: string) { return this.items.get(key) ?? null; }, setItem(key: string, value: string) { this.items.set(key, value); } };
    vi.stubGlobal('localStorage', fake);
    try {
      rememberCostBasis('scenario', { kind: 'blocked', blockingScenarioId: 'blocking-a' });
      expect(JSON.parse(fake.items.get(COST_BASIS_KIND_KEY)!)).toEqual({ other: 'estimated', scenario: 'blocked:blocking-a' });
      rememberCostBasis('scenario', { kind: 'estimated' });
      expect(JSON.parse(fake.items.get(COST_BASIS_KIND_KEY)!)).toEqual({ other: 'estimated', scenario: 'estimated' });
    } finally { vi.unstubAllGlobals(); }
  });

  it('resolves the basis: explicit Estimated, explicit Blocked for the working Blocking scenario, else by completeness', async () => {
    const { resolveCostBasisKind } = await import('./preferences');
    const estimated = { kind: 'estimated' as const };
    const blockedA = { kind: 'blocked' as const, blockingScenarioId: 'blocking-a' };
    // An explicit Estimated choice wins even when the Blocking scenario is complete.
    expect(resolveCostBasisKind(estimated, 'blocking-a', true)).toBe('estimated');
    // An explicit Blocked choice for the working Blocking scenario wins even when it is incomplete.
    expect(resolveCostBasisKind(blockedA, 'blocking-a', false)).toBe('blocked');
    // A Blocked choice for another Blocking scenario does not apply: completeness decides.
    expect(resolveCostBasisKind(blockedA, 'blocking-b', true)).toBe('blocked');
    expect(resolveCostBasisKind(blockedA, 'blocking-b', false)).toBe('estimated');
    // No choice: Blocked when complete, Estimated when not.
    expect(resolveCostBasisKind(undefined, 'blocking-a', true)).toBe('blocked');
    expect(resolveCostBasisKind(undefined, 'blocking-a', false)).toBe('estimated');
    // No working Blocking scenario is never complete.
    expect(resolveCostBasisKind(undefined, '', false)).toBe('estimated');
  });
});

// Decision 0093 item 3: the list sort choice and the recent-use times.
describe('Decision 0093 item 3: list sort preferences', () => {
  const fakeStorage = () => ({ items: new Map<string, string>(), getItem(key: string) { return this.items.get(key) ?? null; }, setItem(key: string, value: string) { this.items.set(key, value); } });

  it('reads Name for every kind when nothing, a bad value, or an unknown mode is stored', async () => {
    const { readListSort } = await import('./preferences');
    const allName = { project: 'name', scenario: 'name', tripProfile: 'name', blockingScenario: 'name' };
    expect(readListSort(store(null))).toEqual(allName);
    expect(readListSort(store('[1]'))).toEqual(allName);
    expect(readListSort(store('{broken'))).toEqual(allName);
    expect(readListSort(store('{"project":"edited","scenario":5}'))).toEqual(allName);
    expect(readListSort(store('{"scenario":"recent","tripProfile":"recent"}'))).toEqual({ ...allName, scenario: 'recent', tripProfile: 'recent' });
  });

  it('writes one kind without changing the others, and survives a storage that throws', async () => {
    const { writeListSort, readListSort, LIST_SORT_KEY } = await import('./preferences');
    const fake = fakeStorage();
    vi.stubGlobal('localStorage', fake);
    try {
      writeListSort('project', 'recent');
      writeListSort('scenario', 'recent');
      writeListSort('project', 'name');
      expect(readListSort(fake)).toEqual({ project: 'name', scenario: 'recent', tripProfile: 'name', blockingScenario: 'name' });
      expect(fake.items.has(LIST_SORT_KEY)).toBe(true);
      vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
      expect(() => writeListSort('project', 'recent')).not.toThrow();
    } finally { vi.unstubAllGlobals(); }
  });

  it('reads no use times from a bad value and drops entries that are not dates', async () => {
    const { readRecentUse } = await import('./preferences');
    expect(readRecentUse(store(null))).toEqual({});
    expect(readRecentUse(store('[]'))).toEqual({});
    expect(readRecentUse(store('{"a":"2026-12-01T00:00:00.000Z","b":"never","c":5}'))).toEqual({ a: '2026-12-01T00:00:00.000Z' });
  });

  it('records a use time, ignores an empty ID, and keeps the 300 newest entries', async () => {
    const { recordRecentUse, readRecentUse, RECENT_USE_LIMIT } = await import('./preferences');
    const fake = fakeStorage();
    vi.stubGlobal('localStorage', fake);
    try {
      recordRecentUse('', new Date('2026-12-01T00:00:00Z'));
      expect(readRecentUse(fake)).toEqual({});
      expect(RECENT_USE_LIMIT).toBe(300);
      for (let index = 0; index < 305; index += 1) recordRecentUse(`item-${index}`, new Date(Date.UTC(2026, 11, 1, 0, 0, index)));
      const stored = readRecentUse(fake);
      expect(Object.keys(stored)).toHaveLength(300);
      expect(stored['item-304']).toBe('2026-12-01T00:05:04.000Z');
      expect(stored['item-5']).toBeDefined();
      expect(stored['item-4']).toBeUndefined();
      recordRecentUse('item-0', new Date('2026-12-02T00:00:00Z'));
      expect(readRecentUse(fake)['item-0']).toBe('2026-12-02T00:00:00.000Z');
      expect(Object.keys(readRecentUse(fake))).toHaveLength(300);
    } finally { vi.unstubAllGlobals(); }
  });
});
