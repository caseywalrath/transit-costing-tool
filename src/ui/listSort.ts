import { useSyncExternalStore } from 'react';
import type { MenuGroup } from './menuItems';
import { readListSort, readRecentUse, recordRecentUse, writeListSort, LIST_SORT_KEY, RECENT_USE_KEY, type ListKind, type ListSortMode } from './preferences';

export type { ListKind, ListSortMode } from './preferences';

// Decision 0093 item 3. Pure sorting first; the hooks at the end read the device preferences.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Decision 0093 item 3.2: case-insensitive, digits compared as numbers. */
export function compareNames(a: string, b: string): number { return collator.compare(a, b); }

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Decision 0093 items 3.2 and 3.3. Name mode: by name, then by ID. Recent mode: items with a use time first, newest first, then the rest by name.
 * Returns a new array.
 */
export function sortListItems<T>(items: readonly T[], mode: ListSortMode, name: (item: T) => string, id: (item: T) => string, lastUsed: Readonly<Record<string, string>>): T[] {
  const byName = (a: T, b: T) => compareNames(name(a), name(b)) || compareText(id(a), id(b));
  const time = (item: T) => { const stored = lastUsed[id(item)]; const parsed = stored === undefined ? NaN : Date.parse(stored); return Number.isNaN(parsed) ? undefined : parsed; };
  if (mode === 'name') return [...items].sort(byName);
  return [...items].sort((a, b) => {
    const ta = time(a);
    const tb = time(b);
    if (ta !== undefined && tb !== undefined) return tb - ta || byName(a, b);
    if (ta !== undefined) return -1;
    if (tb !== undefined) return 1;
    return byName(a, b);
  });
}

/** The "Sort by" row that starts a sorted list's menu: a Name | Recent segmented control with no menu items (Decision 0093 item 3.4, amended by Decision 0095). */
export function sortByGroup(mode: ListSortMode, onChange: (mode: ListSortMode) => void): MenuGroup {
  return { items: [], segments: {
    label: 'Sort by',
    options: [{ value: 'name', text: 'Name', title: 'Name' }, { value: 'recent', text: 'Recent', title: 'Recently used' }],
    value: mode,
    onChange: (value) => onChange(value === 'recent' ? 'recent' : 'name'),
  } };
}

// The preferences are external state, so every subscriber re-renders when either changes. The snapshot is cached by the stored text.
const listeners = new Set<() => void>();
function notify() { listeners.forEach((listener) => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function storedRaw(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

let sortRaw: string | null | undefined;
let sortSnapshot = readListSort();
function currentSort() { const raw = storedRaw(LIST_SORT_KEY); if (raw !== sortRaw) { sortRaw = raw; sortSnapshot = readListSort(); } return sortSnapshot; }
let recentRaw: string | null | undefined;
let recentSnapshot: Record<string, string> = readRecentUse();
function currentRecent() { const raw = storedRaw(RECENT_USE_KEY); if (raw !== recentRaw) { recentRaw = raw; recentSnapshot = readRecentUse(); } return recentSnapshot; }

/** The sort choice for a list kind, and a setter that re-renders every menu of that kind. */
export function useListSort(kind: ListKind): [ListSortMode, (mode: ListSortMode) => void] {
  const mode = useSyncExternalStore(subscribe, () => currentSort()[kind]);
  return [mode, (next) => { writeListSort(kind, next); notify(); }];
}

/** The use times by item ID. */
export function useRecentUse(): Record<string, string> { return useSyncExternalStore(subscribe, currentRecent); }

/** Records the use and re-renders the subscribed menus. */
export function recordUse(id: string, now: Date = new Date()) { recordRecentUse(id, now); notify(); }
