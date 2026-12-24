import { Component, type ChangeEvent, type ErrorInfo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { type LocalDataProtection, type SaveStatus, type SessionStatus, type SessionStatusQueries } from '../application/ports';
import { type BlockingCommands, type BlockingQueries } from '../application/ports';
import { RestoreConflictError, RestorePointNotFoundError, type RestorePointListing } from '../application/restorePointService';
import { restorePointCommandLabel, restorePointContext, restorePointLabel } from './shared/messages';
import type { TripChangeUndo } from './trips/TripsWorkspace';
import { UndoHistoryDialog } from './shell/UndoHistoryDialog';
import { BlockingWorkspace } from './blocking/BlockingWorkspace';
import { CostingWorkspace } from './costing/CostingWorkspace';
import { CompareWorkspace, type CompareApplication } from './compare/CompareWorkspace';
import { MenuButton, type MenuGroup } from './MenuButton';
import { userFacingError } from './errorMessages';
import { recordUse, sortByGroup, sortListItems, useListSort, useRecentUse } from './listSort';
import { rememberCostBasis, rememberedCostBasis, resolveCostBasisKind, type CostBasisKind } from './preferences';
import { rememberTripBlockingScenario, rememberedTripBlockingScenarios } from './trips/TripsWorkspace';
import { ContextCrumb } from './shell/AppHeader';
import { type ContextLevel } from './shared/ContextStamp';
import { readWorkingContext, writeWorkingContext, type WorkingContext, readSideBySidePreference, readStoredRecord, sideBySideDirectionIds, storedText, writeSideBySidePreference, type SideBySidePreference } from './preferences';
import { createCsvArchive } from '../application/csvDownload';
import { ServiceDayValidationError, type RouteDefinitionApplication, type RouteEditCommitResult, type ScenarioRecords } from '../application/routeDefinitionService';
import { type TripGenerationApplication } from '../application/tripGenerationService';
import { type PlannedFrequencyService } from '../application/plannedFrequencyService';
import { TripGenerationError } from '../domain/trips';
import { isUsablePattern, orderDirections, serviceDayAbbreviation, sortServiceDays } from '../application/tripsWorkspaceView';
import type { DirectionGroup } from '../domain/directions';
import { type BlockingScenario, type Project, type Route,type RouteDefinitionAggregate, type Scenario, type ServiceDayDefinition, type Trip, type ValidationFinding } from '../domain/types';
import { type CostingCommands, type CostingQueries } from '../application/ports';
import { type NameDialog, type Confirmation, NameDialogForm, ConfirmDialog } from './shared/dialogs';
import { type RouteNavigationGuard } from './shared/types';
import { download, downloadBlob } from './shared/download';
import { userMessage } from './shared/messages';
import { RouteWorkspace } from './route/RouteWorkspace';
import { GtfsImportDialog, type GtfsImportCommands, type GtfsImportOutcome, type ImportLevel } from './gtfs/GtfsImportDialog';
import { importedNoticeText } from './gtfs/gtfsImportReviewModel';
import { useAnalysisHandoff } from './gtfs/useAnalysisHandoff';
import { handedProjectOf, type AnalysisHandoff, type AnalysisHandoffs } from '../application/gtfs/analysisHandoff';
import type { AnalysisChangesCommands } from '../application/link/analysisChangesService';
import { AnalysisChangesDialog } from './link/AnalysisChangesDialog';
import { useAnalysisChanges } from './link/useAnalysisChanges';
import { LinkDrawer } from './link/LinkDrawer';
import { openInAnalysis } from './link/openAnalysis';
import { useAnalysisLinks } from './link/useAnalysisLinks';
import { placeOf, type LinkPlace } from '../application/link/linkAddress';
import type { LinkCommands, PairRequest } from '../application/link/linkService';
import { LinkIcon } from './shared/icons';
import { GtfsExportDialog, type GtfsExportDraft } from './gtfsExport/GtfsExportDialog';
import { exportedNoticeText } from './gtfsExport/gtfsExportModel';
import type { GtfsExportCommands, GtfsExportDone } from '../application/gtfsExport/gtfsExportService';
import { AppHeader, RouteSwitcher, Switcher, type HeaderTab } from './shell/AppHeader';
import { headerStatus, routeOptionLabel } from './shell/headerStatus';
import { ContextField } from './shared/ContextField';
import { SegmentedControl } from './shared/SegmentedControl';import { TripsOrSideBySide, useSideBySideWidth, type SideBySideControl } from './trips/SideBySideTrips';

export type Props = { service: RouteDefinitionApplication; tripService: TripGenerationApplication; blockingService: BlockingCommands & BlockingQueries; costingService: CostingCommands & CostingQueries; /** The comparison service (Decision 0091). Without it the Compare tab is off. */ compareService?: CompareApplication; plannedFrequencyService: PlannedFrequencyService; /** The GTFS import service (Decision 0089). Without it the three "from GTFS feed" menu entries are off. */ gtfsImportService?: GtfsImportCommands; /** Routes sent by the Transit Analysis Tool (Decision 0098). Without it an address with a handoff opens the application alone. */ analysisHandoffs?: AnalysisHandoffs; /** The pairs shared with the Transit Analysis Tool (Decision 0100). Without it nothing opens there. */ analysisLinks?: LinkCommands; /** What was changed there and sent (Decision 0102). */ analysisChanges?: AnalysisChangesCommands; /** The GTFS export service (Decision 0090). Without it the two "Export as GTFS feed" menu entries are off. */ gtfsExportService?: GtfsExportCommands; session?: SessionStatusQueries; restorePoints?: import('../application/restorePointService').RestorePointCommands & import('../application/restorePointService').RestorePointQueries };
/** `undoId` (Decision 0081): the restore point the notice's Undo button restores. `detail` is one more line under the text; `action` is one more button, after Undo. */
export type Notice = { kind: 'error' | 'success' | 'info'; text: string; undoId?: string; detail?: string; action?: { label: string; onSelect: () => void } } | undefined;
export type ActiveTab = 'route' | 'trips' | 'blocking' | 'costing' | 'compare';
export type SelectionPreference = { projectId?: string; scenarioId?: string; routeId?: string };
export const SELECTION_PREFERENCE_KEY = 'transit-costing-tool.route-selection.v1';
export function loadSelectionPreference(): SelectionPreference {
  const stored = readStoredRecord(SELECTION_PREFERENCE_KEY);
  return { projectId: storedText(stored.projectId), scenarioId: storedText(stored.scenarioId), routeId: storedText(stored.routeId) };
}

export function saveSelectionPreference(preference: SelectionPreference) {
  try { localStorage.setItem(SELECTION_PREFERENCE_KEY, JSON.stringify(preference)); } catch { /* Storage is a convenience only. */ }
}

/** The Route selector's last option, which adds a Route instead of selecting one (UR-16). Not a valid id. */
/** "Deleted route 12" → "deleted route 12", for "Undo deleted route 12". */

export function formatBackupTime(iso: string) { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }

export function App({ service, tripService, blockingService, costingService, compareService, plannedFrequencyService, gtfsImportService, analysisHandoffs, analysisLinks, analysisChanges, gtfsExportService, session, restorePoints }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [scenarioId, setScenarioId] = useState('');
  const [scenarioOptions, setScenarioOptions] = useState<import('../domain/types').Scenario[]>([]);
  const [records, setRecords] = useState<ScenarioRecords>();
  const [routeId, setRouteId] = useState('');
  const [workspaceServiceDayId, setWorkspaceServiceDayId] = useState('');
  const [workspaceDirectionId, setWorkspaceDirectionId] = useState('');
  const [workspaceTripProfileId, setWorkspaceTripProfileId] = useState('');
  const [aggregate, setAggregate] = useState<RouteDefinitionAggregate>();
  const [selectedPatternId, setSelectedPatternId] = useState('');
  const [tripPatternSelections, setTripPatternSelections] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<ActiveTab>('route');
  const [notice, setNotice] = useState<Notice>();
  const [runtimeVersion, setRuntimeVersion] = useState(0);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(() => service.getSaveStatus());
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>(() => session?.getSessionStatus() ?? { mode: 'active' });
  const [protection, setProtection] = useState<LocalDataProtection>(() => service.getLocalDataProtection());
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [nameDialog, setNameDialog] = useState<NameDialog>();
  const [tripProfileBusy, setTripProfileBusy] = useState(false);
  /** The open GTFS import dialog and the level it was opened for (Decision 0089 item 1). */
  const [gtfsImportLevel, setGtfsImportLevel] = useState<ImportLevel>();
  /** The Routes from the Transit Analysis Tool that the open import dialog holds (Decision 0098). */
  const [analysisHandoff, setAnalysisHandoff] = useState<AnalysisHandoff>();
  /** Whether the GTFS export dialog is open (Decision 0090). */
  const [gtfsExportOpen, setGtfsExportOpen] = useState(false);
  /** Unsaved export choices kept while the planner opens a Route from the Problems table; they belong to one Scenario and this session. */
  const gtfsExportDraft = useRef<{ scenarioId: string; draft: GtfsExportDraft } | undefined>(undefined);
  /** The newest restore point of an "add routes" import, for the notice's Undo. */
  const lastGtfsImportPoint = useRef<string | undefined>(undefined);
  const [scopeSlot, setScopeSlot] = useState<HTMLElement | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const routeNavigationGuard = useRef<RouteNavigationGuard | undefined>(undefined);
  const tripNavigationGuard = useRef<RouteNavigationGuard | undefined>(undefined);
  const costingNavigationGuard = useRef<RouteNavigationGuard | undefined>(undefined);

  const scenarios = scenarioOptions;
  const selectedProject = projects.find((project) => project.id === projectId);
  const findings = useMemo(() => aggregate ? service.validate(aggregate) : [], [aggregate, service]);
  const selectedPattern = aggregate?.patterns.find((pattern) => pattern.id === selectedPatternId);

  /** `profileToOpen` is taken only when the Scenario has it. */
  async function reload(projectToLoad = projectId, scenarioToLoad = scenarioId, routeToLoad = routeId, profileToOpen?: string) {
    const workspace = await service.loadWorkspace(projectToLoad, scenarioToLoad, routeToLoad);
    setLoadFailed(false);
    const nextProjects = workspace.projects; setProjects(nextProjects);
    const project = workspace.project;
    if (!project) { setProjectId(''); setScenarioId(''); setScenarioOptions([]); setRecords(undefined); setAggregate(undefined); setWorkspaceTripProfileId(''); saveSelectionPreference({}); return; }
    setProjectId(project.id);
    const nextScenarios = workspace.scenarios; setScenarioOptions(nextScenarios);
    const scenario = workspace.records?.scenario;
    if (!scenario) { setScenarioId(''); setRecords(undefined); setAggregate(undefined); setWorkspaceTripProfileId(''); saveSelectionPreference({ projectId: project.id }); return; }
    const nextRecords = workspace.records; setScenarioId(scenario.id); setRecords(nextRecords);
    const tripProfiles = nextRecords?.tripProfiles ?? [];
    // Decision 0081 item 6: a reload or a Scenario switch opens the Trip profile last used in that Scenario on this device. When it no longer
    // exists the first time this Scenario opens in this page, say which one is open instead.
    const rememberedProfileId = workingContext.current.scenarios[scenario.id]?.tripProfileId;
    const rememberedProfile = tripProfiles.find((profile) => profile.id === rememberedProfileId);
    const askedProfile = tripProfiles.find((profile) => profile.id === profileToOpen);
    if (rememberedProfileId && !rememberedProfile && !askedProfile && tripProfiles[0] && !openedScenarios.current.has(scenario.id)) setNotice({ kind: 'info', text: `The trip profile open last time is no longer in this scenario. ${tripProfiles[0].name} is open.` });
    openedScenarios.current.add(scenario.id);
    setWorkspaceTripProfileId((current) => askedProfile?.id ?? (current && tripProfiles.some((profile) => profile.id === current) ? current : rememberedProfile?.id ?? tripProfiles[0]?.id ?? ''));
    const route = workspace.aggregate?.route;
    setRouteId(route?.id ?? '');
    const nextAggregate = workspace.aggregate; setAggregate(nextAggregate);
    setSelectedPatternId((current) => nextAggregate?.patterns.some((pattern) => pattern.id === current) ? current : nextAggregate?.patterns[0]?.id ?? '');
    saveSelectionPreference({ projectId: project.id, scenarioId: scenario.id, routeId: route?.id });
  }
  // Decision 0081: the newest restorable point of the open project (Project menu), whether a deleted project can be restored (empty
  // state), and the Undo history dialog.
  const [latestUndo, setLatestUndo] = useState<RestorePointListing>();
  const [deletedProjectRestorable, setDeletedProjectRestorable] = useState(false);
  const [undoHistoryOpen, setUndoHistoryOpen] = useState(false);
  // Bumped by each restore; Costing, which keeps its own copy of the records, is rebuilt from the restored ones.
  const [restoreVersion, setRestoreVersion] = useState(0);
  // Decision 0081 (D5, D6): the Blocking scenario is one working choice for Trips, Blocking, and Costing, kept per Trip profile with the
  // memory Trips already used. The list is the Scenario's; a workspace that changes it reports back through `blockingScenariosChanged`.
  const [blockingScenarioList, setBlockingScenarioList] = useState<BlockingScenario[]>([]);
  /** The Scenario whose Blocking scenarios `blockingScenarioList` holds; '' until the first list arrives (Decision 0093 item 1.6). */
  const [blockingScenarioListFor, setBlockingScenarioListFor] = useState('');
  const [blockingScenarioListVersion, setBlockingScenarioListVersion] = useState(0);
  const [workspaceBlockingScenarioId, setWorkspaceBlockingScenarioIdState] = useState('');
  // Decision 0093 items 1.3 and 1.6: the basis of this visit to Costing. Until it is resolved, the Costing workspace is not shown, so it never
  // opens on one basis and then changes.
  const [costBasisKind, setCostBasisKind] = useState<CostBasisKind | undefined>();
  const [crumbSlot, setCrumbSlot] = useState<HTMLElement | null>(null);
  const blockingScenariosChanged = () => setBlockingScenarioListVersion((current) => current + 1);
  const profileBlockingScenarios = blockingScenarioList.filter((item) => item.tripProfileId === workspaceTripProfileId);
  // A choice the list does not hold yet (a Blocking scenario just created) waits for the list to reload instead of being replaced.
  const awaitingBlockingList = useRef('');
  function setWorkspaceBlockingScenarioId(id: string) {
    setWorkspaceBlockingScenarioIdState(id);
    if (id && scenarioId && workspaceTripProfileId) rememberTripBlockingScenario(scenarioId, workspaceTripProfileId, id);
    if (id && !blockingScenarioList.some((item) => item.id === id)) { awaitingBlockingList.current = id; blockingScenariosChanged(); }
  }
  /** Decision 0093 item 1.4: Estimated stores `estimated`; Blocked stores `blocked:{working Blocking scenario}`. */
  function chooseCostBasisKind(kind: CostBasisKind) {
    setCostBasisKind(kind);    if (!scenarioId) return;
    if (kind === 'estimated') rememberCostBasis(scenarioId, { kind: 'estimated' });
    else if (workspaceBlockingScenarioId) rememberCostBasis(scenarioId, { kind: 'blocked', blockingScenarioId: workspaceBlockingScenarioId });
  }
  const undoProjectRef = useRef(projectId); undoProjectRef.current = projectId;
  // FX8: the Trips menu offers the newest restorable trip change made in the Route, Day, and Trip profile in view.
  const tripChangeUndo: TripChangeUndo | undefined = restorePoints ? {
    latest: async (view) => {
      const point = await restorePoints.latestTripChange(view);
      return point && { id: point.id, label: restorePointCommandLabel(point) };
    },
    undo: (pointId) => undo(pointId),
  } : undefined;
  function refreshUndo() {
    if (!restorePoints) return;
    void restorePoints.listRestorePoints().then((points) => {
      const restorable = points.filter((point) => point.status.state === 'restorable');
      setLatestUndo(restorable.find((point) => point.scope === 'scenario' && point.projectId === undoProjectRef.current));
      setDeletedProjectRestorable(restorable.some((point) => point.scope === 'project'));
    }).catch(() => undefined);
  }
  useEffect(() => { refreshUndo(); }, [restorePoints, projectId, records]);
  // Every covered command, whichever workspace ran it, announces itself here once its write has committed (rule N2: non-modal, no focus).
  useEffect(() => restorePoints?.subscribeToRestorePoints((point) => {
    if (point.kind === 'importGtfsRoutes') lastGtfsImportPoint.current = point.id;
    const context = point.scope === 'project' ? '' : restorePointContext(point);
    setNotice({ kind: 'success', text: [restorePointLabel(point), context].filter(Boolean).join(' · '), undoId: point.id });
    refreshUndo();
  }), [restorePoints]);
  async function undo(pointId: string) {
    if (!restorePoints) return;
    try {
      const restored = await restorePoints.restore(pointId);
      setUndoHistoryOpen(false);
      const sameProject = restored.projectId === projectId;
      await reload(restored.projectId, restored.scenarioId ?? (sameProject ? scenarioId : undefined), sameProject && (!restored.scenarioId || restored.scenarioId === scenarioId) ? routeId : undefined);
      setRuntimeVersion((current) => current + 1);
      setRestoreVersion((current) => current + 1);
      refreshUndo();
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof RestoreConflictError || error instanceof RestorePointNotFoundError ? error.message : userFacingError(error, 'Unable to undo. Your data was not changed.') });
      refreshUndo();
    }
  }
  const listRestorePoints = useMemo(() => () => restorePoints ? restorePoints.listRestorePoints() : Promise.resolve([]), [restorePoints]);
  useEffect(() => {
    if (!scenarioId) { setBlockingScenarioList([]); return; }
    let live = true;
    void blockingService.listBlockingScenarios(scenarioId).then((next) => { if (!live) return; if (next.some((item) => item.id === awaitingBlockingList.current)) awaitingBlockingList.current = ''; setBlockingScenarioList(next); setBlockingScenarioListFor(scenarioId); }).catch(() => { if (live) setBlockingScenarioListFor(scenarioId); });
    return () => { live = false; };
  }, [blockingService, scenarioId, blockingScenarioListVersion, restoreVersion]);
  // Decision 0093 item 1.3: resolved once per visit to Costing and when the Scenario changes. A Trip profile or Blocking scenario chosen
  // while Costing is open keeps the visit's basis, so the workspace stays mounted and the basis never changes without the planner choosing.
  // It waits until the Scenario's Blocking scenario list has arrived and, when the working Trip profile has Blocking scenarios, until the
  // working one belongs to that profile (one render can pair a new profile with the old one). It never resolves on a list still loading.
  const costingBlockingScenarioId = profileBlockingScenarios.some((item) => item.id === workspaceBlockingScenarioId) ? workspaceBlockingScenarioId : '';
  const costBasisInputsReady = Boolean(scenarioId) && blockingScenarioListFor === scenarioId && (profileBlockingScenarios.length === 0 || Boolean(costingBlockingScenarioId));
  const costBasisVisit = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (activeTab !== 'costing') { costBasisVisit.current = undefined; setCostBasisKind(undefined); return; }
    if (costBasisVisit.current === scenarioId || !costBasisInputsReady) return;
    const remembered = rememberedCostBasis(scenarioId);
    const explicit = remembered?.kind === 'estimated' || (remembered?.kind === 'blocked' && remembered.blockingScenarioId === costingBlockingScenarioId);
    const settle = (kind: CostBasisKind) => { costBasisVisit.current = scenarioId; setCostBasisKind(kind); };
    if (explicit || !costingBlockingScenarioId) { settle(resolveCostBasisKind(remembered, costingBlockingScenarioId, false)); return; }
    let live = true;
    void costingService.isBlockingScenarioComplete(scenarioId, costingBlockingScenarioId).catch(() => false).then((complete) => {
      if (live) settle(resolveCostBasisKind(remembered, costingBlockingScenarioId, complete));
    });
    return () => { live = false; };
  }, [activeTab, costingService, scenarioId, costingBlockingScenarioId, costBasisInputsReady]);
  // The remembered choice of the Trip profile, else its first Blocking scenario. A remembered one that no longer exists is replaced, and
  // the application says so once (rule N5: it reports only a change it made itself).
  const reportedBlockingFallbacks = useRef(new Set<string>());
  useEffect(() => {
    if (!scenarioId || !workspaceTripProfileId || blockingScenarioList.some((item) => item.scenarioId !== scenarioId)) return;
    if (awaitingBlockingList.current && awaitingBlockingList.current === workspaceBlockingScenarioId) return;
    const candidates = blockingScenarioList.filter((item) => item.tripProfileId === workspaceTripProfileId);
    if (workspaceBlockingScenarioId && candidates.some((item) => item.id === workspaceBlockingScenarioId)) return;
    const remembered = rememberedTripBlockingScenarios(scenarioId)[workspaceTripProfileId];
    const next = candidates.find((item) => item.id === remembered) ?? candidates[0];
    setWorkspaceBlockingScenarioIdState(next?.id ?? '');
    const key = `${scenarioId}:${workspaceTripProfileId}:${remembered}`;
    // The planner's own deletion of the open one is not reported: the open one was of this Trip profile and is gone.
    const openWasOfAnotherProfile = !workspaceBlockingScenarioId || blockingScenarioList.some((item) => item.id === workspaceBlockingScenarioId);
    if (remembered && next && next.id !== remembered && openWasOfAnotherProfile && !reportedBlockingFallbacks.current.has(key)) {
      reportedBlockingFallbacks.current.add(key);
      setNotice((current) => current ?? { kind: 'info', text: `The blocking scenario open last time is no longer in this trip profile. ${next.name} is open.` });
    }
  }, [blockingScenarioList, scenarioId, workspaceTripProfileId, workspaceBlockingScenarioId]);
  // Decision 0093 item 3.3: the open Project and Scenario, the working Trip profile, and the working Blocking scenario count as used.
  useEffect(() => { if (projectId) recordUse(projectId); }, [projectId]);
  useEffect(() => { if (scenarioId) recordUse(scenarioId); }, [scenarioId]);
  useEffect(() => { if (workspaceTripProfileId) recordUse(workspaceTripProfileId); }, [workspaceTripProfileId]);
  useEffect(() => { if (workspaceBlockingScenarioId) recordUse(workspaceBlockingScenarioId); }, [workspaceBlockingScenarioId]);
  const recentUse = useRecentUse();
  const [projectSort, setProjectSort] = useListSort('project');
  const [scenarioSort, setScenarioSort] = useListSort('scenario');
  const [tripProfileSort, setTripProfileSort] = useListSort('tripProfile');
  const [blockingScenarioSort, setBlockingScenarioSort] = useListSort('blockingScenario');
  const byIdAndName = <T extends { id: string; name: string }>(items: readonly T[], mode: 'name' | 'recent') => sortListItems(items, mode, (item) => item.name, (item) => item.id, recentUse);
  function requestUndo(pointId: string) { requestRouteNavigation(() => { void undo(pointId); }); }
  useEffect(() => service.subscribeToSaveStatus(setSaveStatus), [service]);
  useEffect(() => session?.subscribeToSessionStatus(setSessionStatus), [session]);
  useEffect(() => service.subscribeToLocalDataProtection(setProtection), [service]);
  // The Transit Analysis Tool's drawer can open this page at a place (Decision 0100 item 3). It is taken from the address when the page
  // opens, before the saved selection, and it takes effect once its Project has loaded.
  const startPlace = useRef(placeOf(window.location.hash));
  useEffect(() => {
    const place = startPlace.current;
    const preference = place ?? loadSelectionPreference();
    void reload(preference.projectId, preference.scenarioId, preference.routeId, place?.tripProfileId).then(() => { if (place) showPlace(place); }).catch((error) => { setLoadFailed(true); showError(error, 'Unable to open your saved projects. Reload this page and try again.'); });
  }, []);
  // The Day and Trip Profile last viewed in each Scenario, and the direction last viewed on each Route, kept on this device (Decision 0081
  // item 6). A Scenario switch or a reload restores them instead of falling back to the first entry.
  const workingContext = useRef<WorkingContext>(readWorkingContext());
  const openedScenarios = useRef(new Set<string>());
  function rememberContext(change: (context: WorkingContext) => void) { change(workingContext.current); writeWorkingContext(workingContext.current); }
  useEffect(() => {
    const days = sortServiceDays(records?.serviceDays ?? []);
    if (days.some((day) => day.id === workspaceServiceDayId)) { if (records) rememberContext((context) => { context.scenarios[records.scenario.id] = { ...context.scenarios[records.scenario.id], serviceDayId: workspaceServiceDayId }; }); return; }
    const remembered = records ? workingContext.current.scenarios[records.scenario.id]?.serviceDayId : undefined;
    setWorkspaceServiceDayId(days.find((day) => day.id === remembered)?.id ?? days[0]?.id ?? '');
  }, [records?.serviceDays, workspaceServiceDayId]);
  useEffect(() => {
    const directions = orderDirections(aggregate?.directions ?? []);
    if (directions.some((direction) => direction.id === workspaceDirectionId)) { if (aggregate) rememberContext((context) => { context.routes[aggregate.route.id] = { directionId: workspaceDirectionId }; }); return; }
    const remembered = aggregate ? workingContext.current.routes[aggregate.route.id]?.directionId : undefined;
    setWorkspaceDirectionId(directions.find((direction) => direction.id === remembered)?.id ?? directions[0]?.id ?? '');
  }, [aggregate?.directions, workspaceDirectionId]);
  useEffect(() => {
    const profiles = records?.tripProfiles ?? [];
    if (profiles.some((profile) => profile.id === workspaceTripProfileId)) { if (records) rememberContext((context) => { context.scenarios[records.scenario.id] = { ...context.scenarios[records.scenario.id], tripProfileId: workspaceTripProfileId }; }); return; }
    const remembered = records ? workingContext.current.scenarios[records.scenario.id]?.tripProfileId : undefined;
    setWorkspaceTripProfileId(profiles.find((profile) => profile.id === remembered)?.id ?? profiles[0]?.id ?? '');
  }, [records?.tripProfiles, workspaceTripProfileId]);
  // Decision 0081 item 6: the browser tab names the working context.
  useEffect(() => {
    const scenarioName = records?.scenario.name;
    const routeName = aggregate ? aggregate.route.shortName || aggregate.route.name || 'Untitled route' : undefined;
    const profileName = records?.tripProfiles?.find((profile) => profile.id === workspaceTripProfileId)?.name;
    const parts = !scenarioName ? [] : activeTab === 'costing' ? ['Costing', scenarioName] : activeTab === 'route' ? [routeName, scenarioName] : [routeName, profileName, scenarioName];
    const label = parts.filter(Boolean).join(' · ');
    document.title = label ? `${label} — Transit Costing Tool` : 'Transit Costing Tool';
  }, [activeTab, records?.scenario.name, aggregate?.route.name, aggregate?.route.shortName, records?.tripProfiles, workspaceTripProfileId]);

  /** Decision 0081 (rule N3): the levels a confirmation names in its context stamp, with a dot where a level has several choices. */
  function stamp(levels: Array<'project' | 'scenario' | 'route'>): ContextLevel[] {
    const all: Record<string, ContextLevel> = {
      project: { kind: 'Project', name: selectedProject?.name ?? '' },
      scenario: { kind: 'Scenario', name: records?.scenario.name ?? '', several: scenarioOptions.length > 1 },
      route: { kind: 'Route', name: aggregate?.route.name || aggregate?.route.shortName || '' },
    };
    return levels.map((level) => all[level]);
  }
  function showError(error: unknown, fallback: string) {
    if (error instanceof TripGenerationError) { setNotice({ kind: 'error', text: [...new Set(error.findings.map(userMessage))].join(' ') || fallback }); return; }
    setNotice({ kind: 'error', text: userFacingError(error, fallback) });
  }
  function selectionFailed(error: unknown) { showError(error, 'Unable to load that selection. Reload this page and try again.'); }
  function acceptAggregate(next: RouteDefinitionAggregate) { setAggregate(next); setRecords((current) => current ? { ...current, routes: [...current.routes.filter((route) => route.id !== next.route.id), next.route], nodes: [...current.nodes.filter((node) => node.routeId !== next.route.id), ...next.nodes], patterns: [...current.patterns.filter((pattern) => pattern.routeId !== next.route.id), ...next.patterns], directions: [...(current.directions ?? []).filter((direction) => direction.routeId !== next.route.id), ...(next.directions ?? [])] } : current); }
  function acceptRouteEdit(result: RouteEditCommitResult) {
    setRecords(result.records);
    setAggregate(result.aggregate);
    setSelectedPatternId((current) => result.aggregate.patterns.some((pattern) => pattern.id === current) ? current : result.aggregate.patterns[0]?.id ?? '');
    setRuntimeVersion((current) => current + 1);
  }
  async function createNewProject(name: string) { try { const created = await service.createProject(name); await reload(created.project.id, created.records.scenario.id); } catch (error) { showError(error, 'Unable to create project.'); } }
  async function renameProjectById(project: Project, name: string) { try { const next = await service.renameProject(project.id, name); setProjects((current) => current.map((item) => item.id === next.id ? next : item)); } catch (error) { showError(error, 'Unable to rename project.'); } }
  async function renameCurrentProject(name: string) { if (!selectedProject) return; await renameProjectById(selectedProject, name); }
  function deleteProject(project: Project) {
    void service.getProjectDeletionImpact(project.id).then((impact) => {
      const summary = `${impact.scenarioCount} scenario${impact.scenarioCount === 1 ? '' : 's'}, ${impact.routeCount} route${impact.routeCount === 1 ? '' : 's'}, ${impact.patternCount} pattern${impact.patternCount === 1 ? '' : 's'}, ${impact.tripCount} trip${impact.tripCount === 1 ? '' : 's'}, and ${impact.blockCount} block${impact.blockCount === 1 ? '' : 's'}`;
      const runDelete = () => { void service.deleteProject(project.id, impact.reviewToken).then(async () => { if (project.id === projectId) { setActiveTab('route'); await reload(project.id); } else { await reload(projectId, scenarioId, routeId); } }).catch((error) => showError(error, 'Unable to delete project.')); };
      const backupNote = impact.backedUpSinceLastChange ? '' : ' No backup of this project has been exported since its last change.';
      setConfirm({ title: 'Delete project?', text: `Delete “${project.name}” and its ${summary}? All related service days, runtime and trip profiles, blocking scenarios, and costing data will also be deleted.${backupNote}`, confirmLabel: 'Delete project', action: runDelete,
        secondary: impact.backedUpSinceLastChange ? undefined : { label: 'Back up and delete', action: () => { void exportProjectJson(project).then((ok) => { if (ok) runDelete(); }); } } });
    }).catch((error) => showError(error, 'Unable to review project deletion.'));
  }
  function deleteCurrentProject() { if (selectedProject) deleteProject(selectedProject); }
  /**
   * After a GTFS import (Decision 0089, sub-plan I9 item 5): the new Project or Scenario opens, or the open Scenario reloads, with the first
   * imported Route on the Route tab; the notice names the file, offers Undo for added Routes, and offers the report.
   */
  async function finishGtfsImport(outcome: GtfsImportOutcome) {
    closeGtfsImport();
    try {
      // A new Scenario with imported blocks opens on its "From feed" Blocking scenario. The new Scenario also has an empty Default one, and
      // an empty one is never a cost basis. The choice is stored in the memory the scope bar writes, before the Scenario opens, so the shell
      // reads it when it picks the working Blocking scenario.
      if (outcome.level !== 'C') {
        const newScenarioId = outcome.level === 'B' ? outcome.scenarioId : (await service.loadWorkspace(outcome.projectId)).records?.scenario.id;
        const fromFeed = newScenarioId ? (await blockingService.listBlockingScenarios(newScenarioId)).find((item) => item.name === 'From feed') : undefined;
        if (newScenarioId && fromFeed) rememberTripBlockingScenario(newScenarioId, fromFeed.tripProfileId, fromFeed.id);
      }
      if (outcome.level === 'A') {
        // Decision 0102 item 6. Before the Project opens, so that its flag is there with it. Without a link it is a Project like any other.
        if (analysisHandoff?.link && analysisLinks && outcome.projectId) {
          const imported = (await service.loadWorkspace(outcome.projectId)).records;
          const handed = imported && handedProjectOf(analysisHandoff, imported);
          if (handed) await analysisLinks.link(handed).catch((error: unknown) => { console.error('The link with the Transit Analysis Tool could not be made.', error); });
        }
        await reload(outcome.projectId);
      } else if (outcome.level === 'B') await reload(outcome.projectId, outcome.scenarioId);
      else await reload(projectId, outcome.scenarioId ?? scenarioId, outcome.firstRouteId);
      setActiveTab('route');
      setRuntimeVersion((current) => current + 1);
      setRestoreVersion((current) => current + 1);
      const undoId = outcome.level === 'C' ? lastGtfsImportPoint.current : undefined;
      const base = outcome.fileName.replace(/\.zip$/i, '') || 'gtfs-feed';
      setNotice({
        kind: 'success',
        text: importedNoticeText(outcome.routeCount, outcome.fileName),
        ...(undoId ? { undoId } : {}),
        ...(outcome.detail ? { detail: outcome.detail } : {}),
        action: { label: 'Download report', onSelect: () => download(`${base}-import-report.csv`, outcome.reportCsv, 'text/csv;charset=utf-8') },
      });
    } catch (error) { showError(error, 'The import is saved, but it could not be opened. Reload this page.'); }
  }
  /**
   * After a GTFS export (Decision 0090, card E4): the ZIP and the report download, the Scenario's copy takes the remembered settings (a
   * later rename saves this copy, so it must hold them), and the notice says what was written.
   */
  function finishGtfsExport(done: GtfsExportDone) {
    setGtfsExportOpen(false);
    gtfsExportDraft.current = undefined;
    setRecords((current) => (current && current.scenario.id === done.scenario.id ? { ...current, scenario: done.scenario } : current));
    setScenarioOptions((current) => current.map((item) => (item.id === done.scenario.id ? done.scenario : item)));
    downloadBlob(done.zipName, done.zip);
    download(done.reportName, done.reportCsv, 'text/csv;charset=utf-8');
    setNotice({ kind: 'success', text: exportedNoticeText(done.tripCount, done.routeCount) });
  }
  /** "Open on Route tab" in the export Problems table: the dialog closes with its unsaved choices kept, and the Route and pattern open. */
  function openRouteFromExport(openRouteId: string, patternId: string | undefined, draft: GtfsExportDraft) {
    requestRouteNavigation(() => {
      gtfsExportDraft.current = { scenarioId, draft };
      setGtfsExportOpen(false);
      void reload(projectId, scenarioId, openRouteId).then(() => {
        setActiveTab('route');
        if (patternId) setSelectedPatternId(patternId);
      }).catch(selectionFailed);
    });
  }
  async function addScenario(name: string) { if (!selectedProject) return; try { const next = await service.createScenario(selectedProject.id, name); await reload(selectedProject.id, next.scenario.id); } catch (error) { showError(error, 'Unable to create scenario.'); } }
  async function renameCurrentScenario(name: string) { if (!records) return; try { const next = await service.renameScenario(records, name); setRecords(next); setScenarioOptions((current) => current.map((scenario) => scenario.id === next.scenario.id ? next.scenario : scenario)); } catch (error) { showError(error, 'Unable to save scenario.'); } }
  async function duplicateCurrentScenario(name: string) { if (!records || !selectedProject) return; try { const next = await service.duplicateScenario(records, name); await reload(selectedProject.id, next.scenario.id); } catch (error) { showError(error, 'Unable to duplicate scenario.'); } }
  function deleteCurrentScenario() { if (records) deleteScenario(records.scenario); }
  /** Deletes any scenario of the open project (Decision 0066 item 10). Deleting one that is not open keeps the open scenario, route and tab. */
  function deleteScenario(scenario: Scenario) {
    const open = scenario.id === scenarioId;
    void service.getScenarioDeletionImpact(scenario.id).then((impact) => {
      if (impact.remainingScenarioCount === 0) {
        setNotice({ kind: 'error', text: 'Create another scenario before deleting the only scenario in this project.' });
        return;
      }
      const affected = [
        impact.routeCount ? `${impact.routeCount} route${impact.routeCount === 1 ? '' : 's'}` : '',
        impact.patternCount ? `${impact.patternCount} pattern${impact.patternCount === 1 ? '' : 's'}` : '',
        impact.runtimeProfileCount ? `${impact.runtimeProfileCount} runtime profile${impact.runtimeProfileCount === 1 ? '' : 's'}` : '',
        impact.tripProfileCount ? `${impact.tripProfileCount} trip profile${impact.tripProfileCount === 1 ? '' : 's'}` : '',
        impact.tripCount ? `${impact.tripCount} trip${impact.tripCount === 1 ? '' : 's'}` : '',
        impact.blockCount ? `${impact.blockCount} block${impact.blockCount === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      setConfirm({ title: 'Delete scenario?', text: `Delete “${scenario.name}”${affected.length ? ` and its ${affected.join(', ')}?` : '?'} All service days and remaining scenario data will also be deleted.`, context: stamp(['project']), confirmLabel: 'Delete scenario', action: () => { void service.deleteScenario(scenario.id, impact.reviewToken).then(async () => { if (open) { setActiveTab('route'); await reload(projectId); } else await reload(projectId, scenarioId, routeId); }).catch((error) => showError(error, 'Unable to delete scenario.')); } });
    }).catch((error) => showError(error, 'Unable to review scenario deletion.'));
  }
  async function addRoute() { if (!records) return; try { const next = await service.addRoute(records); setRecords(next.records); await reload(projectId, scenarioId, next.route.id); } catch (error) { showError(error, 'Unable to add route.'); } }
  async function renameCurrentRoute(name: string) { if (!aggregate) return; try { acceptAggregate(await service.updateRoute(aggregate, { name })); } catch (error) { showError(error, 'Unable to rename route.'); } }
  async function duplicateCurrentRoute(name: string) { if (!records || !aggregate) return; try { const next = await service.duplicateRoute(records, aggregate.route.id, name); setRecords(next.records); await reload(projectId, scenarioId, next.route.id); } catch (error) { showError(error, 'Unable to duplicate route.'); } }
  function deleteCurrentRoute() {
    if (!aggregate) return;
    void service.getRouteDeletionImpact(aggregate.route.id).then((impact) => {
      const affected = [
        impact.nodeCount ? `${impact.nodeCount} node${impact.nodeCount === 1 ? '' : 's'}` : '',
        impact.patternCount ? `${impact.patternCount} pattern${impact.patternCount === 1 ? '' : 's'}` : '',
        impact.runtimeProfileCount ? `${impact.runtimeProfileCount} runtime profile${impact.runtimeProfileCount === 1 ? '' : 's'}` : '',
        impact.tripCount ? `${impact.tripCount} trip${impact.tripCount === 1 ? '' : 's'}` : '',
        impact.removedBlockActivityCount ? `${impact.removedBlockActivityCount} block activit${impact.removedBlockActivityCount === 1 ? 'y' : 'ies'}` : '',
        impact.removedNonRevenueActivityCount ? `${impact.removedNonRevenueActivityCount} pull-out, pull-in, or deadhead activit${impact.removedNonRevenueActivityCount === 1 ? 'y' : 'ies'}` : '',
        impact.plannedFrequencyCount ? `planned frequencies for ${impact.plannedFrequencyCount} service day${impact.plannedFrequencyCount === 1 ? '' : 's'}` : '',
        impact.routeStopCount ? `${impact.routeStopCount} stop${impact.routeStopCount === 1 ? '' : 's'}` : '',
        impact.routeEstimateFactorCount ? 'estimate factors for this route' : '',
      ].filter(Boolean);
      const blockNote = impact.affectedBlockCount ? ` ${impact.affectedBlockCount} block${impact.affectedBlockCount === 1 ? '' : 's'} will remain without those trips.` : '';
      setConfirm({ title: 'Delete route?', text: `Delete “${aggregate.route.name || 'Untitled route'}”${affected.length ? ` and its ${affected.join(', ')}?` : '?'}${blockNote}`, context: stamp(['project', 'scenario']), confirmLabel: 'Delete route', action: () => { void service.deleteRoute(aggregate.route.id, impact.reviewToken).then(async () => { await reload(projectId, scenarioId); }).catch((error) => showError(error, 'Unable to delete route.')); } });
    }).catch((error) => showError(error, 'Unable to review route deletion.'));
  }
  /** Saves a Service day edit. A refused edit (`ServiceDayValidationError`) returns its findings so the table shows each beside its field; any other failure goes to the error banner. */
  async function updateServiceDay(id: string, patch: Partial<ServiceDayDefinition>): Promise<ValidationFinding[]> { if (!records) return []; try { setRecords(await service.updateServiceDay(records, id, patch)); return []; } catch (error) { if (error instanceof ServiceDayValidationError) return error.findings; showError(error, 'Unable to save service day.'); return []; } }
  /** Returns the reason a direction name was refused, shown beside its field; undefined when it was saved. */
  async function renameDirection(group: DirectionGroup, name: string): Promise<string | undefined> { if (!aggregate) return undefined; try { acceptAggregate(await service.renameDirection(aggregate, group, name)); return undefined; } catch (error) { return userFacingError(error, 'Unable to rename the direction.'); } }
  async function saveRouteField(patch: Partial<Route>) { if (!aggregate) return; try { acceptAggregate(await service.updateRoute(aggregate, patch)); } catch (error) { showError(error, 'Unable to save route.'); } }
  function deleteSelectedPattern() {
    if (!selectedPattern) return;
    void service.getPatternDeletionImpact(selectedPattern.id).then((impact) => {
      const affected = [
        impact.runtimeProfileCount ? `${impact.runtimeProfileCount} runtime profile${impact.runtimeProfileCount === 1 ? '' : 's'}` : '',
        impact.runtimeAssignmentCount ? `${impact.runtimeAssignmentCount} runtime assignment${impact.runtimeAssignmentCount === 1 ? '' : 's'}` : '',
        impact.tripCount ? `${impact.tripCount} trip${impact.tripCount === 1 ? '' : 's'}` : '',
        impact.affectedBlockCount ? `revenue activities in ${impact.affectedBlockCount} block${impact.affectedBlockCount === 1 ? '' : 's'}` : '',
        impact.stopPlacementCount ? `${impact.stopPlacementCount} stop placement${impact.stopPlacementCount === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      setConfirm({ title: 'Delete pattern?',text: `Delete “${selectedPattern.name || 'Untitled pattern'}”${affected.length ? ` and remove ${affected.join(', ')}?` : '?'}`, context: stamp(['scenario', 'route']), confirmLabel: 'Delete pattern',action: () => { void service.deletePattern(selectedPattern.id, impact.reviewToken).then(async () => { setSelectedPatternId(''); await reload(projectId, scenarioId, routeId); }).catch((error) => showError(error, 'Unable to delete pattern.')); } });
    }).catch((error) => showError(error, 'Unable to review pattern deletion.'));
  }
  async function exportProjectJson(project: Project): Promise<boolean> { try { download(`${project.name}.json`, await service.exportProject(project.id), 'application/json'); return true; } catch (error) { showError(error, 'Unable to export the project backup. Your data was not changed. Try again.'); return false; } }
  async function exportJson() { if (!projectId || !selectedProject) return; await exportProjectJson(selectedProject); }
  async function importJson(event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; if (!file) return; try { const project = await service.importProject(await file.text()); setNotice({ kind: 'success', text: `Imported ${project.name} as an independent project.` }); await reload(project.id); } catch (error) { showError(error, 'Import failed.'); } finally { event.target.value = ''; } }
  function exportCsv() { if (!aggregate || !records || !selectedProject) return; try { const safe = selectedProject.name.replaceAll(/[^a-z0-9]+/gi, '-') || 'transit-costing-tool'; const files = service.exportAuthoritativeCsv(aggregate, records); downloadBlob(`${safe}-csv.zip`, createCsvArchive(files.map((file) => ({ filename: `${safe}-${file.suffix}.csv`, contents: file.contents })))); } catch (error) { showError(error, 'Unable to export the route CSV files. Try again.'); } }
  function requestRouteNavigation(action: () => void) {
    const guard = activeTab === 'costing' ? costingNavigationGuard.current : activeTab === 'trips' ? tripNavigationGuard.current : activeTab === 'route' ? routeNavigationGuard.current : undefined;
    if (guard) { guard(action); return; }
    action();
  }
  const endAnalysisHandoff = useAnalysisHandoff(analysisHandoffs, sessionStatus.mode === 'active', (handoff) => {
    if (!handoff) { setNotice({ kind: 'info', text: 'The routes from the Transit Analysis Tool are no longer stored in this browser. Send them again.' }); return; }
    requestRouteNavigation(() => setAnalysisHandoff(handoff));
  });
  // Decision 0100: the pairs that the open Trip profile is in, kept published, and the drawer that shows them.
  const { pairs: linkedPairs, readPairs } = useAnalysisLinks({ links: analysisLinks, scenarioId, tripProfileId: workspaceTripProfileId, canWrite: sessionStatus.mode === 'active', saveStatus });
  const [linkDrawerOpen, setLinkDrawerOpen] = useState(false);
  const [linkedPairId, setLinkedPairId] = useState<string>();
  // Decision 0102: what was changed there and sent. The notice with Undo comes from the restore point.
  const analysisReview = useAnalysisChanges({
    changes: analysisChanges, canWrite: sessionStatus.mode === 'active',
    onReady: requestRouteNavigation,
    onNone: () => setNotice({ kind: 'info', text: 'No changes from the Transit Analysis Tool are waiting for a scenario in this browser.' }),
    onTaken: async (taken) => {
      try {
        await reload(taken.projectId, taken.scenarioId, taken.routeId ?? (taken.scenarioId === scenarioId ? routeId : undefined), taken.tripProfileId);
        // As after an import: the Route tab has the lines and stops.
        setActiveTab('route');
        setRuntimeVersion((current) => current + 1);
        setRestoreVersion((current) => current + 1);
        readPairs();
      } catch (error) { showError(error, 'The changes are saved, but the scenario could not be opened. Reload this page.'); }
    },
    onError: (error) => showError(error, 'Unable to read the changes from the Transit Analysis Tool. Try again.'),
  });
  const changesWait = linkedPairs.some((pair) => pair.sent);
  /** `publish` gives the link's id. The new tab opens before it runs, so this has to be called at a click. */
  function openAnalysis(publish: (links: LinkCommands) => Promise<string>) {
    if (!analysisLinks) return;
    void openInAnalysis(() => publish(analysisLinks)).then(readPairs).catch((error) => showError(error, 'Unable to open the Transit Analysis Tool. Try again.'));
  }
  const openPair = (pair: PairRequest) => openAnalysis((links) => links.open(projectId, pair));
  function showPlace(place: LinkPlace) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    setActiveTab(place.tab);
  }
  function openPlace(place: LinkPlace) {
    requestRouteNavigation(() => { void reload(place.projectId, place.scenarioId, place.routeId, place.tripProfileId).then(() => showPlace(place)).catch(selectionFailed); });
  }
  const openPlaceRef = useRef(openPlace);
  openPlaceRef.current = openPlace;
  useEffect(() => {
    const look = () => { const place = placeOf(window.location.hash); if (place) openPlaceRef.current(place); };
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, []);
  const importLevel = analysisHandoff ? 'A' : gtfsImportLevel;
  /** Closes the import dialog of this render. A handoff that arrived since, while an import was being saved, keeps its own dialog. */
  function closeGtfsImport() {
    setGtfsImportLevel(undefined);
    if (analysisHandoff) endAnalysisHandoff(analysisHandoff.id);
    setAnalysisHandoff((current) => (current?.id === analysisHandoff?.id ? undefined : current));
  }
  async function renameTripProfile(name: string) {
    const profile = records?.tripProfiles?.find((item) => item.id === workspaceTripProfileId);
    if (!profile || !records) return;
    setTripProfileBusy(true);
    try { const updated = await tripService.renameTripProfile(profile.id, name); setRecords({ ...records, tripProfiles: (records.tripProfiles ?? []).map((item) => item.id === updated.id ? updated : item) }); }
    catch (error) { showError(error, 'Unable to rename trip profile.'); }
    finally { setTripProfileBusy(false); }
  }
  async function copyTripProfile(name: string) {
    const profile = records?.tripProfiles?.find((item) => item.id === workspaceTripProfileId);
    if (!profile || !records) return;
    setTripProfileBusy(true);
    try { const created = await tripService.copyTripProfile(profile.id, name); await reload(projectId, scenarioId, routeId); setWorkspaceTripProfileId(created.id); }
    catch (error) { showError(error, 'Unable to copy trip profile.'); }
    finally { setTripProfileBusy(false); }
  }
  /** Decision 0093 item 6. The new profile has no Trips and becomes the working Trip profile. */
  async function createTripProfile(name: string) {
    if (!records) return;
    setTripProfileBusy(true);
    try { const created = await tripService.createTripProfile(scenarioId, name); await reload(projectId, scenarioId, routeId); setWorkspaceTripProfileId(created.id); }
    catch (error) { showError(error, 'Unable to create trip profile.'); }
    finally { setTripProfileBusy(false); }
  }
  function deleteTripProfile() {
    const profile = records?.tripProfiles?.find((item) => item.id === workspaceTripProfileId);
    if (!profile) return;
    void tripService.previewTripProfileDeletion(profile.id).then((impact) => {
      if (impact.isLastProfile) { setNotice({ kind: 'error', text: 'Create another trip profile before deleting the only profile.' }); return; }
      const tripDetail = impact.tripCount
        ? `${impact.tripCount} trips${impact.manuallyAdjustedTripCount ? ` (${impact.manuallyAdjustedTripCount} manually adjusted` : ''}${impact.staleTripCount ? `${impact.manuallyAdjustedTripCount ? ', ' : ' ('}${impact.staleTripCount} stale` : ''}${impact.manuallyAdjustedTripCount || impact.staleTripCount ? ')' : ''}`
        : 'no trips';
      const blockDetail = impact.blockCount ? ` and ${impact.blockCount} blocks${impact.blockActivityCount ? ` (${impact.blockActivityCount} activities)` : ''}` : '';
      const blockingScenarioDetail = impact.blockingScenarioCount ? `Also deletes ${impact.blockingScenarioCount} blocking scenario${impact.blockingScenarioCount === 1 ? ' and its blocks' : 's and their blocks'}. ` : '';
      const factorDetail = impact.estimateFactorEntryCount ? 'Also deletes its costing estimate factors. ' : '';
      setConfirm({ title: 'Delete trip profile?',text: `Delete “${profile.name}” and its ${tripDetail}${blockDetail}? ${blockingScenarioDetail}${factorDetail}`.trim(), context: stamp(['project', 'scenario']), confirmLabel: 'Delete trip profile',action: () => { setTripProfileBusy(true); void tripService.deleteTripProfile(profile.id, impact.previewToken).then(() => reload(projectId, scenarioId, routeId)).catch((error) => showError(error, 'Unable to delete trip profile.')).finally(() => setTripProfileBusy(false)); } });
    }).catch((error) => showError(error, 'Unable to review trip profile deletion.'));
  }
  /** An Undo notice belongs to the context it was made in; it goes when the planner opens another Project or Scenario. */
  function dropUndoNotice() { setNotice((current) => current?.undoId ? undefined : current); }
  function openProject(project: Project) { if (project.id !== projectId) requestRouteNavigation(() => { dropUndoNotice(); void reload(project.id).catch(selectionFailed); }); }
  // The context menu of a project in the Projects group (Decision 0064). It acts on that project, which need not be the open one.
  const projectContextGroups = (project: Project): MenuGroup[] => [
    { items: [{ id: 'ctx-open', label: 'Open', disabled: project.id === projectId, onSelect: () => openProject(project) }] },
    { items: [{ id: 'ctx-rename', label: 'Rename…', onSelect: () => setNameDialog({ title: 'Rename project', label: 'Project name', initialValue: project.name, submitLabel: 'Rename', action: (name) => renameProjectById(project, name) }) }] },
    { label: 'Project data', items: [{ id: 'ctx-backup', label: 'Back up project (JSON)', note: protection.projectBackupExportedAt?.[project.id] ? `Last backup: ${formatBackupTime(protection.projectBackupExportedAt[project.id])}` : 'No backup exported yet', onSelect: () => { void exportProjectJson(project); } }] },
    { items: [{ id: 'ctx-delete', label: 'Delete project…', destructive: true, onSelect: () => project.id === projectId ? requestRouteNavigation(() => deleteProject(project)) : deleteProject(project) }] },
  ];
  const projectActions: MenuGroup[] = [
    sortByGroup(projectSort, setProjectSort),
    // Decision 0096: the projects are a scrolling list of choices; the commands that follow it stay in view.
    { label: 'Projects', scroll: true, items: byIdAndName(projects, projectSort).map((project) => ({ id: `project-${project.id}`, label: project.name, checked: project.id === projectId, wrapLabel: true, onSelect: () => openProject(project), contextGroups: () => projectContextGroups(project), contextHeading: project.name })) },
    { items: [
      { id: 'new-project', label: 'New project…', icon: 'add', onSelect: () => setNameDialog({ title: 'New project', submitLabel: 'New project',action: createNewProject }) },
      { id: 'new-project-gtfs', label: 'New project from GTFS feed…', icon: 'add', wrapLabel: true, disabled: !gtfsImportService, onSelect: () => requestRouteNavigation(() => setGtfsImportLevel('A')) },
      { id: 'rename-project', label: 'Rename project…', disabled: !selectedProject, onSelect: () => setNameDialog({ title: 'Rename project', label: 'Project name', initialValue: selectedProject?.name, submitLabel: 'Rename', action: renameCurrentProject }) },
    ] },
    { label: 'Project data', items: [
      { id: 'backup-project', label: 'Back up project (JSON)', disabled: !projectId, note: [protection.lastBackupExportedAt ? `Last backup: ${formatBackupTime(protection.lastBackupExportedAt)}` : 'No backup exported yet', ...(protection.persistentStorage === 'denied' || protection.persistentStorage === 'unavailable' ? ['This browser may clear local data. Export backups regularly.'] : [])], onSelect: () => { void exportJson(); } },
      { id: 'export-project-gtfs', label: 'Export open scenario as GTFS feed…', wrapLabel: true, disabled: !records || !gtfsExportService, onSelect: () => requestRouteNavigation(() => setGtfsExportOpen(true)) },
      { id: 'restore-project', label: 'Restore project from backup…', onSelect: () => importRef.current?.click() },
      ...(restorePoints ? [
        ...(latestUndo ? [{ id: 'undo-latest', label: restorePointCommandLabel(latestUndo), wrapLabel: true, onSelect: () => requestUndo(latestUndo.id) }] : []),
        { id: 'undo-history', label: 'Undo history…', onSelect: () => setUndoHistoryOpen(true) },
      ] : []),
    ] },
    { items: [{ id: 'delete-project', label: 'Delete project…', disabled: !selectedProject, destructive: true, onSelect: () => requestRouteNavigation(deleteCurrentProject) }] },
  ];
  function openScenario(scenario: Scenario) { if (scenario.id !== scenarioId) requestRouteNavigation(() => { dropUndoNotice(); void reload(projectId, scenario.id).catch(selectionFailed); }); }
  async function renameScenarioById(scenario: Scenario, name: string) { try { const next = await service.renameScenarioById(scenario.id, name); if (next.scenario.id === scenarioId) setRecords(next); setScenarioOptions((current) => current.map((item) => item.id === next.scenario.id ? next.scenario : item)); } catch (error) { showError(error, 'Unable to save scenario.'); } }
  async function duplicateScenarioById(scenario: Scenario, name: string) { try { const next = await service.duplicateScenarioById(scenario.id, name); requestRouteNavigation(() => { void reload(projectId, next.scenario.id).catch(selectionFailed); }); } catch (error) { showError(error, 'Unable to duplicate scenario.'); } }
  // The context menu of a scenario in the Scenarios group (Decision 0066 item 10). It acts on that scenario, which need not be the open one.
  const scenarioContextGroups = (scenario: Scenario): MenuGroup[] => [
    { items: [{ id: 'ctx-open', label: 'Open', disabled: scenario.id === scenarioId, onSelect: () => openScenario(scenario) }] },
    { items: [
      { id: 'ctx-rename', label: 'Rename…', onSelect: () => setNameDialog({ title: 'Rename scenario', label: 'Scenario name', initialValue: scenario.name, submitLabel: 'Rename', action: (name) => renameScenarioById(scenario, name) }) },
      { id: 'ctx-duplicate', label: 'Duplicate…', onSelect: () => setNameDialog({ title: 'Duplicate scenario', initialValue: `${scenario.name} Copy`, submitLabel: 'Duplicate', action: (name) => duplicateScenarioById(scenario, name) }) },
    ] },
    { items: [{ id: 'ctx-delete', label: 'Delete scenario…', destructive: true, onSelect: () => scenario.id === scenarioId ? requestRouteNavigation(() => deleteScenario(scenario)) : deleteScenario(scenario) }] },
  ];
  const scenarioActions: MenuGroup[] = [
    sortByGroup(scenarioSort, setScenarioSort),
    // Decision 0096: the scenarios are a scrolling list of choices; the commands that follow it stay in view.
    { label: 'Scenarios', scroll: true, items: byIdAndName(scenarios, scenarioSort).map((scenario) => ({ id: `scenario-${scenario.id}`, label: scenario.name, checked: scenario.id === scenarioId, wrapLabel: true, onSelect: () => openScenario(scenario), contextGroups: () => scenarioContextGroups(scenario), contextHeading: scenario.name })) },
    { items: [
      { id: 'new-scenario', label: 'New scenario…', icon: 'add', disabled: !records, onSelect: () => setNameDialog({ title: 'New scenario', label: 'Scenario name', submitLabel: 'Create scenario', action: addScenario }) },
      { id: 'new-scenario-gtfs', label: 'New scenario from GTFS feed…', icon: 'add', wrapLabel: true, disabled: !records || !gtfsImportService, onSelect: () => requestRouteNavigation(() => setGtfsImportLevel('B')) },
      { id: 'rename-scenario', label: 'Rename scenario…', disabled: !records, onSelect: () => setNameDialog({ title: 'Rename scenario', label: 'Scenario name', initialValue: records?.scenario.name, submitLabel: 'Rename', action: renameCurrentScenario }) },
      { id: 'duplicate-scenario', label: 'Duplicate scenario…', disabled: !records, onSelect: () => setNameDialog({ title: 'Duplicate scenario', initialValue: `${records?.scenario.name ?? ''} Copy`, submitLabel: 'Duplicate', action: duplicateCurrentScenario }) },
    ] },
    { label: 'Data', items: [{ id: 'export-scenario-gtfs', label: 'Export as GTFS feed…', wrapLabel: true, disabled: !records || !gtfsExportService, onSelect: () => requestRouteNavigation(() => setGtfsExportOpen(true)) }] },
    { items: [{ id: 'delete-scenario', label: 'Delete scenario…', disabled: !records, destructive: true, onSelect: () => requestRouteNavigation(deleteCurrentScenario) }] },
  ];
  const routeActions: MenuGroup[] = [
    { items: [
      { id: 'new-route', label: 'New route', icon: 'add', onSelect: () => requestRouteNavigation(() => { void addRoute(); }) },
      { id: 'add-routes-gtfs', label: 'Add routes from GTFS feed…', icon: 'add', wrapLabel: true, disabled: !records || !gtfsImportService, onSelect: () => requestRouteNavigation(() => setGtfsImportLevel('C')) },
      { id: 'rename-route', label: 'Rename route', disabled: !aggregate, onSelect: () => setNameDialog({ title: 'Rename route', label: 'Route name', initialValue: aggregate?.route.name, submitLabel: 'Rename', action: renameCurrentRoute }) },
      { id: 'duplicate-route', label: 'Duplicate route', disabled: !aggregate, onSelect: () => setNameDialog({ title: 'Duplicate route', label: 'Route name', initialValue: `${aggregate?.route.name || 'Untitled route'} Copy`, submitLabel: 'Duplicate', action: duplicateCurrentRoute }) },
    ] },
    { label: 'Data', items: [{ id: 'export-route', label: 'Export route CSV (ZIP)', disabled: !aggregate, onSelect: exportCsv }] },
    { items: [{ id: 'delete-route', label: 'Delete route…', disabled: !aggregate, destructive: true, onSelect: () => requestRouteNavigation(deleteCurrentRoute) }] },
  ];
  const usableRoute = Boolean(aggregate?.patterns.some(isUsablePattern));
  const hasTripProfiles = Boolean((records?.tripProfiles ?? []).length);
  const tabs: HeaderTab[] = [
    { id: 'route', label: 'Route' },
    { id: 'trips', label: 'Trips', disabled: !usableRoute, title: !usableRoute ? 'Add a pattern with at least two points to define runtimes.' : undefined },
    { id: 'blocking', label: 'Blocking', disabled: !aggregate || !hasTripProfiles, title: !aggregate ? 'Select a route before blocking service.' : !hasTripProfiles ? 'Create a trip profile before blocking service.' : undefined },
    { id: 'costing', label: 'Costing', disabled: !records, title: !records ? 'Select a scenario before costing service.' : undefined },
    { id: 'compare', label: 'Compare', disabled: !records || !compareService, title: !records ? 'Select a scenario before comparing service.' : undefined },
  ];
  const selectedRoute = records?.routes.find((route) => route.id === routeId);
  // Decision 0082 item 4: Routes are created, edited, and deleted only on the Route tab, so only there does the switcher hold their commands.
  const routeSelect = records && <RouteSwitcher routes={records.routes} routeId={routeId} commands={activeTab === 'route' ? routeActions : []}
    onChoose={(next) => requestRouteNavigation(() => { void reload(projectId, scenarioId, next).catch(selectionFailed); })} />;
  // Side-by-side Trips (Decision 0060): on from the stored preference, for a route with two or more directions, in a window wide enough.
  // A window that becomes too narrow shows the single table again; the stored preference stays on for the next wide window (item 12).
  const [sideBySidePreference, setSideBySidePreference] = useState(readSideBySidePreference);
  const sideBySideWide = useSideBySideWidth();
  const orderedDirections = [...(aggregate?.directions ?? [])].sort((left, right) => left.sequence - right.sequence);
  const sideBySideReason = orderedDirections.length < 2 ? 'This route has one direction.' : !sideBySideWide ? 'The window is too narrow. Side by side needs a window at least 1100 px wide.' : undefined;
  const sideBySideIds = activeTab === 'trips' && aggregate && sideBySidePreference.on && !sideBySideReason ? sideBySideDirectionIds(orderedDirections, sideBySidePreference.leftDirectionId, sideBySidePreference.rightDirectionId) : undefined;
  const updateSideBySide = (next: SideBySidePreference) => { setSideBySidePreference(next); writeSideBySidePreference(next); };
  const sideBySideControl: SideBySideControl | undefined = aggregate ? {
    ids: sideBySideIds,
    directions: orderedDirections.map((direction) => ({ id: direction.id, name: direction.name })),
    disabledReason: sideBySideReason,
    // The single table's direction goes on the left.
    onTurnOn: () => updateSideBySide({ on: true, leftDirectionId: workspaceDirectionId, rightDirectionId: sideBySidePreference.rightDirectionId === workspaceDirectionId ? undefined : sideBySidePreference.rightDirectionId }),
    // Closing shows the left pane's direction in the single table.
    onClose: () => { if (sideBySideIds) setWorkspaceDirectionId(sideBySideIds[0]); updateSideBySide({ ...sideBySidePreference, on: false, leftDirectionId: sideBySideIds?.[0] ?? sideBySidePreference.leftDirectionId }); },
    onChooseSides: (leftDirectionId, rightDirectionId) => updateSideBySide({ on: true, leftDirectionId, rightDirectionId }),
  } : undefined;
  const scopeFields = records && (activeTab === 'route' || activeTab === 'trips') ? <>
    {routeSelect}
    {activeTab === 'trips' && aggregate && <>
      <ContextField><SegmentedControl compactInScopeBar label="Day" className="segmented--days" value={workspaceServiceDayId} onChange={(next) => requestRouteNavigation(() => setWorkspaceServiceDayId(next))} options={sortServiceDays(records.serviceDays).map((day) => ({ value: day.id, text: serviceDayAbbreviation(day), title: day.name }))} /></ContextField>
      <ContextField>{(() => { const directions = [...(aggregate.directions ?? [])].sort((left, right) => left.sequence - right.sequence); return <SegmentedControl compactInScopeBar label="Direction" disabled={Boolean(sideBySideIds)} title={sideBySideIds ? 'Both directions are shown. Close side by side to choose one.' : undefined} fallback={directions.length > 2} value={workspaceDirectionId} onChange={(next) => requestRouteNavigation(() => setWorkspaceDirectionId(next))} options={directions.map((direction) => ({ value: direction.id, text: direction.name }))} />; })()}</ContextField>
    </>}
  </> : undefined;
  // Decision 0081 (D6, D7): Trip profile on Trips, Blocking, and Costing; Blocking scenario on Costing with a blocked basis (Trips and
  // Blocking draw their own Blocking scenario level, because its commands need their Blocks). A level with two or more choices has a dot.
  const tripProfileList = records?.tripProfiles ?? [];
  const selectedTripProfile = tripProfileList.find((profile) => profile.id === workspaceTripProfileId);
  const openTripProfileRename = () => setNameDialog({ title: 'Rename trip profile', label: 'Name', initialValue: selectedTripProfile?.name, submitLabel: 'Rename', action: renameTripProfile });
  const openTripProfileCopy = () => setNameDialog({ title: 'Copy trip profile', label: 'Name', initialValue: `${selectedTripProfile?.name ?? ''} Copy`, submitLabel: 'Copy', action: copyTripProfile });
  const openTripProfileNew = () => setNameDialog({ title: 'New trip profile', label: 'Name', submitLabel: 'Create', action: createTripProfile });
  const tripProfileMenu: MenuGroup[] = [
    sortByGroup(tripProfileSort, setTripProfileSort),
    { label: 'Profiles', scroll: true, items: byIdAndName(tripProfileList, tripProfileSort).map((profile) => ({ id: profile.id, label: profile.name, checked: profile.id === workspaceTripProfileId, disabled: tripProfileBusy, onSelect: () => { if (profile.id !== workspaceTripProfileId) requestRouteNavigation(() => setWorkspaceTripProfileId(profile.id)); } })) },
    { items: [
      { id: 'new', label: 'New trip profile…', icon: 'add', disabled: tripProfileBusy, onSelect: () => requestRouteNavigation(openTripProfileNew) },
      { id: 'rename', label: 'Rename profile…', disabled: !selectedTripProfile || tripProfileBusy, onSelect: openTripProfileRename },
      { id: 'copy', label: 'Copy profile…', disabled: !selectedTripProfile || tripProfileBusy, onSelect: openTripProfileCopy },
      ...(analysisLinks ? [{ id: 'open-analysis', label: 'Open in analysis tool', disabled: !selectedTripProfile || tripProfileBusy, onSelect: () => requestRouteNavigation(() => openPair({ existing: null, proposed: { scenarioId, tripProfileId: workspaceTripProfileId, blockingScenarioId: costingBlockingScenarioId || null } })) }] : []),
      { id: 'delete', label: 'Delete profile…', destructive: true, disabled: !selectedTripProfile || tripProfileBusy, onSelect: () => requestRouteNavigation(deleteTripProfile) },
    ] },
  ];
  const showContextLevels = Boolean(records) && (activeTab === 'trips' || activeTab === 'blocking' || activeTab === 'costing') && tripProfileList.length > 0;
  const selectedBlockingScenario = profileBlockingScenarios.find((item) => item.id === workspaceBlockingScenarioId);
  const costingBlockingMenu: MenuGroup[] = [sortByGroup(blockingScenarioSort, setBlockingScenarioSort), { label: 'Blocking scenarios', scroll: true, items: byIdAndName(profileBlockingScenarios, blockingScenarioSort).map((item) => ({ id: item.id, label: item.name, checked: item.id === workspaceBlockingScenarioId, onSelect: () => requestRouteNavigation(() => {
    // Decision 0093 item 1.4: while the basis is Blocked, the new Blocking scenario is stored as the explicit Blocked choice.
    if (costBasisKind === 'blocked' && scenarioId) rememberCostBasis(scenarioId, { kind: 'blocked', blockingScenarioId: item.id });
    setWorkspaceBlockingScenarioId(item.id);
  }) })) }];
  const contextCrumbs = showContextLevels ? <>
    <ContextCrumb><Switcher kind="Trip profile" name={selectedTripProfile?.name ?? ''} groups={tripProfileMenu} identity={tripProfileList.length > 1} disabled={tripProfileBusy} /></ContextCrumb>
    {/* The level stays in place on Estimated, disabled, so the header does not shift when the basis changes. */}
    {activeTab === 'costing' && <ContextCrumb><Switcher kind="Blocking scenario" name={selectedBlockingScenario?.name ?? ''} emptyName="No blocking scenario" groups={costingBlockingMenu} identity={profileBlockingScenarios.length > 1} disabled={costBasisKind === 'estimated' || !selectedBlockingScenario} /></ContextCrumb>}
  </> : undefined;
  return <main className={sideBySideIds ? 'app-shell app-shell--full-width' : 'app-shell'}>
    <AppHeader tabs={tabs} activeTab={activeTab} onTab={(id) => requestRouteNavigation(() => setActiveTab(id as ActiveTab))} status={headerStatus({ readOnly: sessionStatus.mode === 'readOnly', saveState: saveStatus.state, lastBackupExportedAt: protection.lastBackupExportedAt, now: Date.now() })} scopeFields={scopeFields} scopeSlotRef={setScopeSlot} contextCrumbs={contextCrumbs} crumbSlotRef={setCrumbSlot}
      projectSwitcher={<Switcher kind="Project" name={selectedProject?.name ?? ''} groups={projectActions} />}
      linkFlag={linkedPairs.length > 0 && <button type="button" className={`icon-button link-flag${changesWait ? ' link-flag--waits' : ''}`} aria-label={changesWait ? 'Analysis link, changes waiting' : 'Analysis link'} title="Analysis link" aria-expanded={linkDrawerOpen} onClick={() => setLinkDrawerOpen(!linkDrawerOpen)}><LinkIcon /></button>}
      // The Compare tab picks its own sides (Decision 0091 item 1), so the header's Scenario level is left out there.
      scenarioSwitcher={activeTab === 'compare' ? undefined : <Switcher kind="Scenario" name={records?.scenario.name ?? ''} groups={scenarioActions} disabled={!projectId} identity={scenarios.length > 1} />} />
    <input ref={importRef} className="visually-hidden" tabIndex={-1} type="file" accept="application/json,.json" aria-label="Restore project JSON file" onChange={importJson} />
    {sessionStatus.mode === 'readOnly' && <div className="notice info" role="status">{sessionStatus.reason === 'databaseUpgraded' ? 'The saved data was upgraded in another tab. This tab is read-only. Reload this page to edit.' : 'This project is open in another tab. This tab is read-only.'}</div>}
    {notice && <div className={`notice ${notice.kind}`} role="status"><span className="notice__text">{notice.text}{notice.detail && <span className="notice__detail">{notice.detail}</span>}</span>{notice.undoId && <button type="button" className="notice__action" onClick={() => requestUndo(notice.undoId!)}>Undo</button>}{notice.action && <button type="button" className="notice__action" onClick={notice.action.onSelect}>{notice.action.label}</button>}<button onClick={() => setNotice(undefined)} aria-label="Dismiss message">×</button></div>}
    {undoHistoryOpen && restorePoints && <UndoHistoryDialog projectId={projectId} list={listRestorePoints} onRestore={async (point) => requestUndo(point.id)} onClose={() => setUndoHistoryOpen(false)} />}
    {!records ? loadFailed ? null : <section className="empty-state empty-project"><h1>No project</h1><p>Data is stored in this browser. A new project includes one scenario and four service days.</p><div className="empty-state__actions"><button type="button" className="primary" onClick={() => setNameDialog({ title: 'New project', submitLabel: 'New project', action: createNewProject })}>New project…</button><button type="button" onClick={() => importRef.current?.click()}>Restore from backup…</button>{deletedProjectRestorable && <button type="button" onClick={() => setUndoHistoryOpen(true)}>Restore deleted project…</button>}</div></section> : <WorkspaceErrorBoundary resetKey={`${activeTab}:${scenarioId}:${routeId}`} screen={activeTab === 'route' ? 'Route' : activeTab === 'trips' ? 'Trips' : activeTab === 'blocking' ? 'Blocking' : activeTab === 'compare' ? 'Compare' : 'Costing'}>
      {activeTab === 'compare' && compareService ? <CompareWorkspace key={`compare-${projectId}-${restoreVersion}`} compareService={compareService} projectId={projectId} appScenarioId={scenarioId} appTripProfileId={workspaceTripProfileId} {...(analysisLinks ? { onOpenAnalysis: openPair } : {})} onError={(error, fallback) => showError(error, fallback ?? 'Unable to compare scenarios.')} /> : activeTab === 'costing' && records ? (costBasisKind ? <CostingWorkspace key={`costing-${restoreVersion}`} tripProfileId={workspaceTripProfileId} blockingScenarioId={workspaceBlockingScenarioId} basisKind={costBasisKind} onBasisKindChange={chooseCostBasisKind} scopeSlot={scopeSlot} costingService={costingService} scenario={records.scenario} projectName={selectedProject?.name ?? ''} serviceDays={records.serviceDays} tripProfiles={records.tripProfiles ?? []} routes={records.routes} onRegisterNavigationGuard={(guard) => { costingNavigationGuard.current = guard; }} onError={(error, fallback) => showError(error, fallback ?? 'Unable to update Costing.')} /> : null) : aggregate ? <><div hidden={activeTab !== 'route'}><RouteWorkspace key={aggregate.route.id} service={service} aggregate={aggregate} findings={findings} selectedPatternId={selectedPatternId} segmentMiles={(pattern, index) => service.getSegmentMiles(pattern, index)} onRoute={saveRouteField} onRenameDirection={renameDirection} onServiceDay={updateServiceDay} serviceDays={records.serviceDays} onCommitted={acceptRouteEdit} onDeletePattern={deleteSelectedPattern} onSelectPattern={setSelectedPatternId} onRegisterNavigationGuard={(guard) => { routeNavigationGuard.current = guard; }} onError={(error) => showError(error, 'Unable to save route changes.')} plannedFrequencyService={plannedFrequencyService} tripProfileId={workspaceTripProfileId} active={activeTab === 'route'} /></div>{activeTab === 'trips' && <TripsOrSideBySide sideBySide={sideBySideControl} tripChangeUndo={tripChangeUndo} tripPatternSelections={tripPatternSelections} onTripPatternChange={(key, id) => setTripPatternSelections((current) => ({ ...current, [key]: id }))} service={service} tripService={tripService} plannedFrequencyService={plannedFrequencyService} blockingService={blockingService} aggregate={aggregate} records={records} serviceDayId={workspaceServiceDayId} directionId={workspaceDirectionId} tripProfileId={workspaceTripProfileId} tripProfileBusy={tripProfileBusy} onTripProfileChange={setWorkspaceTripProfileId} crumbSlot={crumbSlot} blockingScenarioId={workspaceBlockingScenarioId} onBlockingScenarioChange={setWorkspaceBlockingScenarioId} blockingScenarioListVersion={blockingScenarioListVersion} onBlockingScenarioListChanged={blockingScenariosChanged} onTripProfileRename={() => setNameDialog({ title: 'Rename trip profile', label: 'Name', initialValue: records.tripProfiles?.find((profile) => profile.id === workspaceTripProfileId)?.name, submitLabel: 'Rename', action: renameTripProfile })} onTripProfileCopy={() => setNameDialog({ title: 'Copy trip profile', label: 'Name', initialValue: `${records.tripProfiles?.find((profile) => profile.id === workspaceTripProfileId)?.name ?? ''} Copy`, submitLabel: 'Copy', action: copyTripProfile })} onTripProfileCreate={openTripProfileNew} onTripProfileDelete={deleteTripProfile} onRegisterNavigationGuard={(guard) => { tripNavigationGuard.current = guard; }} runtimeVersion={runtimeVersion} onRuntimeChanged={() => setRuntimeVersion((current) => current + 1)} onError={(error, fallback) => showError(error, fallback ?? 'Unable to update trips.')} />}{activeTab === 'blocking' && <BlockingWorkspace dataVersion={runtimeVersion} crumbSlot={crumbSlot} tripProfileId={workspaceTripProfileId} blockingScenarioId={workspaceBlockingScenarioId} onBlockingScenarioChange={setWorkspaceBlockingScenarioId} onBlockingScenariosChanged={blockingScenariosChanged} scopeSlot={scopeSlot} blockingService={blockingService} tripService={tripService} aggregate={aggregate} records={records} routes={records.routes} routeId={routeId} onRouteChange={(nextRouteId) => requestRouteNavigation(() => { void reload(projectId, scenarioId, nextRouteId).catch(selectionFailed); })} onReload={() => reload(projectId, scenarioId, routeId)} onError={(error, fallback) => showError(error, fallback ?? 'Unable to update Blocking.')} />}</> : records.routes.length ? <section className="empty-state"><h2>No route selected</h2><p>Select a route in the Route field, or add one.</p><div className="empty-state__actions"><button type="button" onClick={() => requestRouteNavigation(() => { void addRoute(); })}>New route</button></div></section> : <section className="empty-state"><h2>No routes</h2><p>Scenario “{records.scenario.name}” has no routes.</p><div className="empty-state__actions"><button type="button" className="primary" onClick={() => requestRouteNavigation(() => { void addRoute(); })}>New route</button></div></section>}
    </WorkspaceErrorBoundary>}
    {nameDialog && <NameDialogForm dialog={nameDialog} onClose={() => setNameDialog(undefined)} />}
    {importLevel && gtfsImportService && <GtfsImportDialog
      // A handoff that arrives while the dialog is open gets a dialog of its own.
      key={analysisHandoff?.id ?? 'feed'}
      level={importLevel}
      service={gtfsImportService}
      {...(analysisHandoff ? { handoff: analysisHandoff } : {})}
      onClose={closeGtfsImport}
      onImported={(outcome) => { void finishGtfsImport(outcome); }}
      {...(importLevel === 'B' ? { projectId, projectName: selectedProject?.name ?? '' } : {})}
      {...(importLevel === 'C' && records ? {
        scenarioId,
        scenarioName: records.scenario.name,
        existingRouteNames: records.routes.map((route) => route.name),
        scenarioServiceDays: records.serviceDays,
        tripProfiles: records.tripProfiles ?? [],
        workingTripProfileId: workspaceTripProfileId,
        blockingScenarios: blockingScenarioList,
      } : {})} />}
    {gtfsExportOpen && gtfsExportService && records && <GtfsExportDialog
      scenarioId={scenarioId}
      service={gtfsExportService}
      workingTripProfileId={workspaceTripProfileId}
      workingBlockingScenarioId={workspaceBlockingScenarioId}
      {...(gtfsExportDraft.current?.scenarioId === scenarioId ? { draft: gtfsExportDraft.current.draft } : {})}
      onClose={() => setGtfsExportOpen(false)}
      onExported={finishGtfsExport}
      onOpenRoute={openRouteFromExport} />}
    {linkDrawerOpen && linkedPairs.length > 0 && <LinkDrawer pairs={linkedPairs} pairId={linkedPairId} onPair={setLinkedPairId} onPlace={openPlace} onClose={() => setLinkDrawerOpen(false)}
      onUpdate={analysisChanges && sessionStatus.mode === 'active' ? (pair) => { void analysisReview.open(pair.id); } : undefined}
      onOpen={(pair) => requestRouteNavigation(() => openAnalysis(async (links) => { await links.refresh(scenarioId); return pair.id; }))} />}
    {analysisReview.review && <AnalysisChangesDialog key={`${analysisReview.review.changesId}:${analysisReview.review.scenario.id}`} review={analysisReview.review} onClose={analysisReview.close}
      onApply={(chosen) => analysisReview.apply(chosen).then(() => undefined, (error: unknown) => userFacingError(error, 'Unable to save the changes. Your data was not changed.'))} />}
    {confirm && <ConfirmDialog dialog={confirm} onClose={() => setConfirm(undefined)} />}
  </main>;
}

/**
 * Shows a recoverable message when drawing a screen throws, instead of an empty page (review package U07, finding 5-011). The header and
 * the tabs stay outside it, so the planner can open another screen; the boundary resets when the screen, Scenario, or Route changes, or
 * when the planner chooses Try again.
 */
export class WorkspaceErrorBoundary extends Component<{ resetKey: string; screen: string; children: ReactNode }, { error?: Error; resetKey: string }> {
  state: { error?: Error; resetKey: string } = { resetKey: this.props.resetKey };
  static getDerivedStateFromError(error: Error) { return { error }; }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { resetKey: string }) { return props.resetKey === state.resetKey ? null : { error: undefined, resetKey: props.resetKey }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('A screen could not be drawn.', error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return <section className="empty-state workspace-error" role="alert"><h1>This screen could not be shown</h1><p>Something unexpected went wrong while drawing {this.props.screen}. Your saved data is still in this browser; edits you had not saved on this screen are lost. Choose another tab, or try again. If it happens again, export a backup from the Project menu and reload the page.</p><div className="dialog-actions"><button type="button" onClick={() => this.setState({ error: undefined })}>Try again</button><button type="button" onClick={() => window.location.reload()}>Reload page</button></div></section>;
  }
}
