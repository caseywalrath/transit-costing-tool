import { Fragment, type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from 'react';

/** What an item's `onSelect` can read about the click that chose it (Ctrl or ⌘ held, for example). Choosing by keyboard reports the held keys too. */
export type MenuSelectEvent = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };
export type MenuItem = {
  id: string; label: string; onSelect: (event: MenuSelectEvent) => void; disabled?: boolean; title?: string; checked?: boolean;
  /** With `checked`: `checkbox` for a toggle that is independent of the other items; the default `radio` marks one choice of a group. */ kind?: 'radio' | 'checkbox';
  destructive?: boolean; restoreFocus?: boolean; wrapLabel?: boolean;
  /** A symbol before the label of a command (Decision 0096). The other items of its group keep an empty column, so the labels line up. */ icon?: 'add';
  /** Plain text shown under the item and read as its description (for example the time of the last backup). An array shows one line each. */ note?: string | string[];
  /** Actions on the object this item names, shown in a context menu on right-click, the context-menu key, Shift+F10, or a touch long-press (Decision 0064). */ contextGroups?: () => MenuGroup[];
  /** The context menu's heading and accessible name prefix. Defaults to `label`. */ contextHeading?: string;
};
/**
 * A row of two to four exclusive choices drawn as a segmented control inside a menu (a view setting such as a list's sort, not a command).
 * Choosing a segment calls `onChange` and leaves the menu open. The segments are `menuitemradio` buttons in a labelled group, but arrow-key
 * movement treats the row as one stop (the checked segment), and open-focus and type-ahead skip it.
 */
export type MenuSegments = { label: string; options: Array<{ value: string; text: string; title?: string }>; value: string; onChange: (value: string) => void };
/**
 * `scroll`: the group's items scroll inside a box of about eight rows (Decision 0096), so the groups after it (the commands) stay in view. The
 * group's label stays above the box, and the checked item is scrolled into view when the menu opens.
 */
export type MenuGroup = { label?: string; items: MenuItem[]; segments?: MenuSegments; scroll?: boolean };
export type ContextRequest = { item: MenuItem; element: HTMLButtonElement; point?: { x: number; y: number } };

const LONG_PRESS_MS = 500;
const LONG_PRESS_SLOP_PX = 10;

/** True for the keys that open a context menu from the keyboard: the ContextMenu key and Shift+F10. */
export function isContextMenuKey(event: KeyboardEvent): boolean { return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'); }

const isSegment = (button: HTMLButtonElement) => button.dataset.menuSegment !== undefined;
const enabledMenuItems = (container: HTMLElement | null) => [...container?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? []];

/** The items that a menu focuses when it opens and that type-ahead searches: every enabled item except a segmented row's buttons. */
export function menuEntries(container: HTMLElement | null): HTMLButtonElement[] {
  const all = enabledMenuItems(container);
  const entries = all.filter((button) => !isSegment(button));
  // A menu with no enabled item besides its sort row (an empty list) still opens on the row's checked segment.
  return entries.length ? entries : all.filter((button) => button.getAttribute('aria-checked') === 'true');
}

/** Arrow, Home, and End movement between the enabled items of a menu (WAI-ARIA menu pattern). A segmented row is one stop. Returns true when it handled the key. */
export function moveMenuFocus(event: KeyboardEvent, container: HTMLElement | null): boolean {
  // Only the checked segment of a row is a stop; the row's own keys (Left, Right, Home, End) are handled by the row and do not reach here.
  const items = enabledMenuItems(container).filter((button) => !isSegment(button) || button.getAttribute('aria-checked') === 'true');
  // Focus on an unchecked segment counts as the row's stop, so Up and Down leave the row from where it is.
  const active = document.activeElement as HTMLButtonElement | null;
  const stop = active && isSegment(active) ? active.closest('[role="group"]')?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? active : active;
  const current = items.indexOf(stop as HTMLButtonElement);
  const entries = items.filter((button) => !isSegment(button));
  // Home and End go to the first and last item of the menu (its commands included), like the open focus; the sort row is reached with ArrowUp.
  const next = event.key === 'ArrowDown' ? (current + 1 + items.length) % items.length : event.key === 'ArrowUp' ? (current - 1 + items.length) % items.length : undefined;
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    (event.key === 'Home' ? entries[0] : entries[entries.length - 1])?.focus();
    return true;
  }
  if (next === undefined) return typeAhead(event, entries, entries.indexOf(active as HTMLButtonElement));
  event.preventDefault();
  items[next]?.focus();
  return true;
}

/** Decision 0082: typed characters move to the next item whose text starts with them (WAI-ARIA menu type-ahead); the buffer clears after 600 ms. */
let typed = { text: '', at: 0 };
function typeAhead(event: KeyboardEvent, items: HTMLButtonElement[], current: number): boolean {
  if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || (event.key === ' ' && !typed.text)) return false;
  const now = Date.now();
  typed = { text: (now - typed.at > 600 ? '' : typed.text) + event.key.toLowerCase(), at: now };
  // Repeating one letter cycles through the items that start with it.
  const query = [...typed.text].every((char) => char === typed.text[0]) ? typed.text[0]! : typed.text;
  const start = query.length === 1 ? current + 1 : Math.max(current, 0);
  // A checked item's text starts with its ✓ mark; leading marks and spaces are skipped so the checked item can be reached too.
  const label = (item: HTMLButtonElement) => (item.textContent ?? '').replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase();
  const order = [...items.slice(start), ...items.slice(0, start)];
  const match = order.find((item) => label(item).startsWith(query));
  if (!match) return false;
  event.preventDefault();
  match.focus();
  return true;
}

