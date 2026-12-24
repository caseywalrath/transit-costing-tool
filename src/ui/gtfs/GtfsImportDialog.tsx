// The GTFS import dialog (Decision 0089; sub-plans I8 and I9). It holds the planner's choices, runs the feed reading and the translation
// through the worker client, builds what each step shows, and calls the import service when the planner presses Import.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ModalDialog } from '../ModalDialog';
import { download } from '../shared/download';
import {
  createGtfsFeedJobClient,
  type GtfsFeedJobClient,
  type OverviewResult,
  type StopTimesResult,
} from '../../application/gtfs/gtfsWorkerClient';
import type { AnalysisHandoff } from '../../application/gtfs/analysisHandoff';
import type { AddRoutesReport } from '../../application/gtfs/gtfsImportService';
import type { FeedJobResult } from '../../application/gtfs/gtfsImportService';
import { type FeedSummary } from '../../domain/gtfs/summary';
import { type GtfsTables, type Row } from '../../domain/gtfs/feedTables';
import { defaultDates, type FeedRange, serviceDayGroups, type OrdinaryServiceDay } from '../../domain/gtfs/dayGroups';
import { feedServiceRange } from '../../domain/gtfs/calendar';
import { holidayCandidates, type HolidayCandidate } from '../../domain/gtfs/holidays';
import { proposeRouteOwnCounts } from '../../domain/gtfs/annualCounts';
import { importReportCsv, type ImportReport } from '../../domain/gtfs/reportFromFeed';
import type { ScenarioFromFeed, ScenarioFromFeedOptions } from '../../domain/gtfs/scenarioFromFeed';
import { withTimepointToggled } from '../../domain/gtfs/timepointReview';
import { tripsOnDate } from '../../domain/gtfs/tripsOnDate';
import type { GtfsDate } from '../../domain/gtfs/time';
import type { Project } from '../../domain/types';
import {
  annualDaysProblem,
  canContinueFromRoutes,
  type DayChoices,
  type FeedRouteRow,
  filterRouteRows,
  groupUseDate,
  holidayClassLabel,
  holidayClassOf,
  holidayRows,
  isLargeSelection,
  NO_DAY_CHOICES,
  type OrdinaryDay,
  patternCountOf,
  planForChoices,
  routeClassLabel,
  routeRowsInOrder,
  routeTypeChoices,
  type RouteFilter,
  selectAllShown,
  selectionTotals,
  tripCountsByRoute,
} from './gtfsImportModel';
import {
  addedRoutesDetail,
  blocksActive,
  createsLine,
  defaultOptionChoices,
  feedFactsOf,
  type FeedFacts,
  feedPlanOptions,
  type ImportLevel,
  importedTripCount,
  optionsProblem,
  type OptionChoices,
  type TimepointOverrides,
  withOverride,
  withoutOverride,
} from './gtfsImportReviewModel';
import { DaysStep, type DaysStepView, FeedStep, type FeedStepView, RoutesStep, type RoutesStepView } from './importSteps';
import { OptionsStep } from './optionsStep';
import { buildReviewView, patternReviewOf, ReviewStep } from './reviewStep';

export type { ImportLevel };

/** The service calls the dialog makes (Decision 0089 items 2 to 5). The application passes its restore-point-covered service. */
export interface GtfsImportCommands {
  importAsProject(options: ScenarioFromFeedOptions): Promise<Project>;
  importAsScenario(projectId: string, options: ScenarioFromFeedOptions): Promise<ScenarioFromFeed>;
  addRoutes(scenarioId: string, tripProfileId: string, blockingScenarioId: string | undefined, options: ScenarioFromFeedOptions): Promise<AddRoutesReport>;
}

/** What the application needs after an import: where to go, what to say, and the report to download. */
export interface GtfsImportOutcome {
  level: ImportLevel;
  fileName: string;
  routeCount: number;
  /** Level A: the new Project. Levels B and C: the Project the import went into. */
  projectId?: string;
  /** Level B: the new Scenario. Level C: the Scenario the Routes went into. */
  scenarioId?: string;
  /** Level C: the first Route added, to open on the Route tab. */
  firstRouteId?: string;
  /** The import report as CSV, for the notice's "Download report". */
  reportCsv: string;
  /** Level C: the one line about count differences and days not imported. */
  detail?: string;
}

export interface GtfsImportDialogProps {
  level: ImportLevel;
  /** Level B: the Project the new Scenario goes into. */
  projectId?: string;
  projectName?: string;
  /** Level C: the Scenario the Routes go into. */
  scenarioId?: string;
  scenarioName?: string;
  /** Level C: the names of the Routes already in the Scenario, for the clash line. */
  existingRouteNames?: readonly string[];
  /** Level C: the Scenario's service days, to show its annual days beside the proposal. */
  scenarioServiceDays?: ReadonlyArray<{ kind: string; name: string; annualServiceDays: number; sequence: number }>;
  /** Level C: the Scenario's Trip profiles and Blocking scenarios, and the Trip profile the planner is working in. */
  tripProfiles?: ReadonlyArray<{ id: string; name: string }>;
  workingTripProfileId?: string;
  blockingScenarios?: ReadonlyArray<{ id: string; name: string; tripProfileId: string }>;
  /** Level A: Routes sent by the Transit Analysis Tool (Decision 0098). The dialog reads them on opening and goes on to the review by itself. */
  handoff?: AnalysisHandoff;
  service?: GtfsImportCommands;
  /** Called after a successful import. The application closes the dialog. Without it the dialog closes itself. */
  onImported?: (outcome: GtfsImportOutcome) => void;
  onClose: () => void;
}

