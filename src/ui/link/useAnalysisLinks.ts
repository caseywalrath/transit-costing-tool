import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LinkCommands, LinkedPair } from '../../application/link/linkService';
import type { SaveStatus } from '../../application/ports';
import { createLatestRequest } from '../latestRequest';

/** How long saves have to be quiet before a pair is published again. */
const QUIET_MS = 2000;

/**
 * Keeps the pairs of the open Trip profile published, and reads them for the drawer (Decision 0100 item 7, which names every trigger).
 * Publishing reads the stored records and never what is on screen, so it does not wait for the workspace to load. It only runs in the tab
 * that may write. A failure is logged: nothing the planner did has failed, and the next save or start tries again.
 */
export function useAnalysisLinks({ links, scenarioId, tripProfileId, canWrite, saveStatus }: {
  links: LinkCommands | undefined; scenarioId: string; tripProfileId: string; canWrite: boolean; saveStatus: SaveStatus;
}): { pairs: LinkedPair[]; readPairs: () => void } {
  const [pairs, setPairs] = useState<LinkedPair[]>([]);
  const latest = useMemo(() => createLatestRequest(), []);

  const readPairs = useCallback(() => {
    const current = latest.begin();
    if (!links || !tripProfileId) { setPairs([]); return; }
    links.pairsOf(tripProfileId).then((next) => { if (current()) setPairs(next); }).catch((error) => { console.error('The pairs of the Transit Analysis Tool could not be read.', error); });
  }, [links, tripProfileId, latest]);
  const readRef = useRef(readPairs);
  readRef.current = readPairs;

  useEffect(readPairs, [readPairs]);
  useEffect(() => {
    if (!links) return undefined;
    const look = () => readRef.current();
    const stop = links.subscribe(look);
    window.addEventListener('focus', look);
    return () => { stop(); window.removeEventListener('focus', look); };
  }, [links]);

  const publish = useCallback(() => {
    if (!links || !canWrite) return;
    links.refresh(scenarioId || undefined).then(() => readRef.current()).catch((error) => { console.error('The pairs of the Transit Analysis Tool could not be published.', error); });
  }, [links, scenarioId, canWrite]);
  const publishRef = useRef(publish);
  publishRef.current = publish;

  // At start, and when another Scenario is opened.
  useEffect(publish, [publish]);

  // After a save, once it has been quiet. Someone who turns to the other application's tab right away does not wait for that.
  const { state, updatedAt } = saveStatus;
  useEffect(() => {
    if (state !== 'saved') return undefined;
    let waits = true;
    const run = () => { if (waits) { waits = false; publishRef.current(); } };
    const timer = window.setTimeout(run, QUIET_MS);
    const hidden = () => { if (document.visibilityState === 'hidden') run(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', hidden); };
  }, [state, updatedAt]);

  return { pairs, readPairs };
}
