// Decision 0093 item 3: list sorting.
import { describe, expect, it } from 'vitest';
import { compareNames, sortByGroup, sortListItems } from './listSort';

type Item = { id: string; name: string };
const item = (id: string, name: string): Item => ({ id, name });
const sort = (items: Item[], mode: 'name' | 'recent', used: Record<string, string> = {}) => sortListItems(items, mode, (entry) => entry.name, (entry) => entry.id, used).map((entry) => entry.id);

describe('compareNames', () => {
  it('ignores case and compares digits as numbers', () => {
    expect(compareNames('alpha', 'Beta')).toBeLessThan(0);
    expect(compareNames('Scenario 2', 'Scenario 10')).toBeLessThan(0);
    expect(compareNames('ALPHA', 'alpha')).toBe(0);
  });
});

describe('sortListItems', () => {
  const items = [item('c', 'Scenario 10'), item('a', 'alpha'), item('b', 'Scenario 2')];
  it('sorts by name, case-insensitive and numeric', () => { expect(sort(items, 'name')).toEqual(['a', 'b', 'c']); });
  it('orders equal names by ID', () => { expect(sort([item('z', 'Same'), item('m', 'same'), item('a', 'SAME')], 'name')).toEqual(['a', 'm', 'z']); });
  it('puts used items first, newest first, then unused items by name', () => {
    expect(sort(items, 'recent', { c: '2026-12-01T10:00:00.000Z', b: '2026-12-02T10:00:00.000Z' })).toEqual(['b', 'c', 'a']);
  });
  it('is Name order when nothing was used, and ignores a bad time', () => {
    expect(sort(items, 'recent')).toEqual(['a', 'b', 'c']);
    expect(sort(items, 'recent', { c: 'never' })).toEqual(['a', 'b', 'c']);
  });
  it('orders equal use times by name and does not change its input', () => {
    const input = [item('x', 'B'), item('y', 'A')];
    expect(sort(input, 'recent', { x: '2026-12-01T00:00:00.000Z', y: '2026-12-01T00:00:00.000Z' })).toEqual(['y', 'x']);
    expect(input.map((entry) => entry.id)).toEqual(['x', 'y']);
  });
});

describe('sortByGroup', () => {
  it('is a segmented row with no menu items, and it checks the current mode', () => {
    const group = sortByGroup('recent', () => undefined);
    expect(group.items).toEqual([]);
    expect(group.segments?.label).toBe('Sort by');
    expect(group.segments?.value).toBe('recent');
    expect(group.segments?.options.map((option) => [option.value, option.text, option.title])).toEqual([['name', 'Name', 'Name'], ['recent', 'Recent', 'Recently used']]);
  });

  it('reports the chosen mode', () => {
    const chosen: string[] = [];
    const group = sortByGroup('name', (mode) => chosen.push(mode));
    group.segments?.onChange('recent');
    group.segments?.onChange('name');
    expect(chosen).toEqual(['recent', 'name']);
  });
});
