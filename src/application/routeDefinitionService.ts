import { MAX_ANNUAL_SERVICE_DAYS } from '../domain/costing';
import { metadata, newId, withUpdatedAt } from '../domain/ids';
import { createProject, createScenarioRecords, duplicateRouteRecords, duplicateScenario, projectLastChangedAt, renameProject as renameProjectRecord, type ScenarioRecords } from '../domain/project';
import { duplicatePattern, getSegmentMiles, normalizePattern, reversePattern, setSegmentMiles, validatePattern } from '../domain/patterns';
import { applySegmentDistancePlan, copyCandidatePatternIds, planDistanceCopy, planDistanceFill, type SegmentDistancePlan } from '../domain/segmentDistanceMatching';
import { createManagedDirections, directionDisplayName, directionNameProblem, ensureManagedDirections, oppositeDirectionGroup, orderDirections, type DirectionGroup } from '../domain/directions';
import { applyRouteStopEdits, deleteRouteStops as deleteStopsFromSet, mergeRouteStops as mergeStopsInSet, RouteStopCommandError, splitRouteStop as splitStopInSet, splitSharedRouteStops as splitSharedStopsInSet, type RouteStopCommandErrorCode, type RouteStopFields } from '../domain/routeStopManagement';
import { classifyPatternEdit, describePatternPointChange, getPatternServiceImpact, rebalanceRuntimeProfile, rebalanceTripForPattern, reconcileRouteTimetables, resetPatternService, type DirectionOrderConflict, type PatternServiceImpact, type RouteEditClassification, type RouteEditMode } from '../domain/safeRouteEditing';
import { normalizeServiceDayAbbreviation, sortServiceDays, validateServiceDayAbbreviations } from '../domain/serviceDays';
import { applySegmentRuntimePlan, defaultBandPairs, planCopyToOthers, planFillFromOthers, planValueCopy, qualifyingProfiles, type BandPairs, type ValueCopyRequest, type SegmentRuntimePlan } from '../domain/segmentRuntimeMatching';
import { formatServiceTime } from '../domain/time';
import { copyRuntimeProfile, normalizeRuntimeProfile, reverseCopyRuntimeProfile, routeRuntimeCalculationMethod, unifyRouteRuntimeCalculationMethods, validateRuntimeProfile, withRuntimeCalculationRevision, RuntimeProfileDeletionError, type RuntimeCalculationMethod } from '../domain/runtime';
import type { Block, BlockActivity, Node, PatternStopPlacement, Project, ProjectSnapshot, Route, RouteDefinitionAggregate, RouteDirection, RouteOwnAnnualServiceDays, RoutePattern, RouteStop, RouteStopSet, RuntimeAssignment, RuntimeProfile, Scenario, ServiceDayDefinition, StopInterpolation, StopTimeRoundingSeconds, TimepointLocations, TimepointStopCodes, TimepointStopNames, ValidationFinding } from '../domain/types';
import { validateNodeDeletion, validateRouteDefinition } from '../domain/validation';
import { adjustBlockReferences } from '../domain/trips';
import { applyStopScenarioCopy, isEmptyStopCopy, planStopScenarioCopy, type StopCopySide, type StopScenarioCopyPlan } from '../domain/stopScenarioCopy';
import { reconcilePatternLine } from '../domain/patternLines';
import { DEFAULT_STOP_ROUNDING_SECONDS, normalizePlacements, normalizeStopLocation, normalizeTimepointLocations, normalizeTimepointStopCodes, normalizeTimepointStopNames, pruneRouteStopSets, reconcilePlacements, reconcileTimepointLocations, reconcileTimepointStopCodes, reconcileTimepointStopNames, validateRouteStopSet } from '../domain/stops';
import { applyStopPlacementPlan, applyTimepointCodePlan, applyTimepointLocationPlan, applyTimepointNamePlan, planStopCopy, planStopFill, stopCopyCandidatePatternIds, type StopPlacementPlan } from '../domain/stopPlacementMatching';
import { authoritativeTripsCsv, blockActivitiesCsv, blocksCsv, directionColumnsCsv, directionsCsv, generationSetsCsv, nodesCsv, patternPointsCsv, patternsCsv, routeCsv, runtimeBandsCsv, scheduledPointsCsv, tripsCsv } from '../persistence/csv';
import type { BackupPort, LocalDataProtection, ProjectImportOptions, RouteDefinitionRepository, SaveStatus } from './ports';
import { assertReviewCurrent, fingerprint } from './reviewToken';
import { SaveStatusPublisher, type LocalDataProtectionService } from './saveStatus';

export interface RouteWorkspaceSelection {
  projects: Project[];
  project?: Project;
  scenarios: Scenario[];
  records?: ScenarioRecords;
  aggregate?: RouteDefinitionAggregate;
}

export interface CsvFile {
  suffix: 'routes' | 'nodes' | 'directions' | 'direction-columns' | 'patterns' | 'pattern-points' | 'runtime-bands' | 'generation-sets' | 'trips' | 'scheduled-points' | 'blocks' | 'block-activities';
  contents: string;
}

export interface PatternDeletionImpact {
  patternId: string;
  runtimeProfileCount: number;
  runtimeAssignmentCount: number;
  tripCount: number;
  affectedBlockCount: number;
  /** Stop placements removed with the pattern (Decision 0079). */
  stopPlacementCount: number;
  /** Fingerprint of the records this review covers; `deletePattern` requires it. */
  reviewToken: string;
}

export interface DirectionDeletionImpact {
  directionId: string;
  patternIds: string[];
}

export interface RuntimeProfileDeletionImpact {
  profileId: string;
  assignmentCount: number;
  tripCount: number;
  /** Fingerprint of the records this review covers; `deleteRuntimeProfile` requires it. */
  reviewToken: string;
}

/** Records removed with one Route and the block activities that must be detached. */
export interface RouteDeletionImpact {
  routeId: string;
  /** Fingerprint of the records this review covers; `deleteRoute` requires it. */
  reviewToken: string;
  nodeCount: number;
  directionCount: number;
  patternCount: number;
  runtimeProfileCount: number;
  runtimeAssignmentCount: number;
  generationSetCount: number;
  tripCount: number;
  affectedBlockCount: number;
  removedBlockActivityCount: number;
  removedNonRevenueActivityCount: number;
  /** Planned frequency records (one per Service day) deleted with the Route (Decision 0058 item 10). */
  plannedFrequencyCount: number;
  /** Stops of the Route's stop set deleted with the Route (Decision 0079). */
  routeStopCount: number;
  /** Decision 0081 (inventory gap G7): Route estimate factor entries deleted with the Route (Decision 0077). */
  routeEstimateFactorCount: number;
}

export interface NodeDeletionImpact {
  nodeId: string;
  patternCount: number;
  affectedBlockCount: number;
  removedNonRevenueActivityCount: number;
}

/** A Scenario owns all listed records; blocks themselves are deleted with it. */
export interface ScenarioDeletionImpact {
  scenarioId: string;
  /** Fingerprint of the records this review covers; `deleteScenario` requires it. */
  reviewToken: string;
  remainingScenarioCount: number;
  routeCount: number;
  nodeCount: number;
  directionCount: number;
  patternCount: number;
  runtimeProfileCount: number;
  runtimeAssignmentCount: number;
  tripProfileCount: number;
  generationSetCount: number;
  tripCount: number;
  blockCount: number;
}

export interface ProjectDeletionImpact {
  projectId: string;
  /** Fingerprint of the records this review covers; `deleteProject` requires it. */
  reviewToken: string;
  scenarioCount: number;
  routeCount: number;
  patternCount: number;
  tripCount: number;
  blockCount: number;
  /** Latest change to the project's records (Decision 0064). */
  lastChangedAt: string;
  /** True when this browser exported a backup of the project at or after `lastChangedAt`. */
  backedUpSinceLastChange: boolean;
}

function nonRevenueActivityReferencesAnyNode(activity: BlockActivity, nodeIds: Set<string>): boolean {
  return activity.type !== 'revenueTrip' && ((activity.fromNodeId !== undefined && nodeIds.has(activity.fromNodeId)) || (activity.toNodeId !== undefined && nodeIds.has(activity.toNodeId)));
}

function removeNonRevenueActivitiesForNodes(blocks: Block[], nodeIds: Set<string>): { blocks: Block[]; affectedBlockIds: string[]; affectedBlockCount: number; removedActivityCount: number } {
  const affectedBlockIds: string[] = [];
  let removedActivityCount = 0;
  const updated = blocks.map((block) => {
    const activities = block.activities.filter((activity) => !nonRevenueActivityReferencesAnyNode(activity, nodeIds));
    const removed = block.activities.length - activities.length;
    if (!removed) return block;
    affectedBlockIds.push(block.id);
    removedActivityCount += removed;
    return { ...block, activities: activities.map((activity, sequence) => ({ ...activity, sequence })) };
  });
  return { blocks: updated, affectedBlockIds, affectedBlockCount: affectedBlockIds.length, removedActivityCount };
}

/** A copy of the service day with the stored abbreviation set, or removed when `abbreviation` is undefined. */
function withAbbreviation(day: ServiceDayDefinition, abbreviation: string | undefined): ServiceDayDefinition {
  const { abbreviation: _previous, ...rest } = day;
  return abbreviation === undefined ? rest : { ...rest, abbreviation };
}

const SERVICE_DAY_MESSAGES: Record<string, (finding: ValidationFinding) => string> = {
  'serviceDay.nameRequired': () => 'Enter a service day name.',
  'serviceDay.abbreviationInvalid': () => 'An abbreviation must be 1 to 3 letters or digits.',
  'serviceDay.abbreviationDuplicate': (finding) => `Another service day already uses the abbreviation ${finding.parameters?.abbreviation ?? ''}. Enter a different abbreviation.`,
  'serviceDay.annualServiceDaysInvalid': () => 'Annual service days must be a whole number of 0 or more.',
  'serviceDay.annualServiceDaysExceed365': (finding) => `Annual service days cannot total more than ${finding.parameters?.maximum ?? MAX_ANNUAL_SERVICE_DAYS}. This change would make the total ${finding.parameters?.total}.`,
  'serviceDay.ownCountInvalid': () => 'A route\'s own count must be a whole number of 0 or more.',
  'serviceDay.ownCountsExceed365': (finding) => `A route's annual service days cannot total more than ${finding.parameters?.maximum ?? MAX_ANNUAL_SERVICE_DAYS}. This change would make the total ${finding.parameters?.total}, counting the scenario's days for any blank cell.`,
};

/** The plain-language text for one Service day finding, so a screen can show it beside the field the finding names. */
export function serviceDayFindingMessage(finding: ValidationFinding): string {
  return SERVICE_DAY_MESSAGES[finding.messageKey]?.(finding) ?? 'Review this service day.';
}

/** A Service day edit was refused. `findings` name the Service day and the field, so a screen can show each message beside its field. */
export class ServiceDayValidationError extends Error {
  constructor(readonly findings: ValidationFinding[]) {
    super(findings.map(serviceDayFindingMessage).join(' '));
    this.name = 'ServiceDayValidationError';
  }
}

/**
 * Findings for one Service day edit against the Service days of its Scenario. A name must not be blank. A count must be a whole number
 * of 0 or more, and the counts of all Service days must not total more than 365 (Phase 5 plan, PL05-07). A total that is already
 * above 365 (saved before this check) may be reduced in steps but not raised, so a planner can always correct it.
 */
type ServiceDayEdit = Partial<Pick<ServiceDayDefinition, 'name' | 'annualServiceDays'>> & {
  /** An entered abbreviation. A blank value clears the stored abbreviation, so the derived default applies (Decision 0059). */
  abbreviation?: string;
};

function serviceDayFindings(days: ServiceDayDefinition[], id: string, patch: ServiceDayEdit): ValidationFinding[] {
  const finding = (messageKey: string, field: string, parameters?: Record<string, string | number>): ValidationFinding => ({ ruleId: messageKey, severity: 'error', entityType: 'serviceDay', entityId: id, field, messageKey, ...(parameters ? { parameters } : {}) });
  const findings: ValidationFinding[] = [];
  if (patch.name !== undefined && !patch.name.trim()) findings.push(finding('serviceDay.nameRequired', 'name'));
  if (patch.abbreviation !== undefined || patch.name !== undefined) {
    // Only findings about the edited day are raised, so a clash already saved between other days never blocks an unrelated edit.
    const entered = patch.abbreviation === undefined ? undefined : normalizeServiceDayAbbreviation(patch.abbreviation);
    const next = days.map((day) => day.id !== id ? day : withAbbreviation({ ...day, ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}) }, patch.abbreviation === undefined ? day.abbreviation : entered));
    const own = validateServiceDayAbbreviations(next).filter((item) => item.entityId === id);
    for (const item of own) findings.push({ ...item, field: patch.abbreviation !== undefined ? 'abbreviation' : 'name' });
  }
  if (patch.annualServiceDays !== undefined) {
    const count = patch.annualServiceDays;
    if (!Number.isInteger(count) || count < 0) findings.push(finding('serviceDay.annualServiceDaysInvalid', 'annualServiceDays'));
    else {
      const stored = days.reduce((sum, day) => sum + day.annualServiceDays, 0);
      const total = days.reduce((sum, day) => sum + (day.id === id ? count : day.annualServiceDays), 0);
      if (total > MAX_ANNUAL_SERVICE_DAYS && total > stored) findings.push(finding('serviceDay.annualServiceDaysExceed365', 'annualServiceDays', { total, maximum: MAX_ANNUAL_SERVICE_DAYS }));
    }
  }
  return findings;
}

/** Everything a Scenario deletion removes, as one fingerprint. */
function scenarioDeletionToken(records: ScenarioRecords): string {
  return fingerprint({
    scenario: records.scenario, serviceDays: records.serviceDays, routes: records.routes, nodes: records.nodes, directions: records.directions,
    patterns: records.patterns, runtimeProfiles: records.runtimeProfiles, runtimeAssignments: records.runtimeAssignments, tripProfiles: records.tripProfiles,
    blockingScenarios: records.blockingScenarios, costingAssumptions: records.costingAssumptions ? [records.costingAssumptions] : [],
    generationSets: records.generationSets, trips: records.trips, blocks: records.blocks, plannedFrequencies: records.plannedFrequencies ?? [],
    routeStopSets: records.routeStopSets ?? [],
  });
}

/** Everything a Project deletion removes, as one fingerprint. */
function projectDeletionToken(snapshot: ProjectSnapshot): string {
  return fingerprint({
    project: snapshot.project, scenarios: snapshot.scenarios, serviceDays: snapshot.serviceDays, routes: snapshot.routes, nodes: snapshot.nodes, directions: snapshot.directions,
    patterns: snapshot.patterns, runtimeProfiles: snapshot.runtimeProfiles, runtimeAssignments: snapshot.runtimeAssignments, tripProfiles: snapshot.tripProfiles,
    blockingScenarios: snapshot.blockingScenarios, costingAssumptions: snapshot.costingAssumptions, generationSets: snapshot.generationSets, trips: snapshot.trips, blocks: snapshot.blocks,
  });
}

export interface RouteEditCommitResult {
  aggregate: RouteDefinitionAggregate;
  records: ScenarioRecords;
}

export interface PatternChangePreview {
  kind: 'pattern';
  previewToken: string;
  classification: RouteEditClassification;
  proposedPattern: RoutePattern;
  addedPointIds: string[];
  removedPointIds: string[];
  nodeChangedPointIds: string[];
  affectedColumns: number;
  impact: PatternServiceImpact;
  requiresReset: boolean;
  /** Stops that move to another point of the pattern when this edit is saved (Decision 0079 item 10). */
  stopsMovedCount: number;
  /** Stops removed with their point or segment when this edit is saved (Decision 0079 item 10). */
  stopsRemovedCount: number;
  conflict?: DirectionOrderConflict;
  findings: ValidationFinding[];
}

export interface NodeChangePreview {
  kind: 'nodes';
  previewToken: string;
  classification: RouteEditClassification;
  addedNodeIds: string[];
  deletedNodeIds: string[];
  affectedPatternIds: string[];
  patternsBelowMinimum: string[];
  impact: PatternServiceImpact;
  /** Pull-out, pull-in, and deadhead activities that name a deleted Node. Committing the edit removes them; the Blocks stay. */
  nonRevenueImpact: { blockIds: string[]; removedActivityCount: number };
  requiresReset: boolean;
  /** Stops that move to another point of an affected pattern when this edit is saved (Decision 0079 item 10). */
  stopsMovedCount: number;
  /** Stops removed with their point or segment when this edit is saved (Decision 0079 item 10). */
  stopsRemovedCount: number;
  conflict?: DirectionOrderConflict;
  findings: ValidationFinding[];
}

type StoredRouteEditPreview = {
  sourceSignature: string;
  routeId: string;
  scenarioId: string;
  kind: 'pattern' | 'nodes';
  proposedPattern?: RoutePattern;
  savedPatternId?: string;
  proposedNodes?: Node[];
};

/** What the segment copy and fill dialogs show (Decision 0049): the domain plan plus the names, band ranges, and Trip counts to display it. */
export interface SegmentRuntimePreview extends SegmentRuntimePlan {
  scenarioId: string;
  routeId: string;
  /** Profiles left out of a copy (always empty for a fill). */
  excludedProfileIds: string[];
  /** Every profile a copy could write to, with whether it is included. Empty for a fill. */
  copyCandidates: { profileId: string; patternId: string; included: boolean }[];
  patternNames: Record<string, string>;
  profileNames: Record<string, string>;
  /** Band id to its time range, for example `6:00–10:00`. */
  bandRanges: Record<string, string>;
  /** Profile id to the segment labels of its Pattern, such as `FRCC → 112AVE`, by segment index. */
  segmentLabels: Record<string, string[]>;
  /** Trips that record the profile as their runtime source and would be reported as having changed runtimes. */
  staleTripCountByProfileId: Record<string, number>;
  /** Decision 0074 item 3: the band pairs the plan used (given, or the default pairing). */
  bandPairs: BandPairs;
  /** R9: each band of the Route's profiles, ordered by start within its profile, for the band map. */
  bandsByProfileId: Record<string, { id: string; label: string; startTime: number; endTime: number }[]>;
  /** R9: the Pattern of each of the Route's profiles. */
  patternIdByProfileId: Record<string, string>;
  /** Decision 0075: the request of a "Use this value for…" preview. */
  valueCopy?: ValueCopyRequest;
}