const STEP_NAMES = ['Feed', 'Routes', 'Days', 'Options', 'Review'] as const;
type StepNumber = 1 | 2 | 3 | 4 | 5;
/** The wait after the last change to the selection before the stop times are read (sub-plan I8, item 1). */
const SELECTION_SETTLE_MS = 600;
const EMPTY_FILTER: RouteFilter = { query: '' };

function titleOf(props: GtfsImportDialogProps, handoff: AnalysisHandoff | undefined): { title: string; target: string } {
  if (handoff) return { title: `New project from Transit Analysis Tool: ${handoff.name}`, target: 'Target: new Project' };
  if (props.level === 'A') return { title: 'New project from GTFS feed', target: 'Target: new Project' };
  if (props.level === 'B') return { title: 'New scenario from GTFS feed', target: `Target: new Scenario in ${props.projectName ?? 'this Project'}` };
  return { title: 'Add routes from GTFS feed', target: `Target: Scenario "${props.scenarioName ?? ''}"` };
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The file could not be read.';
}

const DAY_OF_KEY: Record<string, string> = { weekday: 'Weekday', saturday: 'Saturday', sunday: 'Sunday', holiday: 'Holiday' };
const ORDINARY: OrdinaryServiceDay[] = ['weekday', 'saturday', 'sunday'];

/** The result of translating the selection: with the planner's timepoint edits, and without (to find each pattern's key before the edits). */
interface Translated {
  baseline: FeedJobResult;
  current: FeedJobResult;
}

type ReviewState = { status: 'running' } | { status: 'error'; message: string } | { status: 'ready'; key: string; translated: Translated };

