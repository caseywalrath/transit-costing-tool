import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisChangesCommands, AnalysisChangesReview, ChosenChanges, TakenChanges } from '../../application/link/analysisChangesService';
import { changesLinkOf } from '../../application/link/linkAddress';

/** Takes the link out of the page's address, so a reload or a bookmark does not open the review again. */
function clearAddress() {
  if (changesLinkOf(window.location.hash)) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
}

/**
 * The review of what the Transit Analysis Tool sent (Decision 0102 item 3). It opens when Update is pressed in the drawer, and when the
 * address asks for it, which it does when something was sent. Both only in a tab that may write: a read-only tab leaves the address as it is
 * for the reload that makes the tab writable. `onReady` gets what opens the dialog, so that unsaved entries can be dealt with first.
 */
export function useAnalysisChanges({ changes, canWrite, onReady, onNone, onTaken, onError }: {
  changes: AnalysisChangesCommands | undefined; canWrite: boolean;
  onReady: (show: () => void) => void;
  /** Nothing waits, or its Scenario is gone. */
  onNone: () => void;
  onTaken: (taken: TakenChanges) => Promise<void>;
  onError: (error: unknown) => void;
}) {
  const [review, setReview] = useState<AnalysisChangesReview>();
  const calls = useRef({ onReady, onNone, onTaken, onError });
  calls.current = { onReady, onNone, onTaken, onError };
  const asked = useRef(0);

  const open = useCallback(async (linkId: string) => {
    if (!changes || !canWrite) return;
    const own = ++asked.current;
    try {
      const next = await changes.review(linkId);
      // Something else was asked for in the meantime.
      if (own !== asked.current) return;
      if (next) calls.current.onReady(() => setReview(next)); else calls.current.onNone();
    } catch (error) { calls.current.onError(error); }
  }, [changes, canWrite]);

  useEffect(() => {
    if (!changes || !canWrite) return undefined;
    const look = () => {
      const linkId = changesLinkOf(window.location.hash);
      if (!linkId) return;
      clearAddress();
      void open(linkId);
    };
    look();
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, [changes, canWrite, open]);

  /** Then the next Scenario that something waits for. A refusal is thrown to the dialog, which stays open. */
  async function apply(chosen: ChosenChanges): Promise<void> {
    if (!changes || !review) return;
    const taken = await changes.take(review, chosen);
    setReview(undefined);
    await calls.current.onTaken(taken);
    if (taken.more) await open(review.linkId);
  }
  return { review, open, apply, close: () => setReview(undefined) };
}