export const SEGMENT_RUNTIME_UNDO_REFUSED = "These runtimes were changed after the copy, so it can't be undone.";
const SEGMENT_RUNTIME_PREVIEW_STALE = 'Runtimes changed after the preview. Review the changes again.';

interface SegmentRuntimeUndo { routeId: string; scenarioId: string; before: RuntimeProfile[]; writtenRevisions: Map<string, number> }

/** What the distance Fill and Copy dialogs show (Decision 0065). */
export interface SegmentDistancePreview extends SegmentDistancePlan {
  scenarioId: string; routeId: string;
  excludedPatternIds: string[];                          // empty for Fill
  copyCandidates: { patternId: string; included: boolean }[]; // Copy: every other pattern sharing at least one non-ambiguous key; empty for Fill
  patternNames: Record<string, string>;
  /** Pattern id to its segment labels by segment index, such as `WSTMNST → CCR`, built exactly like `segmentLabels` in describeSegmentRuntimePlan. */
  segmentLabels: Record<string, string[]>;
}
export const SEGMENT_DISTANCE_UNDO_REFUSED = "These distances were changed after the copy, so it can't be undone.";
const SEGMENT_DISTANCE_PREVIEW_STALE = 'Distances changed after the preview. Review the changes again.';
interface SegmentDistanceUndo { routeId: string; scenarioId: string; before: RoutePattern[]; writtenUpdatedAt: Map<string, string> }

/** Decision 0079. The stop-list editor's save: the Route's whole stop list and the open pattern's placements. */
export interface RouteStopsEdit {
  routeId: string; patternId: string;
  /** The Route's whole stop list as the editor holds it. Stops no placement uses are pruned on save. */
  stops: RouteStop[];
  /** The open pattern's whole placement list. */
  placements: PatternStopPlacement[];
  /** Decision 0080. The open pattern's timepoint stop IDs by point ID; blank values are removed. */
  timepointStopCodes: TimepointStopCodes;
  roundingSeconds: StopTimeRoundingSeconds;
  /** Decision 0085. The open pattern's timepoint locations by point ID. Absent keeps the stored ones, so an older caller cannot erase them. */
  timepointLocations?: TimepointLocations;
  /** Decision 0092. The open pattern's timepoint stop names by point ID. Absent keeps the stored ones, so a caller that does not edit names cannot erase them. */
  timepointStopNames?: TimepointStopNames;
  /** Decision 0086. Absent keeps the stored spacing; stored only when 'distance'. */
  interpolation?: StopInterpolation;
  /** `updatedAt` of the stop set the editor loaded; undefined when the Route had none. */
  baseUpdatedAt?: string;
}
/** Decision 0080. The Stops drawer's draft of one pattern, as Fill reads and returns it. */
/** Decision 0085: `timepointLocations` is optional so that a caller without locations plans as having none. */
/** Decision 0092: `timepointStopNames` is optional so that a caller without names plans as having none. */
export interface StopDraft { placements: PatternStopPlacement[]; timepointStopCodes: TimepointStopCodes; timepointLocations?: TimepointLocations; timepointStopNames?: TimepointStopNames }
export class RouteStopValidationError extends Error {
  constructor(readonly findings: ValidationFinding[]) { super('Resolve the highlighted stop problems before saving.'); this.name = 'RouteStopValidationError'; }
}
/** Decision 0079. What "Fill stops from other patterns" and "Copy stops to other patterns" would write, with the names to display them. */
export interface StopPlacementPreview extends StopPlacementPlan {
  scenarioId: string; routeId: string;
  excludedPatternIds: string[];
  copyCandidates: { patternId: string; included: boolean }[];
  patternNames: Record<string, string>;
  segmentLabels: Record<string, string[]>;
  /** Stop ID → name, for every stop a change or skip names. */
  stopNames: Record<string, string>;
  /** Node ID → name, for every timepoint a stop ID, location or stop name change or skip names (Decisions 0080, 0085, 0092). */
  nodeNames: Record<string, string>;
}
/** Decision 0099. What one other Scenario of the Project would fill in on a Route, with the names the review shows. */
export interface StopScenarioCopyPreview {
  scenarioId: string; routeId: string;
  sourceScenarioId: string; sourceScenarioName: string;
  plan: StopScenarioCopyPlan;
  /** The Route's patterns that would change or that have a segment without a match, by name. */
  patterns: { patternId: string; name: string; stopCount: number; locationCount: number; unmatched: string[] }[];
}
export const STOPS_CHANGED_ELSEWHERE ='Stops changed after this editor opened. Close it and open it again.';
export const STOP_COPY_UNDO_REFUSED = "These stops were changed after the copy, so it can't be undone.";
/** Decision 0087. Messages for the route stop command errors. They live here, not in src/ui, because the application layer must not import UI code. */
const ROUTE_STOP_COMMAND_MESSAGES: Record<RouteStopCommandErrorCode, string> = {
  stopMissing: 'A selected stop is no longer on this route.',
  nothingToSplit: 'Only one direction uses this stop, so there is nothing to split.',
  mergeNeedsTwo: 'Choose at least two stops to merge.',
};
export function routeStopCommandMessage(code: RouteStopCommandErrorCode): string {
  return ROUTE_STOP_COMMAND_MESSAGES[code];
}
/** The commands that cannot remove the set (each keeps at least one stop and placement) return a written set; this guards the type. */
function requireRouteStops(set: RouteStopSet | undefined): RouteStopSet {
  if (!set) throw new Error('The stops of this route were removed by this change.');
  return set;
}
const stopCopySide = (records: ScenarioRecords): StopCopySide => ({ patterns: records.patterns, nodes: records.nodes, directions: records.directions ?? [], stopSets: records.routeStopSets ?? [] });
const stopScenarioCopyPlan = (target: ScenarioRecords, routeId: string, source: ScenarioRecords) => planStopScenarioCopy({ target: { ...stopCopySide(target), routeId }, source: stopCopySide(source) });
function describeStopScenarioCopy(target: ScenarioRecords, routeId: string, source: ScenarioRecords, plan: StopScenarioCopyPlan): StopScenarioCopyPreview {
  const nodeName = new Map(target.nodes.map((node) => [node.id, node.shortName || node.name] as const));
  const patterns = target.patterns.filter((pattern) => pattern.routeId === routeId).map((pattern) => {
    const points = [...pattern.points].sort((left, right) => left.sequence - right.sequence);
    return {
      patternId: pattern.id,
      name: pattern.name || 'Untitled pattern',
      stopCount: plan.segments.filter((segment) => segment.patternId === pattern.id).reduce((sum, { entries }) => sum + entries.length, 0),
      locationCount: plan.points.filter((point) => point.patternId === pattern.id && point.location).length,
      unmatched: plan.unmatchedSegments.filter((segment) => segment.patternId === pattern.id)
        .map(({ segmentIndex }) => `${nodeName.get(points[segmentIndex].nodeId) ?? 'Unnamed point'} → ${nodeName.get(points[segmentIndex + 1].nodeId) ?? 'Unnamed point'}`),
    };
  }).sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' }) || left.patternId.localeCompare(right.patternId));
  return { scenarioId: target.scenario.id, routeId, sourceScenarioId: source.scenario.id, sourceScenarioName: source.scenario.name, plan, patterns };
}
const STOP_COPY_PREVIEW_STALE = 'Stops changed after the preview. Review the changes again.';
interface StopCopyUndo { routeId: string; scenarioId: string; before: RouteStopSet; writtenUpdatedAt: string; patternCount: number }

export class RouteEditPreviewExpiredError extends Error {
  constructor() {
    super('Route or service data changed after this review. Review the impacts again.');
    this.name = 'RouteEditPreviewExpiredError';
  }
}

export class RouteEditValidationError extends Error {
  constructor(readonly findings: ValidationFinding[], message = 'Resolve the highlighted route changes before saving.') {
    super(message);
    this.name = 'RouteEditValidationError';
  }
}

export class DirectionDeletionError extends Error {
  constructor(readonly impact: DirectionDeletionImpact) {
    super('Reassign or delete the patterns in this direction before deleting it.');
    this.name = 'DirectionDeletionError';
  }
}

export class RuntimeProfileTripReferenceError extends Error {
  constructor(readonly profileId: string, readonly tripIds: string[]) {
    super('Delete or recalculate the saved trips that use this runtime profile before deleting it.');
    this.name = 'RuntimeProfileTripReferenceError';
  }
}

/**
 * The `RouteDefinitionRepository` methods that write. This service publishes each of them through its save-status publisher
 * (`save` below); the list lets a test check that no write-like repository method is left unclassified.
 */
export const ROUTE_DEFINITION_WRITE_METHODS: readonly string[] = [
  'saveProject', 'deleteProject', 'saveScenario', 'saveScenarioRecords', 'updateScenarioRecords', 'commitRouteEdit', 'saveRouteDefinition',
  'saveProjectSnapshot', 'saveRuntimeProfile', 'deleteRuntimeProfile', 'saveRuntimeAssignment',
];

export class RouteDefinitionService {
  private readonly routeEditPreviews = new Map<string, StoredRouteEditPreview>();
  /** The last confirmed segment copy or fill, for one undo. It lives in memory only and is cleared by any other runtime write (Decision 0049). */
  private segmentRuntimeUndo?: SegmentRuntimeUndo;
  /** The last confirmed distance copy, for one undo (Decision 0065). In memory only; cleared by any other pattern or node commit and by pattern deletion. */
  private segmentDistanceUndo?: SegmentDistanceUndo;
  /** The last confirmed stop copy, for one undo (Decision 0079). In memory only; cleared like the distance undo, and by a stop save. */
  private stopCopyUndo?: StopCopyUndo;

  /**
   * `saveStatus` is the one publisher of the visible save status; the application passes the same instance to every service that writes
   * (Decision 0001, amendment). `protection` records the time of a JSON backup export.
   */
  constructor(
    private readonly repository: RouteDefinitionRepository,
    private readonly backup: BackupPort,
    private readonly now: () => string = () => new Date().toISOString(),
    private readonly saveStatus: SaveStatusPublisher = new SaveStatusPublisher(now),
    private readonly protection?: LocalDataProtectionService,
  ) {}

  /** Decision 0081: the Scenario and Route a reviewed edit belongs to, read without taking the preview. Undefined for an unknown token. */
  routeEditPreviewScope(previewToken: string): { scenarioId: string; routeId: string; kind: 'pattern' | 'nodes'; patternId?: string } | undefined {
    const stored = this.routeEditPreviews.get(previewToken);
    return stored ? { scenarioId: stored.scenarioId, routeId: stored.routeId, kind: stored.kind, ...(stored.proposedPattern ? { patternId: stored.proposedPattern.id } : {}) } : undefined;
  }

  /** Decision 0081: a restore rewrote stored records, so the in-memory copy undos no longer describe them. */
  forgetCopyUndos(): void {
    this.segmentRuntimeUndo = undefined;
    this.segmentDistanceUndo = undefined;
    this.stopCopyUndo = undefined;
  }

  getSaveStatus(): SaveStatus { return this.saveStatus.getSaveStatus(); }
  subscribeToSaveStatus(listener: (status: SaveStatus) => void): () => void { return this.saveStatus.subscribeToSaveStatus(listener); }
  getLocalDataProtection(): LocalDataProtection { return this.protection?.getLocalDataProtection() ?? {}; }
  subscribeToLocalDataProtection(listener: (state: LocalDataProtection) => void): () => void {
    if (!this.protection) { listener({}); return () => {}; }
    return this.protection.subscribeToLocalDataProtection(listener);
  }

  async loadWorkspace(projectId?: string, scenarioId?: string, routeId?: string): Promise<RouteWorkspaceSelection> {
    const projects = await this.repository.listProjects();
    const project = projects.find((item) => item.id === projectId) ?? projects[0];
    if (!project) return { projects, scenarios: [] };
    const scenarios = await this.repository.listScenarios(project.id);
    const scenario = scenarios.find((item) => item.id === scenarioId) ?? scenarios[0];
    if (!scenario) return { projects, project, scenarios };
    const records = await this.repository.getScenarioRecords(scenario.id);
    const route = records?.routes.find((item) => item.id === routeId) ?? records?.routes[0];
    const aggregate = route ? await this.repository.getRouteDefinition(route.id) : undefined;
    return { projects, project, scenarios, records, aggregate };
  }

  /** Build a local-only Node edit preview. No route data is written here. */
  async previewNodeChanges(routeId: string, proposedNodes: Node[]): Promise<NodeChangePreview> {
    const records = await this.recordsForRoute(routeId);
    const result = this.buildNodePreview(records, routeId, proposedNodes);
    const previewToken = newId();
    this.routeEditPreviews.set(previewToken, {
      sourceSignature: this.routeEditSignature(records, routeId), routeId, scenarioId: records.scenario.id, kind: 'nodes', proposedNodes: proposedNodes.map((node) => ({ ...node })),
    });
    return { ...result, previewToken };
  }

  /** Commit a previously reviewed Node draft as one scenario transaction. */
  async commitNodeChanges(previewToken: string, mode: RouteEditMode = 'rebalance'): Promise<RouteEditCommitResult> {
    this.segmentDistanceUndo = undefined;
    this.stopCopyUndo = undefined;
    const preview = this.takePreview(previewToken, 'nodes');
    const records = await this.recordsForRoute(preview.routeId);
    if (this.routeEditSignature(records, preview.routeId) !== preview.sourceSignature) throw new RouteEditPreviewExpiredError();
    const checked = this.buildNodePreview(records, preview.routeId, preview.proposedNodes ?? []);
    if (checked.findings.some((finding) => finding.severity === 'error') || checked.conflict) throw new RouteEditValidationError(checked.findings, checked.conflict?.message ?? undefined);
    if (checked.requiresReset && mode !== 'reset') throw new Error('Review the service reset before saving these Node changes.');
    const next = this.applyNodeChanges(records, preview.routeId, preview.proposedNodes ?? [], mode);
    await this.save(() => this.repository.commitRouteEdit(next));
    return { records: next, aggregate: this.aggregateFromRecords(next, preview.routeId) };
  }

  /** Build a Pattern impact preview and reconcile timetable columns without writing. */
  async previewPatternChange(routeId: string, savedPatternId: string | undefined, proposedPattern: RoutePattern): Promise<PatternChangePreview> {
    const records = await this.recordsForRoute(routeId);
    const result = this.buildPatternPreview(records, routeId, savedPatternId, proposedPattern);
    const previewToken = newId();
    this.routeEditPreviews.set(previewToken, {
      sourceSignature: this.routeEditSignature(records, routeId), routeId, scenarioId: records.scenario.id, kind: 'pattern', savedPatternId, proposedPattern: { ...proposedPattern, points: proposedPattern.points.map((point) => ({ ...point })) },
    });
    return { ...result, previewToken };
  }

  /** Commit a reviewed Pattern draft. Rebalance and reset are both atomic. */
  async commitPatternChange(previewToken: string, mode: RouteEditMode = 'rebalance'): Promise<RouteEditCommitResult> {
    this.segmentDistanceUndo = undefined;
    this.stopCopyUndo = undefined;
    const preview = this.takePreview(previewToken, 'pattern');
    const records = await this.recordsForRoute(preview.routeId);
    if (this.routeEditSignature(records, preview.routeId) !== preview.sourceSignature) throw new RouteEditPreviewExpiredError();
    const checked = this.buildPatternPreview(records, preview.routeId, preview.savedPatternId, preview.proposedPattern!);
    if (checked.findings.some((finding) => finding.severity === 'error') || checked.conflict) throw new RouteEditValidationError(checked.findings, checked.conflict?.message ?? undefined);
    if (checked.requiresReset && mode !== 'reset') throw new Error('Review the service reset before saving this Pattern.');
    const next = this.applyPatternChange(records, preview.routeId, preview.savedPatternId, preview.proposedPattern!, mode);
    await this.save(() => this.repository.commitRouteEdit(next));
    return { records: next, aggregate: this.aggregateFromRecords(next, preview.routeId) };
  }

  /** Draft helpers intentionally return data only. They do not update route state. */
  createPatternDraft(aggregate: RouteDefinitionAggregate): RoutePattern {
    const directions = ensureManagedDirections(aggregate.directions ?? [], aggregate.route.scenarioId, aggregate.route.id, this.now());
    return { id: newId(), routeId: aggregate.route.id, scenarioId: aggregate.route.scenarioId, name: 'New pattern', directionId: directions[0]?.id, sequence: aggregate.patterns.filter((pattern) => pattern.directionId === directions[0]?.id).length, points: [], ...metadata(this.now()) };
  }

  duplicatePatternDraft(aggregate: RouteDefinitionAggregate, patternId: string): RoutePattern {
    const source = aggregate.patterns.find((pattern) => pattern.id === patternId);
    if (!source) throw new Error('Pattern not found.');
    return duplicatePattern(source, `${source.name || 'New pattern'} Copy`, this.now());
  }

  reversePatternDraft(aggregate: RouteDefinitionAggregate, patternId: string): RoutePattern {
    const source = aggregate.patterns.find((pattern) => pattern.id === patternId);
    if (!source) throw new Error('Pattern not found.');
    const directions = ensureManagedDirections(aggregate.directions ?? [], aggregate.route.scenarioId, aggregate.route.id, this.now());
    const sourceDirection = directions.find((direction) => direction.id === source.directionId) ?? directions[0];
    const targetDirection = directions.find((direction) => direction.group === oppositeDirectionGroup(sourceDirection.group ?? 'outbound')) ?? directions[0];
    return { ...reversePattern(source, this.now()), name: `${source.name || 'New pattern'} Reverse`, directionId: targetDirection.id, sequence: aggregate.patterns.filter((pattern) => pattern.directionId === targetDirection.id).length };
  }

  async createProject(name: string): Promise<{ project: Project; records: ScenarioRecords }> {
    const project = createProject(name, this.now());
    const records = createScenarioRecords(project.id, 'Scenario 1', this.now());
    await this.save(() => this.repository.saveProjectSnapshot({ project, scenarios: [records.scenario], serviceDays: records.serviceDays, routes: [], nodes: [], patterns: [], runtimeProfiles: [], runtimeAssignments: [], tripProfiles: records.tripProfiles, blockingScenarios: records.blockingScenarios, generationSets: [], trips: [], blocks: [] }));
    return { project, records };
  }

