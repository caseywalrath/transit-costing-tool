import { useState } from 'react';
import { chosenAtFirst, type AnalysisChangesReview, type ChosenChanges } from '../../application/link/analysisChangesService';
import type { AnalysisChangeKind, AnalysisKept } from '../../domain/analysisChanges';
import { ModalDialog } from '../ModalDialog';

const KINDS: Record<AnalysisChangeKind, string> = {
  line: 'Line', moved: 'Stops moved', renamed: 'Stops renamed', added: 'Stops added', gone: 'Stops removed', missingMiles: 'Missing miles', otherMiles: 'Miles changed',
};
const KEPT: Record<AnalysisKept, string> = {
  timepoint: 'Timepoint, stays', outside: 'Beyond the first or last timepoint', line: 'Line not at the timepoints', missing: 'No longer in this scenario',
};
const routeText = ({ number, name }: { number: string; name: string }) => [number, name].filter(Boolean).join(' ');

/**
 * What the Transit Analysis Tool sent, for one Scenario (Decision 0102 item 4): per Route and kind of change, with the stops by name, and
 * below them what stays as it is. `onApply` gives an error text when nothing was saved.
 */
export function AnalysisChangesDialog({ review, onApply, onClose }: { review: AnalysisChangesReview; onApply: (chosen: ChosenChanges) => Promise<string | undefined>; onClose: () => void }) {
  const [chosen, setChosen] = useState(() => chosenAtFirst(review));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function chooseKind(from: string, kind: AnalysisChangeKind, isOn: boolean) {
    const kinds = new Set(chosen.kinds.get(from));
    if (isOn) kinds.add(kind); else kinds.delete(kind);
    setChosen({ ...chosen, kinds: new Map(chosen.kinds).set(from, kinds) });
  }
  function chooseDrawn(from: string, isOn: boolean) {
    const drawn = new Set(chosen.drawn);
    if (isOn) drawn.add(from); else drawn.delete(from);
    setChosen({ ...chosen, drawn });
  }
  async function apply() {
    setBusy(true);
    setError('');
    const refused = await onApply(chosen);
    if (refused) { setError(refused); setBusy(false); }
  }
  return <ModalDialog labelledBy="analysis-changes-title" className="confirm-dialog preview-dialog route-stop-dialog analysis-changes" onClose={onClose} busy={busy}>
    <h2 id="analysis-changes-title">Update {review.scenario.name} from analysis tool</h2>
    <div className="preview-times"><table aria-label="Changes">
      {review.routes.map((route) => <tbody key={route.from}>
        <tr><th scope="rowgroup" colSpan={2}>{routeText(route)}</th></tr>
        {route.changes.map(({ kind, names }) => <tr key={kind}>
          <td><label className="analysis-changes__check"><input type="checkbox" checked={chosen.kinds.get(route.from)?.has(kind) ?? false} disabled={busy} onChange={(event) => chooseKind(route.from, kind, event.target.checked)} />{KINDS[kind]}</label></td>
          <td><Names names={names} /></td>
        </tr>)}
        {route.kept.map(({ reason, names }) => <tr key={reason} className="analysis-changes__kept"><td>{KEPT[reason]}</td><td><Names names={names} /></td></tr>)}
        {!route.changes.length && !route.kept.length && <tr className="analysis-changes__kept"><td colSpan={2}>No changes left</td></tr>}
      </tbody>)}
      {review.drawn.length > 0 && <tbody>
        <tr><th scope="rowgroup" colSpan={2}>New routes</th></tr>
        {review.drawn.map((route) => <tr key={route.from}><td colSpan={2}><label className="analysis-changes__check"><input type="checkbox" checked={chosen.drawn.has(route.from)} disabled={busy} onChange={(event) => chooseDrawn(route.from, event.target.checked)} />{routeText(route)}</label></td></tr>)}
      </tbody>}
    </table></div>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" autoFocus onClick={onClose} disabled={busy}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => void apply()}>{busy ? 'Updating…' : 'Update'}</button></div>
  </ModalDialog>;
}

function Names({ names }: { names: string[] }) {
  return <>{names.map((name) => <span key={name} className="analysis-changes__name">{name}</span>)}</>;
}