/** The groups, separators, labels, items and notes of a menu, shared by `MenuButton` and `ContextMenu`. */
export function MenuGroups({ groups, menuId, selectionStyle, onChoose, onItemContext }: { groups: MenuGroup[]; menuId: string; selectionStyle: 'check' | 'highlight'; onChoose: (item: MenuItem, event: MenuSelectEvent) => void; onItemContext?: (request: ContextRequest) => void }) {
  const press = useRef<{ timer: number; x: number; y: number } | undefined>(undefined);
  // A long-press that opened the context menu ends with a click on the same item; that click must not also choose it.
  const suppressClick = useRef(false);
  const cancelPress = () => { if (press.current) window.clearTimeout(press.current.timer); press.current = undefined; };
  return <>{groups.map((group, groupIndex) => <div className="action-menu-group" key={`${group.label ?? 'commands'}-${groupIndex}`}>
    {groupIndex > 0 && <div className="action-menu-separator" role="separator" />}
    {group.label && <div className="action-menu-label" role="presentation">{group.label}</div>}
    {group.segments && <MenuSegmentsRow segments={group.segments} />}
    {wrapItems(group, group.items.map((item) => {
      const iconColumn = group.items.some((entry) => entry.icon);
      const notes = ([] as string[]).concat(item.note ?? []).filter(Boolean);
      const noteId = (index: number) => `${menuId}-${item.id}-note${index ? `-${index}` : ''}`;
      const context = item.contextGroups && onItemContext ? (element: HTMLButtonElement, point?: { x: number; y: number }) => onItemContext({ item, element, point }) : undefined;
      return <Fragment key={item.id}><button type="button" role={item.checked === undefined ? 'menuitem' : item.kind === 'checkbox' ? 'menuitemcheckbox' : 'menuitemradio'} aria-checked={item.checked} aria-describedby={notes.length ? notes.map((_, index) => noteId(index)).join(' ') : undefined} aria-haspopup={context ? 'menu' : undefined} className={[item.destructive && 'subtle-danger', item.checked && selectionStyle === 'highlight' && 'menu-item-selected'].filter(Boolean).join(' ') || undefined} disabled={item.disabled} title={item.title}
        onClick={(event) => { if (suppressClick.current) { suppressClick.current = false; return; } if (item.disabled) return; onChoose(item, { ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey }); }}
        onContextMenu={context && ((event) => { if (event.shiftKey) return; event.preventDefault(); cancelPress(); context(event.currentTarget, { x: event.clientX, y: event.clientY }); })}
        onKeyDown={context && ((event) => { if (!isContextMenuKey(event)) return; event.preventDefault(); event.stopPropagation(); context(event.currentTarget); })}
        onPointerDown={context && ((event) => { if (event.pointerType !== 'touch') return; cancelPress(); const element = event.currentTarget; const { clientX: x, clientY: y } = event; press.current = { x, y, timer: window.setTimeout(() => { press.current = undefined; suppressClick.current = true; context(element, { x, y }); }, LONG_PRESS_MS) }; })}
        onPointerMove={context && ((event) => { if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > LONG_PRESS_SLOP_PX) cancelPress(); })}
        onPointerUp={context && cancelPress} onPointerCancel={context && cancelPress}
      >{item.checked !== undefined && selectionStyle === 'check' && <span className="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>}{iconColumn && <span className="menu-icon" aria-hidden="true" data-icon={item.icon === 'add' ? '+' : undefined} />}<span className={item.wrapLabel ? 'menu-item-label menu-item-label--wrap' : 'menu-item-label'}>{item.label}</span></button>{notes.map((note, index) => <div className="action-menu-note" role="presentation" id={noteId(index)} key={index}>{note}</div>)}</Fragment>;
    }))}
  </div>)}</>;
}

const wrapItems = (group: MenuGroup, items: ReactNode) => group.scroll ? <MenuScrollList>{items}</MenuScrollList> : items;

/**
 * The scrolling box of a `scroll` group. It scrolls the checked item to the middle of the box (only the box, never the page) when the menu opens
 * and again when the item moves because the list was re-sorted. Opening by ArrowDown or ArrowUp then focuses the first or last entry, and the
 * browser scrolls that entry into view.
 */
function MenuScrollList({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const centeredAt = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const list = box.current;
    const checked = list?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!list || !checked || centeredAt.current === checked.offsetTop) return;
    centeredAt.current = checked.offsetTop;
    list.scrollTop = checked.offsetTop - (list.clientHeight - checked.offsetHeight) / 2;
  });
  return <div className="action-menu-scroll" ref={box}>{children}</div>;
}

/** A segmented row inside a menu. Left, Right, Home, and End move to a segment and choose it, wrapping at the ends; Up and Down leave the row. */
function MenuSegmentsRow({ segments }: { segments: MenuSegments }) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const { options, value, onChange } = segments;
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = options.length - 1;
    const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : undefined;
    if (target === undefined) return;
    // The menu would otherwise treat Home and End as a move to its first and last item.
    event.preventDefault();
    event.stopPropagation();
    buttons.current[target]?.focus();
    if (options[target]!.value !== value) onChange(options[target]!.value);
  }
  return <div className="menu-segments" role="group" aria-label={segments.label}>
    <span className="menu-segments-label" aria-hidden="true">{segments.label}</span>
    <div className="segmented">
      {options.map((option, index) => {
        const checked = option.value === value;
        return <button key={option.value} ref={(element) => { buttons.current[index] = element; }} type="button" role="menuitemradio" aria-checked={checked} data-menu-segment="" title={option.title} aria-label={option.title}
          className="segmented__segment" onClick={() => { if (!checked) onChange(option.value); }} onKeyDown={(event) => move(event, index)}>{option.text}</button>;
      })}
    </div>
  </div>;
}