  async renameProject(projectId: string, name: string): Promise<Project> {
    const project = await this.repository.getProject(projectId);
    if (!project) throw new Error('Project not found.');
    const renamed = renameProjectRecord(project, name, this.now());
    await this.save(() => this.repository.saveProject(renamed));
    return renamed;
  }

  async getProjectDeletionImpact(projectId: string): Promise<ProjectDeletionImpact> {
    const snapshot = await this.repository.getProjectSnapshot(projectId);
    if (!snapshot) throw new Error('Project not found.');
    const lastChangedAt = projectLastChangedAt(snapshot);
    const exportedAt = this.protection?.getLocalDataProtection().projectBackupExportedAt?.[projectId];
    const backedUpSinceLastChange = exportedAt !== undefined && Date.parse(exportedAt) >= Date.parse(lastChangedAt);
    return { projectId, reviewToken: projectDeletionToken(snapshot), scenarioCount: snapshot.scenarios.length, routeCount: snapshot.routes.length, patternCount: snapshot.patterns.length, tripCount: snapshot.trips.length, blockCount: snapshot.blocks.length, lastChangedAt, backedUpSinceLastChange };
  }

  /** Deletes the Project only if the stored data still matches the review (`getProjectDeletionImpact`) that `reviewToken` came from. */
  async deleteProject(projectId: string, reviewToken: string): Promise<void> {
    const snapshot = await this.repository.getProjectSnapshot(projectId);
    if (!snapshot) throw new Error('Project not found.');
    assertReviewCurrent('project', reviewToken, projectDeletionToken(snapshot));
    await this.save(() => this.repository.deleteProject(projectId));
    this.protection?.forgetProjectBackup(projectId);
  }

  async createScenario(projectId: string, name: string): Promise<ScenarioRecords> {
    return this.saveScenarioRecords(createScenarioRecords(projectId, name, this.now()));
  }
  async renameScenario(records: ScenarioRecords, name: string): Promise<ScenarioRecords> {
    return this.renameScenarioById(records.scenario.id, name);
  }
  async renameScenarioById(scenarioId: string, name: string): Promise<ScenarioRecords> {
    if (!name.trim()) throw new Error('Scenario name is required');
    return this.updateScenarioRecords(scenarioId, (current) => ({ ...current, scenario: withUpdatedAt({ ...current.scenario, name: name.trim() }, this.now()) }));
  }
  async duplicateScenario(records: ScenarioRecords, name: string): Promise<ScenarioRecords> {
    return this.duplicateScenarioById(records.scenario.id, name);
  }
  async duplicateScenarioById(scenarioId: string, name: string): Promise<ScenarioRecords> {
    const stored = await this.repository.getScenarioRecords(scenarioId);
    if (!stored) throw new Error('Scenario not found.');
    return this.saveScenarioRecords(duplicateScenario(stored, name, this.now()));
  }
  async getScenarioDeletionImpact(scenarioId: string): Promise<ScenarioDeletionImpact> {
    const records = await this.repository.getScenarioRecords(scenarioId);
    if (!records) throw new Error('Scenario not found.');
    const scenarios = await this.repository.listScenarios(records.scenario.projectId);
    return {
      scenarioId,
      reviewToken: scenarioDeletionToken(records),
      remainingScenarioCount: Math.max(0, scenarios.length - 1),
      routeCount: records.routes.length,
      nodeCount: records.nodes.length,
      directionCount: records.directions?.length ?? 0,
      patternCount: records.patterns.length,
      runtimeProfileCount: records.runtimeProfiles.length,
      runtimeAssignmentCount: records.runtimeAssignments.length,
      tripProfileCount: records.tripProfiles?.length ?? 0,
      generationSetCount: records.generationSets.length,
      tripCount: records.trips.length,
      blockCount: records.blocks.length,
    };
  }
  /** Deletes the Scenario only if the stored data still matches the review (`getScenarioDeletionImpact`) that `reviewToken` came from. */
  async deleteScenario(scenarioId: string, reviewToken: string): Promise<void> {
    const records = await this.repository.getScenarioRecords(scenarioId);
    if (!records) throw new Error('Scenario not found.');
    assertReviewCurrent('scenario', reviewToken, scenarioDeletionToken(records));
    const scenarios = await this.repository.listScenarios(records.scenario.projectId);
    if (scenarios.length <= 1) throw new Error('Create another scenario before deleting the only scenario in this project.');
    const snapshot = await this.repository.getProjectSnapshot(records.scenario.projectId);
    if (!snapshot) throw new Error('Project not found.');
    const removedRouteIds = new Set(records.routes.map((route) => route.id));
    await this.save(() => this.repository.saveProjectSnapshot({
      ...snapshot,
      scenarios: snapshot.scenarios.filter((scenario) => scenario.id !== scenarioId),
      serviceDays: snapshot.serviceDays.filter((day) => day.scenarioId !== scenarioId),
      routes: snapshot.routes.filter((route) => route.scenarioId !== scenarioId),
      nodes: snapshot.nodes.filter((node) => !removedRouteIds.has(node.routeId)),
      patterns: snapshot.patterns.filter((pattern) => !removedRouteIds.has(pattern.routeId)),
      ...(snapshot.directions ? { directions: snapshot.directions.filter((direction) => !removedRouteIds.has(direction.routeId)) } : {}),
      runtimeProfiles: snapshot.runtimeProfiles.filter((profile) => !removedRouteIds.has(profile.routeId)),
      runtimeAssignments: snapshot.runtimeAssignments.filter((assignment) => assignment.scenarioId !== scenarioId),
      tripProfiles: (snapshot.tripProfiles ?? []).filter((profile) => profile.scenarioId !== scenarioId),
      blockingScenarios: (snapshot.blockingScenarios ?? []).filter((blockingScenario) => blockingScenario.scenarioId !== scenarioId),
      costingAssumptions: (snapshot.costingAssumptions ?? []).filter((assumptions) => assumptions.scenarioId !== scenarioId),
      ...(snapshot.plannedFrequencies ? { plannedFrequencies: snapshot.plannedFrequencies.filter((plan) => plan.scenarioId !== scenarioId) } : {}),
      ...(snapshot.routeStopSets ? { routeStopSets: snapshot.routeStopSets.filter((set) => set.scenarioId !== scenarioId) } : {}),
      generationSets: snapshot.generationSets.filter((set) => set.scenarioId !== scenarioId),
      trips: snapshot.trips.filter((trip) => trip.scenarioId !== scenarioId),
      blocks: snapshot.blocks.filter((block) => block.scenarioId !== scenarioId),
    }));
  }
  async addRoute(records: ScenarioRecords): Promise<{ records: ScenarioRecords; route: Route }> {
    const route: Route = { id: newId(), scenarioId: records.scenario.id, name: '', ...metadata(this.now()) };
    const directions = createManagedDirections(records.scenario.id, route.id, this.now());
    const saved = await this.updateScenarioRecords(records.scenario.id, (current) => ({ ...current, routes: [...current.routes, route], directions: [...(current.directions ?? []), ...directions] }));
    return { records: saved, route };
  }
  async duplicateRoute(records: ScenarioRecords, routeId: string, name: string): Promise<{ records: ScenarioRecords; route: Route }> {
    let route: Route | undefined;
    const saved = await this.updateScenarioRecords(records.scenario.id, (current) => {
      const duplicate = duplicateRouteRecords(current, routeId, name, this.now());
      route = duplicate.route;
      return duplicate.records;
    });
    return { records: saved, route: route! };
  }
  async getRouteDeletionImpact(routeId: string): Promise<RouteDeletionImpact> {
    return this.planRouteDeletion(await this.recordsForRoute(routeId), routeId).impact;
  }
  /** Deletes the Route only if the stored data still matches the review (`getRouteDeletionImpact`) that `reviewToken` came from. */
  async deleteRoute(routeId: string, reviewToken: string): Promise<ScenarioRecords> {
    const plan = this.planRouteDeletion(await this.recordsForRoute(routeId), routeId);
    assertReviewCurrent('route', reviewToken, plan.impact.reviewToken);
    return this.saveScenarioRecords(plan.next);
  }
  /** Edits the name, abbreviation, or annual count of one Service day. Other fields of the Service day are not editable here and are ignored. */
  async updateServiceDay(records: ScenarioRecords, id: string, patch: ServiceDayEdit): Promise<ScenarioRecords> {
    const stored = await this.repository.getScenarioRecords(records.scenario.id);
    if (!stored) throw new Error('Scenario not found.');
    const day = stored.serviceDays.find((candidate) => candidate.id === id);
    if (!day) throw new Error('Service day not found.');
    const change: ServiceDayEdit = {};
    if (patch.name !== undefined) change.name = patch.name.trim();
    if (patch.annualServiceDays !== undefined) change.annualServiceDays = patch.annualServiceDays;
    if (patch.abbreviation !== undefined) change.abbreviation = normalizeServiceDayAbbreviation(patch.abbreviation) ?? '';
    const unchanged = (change.name === undefined || day.name === change.name)
      && (change.annualServiceDays === undefined || day.annualServiceDays === change.annualServiceDays)
      && (change.abbreviation === undefined || (day.abbreviation ?? '') === change.abbreviation);
    if (unchanged) return stored;
    const findings = serviceDayFindings(stored.serviceDays, id, change);
    if (findings.length) throw new ServiceDayValidationError(findings);
    const apply = (candidate: ServiceDayDefinition): ServiceDayDefinition => {
      const { abbreviation, ...rest } = change;
      const edited = withAbbreviation({ ...candidate, ...rest }, abbreviation === undefined ? candidate.abbreviation : abbreviation || undefined);
      return withUpdatedAt(edited, this.now());
    };
    return this.updateScenarioRecords(records.scenario.id, (current) => {
      const recheck = serviceDayFindings(current.serviceDays, id, change);
      if (recheck.length) throw new ServiceDayValidationError(recheck);
      return { ...current, serviceDays: current.serviceDays.map((candidate) => candidate.id === id ? apply(candidate) : candidate) };
    });
  }

  /**
   * Adds a custom Service day to the Scenario with a count of 0, so the Scenario's total is unchanged (Decision 0089 item 43). The name
   * and the optional abbreviation are checked as an edit of the new day would be.
   */
  async addServiceDay(scenarioId: string, input: { name: string; abbreviation?: string }): Promise<{ records: ScenarioRecords; serviceDay: ServiceDayDefinition }> {
    const stored = await this.repository.getScenarioRecords(scenarioId);
    if (!stored) throw new Error('Scenario not found.');
    const name = input.name.trim();
    const entered = input.abbreviation === undefined ? undefined : normalizeServiceDayAbbreviation(input.abbreviation);
    const draft = withAbbreviation({
      id: newId(), scenarioId, kind: 'custom', name, annualServiceDays: 0, sequence: 0, ...metadata(this.now()),
    }, entered || undefined);
    const check = (days: ServiceDayDefinition[]): ValidationFinding[] => serviceDayFindings([...days, draft], draft.id, { name, ...(input.abbreviation !== undefined ? { abbreviation: input.abbreviation } : {}) });
    const first = check(stored.serviceDays);
    if (first.length) throw new ServiceDayValidationError(first);
    let created: ServiceDayDefinition | undefined;
    const saved = await this.updateScenarioRecords(scenarioId, (current) => {
      const recheck = check(current.serviceDays);
      if (recheck.length) throw new ServiceDayValidationError(recheck);
      created = { ...draft, sequence: current.serviceDays.reduce((highest, day) => Math.max(highest, day.sequence), 0) + 1 };
      return { ...current, serviceDays: [...current.serviceDays, created] };
    });
    return { records: saved, serviceDay: created! };
  }

  /**
   * Saves a Route's own annual service days (Decision 0089 item 41). Each count is a whole number of 0 or more, and the Route's column,
   * with the Scenario's count standing in for a blank day, totals at most 365. A day that no longer exists is dropped. Switching off
   * keeps the counts, so the same call stores `enabled: false` with them.
   */
  async updateRouteOwnCounts(aggregate: RouteDefinitionAggregate, own: RouteOwnAnnualServiceDays): Promise<RouteEditCommitResult> {
    const saved = await this.saveOwnCounts(aggregate, own);
    // Read after the write, so the screen's Scenario records hold the saved Route.
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    if (!records) throw new Error('Scenario not found.');
    return { aggregate: saved, records };
  }

  private async saveOwnCounts(aggregate: RouteDefinitionAggregate, own: RouteOwnAnnualServiceDays): Promise<RouteDefinitionAggregate> {
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    if (!records) throw new Error('Scenario not found.');
    const dayIds = new Set(records.serviceDays.map((day) => day.id));
    const counts = Object.fromEntries(Object.entries(own.countsByServiceDayId).filter(([id]) => dayIds.has(id)));
    const finding = (messageKey: string, serviceDayId: string | undefined, parameters?: Record<string, string | number>): ValidationFinding => ({ ruleId: messageKey, severity: 'error', entityType: 'route', entityId: aggregate.route.id, field: 'ownAnnualServiceDays', messageKey, ...(parameters || serviceDayId ? { parameters: { ...(serviceDayId ? { serviceDayId } : {}), ...parameters } } : {}) });
    const findings = Object.entries(counts).filter(([, count]) => !Number.isInteger(count) || count < 0).map(([id]) => finding('serviceDay.ownCountInvalid', id));
    if (!findings.length) {
      const total = records.serviceDays.reduce((sum, day) => sum + (day.id in counts ? counts[day.id]! : day.annualServiceDays), 0);
      if (total > MAX_ANNUAL_SERVICE_DAYS) findings.push(finding('serviceDay.ownCountsExceed365', undefined, { total, maximum: MAX_ANNUAL_SERVICE_DAYS }));
    }
    if (findings.length) throw new ServiceDayValidationError(findings);
    return this.saveAggregate({ ...aggregate, route: withUpdatedAt({ ...aggregate.route, ownAnnualServiceDays: { enabled: own.enabled, countsByServiceDayId: counts } }, this.now()) });
  }

  async updateRoute(aggregate: RouteDefinitionAggregate, patch: Partial<Route>): Promise<RouteDefinitionAggregate> {
    // The counts are checked against the Scenario's days, so they never reach storage unchecked.
    if (patch.ownAnnualServiceDays) {
      const { ownAnnualServiceDays, ...rest } = patch;
      const base = Object.keys(rest).length ? await this.updateRoute(aggregate, rest) : aggregate;
      return this.saveOwnCounts(base, ownAnnualServiceDays);
    }
    return this.saveAggregate({ ...aggregate, route: withUpdatedAt({ ...aggregate.route, ...patch }, this.now()) });
  }

  /** Renames one direction of a Route. The group and ID stay the same; the name is display text (Decision 0088). */
  async renameDirection(aggregate: RouteDefinitionAggregate, group: DirectionGroup, name: string): Promise<RouteDefinitionAggregate> {
    const directions = ensureManagedDirections(aggregate.directions ?? [], aggregate.route.scenarioId, aggregate.route.id, this.now());
    const problem = directionNameProblem(group, name, directions);
    if (problem === 'tooLong') throw new Error('A direction name can have at most 40 characters.');
    if (problem === 'sameAsOther') throw new Error('Each direction needs its own name.');
    const displayName = directionDisplayName(group, name);
    if (aggregate.directions?.find((direction) => direction.group === group)?.name === displayName) return aggregate;
    return this.saveAggregate({
      ...aggregate,
      directions: directions.map((direction) => direction.group === group ? { ...direction, name: displayName, updatedAt: this.now() } : direction),
    });
  }

  async getDirectionDeletionImpact(aggregate: RouteDefinitionAggregate, directionId: string): Promise<DirectionDeletionImpact> {
    if (!(aggregate.directions ?? []).some((direction) => direction.id === directionId)) throw new Error('Direction not found.');
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    return { directionId, patternIds: (records?.patterns ?? aggregate.patterns).filter((pattern) => pattern.directionId === directionId).map((pattern) => pattern.id) };
  }
  async getNodeDeletionImpact(aggregate: RouteDefinitionAggregate, nodeId: string): Promise<NodeDeletionImpact> {
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    const nonRevenueAdjusted = records ? removeNonRevenueActivitiesForNodes(records.blocks, new Set([nodeId])) : { blocks: [], affectedBlockCount: 0, removedActivityCount: 0 };
    return {
      nodeId,
      patternCount: validateNodeDeletion(nodeId, aggregate.patterns)[0]?.parameters?.patternCount as number ?? 0,
      affectedBlockCount: nonRevenueAdjusted.affectedBlockCount,
      removedNonRevenueActivityCount: nonRevenueAdjusted.removedActivityCount,
    };
  }


  async getPatternDeletionImpact(patternId: string): Promise<PatternDeletionImpact> {
    return this.planPatternDeletion(await this.recordsForPattern(patternId), patternId).impact;
  }

  /** Confirmed pattern deletion removes only records that cannot remain valid without that pattern. It runs only if the stored data still matches the review (`getPatternDeletionImpact`) that `reviewToken` came from. */
  async deletePattern(patternId: string, reviewToken: string): Promise<{ aggregate: RouteDefinitionAggregate; impact: PatternDeletionImpact }> {
    this.segmentDistanceUndo = undefined;
    this.stopCopyUndo = undefined;
    const records = await this.recordsForPattern(patternId);
    const plan = this.planPatternDeletion(records, patternId);
    assertReviewCurrent('pattern', reviewToken, plan.impact.reviewToken);
    await this.saveScenarioRecords(plan.next);
    const aggregate = await this.repository.getRouteDefinition(plan.routeId);
    if (!aggregate) throw new Error('Route not found after deleting pattern.');
    return { aggregate, impact: plan.impact };
  }

  /** Decision 0065. What "Fill distances from other patterns" would write into the draft. Synchronous; nothing is read or written. */
  previewDistanceFill(aggregate: RouteDefinitionAggregate, draft: RoutePattern): SegmentDistancePreview {
    const plan = planDistanceFill({ openPattern: draft, patterns: aggregate.patterns });
    return this.describeSegmentDistancePlan(plan, { scenarioId: aggregate.route.scenarioId, routeId: aggregate.route.id, excludedPatternIds: [], copyCandidates: [], patterns: aggregate.patterns, nodes: aggregate.nodes, draft });
  }