export function GtfsImportDialog(props: GtfsImportDialogProps) {
  // What was sent, until the planner chooses another file instead.
  const [handoff, setHandoff] = useState(props.handoff);
  /** Whether the dialog still goes through the steps by itself (Decision 0098 item 4). */
  const [advancing, setAdvancing] = useState(props.handoff !== undefined);
  const { title, target } = titleOf(props, handoff);
  const titleId = useId();
  const client = useMemo<GtfsFeedJobClient>(() => createGtfsFeedJobClient(), []);
  useEffect(() => () => client.dispose(), [client]);

  const [step, setStep] = useState<StepNumber>(1);
  const [fileName, setFileName] = useState<string>();
  const [overview, setOverview] = useState<OverviewResult>();
  const [reading, setReading] = useState(false);
  const [filesRead, setFilesRead] = useState<string[]>([]);
  const [readError, setReadError] = useState<string>();
  const [readSeconds, setReadSeconds] = useState<number>();
  const bytesRef = useRef<Uint8Array | undefined>(undefined);
  const cancelledRef = useRef(false);

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState<RouteFilter>(EMPTY_FILTER);
  const [stopTimes, setStopTimes] = useState<{ key: string; rows: Row[] }>();
  const [stopsError, setStopsError] = useState<string>();
  const inFlightKey = useRef<string | undefined>(undefined);
  const [choices, setChoices] = useState<DayChoices>(NO_DAY_CHOICES);
  const [optionEdits, setOptionEdits] = useState<Partial<OptionChoices>>({});
  const [overrideState, setOverrideState] = useState<{ key: string; value: TimepointOverrides }>({ key: '', value: {} });
  const [review, setReview] = useState<ReviewState>({ status: 'running' });
  const [reviewRouteId, setReviewRouteId] = useState<string>();
  const [reviewPatternLabel, setReviewPatternLabel] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string>();
  const baselineCache = useRef<{ key: string; result: FeedJobResult } | undefined>(undefined);

  const tables = overview?.tables;
  const summary: FeedSummary | undefined = overview?.summary;
  const allRouteIds = useMemo(() => new Set(tables?.routes.map((row) => row.route_id) ?? []), [tables]);
  const routes = useMemo<FeedRouteRow[]>(() => (summary ? routeRowsInOrder(summary.routes) : []), [summary]);
  const feedWeekday = useMemo(() => (tables ? defaultDates(tables, allRouteIds).weekday : undefined), [tables, allRouteIds]);
  const weekdayCounts = useMemo(() => (tables && feedWeekday ? tripCountsByRoute(tables, feedWeekday) : new Map<string, number>()), [tables, feedWeekday]);

  const selectedIds = useMemo(() => routes.filter((route) => selected.has(route.routeId)).map((route) => route.routeId), [routes, selected]);
  const selectionKey = selectedIds.join('|');
  const totals = selectionTotals(selected, weekdayCounts);
  const large = isLargeSelection(totals);
  const shown = useMemo(() => filterRouteRows(routes, filter), [routes, filter]);

  // Stop times for the selected Routes: read once the selection settles on step 2 (it fills the Patterns column), and at once on step 3.
  // The effect reads `selectedIds` through `selectionKey`, which is the same list joined, so the key alone decides when a read is due.
  useEffect(() => {
    const ids = selectedIds;
    const bytes = bytesRef.current;
    if (!overview || !bytes || ids.length === 0 || stopTimes?.key === selectionKey) return undefined;
    const key = selectionKey;
    const readStops = () => {
      if (inFlightKey.current === key) return;
      inFlightKey.current = key;
      setStopsError(undefined);
      const finish = () => { if (inFlightKey.current === key) inFlightKey.current = undefined; };
      client.readStopTimes({ bytes, routeIds: ids }).then(
        (result: StopTimesResult) => { if (inFlightKey.current === key) setStopTimes({ key, rows: result.stopTimes }); finish(); },
        (error: unknown) => { if (inFlightKey.current === key) setStopsError(errorMessageOf(error)); finish(); },
      );
    };
    const timer = window.setTimeout(readStops, step === 2 ? SELECTION_SETTLE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [client, overview, selectedIds, selectionKey, step, stopTimes?.key]);

  // The tables the plan reads: the overview's tables with the stop times of the selected Routes.
  const stopsReady = stopTimes !== undefined && stopTimes.key === selectionKey;
  const planTables = useMemo<GtfsTables | undefined>(() => (tables && stopsReady ? { ...tables, stopTimes: stopTimes.rows as GtfsTables['stopTimes'] } : undefined), [tables, stopsReady, stopTimes]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const patterns = useMemo(() => {
    const result = new Map<string, number | undefined>();
    if (!planTables) return result;
    const weekday = defaultDates(planTables, selectedSet).weekday;
    if (!weekday) return result;
    for (const routeId of selectedIds) result.set(routeId, patternCountOf(planTables, routeId, weekday));
    return result;
  }, [planTables, selectedIds, selectedSet]);

  // The Days step's plan, from step 3 on: the later steps and the import read the same dates and counts. It is built once the stop times
  // of the selection are in.
  const planned = useMemo(() => {
    if (step < 3 || !planTables || selectedIds.length === 0) return undefined;
    const range = feedServiceRange(planTables, selectedSet);
    const candidates = holidayRows(planTables, selectedSet, choices);
    try {
      return { plan: planForChoices(planTables, selectedIds, choices), range, candidates, error: undefined };
    } catch (error) {
      return { plan: undefined, range, candidates, error: errorMessageOf(error) };
    }
  }, [step, planTables, selectedIds, selectedSet, choices]);
  const planError = planned?.error;
  const plan = planned?.plan;
  const range: FeedRange | undefined = planned?.range;
  const candidates: HolidayCandidate[] = planned?.candidates ?? [];
  const candidateDates = useMemo(() => new Set(candidates.map((candidate) => candidate.date)), [candidates]);

  // Step 4: the options. The feed's facts decide what is offered and the starting choices; the planner's edits sit on top.
  const facts: FeedFacts | undefined = useMemo(() => (planTables ? feedFactsOf(planTables, selectedIds) : undefined), [planTables, selectedIds]);
  const tripProfiles = useMemo(() => [...(props.tripProfiles ?? [])], [props.tripProfiles]);
  const blockingOf = (tripProfileId: string) => (props.blockingScenarios ?? []).filter((item) => item.tripProfileId === tripProfileId);
  const optionChoices: OptionChoices | undefined = useMemo(() => {
    if (!facts) return undefined;
    const tripProfileId = props.workingTripProfileId ?? tripProfiles[0]?.id ?? '';
    const base = defaultOptionChoices(facts, { tripProfileId, blockingScenarioId: (props.blockingScenarios ?? []).find((item) => item.tripProfileId === tripProfileId)?.id ?? '' });
    const merged = { ...base, ...optionEdits };
    // A selection that no longer has flagged timepoints cannot keep the feed's choice.
    return merged.timepointMode === 'feed' && !facts.marksTimepoints ? { ...merged, timepointMode: 'suggested' } : merged;
  }, [facts, optionEdits, props.workingTripProfileId, props.blockingScenarios, tripProfiles]);
  const optionsBlocking = facts && optionChoices ? optionsProblem(optionChoices, facts, props.level) : undefined;

  // The options handed to the translation and the import, and the key that says when a translation is out of date.
  const planOptions = (overrides: TimepointOverrides) => (facts && optionChoices ? feedPlanOptions(choices, optionChoices, facts, props.level, overrides) : undefined);
  const contextKey = useMemo(() => {
    const options = facts && optionChoices ? feedPlanOptions(choices, optionChoices, facts, props.level, {}) : undefined;
    return JSON.stringify([selectionKey, options]);
  }, [facts, optionChoices, choices, props.level, selectionKey]);
  // Timepoint edits belong to the choices they were made under; a changed choice drops them.
  const overrides: TimepointOverrides = overrideState.key === contextKey ? overrideState.value : EMPTY_OVERRIDES;
  const overridesKey = JSON.stringify(overrides);

  const optionsReady = step === 5 && plan !== undefined && planTables !== undefined && facts !== undefined && optionChoices !== undefined && optionsBlocking === undefined && overview !== undefined;
  const nowRef = useRef(new Date().toISOString());
  const fileNameText = fileName ?? '';

  // Step 5: translate the selection. The run without timepoint edits is kept while the choices stand, so a pattern's key before its edits
  // can be found; with edits there is a second run.
  useEffect(() => {
    const bytes = bytesRef.current;
    const withoutEdits = planOptions({});
    const withEdits = planOptions(overrides);
    if (!optionsReady || !bytes || !withoutEdits || !withEdits) return undefined;
    let live = true;
    setReview({ status: 'running' });
    const job = (options: NonNullable<typeof withoutEdits>) => ({ bytes, fileName: fileNameText, routeIds: selectedIds, now: nowRef.current, plan: options });
    void (async () => {
      try {
        const cached = baselineCache.current;
        const baseline = cached && cached.key === contextKey ? cached.result : await client.run(job(withoutEdits));
        baselineCache.current = { key: contextKey, result: baseline };
        const current = overridesKey === '{}' ? baseline : await client.run(job(withEdits));
        if (live) setReview({ status: 'ready', key: `${contextKey}|${overridesKey}`, translated: { baseline, current } });
      } catch (error) {
        if (live) setReview({ status: 'error', message: errorMessageOf(error) });
      }
    })();
    return () => { live = false; };
    // planOptions reads the same values as contextKey and overridesKey, which are listed instead of the function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionsReady, contextKey, overridesKey, client, selectedIds, fileNameText]);

  async function chooseFile(file: File) {
    cancelledRef.current = false;
    setReadError(undefined);
    setReading(true);
    setFilesRead([]);
    setOverview(undefined);
    setStopTimes(undefined);
    setSelected(new Set());
    setChoices(NO_DAY_CHOICES);
    setOptionEdits({});
    setOverrideState({ key: '', value: {} });
    baselineCache.current = undefined;
    setFileName(file.name);
    const started = performance.now();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      bytesRef.current = bytes;
      const result = await client.readOverview({ bytes, now: new Date().toISOString() }, (name) => setFilesRead((names) => [...names, name]));
      if (cancelledRef.current) return;
      setOverview(result);
      setReadSeconds((performance.now() - started) / 1000);
    } catch (error) {
      if (!cancelledRef.current) setReadError(errorMessageOf(error));
    } finally {
      setReading(false);
    }
  }

  // A handoff is read once, when the dialog opens. The timer is cleared by the cleanup, so StrictMode's second run of the effect does not
  // read it twice.
  useEffect(() => {
    const sent = props.handoff;
    if (!sent) return undefined;
    const timer = window.setTimeout(() => void chooseFile(sent.file), 0);
    return () => window.clearTimeout(timer);
    // The handoff the dialog opened with. The application gives another one a dialog of its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function cancelReading() {
    setAdvancing(false);
    cancelledRef.current = true;
    client.dispose();
    setReading(false);
    setFileName(undefined);
    setFilesRead([]);
  }

  // Step 1 view.
  const feedView: FeedStepView = {
    reading,
    filesRead,
    readSeconds,
    error: readError,
    feed: summary
      ? {
        agency: summary.agencies[0]?.name || fileName || 'Unnamed agency',
        feedVersion: summary.feedVersion,
        range: summary.range,
        rangeDays: summary.range ? daysInclusive(summary.range.start, summary.range.end) : undefined,
        routeCount: summary.routeCount,
        stopCount: summary.stopCount,
        expiry: summary.expiry,
        fileName: fileName ?? '',
      }
      : undefined,
  };

  const clashes = props.level === 'C'
    ? routes.filter((route) => selected.has(route.routeId)).flatMap((route) => {
      const name = route.longName.trim() || route.shortName;
      const clash = (props.existingRouteNames ?? []).some((existing) => existing.trim().toLowerCase() === name.toLowerCase());
      return clash ? [{ shortName: route.shortName, name, asName: `${name} (feed)` }] : [];
    })
    : [];

  const routesView: RoutesStepView = {
    shown,
    typeChoices: routeTypeChoices(routes),
    filter,
    selected,
    totals,
    large,
    ...(feedWeekday ? { weekdayDate: feedWeekday } : {}),
    weekdayCounts,
    patterns,
    clashes,
    level: props.level,
  };

  // Step 3 view.
  const daysView = step === 3 && plan && planTables && range && !planError
    ? buildDaysView({ plan, planTables, choices, selectedIds, selectedSet, range, candidates, candidateDates, routes, level: props.level, scenarioServiceDays: props.scenarioServiceDays })
    : undefined;
  const problem = daysView?.problem;
  const daysReady = daysView !== undefined;

  // A handoff goes through the steps by itself, with every Route, the sender's annual days and the usual options (Decision 0098 item 4).
  // Each step waits for what its Next button waits for. It stops at the review, or before it where the planner has something to correct.
  useEffect(() => {
    if (!advancing || !handoff) return;
    if (step === 1) {
      if (readError) setAdvancing(false);
      else if (overview && !reading) {
        setSelected(allRouteIds);
        // The sender counts three kinds of days, so holidays get no days of their own.
        setChoices({ ...NO_DAY_CHOICES, keepExtraHolidayDays: false, annualCountOverrides: { ...handoff.annualDays, holiday: 0 } });
        setStep(canContinueFromRoutes(allRouteIds) ? 3 : 2);
      }
    } else if (step === 3) {
      if (stopsError || planError || problem) setAdvancing(false);
      else if (daysReady && facts) {
        setStep(optionsBlocking === undefined ? 5 : 4);
        setAdvancing(false);
      }
    } else setAdvancing(false);
  }, [advancing, handoff, step, readError, overview, reading, allRouteIds, stopsError, planError, problem, daysReady, facts, optionsBlocking]);

  // Step 5 view.
  const ready = review.status === 'ready' && review.key === `${contextKey}|${overridesKey}` ? review : undefined;
  const feedRouteLabels = useMemo(() => new Map(routes.map((route) => [route.routeId, route.shortName ? `${route.shortName} ${route.longName}`.trim() : route.longName || route.routeId])), [routes]);
  const reviewInputs = ready && planTables && plan ? {
    translation: ready.translated.current.translation,
    baseline: ready.translated.baseline.translation,
    tables: planTables,
    plan,
    feedRouteLabels,
    overrides,
    selectedRouteId: reviewRouteId,
    selectedPatternLabel: reviewPatternLabel,
  } : undefined;
  const reviewView = reviewInputs
    ? buildReviewView(reviewInputs)
    : { status: review.status === 'error' ? 'error' as const : 'running' as const, ...(review.status === 'error' ? { error: review.message } : {}), dayNames: [], routes: [], skipped: [], patterns: [], summaryLine: '' };
  const report = ready?.translated.current.translation.report;

  function editTimepoint(change: (selection: NonNullable<ReturnType<typeof patternReviewOf>>) => TimepointOverrides) {
    if (!reviewInputs) return;
    const selection = patternReviewOf(reviewInputs);
    if (!selection) return;
    setOverrideState({ key: contextKey, value: change(selection) });
  }

  function downloadReport(source: ImportReport | undefined) {
    if (!source) return;
    const base = (fileName ?? 'gtfs-feed').replace(/\.zip$/i, '') || 'gtfs-feed';
    download(`${base}-import-report.csv`, importReportCsv(source), 'text/csv;charset=utf-8');
  }

  async function runImport() {
    if (!props.service || !planTables || !facts || !optionChoices || !fileName) return;
    const withEdits = planOptions(overrides);
    if (!withEdits) return;
    setImporting(true);
    setImportError(undefined);
    const options: ScenarioFromFeedOptions = { ...withEdits, tables: planTables, routeIds: selectedIds, fileName, now: new Date().toISOString(), ...(handoff ? { projectName: handoff.name } : {}) };
    try {
      let outcome: GtfsImportOutcome;
      if (props.level === 'A') {
        const created = await props.service.importAsProject(options);
        const previewReport = ready?.translated.current.translation.report;
        if (!previewReport) throw new Error('The import report is not ready.');
        outcome = { level: 'A', fileName, routeCount: ready?.translated.current.translation.routes.length ?? 0, projectId: created.id, reportCsv: importReportCsv(previewReport) };
      } else if (props.level === 'B') {
        if (!props.projectId) throw new Error('No Project is open to receive the Scenario.');
        const created = await props.service.importAsScenario(props.projectId, options);
        outcome = { level: 'B', fileName, routeCount: created.translation.routes.length, projectId: props.projectId, scenarioId: created.records.scenario.id, reportCsv: importReportCsv(created.translation.report) };
      } else {
        if (!props.scenarioId) throw new Error('No Scenario is open to receive the Routes.');
        const added = await props.service.addRoutes(props.scenarioId, optionChoices.tripProfileId, blocksActive(optionChoices, facts, 'C') ? optionChoices.blockingScenarioId : undefined, options);
        const detail = addedRoutesDetail(added);
        outcome = {
          level: 'C',
          fileName,
          routeCount: added.translation.routes.length,
          scenarioId: props.scenarioId,
          ...(added.translation.routes[0] ? { firstRouteId: added.translation.routes[0].route.id } : {}),
          reportCsv: importReportCsv(added.translation.report),
          ...(detail ? { detail } : {}),
        };
      }
      if (props.onImported) props.onImported(outcome);
      else props.onClose();
    } catch (error) {
      setImportError(errorMessageOf(error));
    } finally {
      setImporting(false);
    }
  }

  const canGoToRoutes = step === 1 && overview !== undefined && !reading;
  const canGoToDays = step === 2 && canContinueFromRoutes(selected);
  const canGoToOptions = step === 3 && daysView !== undefined && problem === undefined;
  const canGoToReview = step === 4 && facts !== undefined && optionsBlocking === undefined;
  const canImport = step === 5 && ready !== undefined && props.service !== undefined && !importing;
  // The step a handoff skipped held the focus, so it would be left on the page behind the dialog.
  const importRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (handoff && canImport && document.activeElement === document.body) importRef.current?.focus(); }, [handoff, canImport]);
  const createsText = ready && report ? createsLine(props.level, ready.translated.current.translation.routes.length, importedTripCount(report), ready.translated.current.translation.blocks.length) : '';

  return <ModalDialog labelledBy={titleId} className="confirm-dialog gtfs-import-dialog" onClose={props.onClose} busy={importing}>
    <div className="gtfs-import-head">
      <h2 id={titleId}>{title}</h2>
      <span className="gtfs-target">{target}</span>
    </div>
    <ol className="gtfs-steps" aria-label="Import steps">
      {STEP_NAMES.map((name, index) => {
        const number = index + 1;
        const current = number === step;
        return <li key={name} aria-current={current ? 'step' : undefined} className={current ? 'gtfs-step-on' : number < step ? 'gtfs-step-done' : undefined}>
          {number} {name}{number < step ? ' ✓' : ''}
        </li>;
      })}
    </ol>
    <div className="gtfs-import-body">
      {step === 1 && <FeedStep view={feedView} onChoose={(file) => { setHandoff(undefined); setAdvancing(false); void chooseFile(file); }} onCancelReading={cancelReading} />}
      {step === 2 && <RoutesStep view={routesView} onFilter={setFilter} onToggle={(routeId, on) => setSelected((current) => {
        const next = new Set(current);
        if (on) next.add(routeId); else next.delete(routeId);
        return next;
      })} onSelectAllShown={() => setSelected((current) => selectAllShown(current, shown))} onClear={() => setSelected(new Set())} />}
      {step === 3 && (daysView && planTables
        ? <DaysStep view={daysView} handlers={{
          onDate: (key, date) => setChoices((current) => ({ ...current, dates: { ...current.dates, ...(isOrdinary(key) ? { [key]: date } : {}) } })),
          onAnnual: (key, value) => setChoices((current) => ({ ...current, annualCountOverrides: { ...current.annualCountOverrides, [key]: value } })),
          onHolidayClass: (date, value) => setChoices((current) => ({ ...current, holidayClasses: { ...current.holidayClasses, [date]: value } })),
          onKeepExtra: (keep) => setChoices((current) => ({ ...current, keepExtraHolidayDays: keep })),
          onUseGroup: (day, date) => setChoices((current) => ({ ...current, dates: { ...current.dates, [day]: date } })),
          onOwnDate: (routeId, day, date) => setChoices((current) => ({ ...current, routeDates: { ...current.routeDates, [routeId]: { ...current.routeDates[routeId], [day]: date } } })),
          onOwnOn: (routeId, on) => setChoices((current) => ({ ...current, routeOwnCountsOn: on ? [...current.routeOwnCountsOn, routeId] : current.routeOwnCountsOn.filter((id) => id !== routeId) })),
        }} />
        : <p className="gtfs-note" role="status">{planError ?? (stopsError ? `The stop times could not be read: ${stopsError}` : 'Reading the stop times of the selected Routes…')}</p>)}
      {step === 4 && (facts && optionChoices
        ? <OptionsStep
          view={{ level: props.level, facts, choices: optionChoices, tripProfiles, blockingScenarios: blockingOf(optionChoices.tripProfileId).map(({ id, name }) => ({ id, name })), blocksOn: blocksActive(optionChoices, facts, props.level) }}
          handlers={{
            onChange: (change) => setOptionEdits((current) => ({
              ...current,
              ...change,
              // A new Trip profile brings its own Blocking scenarios, so the old choice cannot stand.
              ...(change.tripProfileId !== undefined ? { blockingScenarioId: blockingOf(change.tripProfileId)[0]?.id ?? '' } : {}),
            })),
          }} />
        : <p className="gtfs-note" role="status">Reading the stop times of the selected Routes…</p>)}
      {step === 5 && <>
        {importError && <p className="gtfs-refusal" role="alert">{importError}</p>}
        <ReviewStep view={reviewView} handlers={{
          onSelectRoute: (routeId) => { setReviewRouteId(routeId); setReviewPatternLabel(undefined); },
          onSelectPattern: (patternId) => setReviewPatternLabel(reviewView.patterns.find((row) => row.patternId === patternId)?.label),
          onToggleTimepoint: (position, on) => editTimepoint((selection) => withOverride(overrides, selection.feedRouteId, selection.originalKeys, withTimepointToggled(selection.stops, position, on))),
          onRestoreTimepoints: () => editTimepoint((selection) => withoutOverride(overrides, selection.feedRouteId, selection.originalKeys)),
          onDownloadReport: () => downloadReport(report),
        }} />
      </>}
    </div>
    <div className="gtfs-import-foot">
      <span className="gtfs-status" role="status">
        {step === 1 && (reading ? 'Reading the feed…' : overview ? 'Feed read.' : '')}
        {step === 2 && `${totals.routes} routes selected`}
        {step === 3 && (problem ?? (daysView ? `Counts total ${daysView.total}` : ''))}
        {step === 4 && (optionsBlocking ?? '')}
        {step === 5 && (importing ? 'Importing…' : createsText || (review.status === 'error' ? '' : 'Preparing the import…'))}
      </span>
      <div className="gtfs-buttons">
        {step > 1 && <button type="button" disabled={importing} onClick={() => { setAdvancing(false); setStep((current) => (current > 1 ? (current - 1) as StepNumber : current)); }}>Back</button>}
        <button type="button" disabled={importing} onClick={props.onClose}>Cancel</button>
        {step === 1 && <button type="button" className="primary" disabled={!canGoToRoutes} onClick={() => setStep(2)}>Next</button>}
        {step === 2 && <button type="button" className="primary" disabled={!canGoToDays} onClick={() => setStep(3)}>Next</button>}
        {step === 3 && <button type="button" className="primary" disabled={!canGoToOptions} onClick={() => setStep(4)}>Next</button>}
        {step === 4 && <button type="button" className="primary" disabled={!canGoToReview} onClick={() => setStep(5)}>Next</button>}
        {step === 5 && <button ref={importRef} type="button" className="primary" disabled={!canImport} onClick={() => void runImport()}>Import</button>}
      </div>
    </div>
  </ModalDialog>;
}

const EMPTY_OVERRIDES: TimepointOverrides = {};

function isOrdinary(key: string): key is OrdinaryDay {
  return key === 'weekday' || key === 'saturday' || key === 'sunday';
}

/** Days from the start to the end of a feed range, both included. */
function daysInclusive(start: GtfsDate, end: GtfsDate): number {
  const ms = Date.UTC(Number(end.slice(0, 4)), Number(end.slice(4, 6)) - 1, Number(end.slice(6, 8))) - Date.UTC(Number(start.slice(0, 4)), Number(start.slice(4, 6)) - 1, Number(start.slice(6, 8)));
  return Math.round(ms / 86_400_000) + 1;
}

interface DaysInputs {
  plan: NonNullable<ReturnType<typeof planForChoices>>;
  planTables: GtfsTables;
  choices: DayChoices;
  selectedIds: string[];
  selectedSet: ReadonlySet<string>;
  range: FeedRange;
  candidates: HolidayCandidate[];
  candidateDates: ReadonlySet<GtfsDate>;
  routes: FeedRouteRow[];
  level: ImportLevel;
  scenarioServiceDays: GtfsImportDialogProps['scenarioServiceDays'];
}

/** Everything the Days step shows, from the plan and the choices. */
function buildDaysView(input: DaysInputs): DaysStepView {
  const { plan, planTables, choices, selectedIds, selectedSet, range, candidates, candidateDates, routes, level } = input;
  const dateOfKey = (key: string): GtfsDate | undefined => plan.days.find((day) => day.key === key)?.date;
  const tripsOn = (date: GtfsDate | undefined): number => {
    if (!date) return 0;
    let total = 0;
    for (const trips of tripsOnDate(planTables, date, selectedSet).byRoute.values()) total += trips.length;
    return total;
  };
  const keyOrder = (key: string): number => (key === 'weekday' ? 0 : key === 'saturday' ? 1 : key === 'sunday' ? 2 : key === 'holiday' ? 3 : 4);
  const keys = Object.keys(plan.counts.countsByKey).sort((a, b) => keyOrder(a) - keyOrder(b) || a.localeCompare(b));
  const defaults = defaultDates(planTables, selectedSet);
  const rangeDates = plan.counts.rangeDates;
  // Level C: the Scenario's own day of each standard kind, to show its annual days beside the proposal.
  const scenarioDayOf = (key: string) => (input.scenarioServiceDays ?? []).filter((day) => day.kind === key).sort((a, b) => a.sequence - b.sequence)[0];
  const rows = keys.map((key) => {
    const proposed = plan.counts.countsByKey[key] ?? 0;
    // Level C does not change the Scenario's counts, so the planner's edits do not apply there.
    const override = level === 'C' ? undefined : choices.annualCountOverrides[key];
    const annualDays = override ?? proposed;
    const date = dateOfKey(key);
    const datesInFeed = plan.counts.datesByKey[key] ?? 0;
    const name = DAY_OF_KEY[key] ?? plan.holidayDays.find((day) => day.key === key)?.name ?? key;
    return {
      key,
      name,
      ...(date ? { date } : {}),
      ...(isOrdinary(key) && defaults[key] ? { defaultDate: defaults[key] } : {}),
      ordinary: isOrdinary(key),
      trips: tripsOn(date),
      datesInFeed,
      annualDays,
      ...(level === 'C' ? { scenarioDays: scenarioDayOf(key)?.annualServiceDays } : {}),
      basis: datesInFeed === 0 ? 'No dates in feed' : `${datesInFeed} of ${rangeDates} days${plan.counts.scaled ? ', scaled to 365' : ''}`,
    };
  });
  const problemText = level === 'C' ? undefined : annualDaysProblem(rows.map((row) => row.annualDays));
  const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.annualDays) ? row.annualDays : 0), 0);

  const holidayCandidates = candidates.map((candidate) => {
    const removed = candidate.removedServiceIds;
    const added = candidate.addedServiceIds;
    const parts = [removed.length ? `Removes ${removed.join(', ')}` : '', added.length ? `adds ${added.join(', ')}` : ''].filter(Boolean);
    const feedDoes = parts.length ? parts.join('; ') : 'Trips differ';
    return {
      date: candidate.date,
      feedDoes: feedDoes.charAt(0).toUpperCase() + feedDoes.slice(1),
      routeCells: selectedIds.map((routeId) => routeClassLabel(candidate.byRoute[routeId] ?? 'none')),
      classValue: holidayClassOf(candidate, choices),
      scenarioClass: candidate.scenarioClass,
    };
  });
  const classes = new Set(holidayCandidates.map((row) => row.classValue));
  const holidaySummary = holidayCandidates.length === 0
    ? 'no holiday exceptions'
    : `${holidayCandidates.length} ${holidayCandidates.length === 1 ? 'date' : 'dates'} · ${classes.size === 1 ? `all ${holidayClassLabel([...classes][0])} service` : 'mixed'}`;

  const groups = ORDINARY.map((day) => {
    const found = serviceDayGroups(planTables, selectedSet, day, candidateDates);
    const used = dateOfKey(day);
    return {
      day,
      label: DAY_OF_KEY[day],
      rows: found.map((group) => {
        const parts = [
          group.addedServiceIds.length ? `adds ${group.addedServiceIds.join(', ')}` : '',
          group.removedServiceIds.length ? `removes ${group.removedServiceIds.join(', ')}` : '',
          `${group.tripDelta >= 0 ? '+' : ''}${group.tripDelta} trips`,
        ].filter(Boolean);
        return {
          dates: group.dates.length,
          trips: group.tripCount,
          differs: parts.join('; '),
          typical: group.addedServiceIds.length === 0 && group.removedServiceIds.length === 0 && group.tripDelta === 0,
          inUse: used !== undefined && group.dates.includes(used),
          useDate: groupUseDate(planTables, range, group.dates),
          dateList: group.dates,
        };
      }),
    };
  }).filter((group) => group.rows.length > 0);

  const partYear = plan.partYear.flatMap((flag) => {
    const ownDate = choices.routeDates[flag.routeId]?.[flag.serviceDay] ?? flag.suggestedDate;
    if (!ownDate) return [];
    const route = routes.find((candidate) => candidate.routeId === flag.routeId);
    const ownCounts = proposeRouteOwnCounts(planTables, flag.routeId, plan.classOfDate, rangeDates);
    return [{
      routeId: flag.routeId,
      shortName: route?.shortName ?? flag.routeId,
      serviceDay: flag.serviceDay,
      ownDate,
      ...(flag.suggestedDate ? { suggestedDate: flag.suggestedDate } : {}),
      ownCount: ownCounts[flag.serviceDay] ?? 0,
      on: choices.routeOwnCountsOn.includes(flag.routeId),
    }];
  });

  return {
    level,
    rows,
    total,
    ...(problemText ? { problem: problemText } : {}),
    holidayCandidates,
    holidayRouteHeaders: selectedIds.map((routeId) => `Route ${routes.find((route) => route.routeId === routeId)?.shortName ?? routeId}`),
    holidaySummary,
    holidayDays: plan.holidayDays.map((day) => ({ name: day.name, date: day.date, dates: day.dates.length })),
    keepExtraHolidayDays: choices.keepExtraHolidayDays,
    groups,
    partYear,
    rangeStart: range.start,
    rangeEnd: range.end,
    groupsOpen: groups.some((group) => group.rows.length > 1),
    holidaysOpen: candidates.length > 0,
    partYearOpen: partYear.length > 0,
  };
}

/**
 * Mounts the dialog into a container. The browser tests that do not go through the menus mount it this way. Returns a function that
 * unmounts it.
 */
export function mountGtfsImportDialog(container: HTMLElement, props: GtfsImportDialogProps): () => void {
  const root = createRoot(container);
  root.render(<GtfsImportDialog {...props} />);
  return () => root.unmount();
}
