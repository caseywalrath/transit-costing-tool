import { useEffect, useId, useRef } from 'react';
import type { LinkPlace } from '../../application/link/linkAddress';
import type { LinkSide, SideName } from '../../application/link/linkRecord';
import { basisOf, linkRows, notFullyBlocked, type ChangeKind, type LinkCell, type LinkRow, type LinkSideRows, type SideProblem } from '../../application/link/linkRows';
import type { LinkedPair } from '../../application/link/linkService';

const SIDES: Record<SideName, string> = { existing: 'Existing', proposed: 'Proposed' };
const CELLS: Record<Extract<LinkCell, string>, string> = {
  same: '✓', none: '–', new: 'New', changed: 'Changed', removed: 'Removed', notThere: 'Not in costing tool', locations: 'No stop locations', direction: 'No direction', times: 'Trips without times',
};
const CHANGES: Record<ChangeKind, string> = { line: 'Line changed', moved: 'Stops moved', renamed: 'Stops renamed', added: 'Stops added', gone: 'Stops removed' };
const PROBLEMS: Record<SideProblem, string> = { removed: 'Removed', locations: 'No stop locations', rate: 'No rate', layover: 'No layover share', invalid: 'Costing not valid' };
const PROBLEM_TAB = { removed: undefined, locations: 'route', rate: 'costing', layover: 'costing', invalid: 'costing' } as const;

const minutes = (value: number) => String(Math.round(value * 2) / 2);
const sideText = (side: LinkSide) => `${side.scenario.name} · ${side.tripProfile.name}`;
/** What a pair is called: its project in the Transit Analysis Tool, once there is one. */
const pairText = ({ link }: LinkedPair) => link.analysis?.name ?? [link.existing, link.proposed].flatMap((side) => (side ? [sideText(side)] : [])).join(' → ');

/**
 * What the Transit Analysis Tool has of the open Trip profile (Decision 0100 item 9). It has the same rows and words there. A warning opens
 * the screen where it is dealt with.
 */
export function LinkDrawer({ pairs, pairId, onPair, onPlace, onUpdate, onOpen, onClose }: {
  /** Those that the open Trip profile is in, at least one. */
  pairs: LinkedPair[];
  pairId: string | undefined;
  onPair: (id: string) => void;
  onPlace: (place: LinkPlace) => void;
  /** Goes through what was sent (Decision 0102). Undefined in a tab that may not write. */
  onUpdate: ((pair: LinkedPair) => void) | undefined;
  onOpen: (pair: LinkedPair) => void;
  onClose: () => void;
}) {
  const id = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); } };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [onClose]);
  useEffect(() => { closeButton.current?.focus(); }, []);

  const pair = pairs.find((item) => item.id === pairId) ?? pairs[0];
  const { link, published, sent } = pair;
  const sides = published ? linkRows(link, published, sent) : [];
  const unblocked = published && notFullyBlocked(link, published);
  const place = (tab: LinkPlace['tab'], name: SideName, routeId?: string) => () => {
    const side = link[name];
    if (side) onPlace({ tab, projectId: link.costing.id, scenarioId: side.scenario.id, tripProfileId: side.tripProfile.id, ...(routeId ? { routeId } : {}) });
  };

  return <aside className="shift-drawer link-drawer" role="complementary" aria-labelledby={`${id}-title`}>
    <header>
      <h2 id={`${id}-title`}>Analysis link</h2>
      <button ref={closeButton} className="icon-button" type="button" aria-label="Close Analysis link" title="Close Analysis link" onClick={onClose}>×</button>
    </header>
    <div className="shift-drawer-body">
      {pairs.length > 1 && <select aria-label="Pair" value={pair.id} onChange={(event) => onPair(event.target.value)}>{pairs.map((item) => <option key={item.id} value={item.id}>{pairText(item)}</option>)}</select>}
      <dl className="link-facts">
        {sides.map(({ name, side, problems }) => <div key={name}><dt>{SIDES[name]}</dt><dd>{sideText(side)}{problems.map((problem) => {
          const tab = PROBLEM_TAB[problem];
          return tab ? <button key={problem} type="button" className="link-warning" onClick={place(tab, name)}>{PROBLEMS[problem]}</button> : <span key={problem} className="link-warning">{PROBLEMS[problem]}</span>;
        })}</dd></div>)}
        {published && <div><dt>Cost from</dt><dd>{basisOf(link, published) === 'blocks' ? 'Blocks' : 'Estimate'}{unblocked && <button type="button" className="link-warning" onClick={place('blocking', unblocked)}>Not fully blocked</button>}</dd></div>}
      </dl>
      {sides.some((side) => side.rows.length > 0) && <table className="link-table">
        <thead>
          <tr><th scope="col" rowSpan={2}><span className="visually-hidden">Route</span></th><th scope="colgroup">Analysis</th><th scope="colgroup" colSpan={2}>Costing</th></tr>
          <tr><th scope="col">Line, stops</th><th scope="col">Trips</th><th scope="col">Cost</th></tr>
        </thead>
        {sides.map((side) => <SideBody key={side.name} side={side} headed={sides.length > 1} onLocations={(routeId) => place('route', side.name, routeId)()} />)}
      </table>}
    </div>
    <footer>
      <button type="button" className={sent ? undefined : 'primary'} onClick={() => onOpen(pair)}>Open in analysis tool</button>
      {sent && <button type="button" className="primary" disabled={!onUpdate} onClick={() => onUpdate?.(pair)}>Update</button>}
    </footer>
  </aside>;
}

/** The Routes with something to do, or something waiting, come first. */
function SideBody({ side, headed, onLocations }: { side: LinkSideRows; headed: boolean; onLocations: (routeId: string) => void }) {
  const rows = [...side.rows.filter((row) => !row.settled), ...side.rows.filter((row) => row.settled)];
  if (!rows.length) return null;
  return <tbody>
    {headed && <tr className="link-table__side"><th scope="rowgroup" colSpan={4}>{SIDES[side.name]}</th></tr>}
    {rows.map((row) => <Row key={row.routeId} row={row} onLocations={onLocations} />)}
  </tbody>;
}

function Row({ row, onLocations }: { row: LinkRow; onLocations: (routeId: string) => void }) {
  return <tr>
    <th scope="row">{[row.number, row.name].filter(Boolean).join(' ')}</th>
    <td>{row.changes.map((kind) => <span key={kind} className="link-waits link-change">{CHANGES[kind]}</span>)}
      {row.changes.length > 0 && row.line === 'same' ? null : row.line === 'locations' ? <button type="button" className="link-warning" onClick={() => onLocations(row.routeId)}>{CELLS.locations}</button> : <Cell cell={row.line} />}</td>
    <td><Cell cell={row.trips} /></td>
    <td><Cell cell={row.cost} /></td>
  </tr>;
}

function Cell({ cell }: { cell: LinkCell }) {
  if (typeof cell === 'object') return <span className="link-waits">{minutes(cell.from)} → {minutes(cell.to)} min</span>;
  if (cell === 'same') return <span className="link-same" role="img" aria-label="The same">{CELLS.same}</span>;
  if (cell === 'none') return <span className="link-same" aria-hidden="true">{CELLS.none}</span>;
  return <span className={cell === 'new' || cell === 'changed' ? 'link-waits' : 'link-warning'}>{CELLS[cell]}</span>;
}
