import { analysisAddress } from '../../application/link/linkAddress';

/**
 * Opens the Transit Analysis Tool at a pair. Call it right at a click: browsers open no tab later, so the tab opens first and gets its address
 * once `publish` has given the link's id. The tab has a name, so the one of the last time is used again.
 */
export async function openInAnalysis(publish: () => Promise<string>): Promise<void> {
  const tab = window.open('', 'transit-analysis-tool');
  if (!tab) throw new Error('The browser blocked the new tab. Allow pop-ups for this site, then try again.');
  let isNew = false;
  // Unreadable when that tab has since gone to another site.
  try { isNew = tab.location.href === 'about:blank'; } catch { /* Not new. */ }
  try {
    tab.location.href = analysisAddress(await publish());
    tab.focus();
  } catch (error) {
    if (isNew) tab.close();
    throw error;
  }
}
