import { useCallback, useEffect, useRef } from 'react';
import { type AnalysisHandoff, type AnalysisHandoffs, handoffIdOf } from '../../application/gtfs/analysisHandoff';

/** Takes a handoff's id out of the page's address, so a reload or a bookmark does not ask for it again. */
function clearAddress(id: string) {
  if (handoffIdOf(window.location.hash) === id) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

/**
 * Receives Routes sent by the Transit Analysis Tool (Decision 0098 item 3). The id is in the page's address when the page opens, or
 * arrives there while the page is open. It is looked up once, and only in a tab that may write: a read-only tab leaves it in the address
 * for the reload that makes the tab writable. `onReceived` gets the handoff, or nothing when it is no longer stored.
 *
 * Returns what to call when the import dialog closes. Until then the handoff stays stored, so a reload brings the dialog back.
 */
export function useAnalysisHandoff(handoffs: AnalysisHandoffs | undefined, canWrite: boolean, onReceived: (handoff: AnalysisHandoff | undefined) => void): (id: string) => void {
  const receive = useRef(onReceived);
  receive.current = onReceived;
  const taken = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!handoffs || !canWrite) return undefined;
    const look = () => {
      const id = handoffIdOf(window.location.hash);
      if (!id || id === taken.current) return;
      taken.current = id;
      void handoffs.read(id).then((handoff) => {
        // A later one has arrived in the meantime.
        if (taken.current !== id) return;
        if (!handoff) clearAddress(id);
        receive.current(handoff);
      });
    };
    look();
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, [handoffs, canWrite]);
  return useCallback((id: string) => {
    clearAddress(id);
    void handoffs?.forget(id);
  }, [handoffs]);
}
