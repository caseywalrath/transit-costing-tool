/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

// Review package U04 (I-036, finding 5-010): every modal dialog is built by `ModalDialog`, which owns focus, Tab, and Escape. A dialog
// that builds its own backdrop or declares `aria-modal` itself would lose those rules.
const uiSources = import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

describe('modal dialogs', () => {
  it('are built only by ModalDialog', () => {
    const files = Object.keys(uiSources);
    expect(files).toContain('./ModalDialog.tsx');
    const own = files.filter((path) => !path.endsWith('.test.ts') && path !== './ModalDialog.tsx' && /modal-backdrop|aria-modal/.test(uiSources[path]));
    expect(own).toEqual([]);
  });

  it('are used by the modules that open dialogs', () => {
    const using = Object.keys(uiSources).filter((path) => !path.endsWith('.test.ts') && path !== './ModalDialog.tsx' && /<ModalDialog[\s>]/.test(uiSources[path])).sort();
    expect(using).toEqual(['./blocking/AutoBlockingDialog.tsx', './blocking/BlockingDayCopyDialog.tsx', './blocking/BlockingWorkspace.tsx', './blocking/blockingDialogs.tsx', './costing/CostSummaryView.tsx', './costing/CostingWorkspace.tsx', './gtfs/GtfsImportDialog.tsx', './gtfsExport/GtfsExportDialog.tsx', './link/AnalysisChangesDialog.tsx', './route/AnnualServiceDaysPanel.tsx', './route/PatternDistanceDialog.tsx', './route/PatternStopsDrawer.tsx', './route/PlannedFrequencyDialogs.tsx', './route/RouteWorkspace.tsx', './route/StopLocationImportDialog.tsx', './route/routeStopDialogs.tsx', './shared/dialogs.tsx', './shell/UndoHistoryDialog.tsx', './trips/CompareRuntimesDialog.tsx', './trips/RuntimeEditor.tsx',
      './trips/StopScheduleExportDialog.tsx', './trips/dialogs.tsx', './trips/reviewDialogs.tsx']);
    const count = (path: string) => (uiSources[path]!.match(/<ModalDialog[\s>]/g) ?? []).length;
    expect(using.reduce((total, path) => total + count(path), 0)).toBe(48); // Decision 0102 added the review of changes from the Transit Analysis Tool. Decision 0099 added Copy stops from another scenario. Card E4 added the GTFS export dialog. Sub-plan I9b added Add service day. Sub-plan I8 added the GTFS import dialog. Decision 0087 added split one stop, split all, delete, and merge for the Route stops. Decision 0085 added the stop location import review. Decision 0084 added the stop schedule export dialog. Decision 0081 added the Undo history dialog. Decision 0079 added the stop fill and copy dialog. R11 added Compare patterns. R5 moved Regenerate and both Change pattern dialogs to trips/reviewDialogs.tsx (same count). Decision 0065 added the distance fill and copy dialog. The first-time edit added its block review (Change start time). PF5 added the three Planned frequencies dialogs (copy from a day, copy from a scenario, clear). AB4 (Decision 0055) added the Build blocks automatically dialog. UR-6c added the single-trip Change pattern review; S1 added the segment copy and fill dialog; BC4 added the Copy blocks dialog; Decision 0054 added the cost summary and its partial-estimate confirmation.
  });

  it('every ModalDialog is named, by a heading id or a label', () => {
    for (const [path, source] of Object.entries(uiSources)) {
      if (path.endsWith('.test.ts') || path === './ModalDialog.tsx') continue;
      for (const match of source.matchAll(/<ModalDialog\s([^>]*?)\sonClose=/g)) expect(match[1], `${path}: ${match[1]}`).toMatch(/\b(?:labelledBy|label)=/);
    }
  });
});