  /** Writes the previewed fill into the draft only. Nothing is saved; the draft goes through the normal save review. */
  applyDistanceFill(draft: RoutePattern, preview: SegmentDistancePreview): RoutePattern {
    return [...preview.changes].sort((left, right) => left.segmentIndex - right.segmentIndex).reduce((next, change) => setSegmentMiles(next, change.segmentIndex, change.nextMiles), draft);
  }

  /** Decision 0065. What "Copy distances to other patterns" would write from the stored pattern; nothing is written. */
  async previewDistanceCopy(patternId: string, excludedPatternIds: string[] = []): Promise<SegmentDistancePreview> {
    const stored = await this.repository.getPattern(patternId);
    if (!stored) throw new Error('Save this pattern before copying its distances.');
    const records = await this.repository.getScenarioRecords(stored.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    const patterns = records.patterns.filter((pattern) => pattern.routeId === stored.routeId);
    const plan = planDistanceCopy({ openPattern: stored, patterns, excludedPatternIds });
    return this.describeSegmentDistancePlan(plan, { scenarioId: stored.scenarioId, routeId: stored.routeId, excludedPatternIds, copyCandidates: copyCandidatePatternIds(stored, patterns), patterns, nodes: records.nodes.filter((node) => node.routeId === stored.routeId), draft: stored });
  }

  /**
   * Writes a confirmed copy. The plan is built again from the stored records inside the write (Decision 0036); if it no longer matches the
   * preview, nothing is written. Every changed pattern is validated, and one error aborts the whole write.
   */
  async applyDistanceCopy(preview: SegmentDistancePreview): Promise<RouteEditCommitResult> {
    if (!preview.changes.length) throw new Error('No distances would change.');
    let undo: SegmentDistanceUndo | undefined;
    const records = await this.updateScenarioRecords(preview.scenarioId, (current) => {
      const patterns = current.patterns.filter((pattern) => pattern.routeId === preview.routeId);
      const open = patterns.find((pattern) => pattern.id === preview.sourcePatternId);
      if (!open) throw new Error('The selected Pattern is no longer available.');
      const plan = planDistanceCopy({ openPattern: open, patterns, excludedPatternIds: preview.excludedPatternIds });
      if (JSON.stringify(plan.changes) !== JSON.stringify(preview.changes)) throw new Error(SEGMENT_DISTANCE_PREVIEW_STALE);
      const now = this.now();
      const aggregate = this.managedAggregate(current, preview.routeId);
      const written = applySegmentDistancePlan(patterns, plan).map((pattern) => withUpdatedAt(pattern, now));
      for (const pattern of written) {
        const findings = this.basicPatternFindings(pattern, aggregate);
        if (findings.some((finding) => finding.severity === 'error')) throw new RouteEditValidationError(findings);
      }
      const writtenIds = new Set(written.map((pattern) => pattern.id));
      undo = { routeId: preview.routeId, scenarioId: preview.scenarioId, before: patterns.filter((pattern) => writtenIds.has(pattern.id)), writtenUpdatedAt: new Map(written.map((pattern) => [pattern.id, pattern.updatedAt])) };
      const byId = new Map(written.map((pattern) => [pattern.id, pattern]));
      return { ...current, patterns: current.patterns.map((pattern) => byId.get(pattern.id) ?? pattern) };
    });
    this.segmentDistanceUndo = undo;
    return { records, aggregate: this.aggregateFromRecords(records, preview.routeId) };
  }

  /** The distance copy that "Undo last distance copy" would reverse, if any. */
  getDistanceUndo(): { routeId: string; patternCount: number } | undefined {
    return this.segmentDistanceUndo ? { routeId: this.segmentDistanceUndo.routeId, patternCount: this.segmentDistanceUndo.before.length } : undefined;
  }

  /** Restores the patterns of the last distance copy, only while each one still has the timestamp the copy wrote. Restored patterns get a new timestamp. */
  async undoDistanceCopy(): Promise<RouteEditCommitResult> {
    const undo = this.segmentDistanceUndo;
    if (!undo) throw new Error('There is no distance copy to undo.');
    this.segmentDistanceUndo = undefined;
    const records = await this.updateScenarioRecords(undo.scenarioId, (current) => {
      const now = this.now();
      const restored = new Map<string, RoutePattern>();
      for (const previous of undo.before) {
        const stored = current.patterns.find((pattern) => pattern.id === previous.id);
        if (!stored || stored.updatedAt !== undo.writtenUpdatedAt.get(previous.id)) throw new Error(SEGMENT_DISTANCE_UNDO_REFUSED);
        restored.set(previous.id, withUpdatedAt(previous, now));
      }
      return { ...current, patterns: current.patterns.map((pattern) => restored.get(pattern.id) ?? pattern) };
    });
    return { records, aggregate: this.aggregateFromRecords(records, undo.routeId) };
  }

  /** Decision 0079. The stop set of one Route, or undefined when the Route has no stops. */
  async getRouteStopSet(routeId: string): Promise<RouteStopSet | undefined> {
    return this.repository.getRouteStopSet(routeId);
  }

  /**
   * Decision 0079 section 4.8. Saves the Route's stop list and the open pattern's placements in one write. The stored set is re-read inside the
   * write and refused when it changed after the editor opened. Stops that no placement uses are pruned; a set with no stops is removed.
   */
  async saveRouteStops(edit: RouteStopsEdit): Promise<RouteStopSet | undefined> {
    this.stopCopyUndo = undefined;
    const records = await this.recordsForRoute(edit.routeId);
    const written = await this.updateScenarioRecords(records.scenario.id, (current) => {
      const route = current.routes.find((candidate) => candidate.id === edit.routeId);
      if (!route) throw new Error('The selected route is no longer available.');
      const pattern = current.patterns.find((candidate) => candidate.id === edit.patternId && candidate.routeId === edit.routeId);
      if (!pattern) throw new Error('The selected Pattern is no longer available.');
      const stored = (current.routeStopSets ?? []).find((set) => set.routeId === edit.routeId);
      if (stored?.updatedAt !== edit.baseUpdatedAt) throw new Error(STOPS_CHANGED_ELSEWHERE);
      const now = this.now();
      const placementsByPatternId: RouteStopSet['placementsByPatternId'] = { ...stored?.placementsByPatternId };
      const placements = normalizePlacements(pattern, edit.placements);
      if (placements.length) placementsByPatternId[edit.patternId] = placements;
      else delete placementsByPatternId[edit.patternId];
      const timepointStopCodesByPatternId: Record<string, TimepointStopCodes> = { ...stored?.timepointStopCodesByPatternId };
      const codes = normalizeTimepointStopCodes(pattern, edit.timepointStopCodes);
      if (Object.keys(codes).length) timepointStopCodesByPatternId[edit.patternId] = codes;
      else delete timepointStopCodesByPatternId[edit.patternId];
      // Decision 0085: locations are normalized and stored or deleted like the codes. An absent value keeps the stored ones.
      const timepointLocationsByPatternId: Record<string, TimepointLocations> = { ...stored?.timepointLocationsByPatternId };
      if (edit.timepointLocations !== undefined) {
        const locations = normalizeTimepointLocations(pattern, edit.timepointLocations);
        if (Object.keys(locations).length) timepointLocationsByPatternId[edit.patternId] = locations;
        else delete timepointLocationsByPatternId[edit.patternId];
      }
      // Decision 0092: stop names are normalized and stored or deleted like the locations. An absent value keeps the stored ones.
      const timepointStopNamesByPatternId: Record<string, TimepointStopNames> = { ...stored?.timepointStopNamesByPatternId };
      if (edit.timepointStopNames !== undefined) {
        const names = normalizeTimepointStopNames(pattern, edit.timepointStopNames);
        if (Object.keys(names).length) timepointStopNamesByPatternId[edit.patternId] = names;
        else delete timepointStopNamesByPatternId[edit.patternId];
      }
      // Decision 0086: 'distance' is the only value stored; an absent value keeps the stored one.
      const interpolation = edit.interpolation ?? stored?.interpolation;
      const next: RouteStopSet = {
        id: stored?.id ?? newId(),
        scenarioId: route.scenarioId,
        routeId: edit.routeId,
        roundingSeconds: edit.roundingSeconds,
        stops: edit.stops.map((stop): RouteStop => {
          const stopCode = stop.stopCode?.trim();
          const location = normalizeStopLocation({ latitude: stop.latitude, longitude: stop.longitude, speedLimitMph: stop.speedLimitMph });
          return { id: stop.id, name: stop.name.trim(), ...(stopCode ? { stopCode } : {}), ...(location ?? {}) };
        }),
        placementsByPatternId,
        ...(Object.keys(timepointStopCodesByPatternId).length ? { timepointStopCodesByPatternId } : {}),
        ...(Object.keys(timepointLocationsByPatternId).length ? { timepointLocationsByPatternId } : {}),
        ...(Object.keys(timepointStopNamesByPatternId).length ? { timepointStopNamesByPatternId } : {}),
        // Decision 0101: the Stops editor does not change lines.
        ...(stored?.linesByPatternId ? { linesByPatternId: stored.linesByPatternId } : {}),
        ...(interpolation === 'distance' ? { interpolation } : {}),
        createdAt: stored?.createdAt ?? now,
        updatedAt: now,
      };
      const findings = validateRouteStopSet(next, current.patterns.filter((candidate) => candidate.routeId === edit.routeId));
      if (findings.some((finding) => finding.severity === 'error')) throw new RouteStopValidationError(findings);
      const kept = pruneRouteStopSets([next], { routes: current.routes, patterns: current.patterns }).find((set) => set.routeId === edit.routeId);
      return { ...current, routeStopSets: [...(current.routeStopSets ?? []).filter((set) => set.routeId !== edit.routeId), ...(kept ? [kept] : [])] };
    });
    return written.routeStopSets?.find((set) => set.routeId === edit.routeId);
  }

  /** Decision 0087 section 5 (RS2): field edits of the Route's stop records. Placements are unchanged. */
  async saveRouteStopRecords(input: { routeId: string; edits: Array<{ id: string } & RouteStopFields>; baseUpdatedAt: string }): Promise<RouteStopSet> {
    return requireRouteStops(await this.writeRouteStops(input.routeId, input.baseUpdatedAt, (stored) => applyRouteStopEdits(stored, input.edits)));
  }

  /** Decision 0087 section 5 (RS2): gives one direction its own copy of a stop. The new record gets a new ID. */
  async splitRouteStop(input: { routeId: string; stopId: string; directionId: string; newStop: RouteStopFields; baseUpdatedAt: string }): Promise<RouteStopSet> {
    return requireRouteStops(await this.writeRouteStops(input.routeId, input.baseUpdatedAt, (stored, patterns) => splitStopInSet(stored, patterns, {
      stopId: input.stopId, directionId: input.directionId, newStop: { ...input.newStop, id: newId() },
    })));
  }

  /** Decision 0087 section 5 (RS2): splits every stop used by more than one direction. */
  async splitSharedRouteStops(input: { routeId: string; keepDirectionId: string; suffixByDirectionId: Record<string, string>; renameKept: boolean; baseUpdatedAt: string }): Promise<RouteStopSet> {
    return requireRouteStops(await this.writeRouteStops(input.routeId, input.baseUpdatedAt, (stored, patterns, directions) => splitSharedStopsInSet(stored, patterns, {
      directionOrder: orderDirections(directions).map((direction) => direction.id),
      keepDirectionId: input.keepDirectionId,
      suffixByDirectionId: input.suffixByDirectionId,
      renameKept: input.renameKept,
      newId,
    }).set));
  }

  /** Decision 0087 section 5 (RS2): removes stop records and their placements. Returns undefined when the set is removed. */
  async deleteRouteStops(input: { routeId: string; stopIds: string[]; baseUpdatedAt: string }): Promise<RouteStopSet | undefined> {
    return this.writeRouteStops(input.routeId, input.baseUpdatedAt, (stored) => deleteStopsFromSet(stored, input.stopIds));
  }

  /** Decision 0087 section 5 (RS2): merges stop records into one. Repeats within a segment are refused by validation. */
  async mergeRouteStops(input: { routeId: string; keepStopId: string; mergeStopIds: string[]; baseUpdatedAt: string }): Promise<RouteStopSet> {
    return requireRouteStops(await this.writeRouteStops(input.routeId, input.baseUpdatedAt, (stored) => mergeStopsInSet(stored, { keepStopId: input.keepStopId, mergeStopIds: input.mergeStopIds })));
  }

  /** Decision 0099. What each other Scenario of the Project would fill in on this Route, the one that fills the most first. Nothing is written. */
  async previewStopScenarioCopies(routeId: string): Promise<StopScenarioCopyPreview[]> {
    const target = await this.recordsForRoute(routeId);
    const scenarios = (await this.repository.listScenarios(target.scenario.projectId)).filter((scenario) => scenario.id !== target.scenario.id);
    const previews: StopScenarioCopyPreview[] = [];
    for (const scenario of scenarios) {
      const source = await this.repository.getScenarioRecords(scenario.id);
      if (source) previews.push(describeStopScenarioCopy(target, routeId, source, stopScenarioCopyPlan(target, routeId, source)));
    }
    const filled = ({ plan }: StopScenarioCopyPreview) => plan.segments.length + plan.points.length + plan.stops.length;
    return previews.sort((left, right) => filled(right) - filled(left));
  }

  /**
   * Decision 0099. Writes a reviewed copy in one write. The plan is built again from the stored records inside the write (Decision 0036); if
   * it no longer matches the preview, nothing is written.
   */
  async applyStopScenarioCopy(preview: StopScenarioCopyPreview): Promise<RouteStopSet> {
    if (isEmptyStopCopy(preview.plan)) throw new Error('No stops would change.');
    this.stopCopyUndo = undefined;
    const source = await this.repository.getScenarioRecords(preview.sourceScenarioId);
    const written = await this.updateScenarioRecords(preview.scenarioId, (current) => {
      const route = current.routes.find((candidate) => candidate.id === preview.routeId);
      if (!route) throw new Error('The selected route is no longer available.');
      const plan = source && stopScenarioCopyPlan(current, preview.routeId, source);
      if (!plan || JSON.stringify(plan) !== JSON.stringify(preview.plan)) throw new Error(STOP_COPY_PREVIEW_STALE);
      const now = this.now();
      const patterns = current.patterns.filter((candidate) => candidate.routeId === preview.routeId);
      const stored = (current.routeStopSets ?? []).find((set) => set.routeId === preview.routeId)
        ?? { id: newId(), scenarioId: route.scenarioId, routeId: route.id, roundingSeconds: DEFAULT_STOP_ROUNDING_SECONDS, stops: [], placementsByPatternId: {}, createdAt: now, updatedAt: now };
      const next = withUpdatedAt(applyStopScenarioCopy(stored, patterns, plan, newId), now);
      const findings = validateRouteStopSet(next, patterns);
      if (findings.some((finding) => finding.severity === 'error')) throw new RouteStopValidationError(findings);
      return { ...current, routeStopSets: [...(current.routeStopSets ?? []).filter((set) => set.routeId !== preview.routeId), next] };
    });
    return requireRouteStops(written.routeStopSets?.find((set) => set.routeId === preview.routeId));
  }

  /**
   * Decision 0087 section 5 (RS2). Shared write path for the stop-list commands. The stored set must still carry `baseUpdatedAt`, or the
   * command is refused with STOPS_CHANGED_ELSEWHERE. The RS1 change is validated against the Route's patterns, then pruned and written in one
   * write. Returns the written set, or undefined when pruning removed it.
   */
  private async writeRouteStops(
    routeId: string,
    baseUpdatedAt: string | undefined,
    change: (stored: RouteStopSet, patterns: RoutePattern[], directions: RouteDirection[]) => RouteStopSet,
  ): Promise<RouteStopSet | undefined> {
    this.stopCopyUndo = undefined;
    const records = await this.recordsForRoute(routeId);
    const written = await this.updateScenarioRecords(records.scenario.id, (current) => {
      if (!current.routes.some((candidate) => candidate.id === routeId)) throw new Error('The selected route is no longer available.');
      const stored = (current.routeStopSets ?? []).find((set) => set.routeId === routeId);
      if (!stored || stored.updatedAt !== baseUpdatedAt) throw new Error(STOPS_CHANGED_ELSEWHERE);
      const patterns = current.patterns.filter((candidate) => candidate.routeId === routeId);
      const directions = (current.directions ?? []).filter((direction) => direction.routeId === routeId);
      let next: RouteStopSet;
      try {
        next = { ...change(stored, patterns, directions), updatedAt: this.now() };
      } catch (error) {
        if (error instanceof RouteStopCommandError) throw new Error(routeStopCommandMessage(error.code));
        throw error;
      }
      const findings = validateRouteStopSet(next, patterns);
      if (findings.some((finding) => finding.severity === 'error')) throw new RouteStopValidationError(findings);
      const kept = pruneRouteStopSets([next], { routes: current.routes, patterns: current.patterns }).find((set) => set.routeId === routeId);
      return { ...current, routeStopSets: [...(current.routeStopSets ?? []).filter((set) => set.routeId !== routeId), ...(kept ? [kept] : [])] };
    });
    return written.routeStopSets?.find((set) => set.routeId === routeId);
  }

  /** Decision 0079 (model: Decision 0065). What "Fill stops from other patterns" would write into the draft. Synchronous; nothing is read or written. */
  previewStopFill(aggregate: RouteDefinitionAggregate, set: RouteStopSet | undefined, pattern: RoutePattern, draft: StopDraft): StopPlacementPreview {
    const plan = planStopFill({ openPattern: pattern, openPlacements: draft.placements, openCodes: draft.timepointStopCodes, patterns: aggregate.patterns, placementsByPatternId: set?.placementsByPatternId ?? {}, codesByPatternId: set?.timepointStopCodesByPatternId ?? {}, openLocations: draft.timepointLocations, locationsByPatternId: set?.timepointLocationsByPatternId ?? {}, openNames: draft.timepointStopNames, namesByPatternId: set?.timepointStopNamesByPatternId ?? {} });
    return this.describeStopPlacementPlan(plan, { scenarioId: aggregate.route.scenarioId, routeId: aggregate.route.id, excludedPatternIds: [], copyCandidates: [], patterns: aggregate.patterns, nodes: aggregate.nodes, draft: pattern, set });
  }

  /** Returns the draft with the previewed fill applied. Nothing is written; the draft goes through the normal save. */
  applyStopFill(pattern: RoutePattern, draft: StopDraft, preview: StopPlacementPreview): StopDraft {
    return {
      placements: applyStopPlacementPlan([pattern], { [pattern.id]: draft.placements }, preview, newId)[pattern.id] ?? draft.placements,
      timepointStopCodes: applyTimepointCodePlan([pattern], { [pattern.id]: draft.timepointStopCodes }, preview)[pattern.id] ?? draft.timepointStopCodes,
      timepointLocations: applyTimepointLocationPlan([pattern], { [pattern.id]: draft.timepointLocations ?? {} }, preview)[pattern.id] ?? draft.timepointLocations ?? {},
      timepointStopNames: applyTimepointNamePlan([pattern], { [pattern.id]: draft.timepointStopNames ?? {} }, preview)[pattern.id] ?? draft.timepointStopNames ?? {},
    };
  }

  /** Decision 0079 (model: Decision 0065). What "Copy stops to other patterns" would write from the stored pattern; nothing is written. */
  async previewStopCopy(patternId: string, excludedPatternIds: string[] = []): Promise<StopPlacementPreview> {
    const stored = await this.repository.getPattern(patternId);
    if (!stored) throw new Error("Save this pattern's stops before copying them.");
    const records = await this.repository.getScenarioRecords(stored.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    const patterns = records.patterns.filter((pattern) => pattern.routeId === stored.routeId);
    const set = (records.routeStopSets ?? []).find((candidate) => candidate.routeId === stored.routeId);
    const placements = set?.placementsByPatternId[patternId] ?? [];
    const codes = set?.timepointStopCodesByPatternId?.[patternId] ?? {};
    const locations = set?.timepointLocationsByPatternId?.[patternId] ?? {};
    const names = set?.timepointStopNamesByPatternId?.[patternId] ?? {};
    if (placements.length === 0 && Object.keys(codes).length === 0 && Object.keys(locations).length === 0 && Object.keys(names).length === 0) throw new Error("Save this pattern's stops before copying them.");
    const plan = planStopCopy({ openPattern: stored, openPlacements: placements, openCodes: codes, patterns, placementsByPatternId: set?.placementsByPatternId ?? {}, codesByPatternId: set?.timepointStopCodesByPatternId ?? {}, openLocations: locations, locationsByPatternId: set?.timepointLocationsByPatternId ?? {}, openNames: names, namesByPatternId: set?.timepointStopNamesByPatternId ?? {}, excludedPatternIds });
    return this.describeStopPlacementPlan(plan, { scenarioId: stored.scenarioId, routeId: stored.routeId, excludedPatternIds, copyCandidates: stopCopyCandidatePatternIds(stored, patterns), patterns, nodes: records.nodes.filter((node) => node.routeId === stored.routeId), draft: stored, set });
  }

  /**
   * Writes a confirmed stop copy. The plan is built again from the stored records inside the write (Decision 0036); if it no longer matches the
   * preview, nothing is written. The set is validated, and one error aborts the whole write.
   */
  async applyStopCopy(preview: StopPlacementPreview): Promise<RouteStopSet> {
    if (!preview.changes.length && !preview.codeChanges.length && !preview.locationChanges.length && !preview.nameChanges.length) throw new Error('No stops would change.');
    const result: { set?: RouteStopSet; undo?: StopCopyUndo } = {};
    await this.updateScenarioRecords(preview.scenarioId, (current) => {
      const patterns = current.patterns.filter((pattern) => pattern.routeId === preview.routeId);
      const open = patterns.find((pattern) => pattern.id === preview.sourcePatternId);
      if (!open) throw new Error('The selected Pattern is no longer available.');
      const stored = (current.routeStopSets ?? []).find((set) => set.routeId === preview.routeId);
      const placementsByPatternId = stored?.placementsByPatternId ?? {};
      const codesByPatternId = stored?.timepointStopCodesByPatternId ?? {};
      const locationsByPatternId = stored?.timepointLocationsByPatternId ?? {};
      const namesByPatternId = stored?.timepointStopNamesByPatternId ?? {};
      const plan = planStopCopy({ openPattern: open, openPlacements: placementsByPatternId[open.id] ?? [], openCodes: codesByPatternId[open.id] ?? {}, patterns, placementsByPatternId, codesByPatternId, openLocations: locationsByPatternId[open.id] ?? {}, locationsByPatternId, openNames: namesByPatternId[open.id] ?? {}, namesByPatternId, excludedPatternIds: preview.excludedPatternIds });
      if (!stored || JSON.stringify([plan.changes, plan.codeChanges, plan.locationChanges, plan.nameChanges]) !== JSON.stringify([preview.changes, preview.codeChanges, preview.locationChanges, preview.nameChanges])) throw new Error(STOP_COPY_PREVIEW_STALE);
      const applied = applyStopPlacementPlan(patterns, placementsByPatternId, plan, newId);
      const appliedCodes = applyTimepointCodePlan(patterns, codesByPatternId, plan);
      const appliedLocations = applyTimepointLocationPlan(patterns, locationsByPatternId, plan);
      const appliedNames = applyTimepointNamePlan(patterns, namesByPatternId, plan);
      const next = withUpdatedAt({
        ...stored,
        placementsByPatternId: { ...placementsByPatternId, ...applied },
        ...(plan.codeChanges.length ? { timepointStopCodesByPatternId: { ...codesByPatternId, ...appliedCodes } } : {}),
        ...(plan.locationChanges.length ? { timepointLocationsByPatternId: { ...locationsByPatternId, ...appliedLocations } } : {}),
        ...(plan.nameChanges.length ? { timepointStopNamesByPatternId: { ...namesByPatternId, ...appliedNames } } : {}),
      }, this.now());
      const findings = validateRouteStopSet(next, patterns);
      if (findings.some((finding) => finding.severity === 'error')) throw new RouteStopValidationError(findings);
      result.undo = { routeId: preview.routeId, scenarioId: preview.scenarioId, before: stored, writtenUpdatedAt: next.updatedAt, patternCount: plan.affectedPatterns.length };
      result.set = next;
      return { ...current, routeStopSets: (current.routeStopSets ?? []).map((set) => set.id === stored.id ? next : set) };
    });
    this.stopCopyUndo = result.undo;
    return result.set!;
  }

  /** The stop copy that "Undo last stop copy" would reverse, if any. */
  getStopCopyUndo(): { routeId: string; patternCount: number } | undefined {
    return this.stopCopyUndo ? { routeId: this.stopCopyUndo.routeId, patternCount: this.stopCopyUndo.patternCount } : undefined;
  }

  /** Restores the Route's stop set from before the last stop copy, only while the stored set still has the timestamp the copy wrote. */
  async undoStopCopy(): Promise<RouteStopSet | undefined> {
    const undo = this.stopCopyUndo;
    if (!undo) throw new Error('There is no stop copy to undo.');
    this.stopCopyUndo = undefined;
    const result: { set?: RouteStopSet } = {};
    await this.updateScenarioRecords(undo.scenarioId, (current) => {
      const stored = (current.routeStopSets ?? []).find((set) => set.routeId === undo.routeId);
      if (!stored || stored.updatedAt !== undo.writtenUpdatedAt) throw new Error(STOP_COPY_UNDO_REFUSED);
      const restored = withUpdatedAt(undo.before, this.now());
      result.set = restored;
      return { ...current, routeStopSets: (current.routeStopSets ?? []).map((set) => set.id === stored.id ? restored : set) };
    });
    return result.set;
  }

  private describeStopPlacementPlan(plan: StopPlacementPlan, scope: { scenarioId: string; routeId: string; excludedPatternIds: string[]; copyCandidates: string[]; patterns: RoutePattern[]; nodes: Node[]; draft: RoutePattern; set?: RouteStopSet }): StopPlacementPreview {
    const nodeName = (nodeId: string) => { const node = scope.nodes.find((candidate) => candidate.id === nodeId); return node?.shortName || node?.name || 'Unnamed point'; };
    const patternNames: Record<string, string> = {};
    const segmentLabels: Record<string, string[]> = {};
    // The draft is last so that its unsaved name and points win over a saved record with the same id.
    for (const pattern of [...scope.patterns, scope.draft]) {
      patternNames[pattern.id] = pattern.name;
      const points = [...pattern.points].sort((left, right) => left.sequence - right.sequence);
      segmentLabels[pattern.id] = points.slice(1).map((point, index) => `${nodeName(points[index].nodeId)} → ${nodeName(point.nodeId)}`);
    }
    const byName = (left: string, right: string) => (patternNames[left] ?? '').localeCompare(patternNames[right] ?? '', undefined, { numeric: true, sensitivity: 'base' }) || left.localeCompare(right);
    const copyCandidates = plan.mode === 'copyToOthers'
      ? [...scope.copyCandidates].sort(byName).map((patternId) => ({ patternId, included: !scope.excludedPatternIds.includes(patternId) }))
      : [];
    // Only the stops that a change or a skip names are looked up.
    const stopById = new Map((scope.set?.stops ?? []).map((stop) => [stop.id, stop] as const));
    const stopNames: Record<string, string> = {};
    const named = [...plan.changes.flatMap((change) => [...change.previous, ...change.next]), ...plan.skips.flatMap((skip) => (skip.candidates ?? []).flatMap((candidate) => candidate.entries))];
    for (const entry of named) {
      const stop = stopById.get(entry.stopId);
      if (stop) stopNames[stop.id] = stop.name;
    }
    const nodeNames: Record<string, string> = {};
    for (const item of [...plan.codeChanges, ...plan.codeSkips, ...plan.locationChanges, ...plan.locationSkips, ...plan.nameChanges, ...plan.nameSkips]) nodeNames[item.nodeId] = scope.nodes.find((node) => node.id === item.nodeId)?.name || 'Unnamed point';
    return { ...plan, scenarioId: scope.scenarioId, routeId: scope.routeId, excludedPatternIds: plan.mode === 'copyToOthers' ? scope.excludedPatternIds : [], copyCandidates, patternNames, segmentLabels, stopNames, nodeNames };
  }

  private describeSegmentDistancePlan(plan: SegmentDistancePlan, scope:{ scenarioId: string; routeId: string; excludedPatternIds: string[]; copyCandidates: string[]; patterns: RoutePattern[]; nodes: Node[]; draft: RoutePattern }): SegmentDistancePreview {
    const nodeName = (nodeId: string) => { const node = scope.nodes.find((candidate) => candidate.id === nodeId); return node?.shortName || node?.name || 'Unnamed point'; };
    const patternNames: Record<string, string> = {};
    const segmentLabels: Record<string, string[]> = {};
    // The draft is last so that its unsaved name and points win over a saved record with the same id.
    for (const pattern of [...scope.patterns, scope.draft]) {
      patternNames[pattern.id] = pattern.name;
      const points = [...pattern.points].sort((left, right) => left.sequence - right.sequence);
      segmentLabels[pattern.id] = points.slice(1).map((point, index) => `${nodeName(points[index].nodeId)} → ${nodeName(point.nodeId)}`);
    }
    const byName = (left: string, right: string) => (patternNames[left] ?? '').localeCompare(patternNames[right] ?? '', undefined, { numeric: true, sensitivity: 'base' }) || left.localeCompare(right);
    const copyCandidates = plan.mode === 'copyToOthers'
      ? [...scope.copyCandidates].sort(byName).map((patternId) => ({ patternId, included: !scope.excludedPatternIds.includes(patternId) }))
      : [];
    return { ...plan, scenarioId: scope.scenarioId, routeId: scope.routeId, excludedPatternIds: plan.mode === 'copyToOthers' ? scope.excludedPatternIds : [], copyCandidates, patternNames, segmentLabels };
  }

  private async recordsForPattern(patternId: string): Promise<ScenarioRecords> {
    const pattern = await this.repository.getPattern(patternId);
    if (!pattern) throw new Error('Pattern not found.');
    const records = await this.repository.getScenarioRecords(pattern.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    return records;
  }

  private planPatternDeletion(records: ScenarioRecords, patternId: string): { impact: PatternDeletionImpact; next: ScenarioRecords; routeId: string } {
    const pattern = records.patterns.find((candidate) => candidate.id === patternId);
    if (!pattern) throw new Error('Pattern not found.');
    const profiles = records.runtimeProfiles.filter((profile) => profile.patternId === patternId);
    const assignments = records.runtimeAssignments.filter((assignment) => assignment.patternId === patternId);
    const generationSets = records.generationSets.filter((set) => set.patternId === patternId);
    const trips = records.trips.filter((trip) => trip.patternId === patternId);
    const tripIds = new Set(trips.map((trip) => trip.id));
    const affectedBlocks = records.blocks.filter((block) => block.activities.some((activity) => activity.type === 'revenueTrip' && tripIds.has(activity.tripId)));
    const placements = (records.routeStopSets ?? []).flatMap((set) => set.placementsByPatternId[patternId] ?? []);
    const impact: PatternDeletionImpact = {
      patternId,
      runtimeProfileCount: profiles.length,
      runtimeAssignmentCount: assignments.length,
      tripCount: trips.length,
      affectedBlockCount: affectedBlocks.length,
      stopPlacementCount: placements.length,
      reviewToken: fingerprint({ pattern, profiles, assignments, generationSets, trips, blocks: affectedBlocks, placements }),
    };
    // Decision 0079: the pattern's placements go; stops that no other pattern uses are pruned with them.
    const routeStopSets = records.routeStopSets
      ? pruneRouteStopSets(records.routeStopSets.map((set) => {
        const { [patternId]: _removedPlacements, ...placementsByPatternId } = set.placementsByPatternId;
        return { ...set, placementsByPatternId };
      }), { routes: records.routes, patterns: records.patterns.filter((candidate) => candidate.id !== patternId) })
      : undefined;
    const next: ScenarioRecords = {
      ...records,
      patterns: records.patterns.filter((candidate) => candidate.id !== patternId),
      runtimeProfiles: records.runtimeProfiles.filter((profile) => profile.patternId !== patternId),
      runtimeAssignments: records.runtimeAssignments.filter((assignment) => assignment.patternId !== patternId),
      generationSets: records.generationSets.filter((set) => set.patternId !== patternId),
      trips: records.trips.filter((trip) => trip.patternId !== patternId),
      blocks: adjustBlockReferences(records.blocks, [...tripIds]).blocks,
      ...(routeStopSets ? { routeStopSets } : {}),
    };
    return { impact, next, routeId: pattern.routeId };
  }

  validate(aggregate: RouteDefinitionAggregate): ValidationFinding[] { return validateRouteDefinition(aggregate); }
  getSegmentMiles(pattern: RoutePattern, pointIndex: number): number { return getSegmentMiles(pattern, pointIndex); }
  /** Produces the project JSON backup and records that a backup was exported now, so the screen can say when the last one was made. */
  async exportProject(projectId: string): Promise<string> {
    const payload = await this.backup.exportProject(projectId);
    this.protection?.recordBackupExported(projectId);
    return payload;
  }
  async importProject(payload: string, options: ProjectImportOptions = {}): Promise<Project> { return this.save(() => this.backup.importProject(payload, 'copy', options)); }
  /**
   * Exports route-level records for the route currently open in the workspace.
   * Blocks are included only when they reference one of the selected route's
   * trips, so a future multi-route scenario does not export unrelated blocks.
   */
  exportCsv(aggregate: RouteDefinitionAggregate, records?: ScenarioRecords): CsvFile[] {
    const routeId = aggregate.route.id;
    const profiles = records?.runtimeProfiles.filter((profile) => profile.routeId === routeId) ?? [];
    const generationSets = records?.generationSets.filter((set) => set.routeId === routeId) ?? [];
    const trips = records?.trips.filter((trip) => trip.routeId === routeId) ?? [];
    const tripIds = new Set(trips.map((trip) => trip.id));
    const blocks = records?.blocks.filter((block) => block.activities.some((activity) => activity.type === 'revenueTrip' && tripIds.has(activity.tripId))) ?? [];
    return [
      { suffix: 'routes', contents: routeCsv(aggregate.route) },
      { suffix: 'nodes', contents: nodesCsv(aggregate.nodes) },
      { suffix: 'patterns', contents: patternsCsv(aggregate.patterns) },
      { suffix: 'pattern-points', contents: patternPointsCsv(aggregate.patterns) },
      { suffix: 'runtime-bands', contents: runtimeBandsCsv(profiles) },
      { suffix: 'generation-sets', contents: generationSetsCsv(generationSets) },
      { suffix: 'trips', contents: tripsCsv(trips, records?.tripProfiles ?? []) },
      { suffix: 'scheduled-points', contents: scheduledPointsCsv(trips) },
      { suffix: 'blocks', contents: blocksCsv(blocks, records?.tripProfiles ?? []) },
      { suffix: 'block-activities', contents: blockActivitiesCsv(blocks) },
    ];
  }

  /** Current authoritative export surface for the revised Trips workflow. */
  exportAuthoritativeCsv(aggregate: RouteDefinitionAggregate, records?: ScenarioRecords): CsvFile[] {
    const routeId = aggregate.route.id;
    const profiles = records?.runtimeProfiles.filter((profile) => profile.routeId === routeId) ?? [];
    const trips = records?.trips.filter((trip) => trip.routeId === routeId) ?? [];
    const tripIds = new Set(trips.map((trip) => trip.id));
    const blocks = records?.blocks.filter((block) => block.activities.some((activity) => activity.type === 'revenueTrip' && tripIds.has(activity.tripId))) ?? [];
    const directions = (aggregate.directions ?? []).filter((direction) => direction.routeId === routeId);
    return [
      { suffix: 'routes', contents: routeCsv(aggregate.route) },
      { suffix: 'nodes', contents: nodesCsv(aggregate.nodes) },
      { suffix: 'directions', contents: directionsCsv(directions) },
      { suffix: 'direction-columns', contents: directionColumnsCsv(directions) },
      { suffix: 'patterns', contents: patternsCsv(aggregate.patterns) },
      { suffix: 'pattern-points', contents: patternPointsCsv(aggregate.patterns) },
      { suffix: 'runtime-bands', contents: runtimeBandsCsv(profiles) },
      { suffix: 'trips', contents: authoritativeTripsCsv(trips, records?.tripProfiles ?? []) },
      { suffix: 'scheduled-points', contents: scheduledPointsCsv(trips) },
      { suffix: 'blocks', contents: blocksCsv(blocks, records?.tripProfiles ?? []) },
      { suffix: 'block-activities', contents: blockActivitiesCsv(blocks) },
    ];
  }

  async listRuntimeProfiles(routeId: string, patternId?: string): Promise<RuntimeProfile[]> {
    return this.repository.listRuntimeProfiles(routeId, patternId);
  }
  async listDirections(routeId: string): Promise<RouteDirection[]> { return this.repository.listDirections(routeId); }
  async listRuntimeAssignments(scenarioId: string, serviceDayId?: string, patternId?: string): Promise<RuntimeAssignment[]> {
    return this.repository.listRuntimeAssignments(scenarioId, serviceDayId, patternId);
  }
  async createDefaultRuntimeProfile(pattern: RoutePattern, name = 'Default'): Promise<RuntimeProfile> {
    const profile: RuntimeProfile = {
      id: newId(), scenarioId: pattern.scenarioId, routeId: pattern.routeId, patternId: pattern.id, name: name.trim(),
      calculationMethod: routeRuntimeCalculationMethod(await this.repository.listRuntimeProfiles(pattern.routeId)),
      calculationRevision: 0,
      bands: [{ id: newId(), label: 'All service', sequence: 0, startTime: 0, endTime: 30 * 60 * 60, segmentRuntimeSeconds: Array(Math.max(0, pattern.points.length - 1)).fill(0) }],
      ...metadata(this.now()),
    };
    return this.save(async () => { await this.repository.saveRuntimeProfile(profile); return profile; });
  }
  /**
   * Saves one profile. Every profile of a Route uses one calculation method (Decision 0045): a profile that changes its method changes
   * the method of every profile of the Route in the same write (as `setRouteRuntimeCalculationMethod` does); any other profile is saved
   * with the method the Route's other profiles use.
   */
  async saveRuntimeProfile(profile: RuntimeProfile): Promise<RuntimeProfile> {
    this.segmentRuntimeUndo = undefined;
    const aggregate = await this.repository.getRouteDefinition(profile.routeId);
    const pattern = aggregate?.patterns.find((item) => item.id === profile.patternId);
    if (!pattern || !aggregate) throw new Error('The selected pattern is no longer available.');
    const previous = await this.repository.getRuntimeProfile(profile.id);
    const others = (await this.repository.listRuntimeProfiles(profile.routeId)).filter((item) => item.id !== profile.id);
    const methodChanged = previous !== undefined && (previous.calculationMethod ?? 'singleBand') !== (profile.calculationMethod ?? 'singleBand');
    const method = methodChanged || !others.length ? profile.calculationMethod : routeRuntimeCalculationMethod(others);
    const normalized = withRuntimeCalculationRevision(previous, withUpdatedAt(normalizeRuntimeProfile({ ...profile, ...(method ? { calculationMethod: method } : {}) }), this.now()));
    const errors = validateRuntimeProfile(normalized, pattern).filter((finding) => finding.severity === 'error');
    if (errors.length) throw new Error('Review the runtime profile before saving it.');
    if (!methodChanged || !others.length) return this.save(async () => { await this.repository.saveRuntimeProfile(normalized); return normalized; });
    await this.updateScenarioRecords(aggregate.route.scenarioId, (current) => this.withRouteRuntimeCalculationMethod({ ...current, runtimeProfiles: current.runtimeProfiles.map((item) => item.id === normalized.id ? normalized : item) }, profile.routeId, normalized.calculationMethod ?? 'singleBand').records);
    return normalized;
  }

  /** What changing the Route's calculation method to `method` changes: the profiles whose method changes and the Trips calculated from them. */
  async getRouteRuntimeCalculationMethodImpact(routeId: string, method: RuntimeCalculationMethod): Promise<{ profileCount: number; tripCount: number }> {
    const aggregate = await this.repository.getRouteDefinition(routeId);
    if (!aggregate) throw new Error('The selected route is no longer available.');
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    const { changedProfileIds, tripCount } = this.withRouteRuntimeCalculationMethod(records, routeId, method);
    return { profileCount: changedProfileIds.length, tripCount };
  }

  /**
   * Gives every Runtime profile of the Route the calculation method `method`, in one write. A profile whose method changes gets the next
   * calculation revision, so the Trips calculated from it are reported as having changed runtimes; saved Trip times are not rewritten.
   */
  async setRouteRuntimeCalculationMethod(routeId: string, method: RuntimeCalculationMethod): Promise<void> {
    this.segmentRuntimeUndo = undefined;
    const aggregate = await this.repository.getRouteDefinition(routeId);
    if (!aggregate) throw new Error('The selected route is no longer available.');
    const stored = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    if (!stored) throw new Error('The selected scenario is no longer available.');
    if (!this.withRouteRuntimeCalculationMethod(stored, routeId, method).changedProfileIds.length) return;
    await this.updateScenarioRecords(aggregate.route.scenarioId, (current) => this.withRouteRuntimeCalculationMethod(current, routeId, method).records);
  }

  private withRouteRuntimeCalculationMethod(records: ScenarioRecords, routeId: string, method: RuntimeCalculationMethod): { records: ScenarioRecords; changedProfileIds: string[]; tripCount: number } {
    const routeProfiles = records.runtimeProfiles.filter((profile) => profile.routeId === routeId);
    const { profiles, changedProfileIds } = unifyRouteRuntimeCalculationMethods(routeProfiles, this.now(), method);
    const changed = new Set(changedProfileIds);
    const byId = new Map(profiles.map((profile) => [profile.id, profile]));
    const tripCount = records.trips.filter((trip) => changed.has(trip.provenance.calculationSource?.runtimeProfileId ?? trip.provenance.runtimeProfileId ?? '')).length;
    return { records: changed.size ? { ...records, runtimeProfiles: records.runtimeProfiles.map((profile) => byId.get(profile.id) ?? profile) } : records, changedProfileIds, tripCount };
  }
  /** What "Copy segments to other patterns" would write from the stored profile; nothing is written (Decision 0049). */
  async previewSegmentRuntimeCopy(profileId: string, excludedProfileIds: string[] = [], bandPairs?: BandPairs): Promise<SegmentRuntimePreview> {
    return this.segmentRuntimePreview('copyToOthers', profileId, excludedProfileIds, bandPairs);
  }
  /** What "Fill from other patterns" would write into the stored profile; nothing is written. */
  async previewSegmentRuntimeFill(profileId: string, bandPairs?: BandPairs): Promise<SegmentRuntimePreview> {
    return this.segmentRuntimePreview('fillFromOthers', profileId, [], bandPairs);
  }

  /** What "Use this value for…" would write (Decision 0075 item 5); nothing is written. Applied and undone like a segment copy. */
  async previewSegmentValueCopy(request: ValueCopyRequest): Promise<SegmentRuntimePreview> {
    const profile = await this.repository.getRuntimeProfile(request.sourceProfileId);
    if (!profile) throw new Error('The selected runtime profile is no longer available.');
    const records = await this.repository.getScenarioRecords(profile.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    return this.describeSegmentRuntimePlan(records, 'valueCopy', request.sourceProfileId, [], undefined, request);
  }

  private async segmentRuntimePreview(mode: SegmentRuntimePlan['mode'], profileId: string, excludedProfileIds: string[], bandPairs?: BandPairs): Promise<SegmentRuntimePreview> {
    const profile = await this.repository.getRuntimeProfile(profileId);
    if (!profile) throw new Error('The selected runtime profile is no longer available.');
    const records = await this.repository.getScenarioRecords(profile.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    return this.describeSegmentRuntimePlan(records, mode, profileId, excludedProfileIds, bandPairs);
  }

  private planSegmentRuntimes(records: ScenarioRecords, mode: SegmentRuntimePlan['mode'], profileId: string, excludedProfileIds: string[], bandPairs?: BandPairs, valueCopy?: ValueCopyRequest): { plan: SegmentRuntimePlan; open: RuntimeProfile; routePatterns: RoutePattern[]; routeProfiles: RuntimeProfile[]; bandPairs: BandPairs } {
    const open = records.runtimeProfiles.find((profile) => profile.id === profileId);
    if (!open) throw new Error('The selected runtime profile is no longer available.');
    const routePatterns = records.patterns.filter((pattern) => pattern.routeId === open.routeId);
    const routeProfiles = records.runtimeProfiles.filter((profile) => profile.routeId === open.routeId);
    const pairs = bandPairs ?? defaultBandPairs(open, qualifyingProfiles(open, routeProfiles, records.runtimeAssignments));
    const input = { openProfile: open, patterns: routePatterns, profiles: routeProfiles, assignments: records.runtimeAssignments, excludedProfileIds, bandPairs: pairs };
    const plan = mode === 'valueCopy' ? planValueCopy({ request: valueCopy!, patterns: routePatterns, profiles: routeProfiles }) : mode === 'copyToOthers' ? planCopyToOthers(input) : planFillFromOthers(input);
    return { plan, open, routePatterns, routeProfiles, bandPairs: pairs };
  }

  private describeSegmentRuntimePlan(records: ScenarioRecords, mode: SegmentRuntimePlan['mode'], profileId: string, excludedProfileIds: string[], bandPairs?: BandPairs, valueCopy?: ValueCopyRequest): SegmentRuntimePreview {
    const { plan, open, routePatterns, routeProfiles, bandPairs: pairs } = this.planSegmentRuntimes(records, mode, profileId, excludedProfileIds, bandPairs, valueCopy);
    const nodeName = (nodeId: string) => { const node = records.nodes.find((candidate) => candidate.id === nodeId); return node?.shortName || node?.name || 'Unnamed point'; };
    const patternNames: Record<string, string> = {};
    const profileNames: Record<string, string> = {};
    const bandRanges: Record<string, string> = {};
    const segmentLabels: Record<string, string[]> = {};
    const bandsByProfileId: Record<string, { id: string; label: string; startTime: number; endTime: number }[]> = {};
    const patternIdByProfileId: Record<string, string> = {};
    for (const profile of routeProfiles) {
      patternIdByProfileId[profile.id] = profile.patternId;
      bandsByProfileId[profile.id] = [...profile.bands].sort((left, right) => left.startTime - right.startTime || left.endTime - right.endTime).map((band) => ({ id: band.id, label: band.label, startTime: band.startTime, endTime: band.endTime }));
      const pattern = routePatterns.find((candidate) => candidate.id === profile.patternId);
      profileNames[profile.id] = profile.name;
      if (pattern) {
        patternNames[pattern.id] = pattern.name;
        const points = [...pattern.points].sort((left, right) => left.sequence - right.sequence);
        segmentLabels[profile.id] = points.slice(1).map((point, index) => `${nodeName(points[index].nodeId)} → ${nodeName(point.nodeId)}`);
      }
      for (const band of profile.bands) bandRanges[band.id] = `${formatServiceTime(band.startTime, band.startTime % 60 !== 0)}–${formatServiceTime(band.endTime, band.endTime % 60 !== 0)}`;
    }
    const changed = new Set(plan.affectedProfiles.map((item) => item.profileId));
    const staleTripCountByProfileId: Record<string, number> = {};
    for (const profileIdWithChanges of changed) staleTripCountByProfileId[profileIdWithChanges] = records.trips.filter((trip) => (trip.provenance.calculationSource?.runtimeProfileId ?? trip.provenance.runtimeProfileId) === profileIdWithChanges).length;
    const excluded = mode === 'copyToOthers' ? excludedProfileIds : [];
    const others = routeProfiles.filter((profile) => profile.id !== open.id && profile.patternId !== open.patternId);
    const copyCandidates = mode === 'copyToOthers' ? qualifyingProfiles(open, others, records.runtimeAssignments).map((profile) => ({ profileId: profile.id, patternId: profile.patternId, included: !excluded.includes(profile.id) })) : [];
    return { ...plan, scenarioId: open.scenarioId, routeId: open.routeId, excludedProfileIds: excluded, copyCandidates, patternNames, profileNames, bandRanges, segmentLabels, bandsByProfileId, patternIdByProfileId, ...(valueCopy ? { valueCopy } : {}), staleTripCountByProfileId, bandPairs: pairs };
  }

  /**
   * Writes a confirmed preview. The plan is built again from the stored records inside the write (Decision 0036); if it no longer
   * matches the preview, nothing is written. Every changed profile gets the next calculation revision; saved Trip times are not rewritten.
   */
  async applySegmentRuntimePlan(preview: SegmentRuntimePreview): Promise<void> {
    if (!preview.changes.length) return;
    let undo: SegmentRuntimeUndo | undefined;
    await this.updateScenarioRecords(preview.scenarioId, (current) => {
      const { plan } = this.planSegmentRuntimes(current, preview.mode, preview.sourceProfileId, preview.excludedProfileIds, preview.bandPairs, preview.valueCopy);
      if (JSON.stringify(plan.changes) !== JSON.stringify(preview.changes)) throw new Error(SEGMENT_RUNTIME_PREVIEW_STALE);
      const now = this.now();
      const before = new Map(current.runtimeProfiles.map((profile) => [profile.id, profile]));
      const written = applySegmentRuntimePlan(current.runtimeProfiles, plan).map((profile) => {
        const previous = before.get(profile.id)!;
        const next = withRuntimeCalculationRevision(previous, withUpdatedAt(normalizeRuntimeProfile(profile), now));
        const pattern = current.patterns.find((candidate) => candidate.id === next.patternId);
        if (!pattern || validateRuntimeProfile(next, pattern).some((finding) => finding.severity === 'error')) throw new Error('Review the runtime profile before saving it.');
        return next;
      });
      undo = { routeId: preview.routeId, scenarioId: preview.scenarioId, before: written.map((profile) => before.get(profile.id)!), writtenRevisions: new Map(written.map((profile) => [profile.id, profile.calculationRevision ?? 0])) };
      const byId = new Map(written.map((profile) => [profile.id, profile]));
      return { ...current, runtimeProfiles: current.runtimeProfiles.map((profile) => byId.get(profile.id) ?? profile) };
    });
    this.segmentRuntimeUndo = undo;
  }

  /** The segment copy or fill that "Undo last segment copy" would reverse, if any. */
  getSegmentRuntimeUndo(): { routeId: string; profileCount: number } | undefined {
    return this.segmentRuntimeUndo ? { routeId: this.segmentRuntimeUndo.routeId, profileCount: this.segmentRuntimeUndo.before.length } : undefined;
  }

  /** Restores the profiles of the last segment copy or fill, only if none has been changed since. The revisions increase again. */
  async undoSegmentRuntimePlan(): Promise<void> {
    const undo = this.segmentRuntimeUndo;
    if (!undo) throw new Error('There is no segment copy to undo.');
    this.segmentRuntimeUndo = undefined;
    await this.updateScenarioRecords(undo.scenarioId, (current) => {
      const now = this.now();
      const restored = undo.before.map((previous) => {
        const stored = current.runtimeProfiles.find((profile) => profile.id === previous.id);
        if (!stored || (stored.calculationRevision ?? 0) !== undo.writtenRevisions.get(previous.id)) throw new Error(SEGMENT_RUNTIME_UNDO_REFUSED);
        const next = withRuntimeCalculationRevision(stored, withUpdatedAt(normalizeRuntimeProfile({ ...previous, calculationRevision: stored.calculationRevision }), now));
        const pattern = current.patterns.find((candidate) => candidate.id === next.patternId);
        if (!pattern || validateRuntimeProfile(next, pattern).some((finding) => finding.severity === 'error')) throw new Error(SEGMENT_RUNTIME_UNDO_REFUSED);
        return next;
      });
      const byId = new Map(restored.map((profile) => [profile.id, profile]));
      return { ...current, runtimeProfiles: current.runtimeProfiles.map((profile) => byId.get(profile.id) ?? profile) };
    });
  }

  async renameRuntimeProfile(profileId: string, name: string): Promise<RuntimeProfile> {
    const profile = await this.repository.getRuntimeProfile(profileId);
    if (!profile) throw new Error('The selected runtime profile is no longer available.');
    return this.saveRuntimeProfile({ ...profile, name: name.trim() });
  }
  async assignRuntimeProfile(scenarioId: string, patternId: string, serviceDayId: string, runtimeProfileId: string): Promise<RuntimeAssignment> {
    const existing = (await this.repository.listRuntimeAssignments(scenarioId, serviceDayId, patternId))[0];
    const assignment: RuntimeAssignment = existing
      ? withUpdatedAt({ ...existing, runtimeProfileId }, this.now())
      : { id: newId(), scenarioId, patternId, serviceDayId, runtimeProfileId, ...metadata(this.now()) };
    return this.save(async () => { await this.repository.saveRuntimeAssignment(assignment); return assignment; });
  }
  async copyRuntimeProfile(profileId: string, name: string): Promise<RuntimeProfile> {
    this.segmentRuntimeUndo = undefined;
    const source = await this.repository.getRuntimeProfile(profileId);
    if (!source) throw new Error('The selected runtime profile is no longer available.');
    const copy = copyRuntimeProfile(source, { name }, this.now());
    return this.save(async () => { await this.repository.saveRuntimeProfile(copy); return copy; });
  }

  /**
   * Provision an initial Default profile only when no profile exists for the pattern, and one assignment for each standard Service day
   * that has none. The check and the writes happen in one repository transaction, so two calls at once (the Trips tab loads twice on
   * its first visit) cannot both create a profile or an assignment. A call that finds everything in place writes nothing and
   * publishes no save status.
   */
  async ensureDefaultRuntimeProfile(pattern: RoutePattern): Promise<{ profile: RuntimeProfile; assignments: RuntimeAssignment[] }> {
    const stored = await this.repository.getScenarioRecords(pattern.scenarioId);
    if (!stored) throw new Error('The selected scenario is no longer available.');
    const unchanged = this.provisionDefaultRuntime(stored, pattern);
    if (unchanged.records === stored) return { profile: unchanged.profile, assignments: unchanged.assignments };
    let provisioned = unchanged;
    await this.updateScenarioRecords(pattern.scenarioId, (current) => { provisioned = this.provisionDefaultRuntime(current, pattern); return provisioned.records; });
    return { profile: provisioned.profile, assignments: provisioned.assignments };
  }

  /** The records after the Default profile and standard-day assignments of one Pattern are in place; the same object when they already are. */
  private provisionDefaultRuntime(records: ScenarioRecords, pattern: RoutePattern): { records: ScenarioRecords; profile: RuntimeProfile; assignments: RuntimeAssignment[] } {
    const now = this.now();
    const expected = Math.max(0, pattern.points.length - 1);
    const profiles = records.runtimeProfiles.filter((candidate) => candidate.routeId === pattern.routeId && candidate.patternId === pattern.id);
    let profile = profiles.find((candidate) => candidate.name.trim().toLowerCase() === 'default') ?? profiles[0];
    let runtimeProfiles = records.runtimeProfiles;
    if (!profile) {
      profile = {
        id: newId(), scenarioId: pattern.scenarioId, routeId: pattern.routeId, patternId: pattern.id, name: 'Default',
        calculationMethod: routeRuntimeCalculationMethod(records.runtimeProfiles.filter((candidate) => candidate.routeId === pattern.routeId)),
        calculationRevision: 0,
        bands: [{ id: newId(), label: 'All service', sequence: 0, startTime: 0, endTime: 30 * 60 * 60, segmentRuntimeSeconds: Array(expected).fill(0) }],
        ...metadata(now),
      };
      runtimeProfiles = [...runtimeProfiles, profile];
    } else if (profile.bands.some((band) => band.segmentRuntimeSeconds.length !== expected)) {
      const storedPattern = records.patterns.find((candidate) => candidate.id === pattern.id);
      if (!storedPattern) throw new Error('The selected pattern is no longer available.');
      const resized = withRuntimeCalculationRevision(profile, withUpdatedAt(normalizeRuntimeProfile({ ...profile, bands: profile.bands.map((band) => ({ ...band, segmentRuntimeSeconds: [...band.segmentRuntimeSeconds.slice(0, expected), ...Array(Math.max(0, expected - band.segmentRuntimeSeconds.length)).fill(0)] })) }), now));
      if (validateRuntimeProfile(resized, storedPattern).some((finding) => finding.severity === 'error')) throw new Error('Review the runtime profile before saving it.');
      const resizedId = profile.id;
      profile = resized;
      runtimeProfiles = runtimeProfiles.map((candidate) => candidate.id === resizedId ? resized : candidate);
    }
    const assignments: RuntimeAssignment[] = [];
    const created: RuntimeAssignment[] = [];
    for (const day of sortServiceDays(records.serviceDays).filter((candidate) => candidate.kind === 'weekday' || candidate.kind === 'saturday' || candidate.kind === 'sunday' || candidate.kind === 'holiday')) {
      const existing = records.runtimeAssignments.find((assignment) => assignment.patternId === pattern.id && assignment.serviceDayId === day.id);
      if (existing) { assignments.push(existing); continue; }
      const assignment: RuntimeAssignment = { id: newId(), scenarioId: pattern.scenarioId, patternId: pattern.id, serviceDayId: day.id, runtimeProfileId: profile.id, ...metadata(now) };
      assignments.push(assignment);
      created.push(assignment);
    }
    if (runtimeProfiles === records.runtimeProfiles && !created.length) return { records, profile, assignments };
    return { records: { ...records, runtimeProfiles, runtimeAssignments: [...records.runtimeAssignments, ...created] }, profile, assignments };
  }

  /** Deletes the profile only if the stored data still matches the review (`getRuntimeProfileDeletionImpact`) that `reviewToken` came from. */
  async deleteRuntimeProfile(profileId: string, replacementProfileId: string | undefined, reviewToken: string): Promise<void> {
    this.segmentRuntimeUndo = undefined;
    const review = await this.runtimeProfileDeletionReview(profileId);
    assertReviewCurrent('runtime profile', reviewToken, review.reviewToken);
    if (review.referencingTrips.length) throw new RuntimeProfileTripReferenceError(profileId, review.referencingTrips.map((trip) => trip.id));
    if (review.assigned.length && !replacementProfileId) throw new RuntimeProfileDeletionError(profileId, review.assigned.map((assignment) => assignment.id), review.assigned.map((assignment) => assignment.serviceDayId));
    if (replacementProfileId) {
      if (replacementProfileId === profileId) throw new Error('Choose a different replacement runtime profile.');
      const replacement = await this.repository.getRuntimeProfile(replacementProfileId);
      if (!replacement || replacement.scenarioId !== review.profile.scenarioId || replacement.routeId !== review.profile.routeId || replacement.patternId !== review.profile.patternId) throw new Error('Replacement runtime profile must belong to the same pattern.');
    }
    await this.save(() => this.repository.deleteRuntimeProfile(profileId, replacementProfileId));
  }
  async getRuntimeProfileDeletionImpact(profileId: string): Promise<RuntimeProfileDeletionImpact> {
    const review = await this.runtimeProfileDeletionReview(profileId);
    return { profileId, assignmentCount: review.assigned.length, tripCount: review.referencingTrips.length, reviewToken: review.reviewToken };
  }
  /** The profile, the assignments that name it, and the Trips that record it as their source: what a deletion of the profile touches. */
  private async runtimeProfileDeletionReview(profileId: string) {
    const profile = await this.repository.getRuntimeProfile(profileId);
    if (!profile) throw new Error('The selected runtime profile is no longer available.');
    const [assignments, records] = await Promise.all([
      this.repository.listRuntimeAssignments(profile.scenarioId, undefined, profile.patternId),
      this.repository.getScenarioRecords(profile.scenarioId),
    ]);
    const assigned = assignments.filter((assignment) => assignment.runtimeProfileId === profileId);
    const referencingTrips = (records?.trips ?? []).filter((trip) => trip.provenance.runtimeProfileId === profileId || trip.provenance.calculationSource?.runtimeProfileId === profileId);
    return { profile, assigned, referencingTrips, reviewToken: fingerprint({ profile: [profile], assignments: assigned, trips: referencingTrips }) };
  }
  /** Every Service day that uses the profile, in the canonical Weekday, Saturday, Sunday, Holiday order (02R-AC18). */
  async listRuntimeProfileServiceDays(profileId: string): Promise<ServiceDayDefinition[]> {
    const profile = await this.repository.getRuntimeProfile(profileId);
    if (!profile) throw new Error('The selected runtime profile is no longer available.');
    const [assignments, records] = await Promise.all([
      this.repository.listRuntimeAssignments(profile.scenarioId, undefined, profile.patternId),
      this.repository.getScenarioRecords(profile.scenarioId),
    ]);
    const dayIds = new Set(assignments.filter((assignment) => assignment.runtimeProfileId === profileId).map((assignment) => assignment.serviceDayId));
    return sortServiceDays((records?.serviceDays ?? []).filter((day) => dayIds.has(day.id)));
  }
  async reverseCopyRuntimeProfile(profileId: string, sourcePatternId: string, targetPatternId: string, name: string): Promise<RuntimeProfile> {
    this.segmentRuntimeUndo = undefined;
    const source = await this.repository.getRuntimeProfile(profileId);
    if (!source) throw new Error('The selected runtime profile is no longer available.');
    const aggregate = await this.repository.getRouteDefinition(source.routeId);
    const sourcePattern = aggregate?.patterns.find((pattern) => pattern.id === sourcePatternId);
    const targetPattern = aggregate?.patterns.find((pattern) => pattern.id === targetPatternId);
    if (!sourcePattern || !targetPattern) throw new Error('Select an available source and reverse pattern.');
    const copy = reverseCopyRuntimeProfile(source, sourcePattern, targetPattern, name, this.now());
    return this.save(async () => { await this.repository.saveRuntimeProfile(copy); return copy; });
  }
  async validateRuntimeProfile(profile: RuntimeProfile, pattern: RoutePattern): Promise<ValidationFinding[]> {
    return validateRuntimeProfile(profile, pattern);
  }

  /**
   * What deleting a Route removes and changes, computed once for the review and for the deletion so the two cannot disagree.
   * The Route's Trips leave the Blocks that used them, and the Route's Nodes leave the pull-out, pull-in, and deadhead activities
   * that name them; the Blocks stay. The review token covers the Route's own records and every Block that changes.
   */
  private planRouteDeletion(records: ScenarioRecords, routeId: string): { impact: RouteDeletionImpact; next: ScenarioRecords } {
    const patternIds = new Set(records.patterns.filter((pattern) => pattern.routeId === routeId).map((pattern) => pattern.id));
    const profileIds = new Set(records.runtimeProfiles.filter((profile) => profile.routeId === routeId).map((profile) => profile.id));
    const removedTrips = records.trips.filter((trip) => trip.routeId === routeId);
    const nodeIds = new Set(records.nodes.filter((node) => node.routeId === routeId).map((node) => node.id));
    const revenueAdjusted = adjustBlockReferences(records.blocks, removedTrips.map((trip) => trip.id));
    const nonRevenueAdjusted = removeNonRevenueActivitiesForNodes(revenueAdjusted.blocks, nodeIds);
    const removedConnectionActivityCount = records.blocks.reduce((count, block, index) => count + block.activities.filter((activity) => activity.type !== 'revenueTrip').length - revenueAdjusted.blocks[index].activities.filter((activity) => activity.type !== 'revenueTrip').length, 0);
    const changedBlockIds = new Set([...revenueAdjusted.adjustments.map((adjustment) => adjustment.blockId), ...nonRevenueAdjusted.affectedBlockIds]);
    const removed = {
      route: records.routes.filter((route) => route.id === routeId),
      nodes: records.nodes.filter((node) => node.routeId === routeId),
      directions: (records.directions ?? []).filter((direction) => direction.routeId === routeId),
      patterns: records.patterns.filter((pattern) => pattern.routeId === routeId),
      runtimeProfiles: records.runtimeProfiles.filter((profile) => profile.routeId === routeId),
      runtimeAssignments: records.runtimeAssignments.filter((assignment) => patternIds.has(assignment.patternId) || profileIds.has(assignment.runtimeProfileId)),
      generationSets: records.generationSets.filter((set) => set.routeId === routeId),
      trips: removedTrips,
      changedBlocks: records.blocks.filter((block) => changedBlockIds.has(block.id)),
      plannedFrequencies: (records.plannedFrequencies ?? []).filter((plan) => plan.routeId === routeId),
      routeStopSets: (records.routeStopSets ?? []).filter((set) => set.routeId === routeId),
    };
    const impact: RouteDeletionImpact = {
      routeId,
      reviewToken: fingerprint(removed),
      nodeCount: nodeIds.size,
      directionCount: removed.directions.length,
      patternCount: patternIds.size,
      runtimeProfileCount: profileIds.size,
      runtimeAssignmentCount: removed.runtimeAssignments.length,
      generationSetCount: removed.generationSets.length,
      tripCount: removedTrips.length,
      affectedBlockCount: changedBlockIds.size,
      removedBlockActivityCount: revenueAdjusted.adjustments.reduce((count, adjustment) => count + adjustment.removedTripIds.length, 0),
      removedNonRevenueActivityCount: removedConnectionActivityCount + nonRevenueAdjusted.removedActivityCount,
      plannedFrequencyCount: removed.plannedFrequencies.length,
      routeStopCount: removed.routeStopSets.reduce((count, set) => count + set.stops.length, 0),
      routeEstimateFactorCount: (records.costingAssumptions?.routeEstimateFactors ?? []).filter((entry) => entry.routeId === routeId).length,
    };
    const next: ScenarioRecords = {
      ...records,
      ...(records.plannedFrequencies ? { plannedFrequencies: records.plannedFrequencies.filter((plan) => plan.routeId !== routeId) } : {}),
      ...(records.routeStopSets ? { routeStopSets: records.routeStopSets.filter((set) => set.routeId !== routeId) } : {}),
      routes: records.routes.filter((route) => route.id !== routeId),
      nodes: records.nodes.filter((node) => node.routeId !== routeId),
      patterns: records.patterns.filter((pattern) => pattern.routeId !== routeId),
      directions: (records.directions ?? []).filter((direction) => direction.routeId !== routeId),
      runtimeProfiles: records.runtimeProfiles.filter((profile) => profile.routeId !== routeId),
      runtimeAssignments: records.runtimeAssignments.filter((assignment) => !patternIds.has(assignment.patternId) && !profileIds.has(assignment.runtimeProfileId)),
      generationSets: records.generationSets.filter((set) => set.routeId !== routeId),
      trips: records.trips.filter((trip) => trip.routeId !== routeId),
      blocks: nonRevenueAdjusted.blocks,
    };
    return { impact, next };
  }

  private async recordsForRoute(routeId: string): Promise<ScenarioRecords> {
    const aggregate = await this.repository.getRouteDefinition(routeId);
    if (!aggregate) throw new Error('The selected route is no longer available.');
    const records = await this.repository.getScenarioRecords(aggregate.route.scenarioId);
    if (!records) throw new Error('The selected scenario is no longer available.');
    return records;
  }

  private aggregateFromRecords(records: ScenarioRecords, routeId: string): RouteDefinitionAggregate {
    const route = records.routes.find((candidate) => candidate.id === routeId);
    if (!route) throw new Error('The selected route is no longer available.');
    const directions = (records.directions ?? []).filter((direction) => direction.routeId === routeId);
    return {
      route,
      nodes: records.nodes.filter((node) => node.routeId === routeId),
      patterns: records.patterns.filter((pattern) => pattern.routeId === routeId),
      ...(directions.length ? { directions } : {}),
    };
  }

  private routeEditSignature(records: ScenarioRecords, routeId: string) {
    const aggregate = this.aggregateFromRecords(records, routeId);
    const profileIds = new Set(records.runtimeProfiles.filter((profile) => profile.routeId === routeId).map((profile) => profile.id));
    const tripIds = new Set(records.trips.filter((trip) => trip.routeId === routeId).map((trip) => trip.id));
    const nodeIds = new Set(aggregate.nodes.map((node) => node.id));
    const namesRouteNode = (activity: BlockActivity) => activity.type !== 'revenueTrip' && ((activity.fromNodeId !== undefined && nodeIds.has(activity.fromNodeId)) || (activity.toNodeId !== undefined && nodeIds.has(activity.toNodeId)));
    return JSON.stringify({
      aggregate,
      profiles: records.runtimeProfiles.filter((profile) => profileIds.has(profile.id)),
      assignments: records.runtimeAssignments.filter((assignment) => profileIds.has(assignment.runtimeProfileId) || aggregate.patterns.some((pattern) => pattern.id === assignment.patternId)),
      trips: records.trips.filter((trip) => tripIds.has(trip.id)),
      // Blocks that a Node edit can change: those with this Route's Trips and those with a pull-out, pull-in, or deadhead at this Route's Nodes.
      blocks: records.blocks.filter((block) => block.activities.some((activity) => (activity.type === 'revenueTrip' && tripIds.has(activity.tripId)) || namesRouteNode(activity))),
      generationSets: records.generationSets.filter((set) => set.routeId === routeId),
      // Decision 0079: the review states how many stops move or are removed, so a stop edit after the review expires it.
      routeStopSets: (records.routeStopSets ?? []).filter((set) => set.routeId === routeId),
    });
  }

  private takePreview(token: string, kind: StoredRouteEditPreview['kind']) {
    const preview = this.routeEditPreviews.get(token);
    this.routeEditPreviews.delete(token);
    if (!preview || preview.kind !== kind) throw new RouteEditPreviewExpiredError();
    return preview;
  }

  private mergeImpacts(impacts: PatternServiceImpact[]): PatternServiceImpact {
    const unique = (values: string[]) => [...new Set(values)];
    return {
      profileIds: unique(impacts.flatMap((impact) => impact.profileIds)),
      assignmentIds: unique(impacts.flatMap((impact) => impact.assignmentIds)),
      tripIds: unique(impacts.flatMap((impact) => impact.tripIds)),
      blockIds: unique(impacts.flatMap((impact) => impact.blockIds)),
      generationSetIds: unique(impacts.flatMap((impact) => impact.generationSetIds)),
    };
  }

  private managedAggregate(records: ScenarioRecords, routeId: string) {
    const aggregate = this.aggregateFromRecords(records, routeId);
    return { ...aggregate, directions: ensureManagedDirections(aggregate.directions ?? [], aggregate.route.scenarioId, aggregate.route.id, this.now()) };
  }

  private basicPatternFindings(pattern: RoutePattern, aggregate: RouteDefinitionAggregate): ValidationFinding[] {
    const findings = validatePattern(normalizePattern(pattern), aggregate.nodes);
    if (!pattern.directionId || !(aggregate.directions ?? []).some((direction) => direction.id === pattern.directionId)) {
      findings.push({ ruleId: 'pattern.directionRequired', severity: 'error', entityType: 'pattern', entityId: pattern.id, field: 'directionId', messageKey: 'pattern.directionRequired' });
    }
    return findings;
  }

  private buildPatternPreview(records: ScenarioRecords, routeId: string, savedPatternId: string | undefined, proposedPattern: RoutePattern): Omit<PatternChangePreview, 'previewToken'> {
    const aggregate = this.managedAggregate(records, routeId);
    const saved = savedPatternId ? aggregate.patterns.find((pattern) => pattern.id === savedPatternId) : undefined;
    if (savedPatternId && !saved) throw new Error('The selected Pattern is no longer available.');
    const proposed = normalizePattern({ ...proposedPattern, routeId, scenarioId: aggregate.route.scenarioId });
    const findings = this.basicPatternFindings(proposed, aggregate);
    const candidatePatterns = saved
      ? aggregate.patterns.map((pattern) => pattern.id === saved.id ? proposed : pattern)
      : [...aggregate.patterns, proposed];
    const reconciled = reconcileRouteTimetables(aggregate, candidatePatterns, this.now());
    const points = describePatternPointChange(saved, proposed);
    const classification = reconciled.conflict ? 'invalid' : findings.some((finding) => finding.severity === 'error') ? 'invalid' : classifyPatternEdit(saved, proposed);
    const impact = getPatternServiceImpact(saved?.id ?? proposed.id, records.runtimeProfiles, records.runtimeAssignments, records.trips, records.blocks, records.generationSets);
    const reconciledProposed = reconciled.patterns.find((pattern) => pattern.id === proposed.id) ?? proposed;
    const stops = this.stopReconciliationCounts(records, saved ? [{ saved, next: reconciledProposed }] : []);
    return {
      kind: 'pattern',
      classification,
      proposedPattern: reconciledProposed,
      addedPointIds: points.added,
      removedPointIds: points.removed,
      nodeChangedPointIds: points.nodeChanged,
      affectedColumns: reconciled.directions.reduce((count, direction) => count + direction.columns.length, 0),
      impact,
      requiresReset: classification === 'reset',
      stopsMovedCount: stops.movedCount,
      stopsRemovedCount: stops.removedCount,
      ...(reconciled.conflict ? { conflict: reconciled.conflict } : {}),
      findings,
    };
  }

  private buildNodePreview(records: ScenarioRecords, routeId: string, proposedNodes: Node[]): Omit<NodeChangePreview, 'previewToken'> {
    const aggregate = this.managedAggregate(records, routeId);
    const normalizedNodes = proposedNodes.map((node) => ({ ...node, routeId, scenarioId: aggregate.route.scenarioId }));
    const currentIds = new Set(aggregate.nodes.map((node) => node.id));
    const proposedIds = new Set(normalizedNodes.map((node) => node.id));
    const deletedNodeIds = aggregate.nodes.filter((node) => !proposedIds.has(node.id)).map((node) => node.id);
    const addedNodeIds = normalizedNodes.filter((node) => !currentIds.has(node.id)).map((node) => node.id);
    const nodeFindings: ValidationFinding[] = normalizedNodes.flatMap((node) => !node.name.trim() ? [{ ruleId: 'node.nameRequired', severity: 'error' as const, entityType: 'node', entityId: node.id, field: 'name', messageKey: 'node.nameRequired' }] : []);
    const candidatePatterns = aggregate.patterns.map((pattern) => normalizePattern({ ...pattern, points: pattern.points.filter((point) => !deletedNodeIds.includes(point.nodeId)) }));
    const affected = aggregate.patterns.filter((pattern) => pattern.points.some((point) => deletedNodeIds.includes(point.nodeId)));
    const patternsBelowMinimum = candidatePatterns.filter((pattern) => pattern.points.length < 2).map((pattern) => pattern.id);
    const findings = [
      ...nodeFindings,
      ...candidatePatterns.flatMap((pattern) => patternsBelowMinimum.includes(pattern.id)
        ? [{ ruleId: 'node.deleteLeavesPatternTooShort', severity: 'error' as const, entityType: 'pattern', entityId: pattern.id, field: 'points', messageKey: 'node.deleteLeavesPatternTooShort' }]
        : this.basicPatternFindings(pattern, { ...aggregate, nodes: normalizedNodes })),
    ];
    const reconciled = reconcileRouteTimetables({ ...aggregate, nodes: normalizedNodes }, candidatePatterns, this.now());
    const impacts = affected.map((pattern) => getPatternServiceImpact(pattern.id, records.runtimeProfiles, records.runtimeAssignments, records.trips, records.blocks, records.generationSets));
    const nonRevenue = removeNonRevenueActivitiesForNodes(records.blocks, new Set(deletedNodeIds));
    const stops = this.stopReconciliationCounts(records, affected.flatMap((pattern) => {
      const next = candidatePatterns.find((candidate) => candidate.id === pattern.id);
      return next ? [{ saved: pattern, next }] : [];
    }));
    return {
      kind: 'nodes',
      classification: findings.some((finding) => finding.severity === 'error') || reconciled.conflict ? 'invalid' : deletedNodeIds.length ? 'deterministic' : 'metadata',
      addedNodeIds,
      deletedNodeIds,
      affectedPatternIds: affected.map((pattern) => pattern.id),
      patternsBelowMinimum,
      impact: this.mergeImpacts(impacts),
      nonRevenueImpact: { blockIds: nonRevenue.affectedBlockIds, removedActivityCount: nonRevenue.removedActivityCount },
      requiresReset: false,
      stopsMovedCount: stops.movedCount,
      stopsRemovedCount: stops.removedCount,
      ...(reconciled.conflict ? { conflict: reconciled.conflict } : {}),
      findings,
    };
  }

  private rebalanceDependentService(records: ScenarioRecords, savedById: Map<string, RoutePattern>, nextById: Map<string, RoutePattern>) {
    const structuralPatternIds = [...savedById.keys()].filter((id) => {
      const saved = savedById.get(id)!;
      const next = nextById.get(id)!;
      const change = describePatternPointChange(saved, next);
      return change.added.length > 0 || change.removed.length > 0;
    });
    const profiles = records.runtimeProfiles.map((profile) => structuralPatternIds.includes(profile.patternId)
      ? rebalanceRuntimeProfile(profile, savedById.get(profile.patternId)!, nextById.get(profile.patternId)!, this.now())
      : profile);
    const previousProfileById = new Map(records.runtimeProfiles.map((profile) => [profile.id, profile]));
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    const trips = records.trips.map((trip) => structuralPatternIds.includes(trip.patternId)
      ? rebalanceTripForPattern(trip, savedById.get(trip.patternId)!, nextById.get(trip.patternId)!, profileById, this.now(), previousProfileById)
      : trip);
    return { runtimeProfiles: profiles, trips };
  }

  private applyPatternChange(records: ScenarioRecords, routeId: string, savedPatternId: string | undefined, proposedPattern: RoutePattern, mode: RouteEditMode): ScenarioRecords {
    const aggregate = this.managedAggregate(records, routeId);
    const saved = savedPatternId ? aggregate.patterns.find((pattern) => pattern.id === savedPatternId) : undefined;
    const proposed = normalizePattern({ ...proposedPattern, routeId, scenarioId: aggregate.route.scenarioId });
    const candidates = saved ? aggregate.patterns.map((pattern) => pattern.id === saved.id ? proposed : pattern) : [...aggregate.patterns, proposed];
    const reconciled = reconcileRouteTimetables(aggregate, candidates, this.now());
    if (reconciled.conflict) throw new RouteEditValidationError([], reconciled.conflict.message);
    const nextPatterns = records.patterns.map((pattern) => pattern.routeId === routeId ? reconciled.patterns.find((candidate) => candidate.id === pattern.id) ?? pattern : pattern);
    if (!saved) nextPatterns.push(reconciled.patterns.find((pattern) => pattern.id === proposed.id) ?? proposed);
    let next: ScenarioRecords = { ...records, patterns: nextPatterns, directions: [...(records.directions ?? []).filter((direction) => direction.routeId !== routeId), ...reconciled.directions] };
    const stopChanges: Array<{ saved: RoutePattern; next: RoutePattern }> = [];
    if (saved) {
      const nextPattern = reconciled.patterns.find((pattern) => pattern.id === saved.id)!;
      stopChanges.push({ saved, next: nextPattern });
      const classification = classifyPatternEdit(saved, nextPattern);
      if (classification === 'reset' && mode === 'reset') {
        const reset = resetPatternService(saved.id, next.runtimeProfiles, next.runtimeAssignments, next.trips, next.blocks, next.generationSets);
        next = { ...next, runtimeProfiles: reset.runtimeProfiles, runtimeAssignments: reset.runtimeAssignments, trips: reset.trips, blocks: reset.blocks, generationSets: reset.generationSets };
      } else {
        const rebalanced = this.rebalanceDependentService(next, new Map([[saved.id, saved]]), new Map([[saved.id, nextPattern]]));
        next = { ...next, ...rebalanced };
      }
    }
    // Decision 0079 section 4.6: stops follow their points in the same write, in reset mode too.
    return this.reconcileRouteStopSets(next, stopChanges);
  }

  private applyNodeChanges(records: ScenarioRecords, routeId: string, proposedNodes: Node[], _mode: RouteEditMode): ScenarioRecords {
    const aggregate = this.managedAggregate(records, routeId);
    const nodes = proposedNodes.map((node) => ({ ...node, routeId, scenarioId: aggregate.route.scenarioId }));
    const kept = new Set(nodes.map((node) => node.id));
    const deleted = new Set(aggregate.nodes.filter((node) => !kept.has(node.id)).map((node) => node.id));
    const candidates = aggregate.patterns.map((pattern) => normalizePattern({ ...pattern, points: pattern.points.filter((point) => !deleted.has(point.nodeId)) }));
    const reconciled = reconcileRouteTimetables({ ...aggregate, nodes }, candidates, this.now());
    if (reconciled.conflict) throw new RouteEditValidationError([], reconciled.conflict.message);
    const savedById = new Map(aggregate.patterns.filter((pattern) => candidates.some((candidate) => candidate.id === pattern.id && candidate.points.length !== pattern.points.length)).map((pattern) => [pattern.id, pattern]));
    const nextById = new Map(reconciled.patterns.filter((pattern) => savedById.has(pattern.id)).map((pattern) => [pattern.id, pattern]));
    const nextPatterns = records.patterns.map((pattern) => pattern.routeId === routeId ? reconciled.patterns.find((candidate) => candidate.id === pattern.id) ?? pattern : pattern);
    const rebalanced = this.rebalanceDependentService(records, savedById, nextById);
    // A pull-out, pull-in, or deadhead that names a deleted Node cannot stay; its Block does.
    const blocks = removeNonRevenueActivitiesForNodes(records.blocks, deleted).blocks;
    const next: ScenarioRecords = {
      ...records,
      blocks,
      nodes: [...records.nodes.filter((node) => node.routeId !== routeId), ...nodes],
      patterns: nextPatterns,
      directions: [...(records.directions ?? []).filter((direction) => direction.routeId !== routeId), ...reconciled.directions],
      ...rebalanced,
    };
    // Decision 0079 section 4.6: a Node deletion applies the same rules to every pattern it shortens.
    return this.reconcileRouteStopSets(next, [...savedById.values()].flatMap((saved) => {
      const nextPattern = nextById.get(saved.id);
      return nextPattern ? [{ saved, next: nextPattern }] : [];
    }));
  }

  /** Decision 0079 item 10. How many stops the given pattern edits would move or remove, summed over the changed patterns. */
  private stopReconciliationCounts(records: ScenarioRecords, changes: Array<{ saved: RoutePattern; next: RoutePattern }>): { movedCount: number; removedCount: number } {
    return changes.reduce((counts, change) => {
      const placements = (records.routeStopSets ?? []).flatMap((set) => set.placementsByPatternId[change.saved.id] ?? []);
      if (placements.length === 0) return counts;
      const result = reconcilePlacements(change.saved, change.next, placements);
      return { movedCount: counts.movedCount + result.movedCount, removedCount: counts.removedCount + result.removedCount };
    }, { movedCount: 0, removedCount: 0 });
  }

  /**
   * Decision 0079 section 4.6. Replaces the placements of each changed pattern with their reconciled placements, sets the timestamp of a set
   * that changed, and prunes what the next records no longer use. Returns `next` unchanged when the Scenario has no stop sets.
   */
  private reconcileRouteStopSets(next: ScenarioRecords, changes: Array<{ saved: RoutePattern; next: RoutePattern }>): ScenarioRecords {
    if (!next.routeStopSets) return next;
    const now = this.now();
    const sets = next.routeStopSets.map((set) => {
      let placementsByPatternId = set.placementsByPatternId;
      let codesByPatternId = set.timepointStopCodesByPatternId;
      let locationsByPatternId = set.timepointLocationsByPatternId;
      let namesByPatternId = set.timepointStopNamesByPatternId;
      let linesByPatternId = set.linesByPatternId;
      for (const change of changes) {
        const placements = set.placementsByPatternId[change.saved.id];
        if (placements) {
          const reconciled = reconcilePlacements(change.saved, change.next, placements).placements;
          if (JSON.stringify(reconciled) !== JSON.stringify(placements)) placementsByPatternId = { ...placementsByPatternId, [change.saved.id]: reconciled };
        }
        // Decision 0080: a timepoint stop ID goes with its point, and when the point is moved to another Node.
        const codes = set.timepointStopCodesByPatternId?.[change.saved.id];
        if (codes) {
          const reconciled = reconcileTimepointStopCodes(change.saved, change.next, codes).codes;
          if (JSON.stringify(reconciled) !== JSON.stringify(codes)) codesByPatternId = { ...codesByPatternId, [change.saved.id]: reconciled };
        }
        // Decision 0085: a timepoint location goes with its point, exactly as a timepoint stop ID does. An emptied entry is pruned below.
        const locations = set.timepointLocationsByPatternId?.[change.saved.id];
        if (locations) {
          const reconciled = reconcileTimepointLocations(change.saved, change.next, locations).locations;
          if (JSON.stringify(reconciled) !== JSON.stringify(locations)) locationsByPatternId = { ...locationsByPatternId, [change.saved.id]: reconciled };
        }
        // Decision 0092: a timepoint stop name goes with its point, by the same rule as a timepoint stop ID. An emptied entry is pruned below.
        const names = set.timepointStopNamesByPatternId?.[change.saved.id];
        if (names) {
          const reconciled = reconcileTimepointStopNames(change.saved, change.next, names).names;
          if (JSON.stringify(reconciled) !== JSON.stringify(names)) namesByPatternId = { ...namesByPatternId, [change.saved.id]: reconciled };
        }
        // Decision 0101: a segment keeps its line only while it is between the same two points on the same Nodes. An emptied entry is pruned below.
        const line = set.linesByPatternId?.[change.saved.id];
        if (line) {
          const reconciled = reconcilePatternLine(change.saved, change.next, line);
          if (Object.keys(reconciled).length !== Object.keys(line).length) linesByPatternId = { ...linesByPatternId, [change.saved.id]: reconciled };
        }
      }
      return placementsByPatternId === set.placementsByPatternId && codesByPatternId === set.timepointStopCodesByPatternId && locationsByPatternId === set.timepointLocationsByPatternId && namesByPatternId === set.timepointStopNamesByPatternId && linesByPatternId === set.linesByPatternId
        ? set
        : withUpdatedAt({ ...set, placementsByPatternId, ...(codesByPatternId ? { timepointStopCodesByPatternId: codesByPatternId } : {}), ...(locationsByPatternId ? { timepointLocationsByPatternId: locationsByPatternId } : {}), ...(namesByPatternId ? { timepointStopNamesByPatternId: namesByPatternId } : {}), ...(linesByPatternId ? { linesByPatternId } : {}) }, now);
    });
    return { ...next, routeStopSets: pruneRouteStopSets(sets, { routes: next.routes, patterns: next.patterns }) };
  }

  /** Applies a change to the stored Scenario records inside the write, so a caller's older copy is never written back. */
  private async updateScenarioRecords(scenarioId: string, change: (current: ScenarioRecords) => ScenarioRecords): Promise<ScenarioRecords> {
    return this.save(() => this.repository.updateScenarioRecords(scenarioId, change));
  }
  private async saveScenarioRecords(records: ScenarioRecords): Promise<ScenarioRecords> {
    await this.save(() => this.repository.saveScenarioRecords(records));
    return records;
  }
  private async saveAggregate(aggregate: RouteDefinitionAggregate): Promise<RouteDefinitionAggregate> {
    await this.save(() => this.repository.saveRouteDefinition(aggregate));
    return aggregate;
  }
  private async save<T>(operation: () => Promise<T>): Promise<T> {
    return this.saveStatus.run(operation);
  }
}

export type RouteDefinitionApplication = Pick<RouteDefinitionService,
  | 'getSaveStatus'
  | 'subscribeToSaveStatus'
  | 'getLocalDataProtection'
  | 'subscribeToLocalDataProtection'
  | 'loadWorkspace'
  | 'createProject'
  | 'renameProject'
  | 'getProjectDeletionImpact'
  | 'deleteProject'
  | 'createScenario'
  | 'renameScenario'
  | 'renameScenarioById'
  | 'duplicateScenario'
  | 'duplicateScenarioById'
  | 'getScenarioDeletionImpact'
  | 'deleteScenario'
  | 'addRoute'
  | 'duplicateRoute'
  | 'getRouteDeletionImpact'
  | 'deleteRoute'
  | 'updateServiceDay'
  | 'addServiceDay'
  | 'updateRouteOwnCounts'
  | 'updateRoute'
  | 'renameDirection'
  | 'previewNodeChanges'
  | 'commitNodeChanges'
  | 'previewPatternChange'
  | 'commitPatternChange'
  | 'createPatternDraft'
  | 'duplicatePatternDraft'
  | 'reversePatternDraft'
  | 'getNodeDeletionImpact'
  | 'getPatternDeletionImpact'
  | 'deletePattern'
  | 'validate'
  | 'getSegmentMiles'
  | 'exportProject'
  | 'importProject'
  | 'exportCsv'
  | 'exportAuthoritativeCsv'
  | 'listRuntimeProfiles'
  | 'listDirections'
  | 'listRuntimeAssignments'
  | 'createDefaultRuntimeProfile'
  | 'renameRuntimeProfile'
  | 'ensureDefaultRuntimeProfile'
  | 'saveRuntimeProfile'
  | 'getRouteRuntimeCalculationMethodImpact'
  | 'setRouteRuntimeCalculationMethod'
  | 'assignRuntimeProfile'
  | 'copyRuntimeProfile'
  | 'previewSegmentRuntimeCopy'
  | 'previewSegmentRuntimeFill'
  | 'previewSegmentValueCopy'
  | 'applySegmentRuntimePlan'
  | 'getSegmentRuntimeUndo'
  | 'undoSegmentRuntimePlan'
  | 'previewDistanceFill'
  | 'applyDistanceFill'
  | 'previewDistanceCopy'
  | 'applyDistanceCopy'
  | 'getDistanceUndo'
  | 'undoDistanceCopy'
  | 'getRouteStopSet'
  | 'saveRouteStops'
  | 'saveRouteStopRecords'
  | 'splitRouteStop'
  | 'splitSharedRouteStops'
  | 'deleteRouteStops'
  | 'mergeRouteStops'
  | 'previewStopScenarioCopies'
  | 'applyStopScenarioCopy'
  | 'previewStopFill'
  | 'applyStopFill'
  | 'previewStopCopy'
  | 'applyStopCopy'
  | 'getStopCopyUndo'
  | 'undoStopCopy'
  | 'reverseCopyRuntimeProfile'
  | 'deleteRuntimeProfile'
  | 'getRuntimeProfileDeletionImpact'
  | 'listRuntimeProfileServiceDays'
  | 'validateRuntimeProfile'
>;

export type { ScenarioRecords } from '../domain/project';
export type { RouteEditMode } from '../domain/safeRouteEditing';
