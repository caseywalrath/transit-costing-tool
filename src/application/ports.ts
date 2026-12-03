import type { Block, BlockingBlock, BlockingScenario, CostingAssumptions, CostingEstimateFactors, PlannedFrequency, Project, ProjectSnapshot, RouteDefinitionAggregate, RouteDirection, RoutePattern, RouteStopSet, RuntimeAssignment, RuntimeProfile, Scenario, ServiceDayDefinition, Trip, TripGenerationSet, TripProfile, ValidationFinding } from '../domain/types';
import type { RuntimeCopyPreview, TripCopyPreview } from '../domain/serviceDayCopy';
import type { ScenarioRecords } from '../domain/project';
import type { ActivityTextInput, BlockDeletionImpact, BlocksDeletionImpact, BlockSummary, BlockingActivityAddRequest, BlockingAssignmentRequest, BlockingCompatibility, BlockingScenarioCreateRequest, BlockingScenarioDeletionImpact, BlockingActivityEditRequest, BlockingTripsAssignmentRequest, BulkDeadheadRequest, MinimumLayoverRule, ParsedActivityInput, ParsedMinimumLayover } from '../domain/blocking';
import type { CostingAssumptionsInput, CostingCalculationContext, CostingCalculationResult, CostingFinding } from '../domain/costing';
import type { EstimatedCostingCalculationResult, EstimatedCostingContext } from '../domain/estimatedCosting';

export interface RouteDefinitionRepository {
  listProjects(): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  saveProject(project: Project): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
  listScenarios(projectId: string): Promise<Scenario[]>;
  saveScenario(scenario: Scenario): Promise<void>;
  getScenarioRecords(scenarioId: string): Promise<ScenarioRecords | undefined>;
  saveScenarioRecords(records: ScenarioRecords): Promise<void>;
  /**
   * Reads the stored records of one Scenario inside the write, applies `change` to them, and writes the result.
   * Callers use this instead of `saveScenarioRecords` when their own copy of the Scenario may be older than storage.
   * `change` must be synchronous. Returning the records it was given writes nothing. Rejects when the Scenario no longer exists.
   */
  updateScenarioRecords(scenarioId: string, change: (current: ScenarioRecords) => ScenarioRecords): Promise<ScenarioRecords>;
  /** Writes a reviewed route edit and all affected runtimes, trips, and blocks atomically. */
  commitRouteEdit(records: ScenarioRecords): Promise<void>;
  getRouteDefinition(routeId: string): Promise<RouteDefinitionAggregate | undefined>;
  saveRouteDefinition(aggregate: RouteDefinitionAggregate): Promise<void>;
  getPattern(id: string): Promise<RoutePattern | undefined>;
  /** Decision 0079. The stop set of one Route, or undefined when the Route has no stops. */
  getRouteStopSet(routeId: string): Promise<RouteStopSet | undefined>;
  listDirections(routeId: string): Promise<RouteDirection[]>;
  getProjectSnapshot(projectId: string): Promise<ProjectSnapshot | undefined>;
  saveProjectSnapshot(snapshot: ProjectSnapshot): Promise<void>;
  getRuntimeProfile(id: string): Promise<RuntimeProfile | undefined>;
  listRuntimeProfiles(routeId: string, patternId?: string): Promise<RuntimeProfile[]>;
  saveRuntimeProfile(profile: RuntimeProfile): Promise<void>;
  deleteRuntimeProfile(profileId: string, replacementProfileId?: string): Promise<void>;
  listRuntimeAssignments(scenarioId: string, serviceDayId?: string, patternId?: string): Promise<RuntimeAssignment[]>;
  saveRuntimeAssignment(assignment: RuntimeAssignment): Promise<void>;
}

export type BackupImportMode = 'replace' | 'copy' | 'reject';

/** How a backup import names the Project it writes. `name` applies to the copy mode only. */
export interface ProjectImportOptions {
  name?: string;
}

export interface BackupPort {
  exportProject(projectId: string): Promise<string>;
  importProject(payload: string, mode?: BackupImportMode, options?: ProjectImportOptions): Promise<Project>;
}

/** Why this tab may not write: another tab holds the write lock, or another tab upgraded the database under it. */
export type SessionReadOnlyReason = 'otherTab' | 'databaseUpgraded';

/** Only one browser tab at a time may write the local database. A read-only tab keeps reading but rejects every write. */
export interface SessionStatus {
  mode: 'active' | 'readOnly';
  reason?: SessionReadOnlyReason;
  /** Plain-language explanation, present when the tab is read-only. */
  message?: string;
}

export interface SessionStatusQueries {
  getSessionStatus(): SessionStatus;
  subscribeToSessionStatus(listener: (status: SessionStatus) => void): () => void;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveStatus {
  state: SaveState;
  updatedAt?: string;
  errorMessage?: string;
}

/**
 * Device-local facts about how well the local data is protected (review issue I-045, user decision 16). They are not project data:
 * they live beside the selection preferences, are never part of a backup, and nothing is calculated from them.
 */
export interface LocalDataProtection {
  /** When the planner last exported a project JSON backup (ISO time). Absent until the first export on this browser profile. */
  lastBackupExportedAt?: string;
  /** When each project was last exported as a JSON backup on this browser profile (Decision 0064), by project ID. Absent until the first export. */
  projectBackupExportedAt?: Record<string, string>;
  /** The browser's answer to the persistent-storage request: kept, refused, or no such request in this browser. Absent until asked. */
  persistentStorage?: 'granted' | 'denied' | 'unavailable';
  /** When that answer was recorded (ISO time). */
  persistentStorageCheckedAt?: string;
}

/** Read side of the local-data protection facts, for the screen that presents them. */
export interface LocalDataProtectionQueries {
  getLocalDataProtection(): LocalDataProtection;
  subscribeToLocalDataProtection(listener: (state: LocalDataProtection) => void): () => void;
}

/** Where the protection facts are kept on this device. Reads never throw; a missing or malformed record reads as empty. */
export interface LocalDataProtectionStore {
  load(): LocalDataProtection;
  save(state: LocalDataProtection): void;
}

/** The part of `navigator.storage` the application uses. Absent in browsers without the persistent-storage request. */
export interface StorageManagerPort {
  persist?(): Promise<boolean>;
  persisted?(): Promise<boolean>;
}

/** Historical generation-set ports. The pre-2R screens that used them are removed; the generationSets table and old backups still need them (decision 13). */
export interface TripGenerationRepository {
  getGenerationSet(id: string): Promise<TripGenerationSet | undefined>;
  listGenerationSets(serviceDayId: string, routeId?: string, patternId?: string): Promise<TripGenerationSet[]>;
  saveGenerationSet(set: TripGenerationSet): Promise<void>;
  listTrips(serviceDayId: string, generationSetId?: string): Promise<Trip[]>;
  getTrip(id: string): Promise<Trip | undefined>;
  saveTrips(trips: Trip[]): Promise<void>;
  listBlocks(serviceDayId: string): Promise<Block[]>;
  /** Historical atomic generation-set replacement. */
  replaceGenerationSet(set: TripGenerationSet, trips: Trip[], blocks: Block[]): Promise<void>;
  listRuntimeAssignments(scenarioId: string, serviceDayId?: string, patternId?: string): Promise<RuntimeAssignment[]>;
  getPattern(id: string): Promise<RoutePattern | undefined>;
  getRuntimeProfile(id: string): Promise<RuntimeProfile | undefined>;
  /** Added by the authoritative trip workflow; optional only for historical test doubles. */
  insertTripsAtomically?(trips: Trip[]): Promise<void>;
  saveTripChangesAtomically?(trips: Trip[], blocks?: Block[]): Promise<void>;
  /** Atomically removes trips and updates blocks from which their activities were removed. */
  deleteTripsAtomically?(tripIds: string[], blocks?: Block[]): Promise<void>;
  listTripProfiles?(scenarioId: string): Promise<import('../domain/types').TripProfile[]>;
  getTripProfile?(id: string): Promise<import('../domain/types').TripProfile | undefined>;
  saveTripProfile?(profile: import('../domain/types').TripProfile): Promise<void>;
  /** Atomically creates a Trip profile and its copied Trips. */
  copyTripProfileAtomically?(profile: import('../domain/types').TripProfile, trips: Trip[]): Promise<void>;
  deleteTripProfile?(profileId: string): Promise<void>;
  listTripsForProfile?(tripProfileId: string): Promise<Trip[]>;
  listBlocksForProfile?(tripProfileId: string): Promise<Block[]>;
  /** Package 3A structural service-day operations. Optional for historical test doubles. */
  getScenarioRecords?(scenarioId: string): Promise<ScenarioRecords | undefined>;
  commitRuntimeCopyAtomically?(preview: RuntimeCopyPreview): Promise<void>;
  replaceTripsForDayAtomically?(preview: TripCopyPreview): Promise<void>;
}

export interface TripTableImportPreview { context: { scenarioId: string; routeId: string; serviceDayId: string; directionId: string; tripProfileId: string }; rows: import('../domain/types').TripTableImportRow[]; trips: Trip[]; createdCount: number; updatedCount: number; findings: ValidationFinding[]; sourceSignature: string; }

/** Persistence contract for normalized Phase 4 Blocking records implemented by Package 4B repositories. */
export interface BlockingRepository {
  listBlockingScenarios(scenarioId: string): Promise<BlockingScenario[]>;
  getBlockingScenario(id: string): Promise<BlockingScenario | undefined>;
  saveBlockingScenario(scenario: BlockingScenario): Promise<void>;
  saveBlockingScenarioGraphAtomically(scenario: BlockingScenario, blocks: BlockingBlock[], expectedSourceSignature?: string, sourceBlockingScenarioId?: string): Promise<void>;
  deleteBlockingScenarioAtomically(scenarioId: string, sourceSignature: string): Promise<BlockingScenarioDeletionImpact>;
  listBlockingBlocks(blockingScenarioId: string, serviceDayId?: string): Promise<BlockingBlock[]>;
  getBlockingBlock(id: string): Promise<BlockingBlock | undefined>;
  saveBlockingBlocksAtomically(blocks: BlockingBlock[], sourceSignature: string, blockingScenarioId?: string): Promise<void>;
  /** Decision 0052. In one transaction, replaces the Blocking Scenario's Blocks of one service day with `blocks`. Other days are untouched. Refused when the Blocking Scenario changed since `expectedBlockingScenarioSignature` or when a Block belongs to another Blocking Scenario, Scenario, or service day. */
  replaceBlocksForDayAtomically(blockingScenarioId: string, serviceDayId: string, blocks: BlockingBlock[], expectedBlockingScenarioSignature: string): Promise<void>;
}

/** Decision 0055. What the "Build blocks automatically" dialog asks for. */
export interface AutoBlockingRequest {
  scenarioId: string; tripProfileId: string; name: string; rules: import('../domain/autoBlocking').AutoBlockingRules; sourceBlockingScenarioId?: string;
  /** Set to rebuild this existing automatically built Blocking Scenario in place: its Blocks on the chosen days are replaced, Blocks on other days are kept, and it takes `name`. Omitted, a new Blocking Scenario is created. */
  replaceBlockingScenarioId?: string;
}
/** Decision 0055. Everything the dialog needs to open: the Trip Profile's Patterns, defaults, days and the Blocking Scenarios rules can be read from. */
export interface AutoBlockingSetup {
  routes: import('../domain/types').Route[]; patterns: RoutePattern[]; nodes: import('../domain/types').Node[];
  patternGroups: Record<string, import('../domain/directions').DirectionGroup | undefined>;
  patternTripCounts: Record<string, number>;
  serviceDays: Array<{ day: ServiceDayDefinition; tripCount: number }>;
  milesIncompletePatternIds: string[];
  defaultRules: import('../domain/autoBlocking').AutoBlockingRules;
  /** "Automatic", made unique among the Scenario's Blocking Scenarios by adding " 2", " 3", and so on. */
  defaultName: string;
  /** Every Blocking Scenario of the Project with at least one Block, those of the current Scenario first. */
  sources: Array<{ blockingScenarioId: string; scenarioName: string; name: string; blockCount: number }>;
  /** Decision 0083: with `fillBlockingScenarioId`, the Trips of each service day that no Block of that Blocking Scenario holds. */
  unassignedTripCounts?: Record<string, number>;
}
export interface AutoBlockingPreview {
  result: import('../domain/autoBlocking').AutoBlockingResult;
  ruleFindings: import('../domain/types').ValidationFinding[];
  nameFindings: import('../domain/types').ValidationFinding[];
  check?: import('../domain/autoBlocking').AutoBlockingCheck;
  /** Decision 0081: with `replaceBlockingScenarioId`, the Blocks the rebuild replaces on each service day. */
  replacedBlockCountByServiceDayId?: Record<string, number>;
}
/** Decision 0083. Auto-block the unassigned Trips of an existing Blocking Scenario: new Blocks are added, stored Blocks are not changed. */
export interface AutoBlockingFillRequest {
  blockingScenarioId: string;
  rules: import('../domain/autoBlocking').AutoBlockingRules;
  /** The Blocking Scenario's source signature when the planner reviewed it. The write is refused when the Blocks changed since. */
  sourceSignature: string;
}
/** Decision 0083. `result` holds only the new Blocks; its day rows count new Blocks and placed Trips, and peak vehicles of all Blocks. */
export interface AutoBlockingFillPreview {
  result: import('../domain/autoBlocking').AutoBlockingResult;
  ruleFindings: import('../domain/types').ValidationFinding[];
}
export interface AutoBlockingStatus { record: import('../domain/autoBlocking').AutoBlockingRecord; editedBlockCount: number; blockCountChanged: boolean; summary: string }

/** A reviewed day copy: the preview and the Blocking Scenario token that `applyBlockingDayCopy` writes against. */
export interface BlockingDayCopyReview { preview: import('../domain/blockingDayCopy').BlockingDayCopyPreview; blockingScenarioSignature: string }

/** Behavior-oriented command contract consumed by the future Blocking workspace. */
export interface BlockingCommands {
  createBlockingScenario(request: BlockingScenarioCreateRequest): Promise<BlockingScenario>;
  /** The Trip Profile's first Blocking Scenario. When it has none, creates an empty one named "Default" (or "Default 2", and so on, when the name is taken) and returns it. */
  ensureDefaultBlockingScenario(scenarioId: string, tripProfileId: string): Promise<BlockingScenario>;
  /** Decision 0055. Builds the Blocks again on the server side, validates them, and saves a new Blocking Scenario with its `autoBlocking` record in one write. */
  createAutoBlockingScenario(request: AutoBlockingRequest): Promise<BlockingScenario>;
  /** Decision 0083. Builds Blocks from the Trips no Block holds on the chosen days and adds them in one atomic write. Stored Blocks are not changed. Refused when nothing would be built or the Blocks changed since `sourceSignature`. */
  fillUnassignedTrips(request: AutoBlockingFillRequest): Promise<{ blocks: BlockingBlock[] }>;
  renameBlockingScenario(blockingScenarioId: string, name: string, sourceSignature: string): Promise<BlockingScenario>;
  duplicateBlockingScenario(blockingScenarioId: string, targetName: string, sourceSignature: string): Promise<BlockingScenario>;
  deleteBlockingScenario(blockingScenarioId: string, sourceSignature: string): Promise<BlockingScenarioDeletionImpact>;
  createBlock(blockingScenarioId: string, serviceDayId: string, label: string, sourceSignature: string): Promise<BlockingBlock>;
  updateBlock(block: BlockingBlock, sourceSignature: string): Promise<BlockingBlock>;
  /** Decision 0081: removes one pull-out or pull-in. */
  removeBoundaryActivity(blockingScenarioId: string, blockId: string, activityId: string, sourceSignature: string): Promise<BlockingBlock>;
  /** Decision 0081: removes deadheads from one Block. */
  removeDeadheads(blockingScenarioId: string, blockId: string, activityIds: string[], sourceSignature: string): Promise<BlockingBlock>;
  deleteBlock(blockingScenarioId: string, blockId: string, sourceSignature: string): Promise<void>;
  /** Deletes several Blocks in one atomic write (Decision 0053). `sourceSignature` comes from `previewDeleteBlocks`. */
  deleteBlocks(blockingScenarioId: string, blockIds: string[], sourceSignature: string): Promise<void>;
  assignTrip(request: BlockingAssignmentRequest): Promise<{ blocks: BlockingBlock[]; findings: ValidationFinding[] }>;
  reassignTrips(request: import('../domain/blocking').BlockingBulkAssignmentRequest): Promise<{ blocks: BlockingBlock[]; findings: ValidationFinding[] }>;
  assignTripsToBlock(request: BlockingTripsAssignmentRequest): Promise<{ blocks: BlockingBlock[]; findings: ValidationFinding[] }>;
  removeTrip(blockingScenarioId: string, serviceDayId: string, tripId: string, sourceSignature: string): Promise<{ blocks: BlockingBlock[] }>;
  removeTrips(blockingScenarioId: string, serviceDayId: string, tripIds: string[], sourceSignature: string): Promise<{ blocks: BlockingBlock[] }>;
  editActivity(request: BlockingActivityEditRequest): Promise<BlockingBlock>;
  /** Adds a pull-out (first), a pull-in (last), or a deadhead (after `afterTripId`) to a Block. */
  addActivity(request: BlockingActivityAddRequest): Promise<BlockingBlock>;
  /** Gives every connection that ends at the deadhead's From Node and starts at its To Node the same deadhead. Refuses when no connection matches. */
  applyDeadheadToMatchingConnections(request: BulkDeadheadRequest): Promise<{ block: BlockingBlock; appliedCount: number }>;
  /** Moves a revenue Trip, with the deadhead after it, one Trip earlier (-1) or later (1). A move past either end changes nothing. */
  /** Decision 0052. Re-previews `review.preview.request`, refuses a stale or refusing preview, then replaces the target day's Blocks. */
  applyBlockingDayCopy(review: BlockingDayCopyReview): Promise<import('../domain/blockingDayCopy').BlockingDayCopyPreview>;
  moveTripGroup(blockingScenarioId: string, blockId: string, activityId: string, movement: -1 | 1, sourceSignature: string): Promise<BlockingBlock>;
  previewBulkBoundaryActivities(request: import('../domain/blocking').BulkBoundaryRequest): Promise<import('../domain/blocking').BulkBoundaryPreview>;
  applyBulkBoundaryActivities(request: import('../domain/blocking').BulkBoundaryRequest): Promise<import('../domain/blocking').BulkBoundaryPreview>;
  reorderActivities(blockingScenarioId: string, blockId: string, activityIds: string[], sourceSignature: string): Promise<BlockingBlock>;
}

/** Query contract exposes derived results without prescribing layout or interaction design. */
export interface BlockingQueries {
  listBlockingScenarios(scenarioId: string): Promise<BlockingScenario[]>;
  /** Decision 0055. The data the automatic-blocking dialog opens with. `preference` is the Blocking tab's minimum layover. */
  getAutoBlockingSetup(scenarioId: string, tripProfileId: string, preference?: import('../domain/blocking').MinimumLayoverRules, fillBlockingScenarioId?: string): Promise<AutoBlockingSetup>;
  /** Decision 0055. Builds in memory and writes nothing. With `sourceBlockingScenarioId` it also checks the rules against that Blocking Scenario's Blocks. */
  previewAutoBlocking(request: AutoBlockingRequest): Promise<AutoBlockingPreview>;
  /** Decision 0083. Builds the new Blocks of `fillUnassignedTrips` in memory and writes nothing. */
  previewFillUnassigned(request: Omit<AutoBlockingFillRequest, 'sourceSignature'>): Promise<AutoBlockingFillPreview>;
  /** Decision 0055. Reads rules from the Blocks of any Blocking Scenario of the Project, as a draft. Writes nothing. */
  measureAutoBlockingSource(scenarioId: string, tripProfileId: string, sourceBlockingScenarioId: string, draft: import('../domain/autoBlocking').AutoBlockingRules): Promise<import('../domain/autoBlocking').AutoBlockingMeasurement>;
  /** Decision 0055. The stored rules, how many Blocks were edited since the build, and a one-line rule summary. `undefined` when the Blocking Scenario was not built automatically. */
  getAutoBlockingStatus(blockingScenarioId: string): Promise<AutoBlockingStatus | undefined>;
  listBlockingBlocks(blockingScenarioId: string, serviceDayId?: string): Promise<BlockingBlock[]>;
  getBlockSummary(blockingScenarioId: string, blockId: string): Promise<BlockSummary | undefined>;
  getScenarioSummary(blockingScenarioId: string, serviceDayId?: string): Promise<import('../domain/blocking').BlockingSummary | undefined>;
  /** Layover % and Deadhead % of the given service days together, weighted by annual service days (Decision 0051). `undefined` when the Blocking Scenario is gone. */
  getEstimateFactorSummary(blockingScenarioId: string, serviceDays: ServiceDayDefinition[]): Promise<{ layoverPercent?: number; deadheadPercent?: number } | undefined>;
  classifyInsertion(blockingScenarioId: string, blockId: string, tripId: string, insertAt?: number, minimumLayover?: import('../domain/blocking').MinimumLayoverRules): Promise<BlockingCompatibility>;
  /** The compatibility of every listed Trip with one Block, from one read of the Trips and Patterns. Keyed by Trip id. */
  classifyInsertions(blockingScenarioId: string, blockId: string, tripIds: string[], insertAt?: number, minimumLayover?: import('../domain/blocking').MinimumLayoverRules): Promise<Map<string, BlockingCompatibility>>;
  /** Decision 0052. Reviews copying the Blocking Scenario's Blocks from the source service day onto the target day. Writes nothing. */
  previewBlockingDayCopy(request: import('../domain/blockingDayCopy').BlockingDayCopyRequest): Promise<BlockingDayCopyReview>;
  /** The Trips of the Route and service day that no Block of the Blocking Scenario holds. */
  listUnassignedTrips(blockingScenarioId: string, serviceDayId: string, routeId: string): Promise<Trip[]>;
  /** The first free "Block <n>" on the service day of the Blocking Scenario. */
  proposeBlockLabel(blockingScenarioId: string, serviceDayId: string): Promise<string>;
  /** What deleting the Block would remove. `sourceSignature` is the review token that `deleteBlock` takes. */
  previewDeleteBlock(blockingScenarioId: string, blockId: string): Promise<BlockDeletionImpact>;
  /** What deleting several Blocks would remove. `sourceSignature` is the review token that `deleteBlocks` takes. */
  previewDeleteBlocks(blockingScenarioId: string, blockIds: string[]): Promise<BlocksDeletionImpact>;
  /** What deleting the Blocking Scenario would remove. `sourceSignature` is the review token that `deleteBlockingScenario` takes. */
  previewDeleteBlockingScenario(blockingScenarioId: string): Promise<BlockingScenarioDeletionImpact>;
  /** Reads the minutes and miles typed for a pull-out, pull-in, or deadhead. Blank minutes are refused, not read as 0. */
  parseActivityInput(input: ActivityTextInput): ParsedActivityInput;
  /** Reads the minimum-layover rule typed in the dialog. A blank amount is refused, not read as 0. */
  parseMinimumLayover(mode: 'none' | MinimumLayoverRule['mode'], amount: string): ParsedMinimumLayover;
  /** Reads the minimum-layover rule typed for each direction. A blank amount in a direction with a rule is refused, not read as 0. */
  parseMinimumLayoverRules(input: Record<import('../domain/directions').DirectionGroup, import('../domain/blocking').MinimumLayoverRowInput>): import('../domain/blocking').ParsedMinimumLayoverRules;
  exportBlockingScenarioCsv(blockingScenarioId: string): Promise<Array<{ suffix: 'blocking-scenarios' | 'blocking-blocks' | 'blocking-activities' | 'blocking-summaries'; contents: string }>>;
}

/**
 * Where the Costing calculation context is read from, one source per kind of record. `listTrips` and `listPatterns` are called once per
 * build, however many Blocks there are, so a build costs a fixed number of reads (review issue I-044).
 */
export interface CostingContextSources {
  getScenario(scenarioId: string): Promise<Scenario | undefined>;
  listServiceDays(scenarioId: string): Promise<ServiceDayDefinition[]>;
  listBlockingScenarios(scenarioId: string): Promise<BlockingScenario[]>;
  listTripProfiles(scenarioId: string): Promise<TripProfile[]>;
  getTripProfile(tripProfileId: string): Promise<TripProfile | undefined>;
  /** Every saved Trip of the Scenario that belongs to the Trip Profile. */
  listTrips(scenarioId: string, tripProfileId: string): Promise<Trip[]>;
  listPatterns(scenarioId: string): Promise<RoutePattern[]>;
  listBlockingBlocks(blockingScenarioId: string): Promise<BlockingBlock[]>;
  /** Route names for the implied-service check (Decision 0062). Optional: without it Routes are shown by ID order without names. */
  listRoutes?(scenarioId: string): Promise<import('../domain/types').Route[]>;
  /** The directions of one Route (Decision 0093 item 5.1), which name its loops in the Vehicle requirement. Optional: without it loops are named "Loop {n}". */
  listRouteDirections?(routeId: string): Promise<RouteDirection[]>;
}

/** Read source contract needed to assemble a calculation without persisting derived costs. */
export interface CostingCalculationContextQueries {
  listBlockingScenarios(scenarioId: string): Promise<BlockingScenario[]>;
  listServiceDays(scenarioId: string): Promise<ServiceDayDefinition[]>;
  listTripProfiles(scenarioId: string): Promise<TripProfile[]>;
  /** The number of Blocks the Blocking Scenario holds. A Blocking Scenario with none is not offered as a cost basis. */
  countBlocks(blockingScenarioId: string): Promise<number>;
  getCostingCalculationContext(scenarioId: string, blockingScenarioId: string): Promise<CostingCalculationContext | undefined>;
  /** `undefined` when the Trip Profile is not the Scenario's. */
  getEstimatedCostingContext(scenarioId: string, tripProfileId: string): Promise<EstimatedCostingContext | undefined>;
  /** The Scenario's Routes (Decision 0077: a Route factor entry names a Route of the Scenario). `[]` when the sources do not read Routes. */
  listRoutes(scenarioId: string): Promise<import('../domain/types').Route[]>;
}

/** Decision 0051. A blocked basis is a Blocking Scenario; an estimated basis is a Trip Profile costed from running hours. */
export type CostBasis = { kind: 'blocked'; blockingScenarioId: string } | { kind: 'estimated'; tripProfileId: string };
export interface CostBasisOption { kind: CostBasis['kind']; id: string; name: string; tripProfileId: string; tripProfileName: string }
export type CostingResult = CostingCalculationResult | EstimatedCostingCalculationResult;

/**
 * Read boundary for planned frequencies (Decision 0058): at most one record per Route × Service day.
 * Plans are written only as part of the Scenario's records (`updateScenarioRecords` / `saveScenarioRecords`), so every write is one
 * transaction that can refuse a stale preview and is shown in the save status. Those writes refuse a plan that breaks the persistence rules
 * (`assertPlannedFrequencies`) and drop plans and measure-node entries whose Route, Service day, direction or node the same write removes.
 */
export interface PlannedFrequencyRepository {
  listPlannedFrequencies(scenarioId: string): Promise<PlannedFrequency[]>;
  getPlannedFrequency(routeId: string, serviceDayId: string): Promise<PlannedFrequency | undefined>;
}

/** Persistence boundary for one editable assumption set owned by a Scenario. */
export interface CostingAssumptionsRepository {
  getCostingAssumptions(scenarioId: string): Promise<CostingAssumptions | undefined>;
  saveCostingAssumptions(assumptions: CostingAssumptions): Promise<void>;
}

/** Application commands for the single Scenario-owned Costing assumptions record. */
export interface CostingCommands {
  loadAssumptions(scenarioId: string): Promise<CostingAssumptions | undefined>;
  /** Never changes the stored estimate factors; `saveEstimateFactors` does. */
  saveAssumptions(scenarioId: string, assumptions: CostingAssumptionsInput): Promise<CostingAssumptions>;
  /**
   * Saves the typed layover and deadhead factors of one Trip Profile (Decision 0062). Blank rows and rows of days outside the Scenario are
   * dropped; all-blank factors are saved as an empty set, so the Profile stops using the Scenario's shared factors. Entries of Trip Profiles
   * that no longer exist are dropped. `assumptionsIfNew` creates the assumptions record when the Scenario has none yet.
   */
  saveEstimateFactors(scenarioId: string, tripProfileId: string, factors: CostingEstimateFactors | undefined, assumptionsIfNew: CostingAssumptionsInput): Promise<CostingAssumptions>;
  /**
   * Decision 0077. Saves the typed layover and deadhead factors of one Route under one Trip Profile. Blank cells inherit the Trip Profile's
   * factors. An all-blank set removes the Route's entry. Entries of Trip Profiles and Routes that no longer exist are dropped.
   * `assumptionsIfNew` creates the assumptions record when the Scenario has none yet.
   */
  saveRouteEstimateFactors(scenarioId: string, tripProfileId: string, routeId: string, factors: CostingEstimateFactors | undefined, assumptionsIfNew: CostingAssumptionsInput): Promise<CostingAssumptions>;
}

/** Application query surface for the selected Blocking Scenario's derived cost estimate. */
export interface CostingQueries {
  listBlockingScenarios(scenarioId: string): Promise<BlockingScenario[]>;
  /** The Blocking Scenarios first, then every Trip Profile in name order. */
  listCostBases(scenarioId: string): Promise<CostBasisOption[]>;
  /** Decision 0093 item 1.2: whether the Blocking scenario is complete for the default cost basis. `false` when there is no context. */
  isBlockingScenarioComplete(scenarioId: string, blockingScenarioId: string): Promise<boolean>;
  /** The findings that make a set of assumptions unusable. Empty when they are valid. */
  validateAssumptions(assumptions: CostingAssumptionsInput): CostingFinding[];
  /** The total of the annual service-day counts and the limit it must stay within (Phase 5 plan, PL05-07). */
  summarizeServiceDays(serviceDays: ServiceDayDefinition[]): { total: number; maximum: number; exceedsMaximum: boolean };
  /** The service years the estimate covers: the first year of service and one more for each future year. */
  listServiceYears(assumptions: Pick<CostingAssumptionsInput, 'baseServiceYear' | 'futureYearCount'>): number[];
  /** A number of future years as the estimate accepts it: a whole number from 0 to the maximum. */
  normalizeFutureYearCount(value: number): number;
  calculateEstimate(request: {
    scenarioId: string;
    basis: CostBasis;
    assumptions: CostingAssumptionsInput;
  }): Promise<CostingResult | undefined>;
  exportEstimateCsv(request: {
    scenarioId: string;
    basis: CostBasis;
    assumptions: CostingAssumptionsInput;
  }): Promise<Array<{ suffix: string; contents: string }> | undefined>;
}

/** Decision 0081. What a covered command records. `keep` can decline a change the command made (for example a pattern save that changed no service). */
export interface ScenarioChangeRequest {
  kind: import('../domain/types').RestorePointKind;
  scenarioId: string;
  refs?: import('../domain/types').RestorePointRefs;
  extraNames?: Partial<import('../domain/types').RestorePointNames>;
  quantity?: number;
  detail?: string;
  restoredKind?: import('../domain/types').RestorePointKind;
  keep?: (change: import('../domain/types').RecordChange) => boolean;
  /**
   * FX8. Read the records before and after the command, and store the restore point once it has succeeded, instead of holding one
   * transaction around the command. For commands with long computations between their reads (a 480-trip regeneration), which IndexedDB
   * would otherwise commit early. A restore point still never exists without its change.
   */
  separate?: boolean;
}
/** Decision 0081. Runs a write and stores its restore point in the same transaction. */
export interface RestorePointRecorder {
  recordScenarioChange<T>(request: ScenarioChangeRequest, write: () => Promise<T>): Promise<T>;
  recordProjectDeletion<T>(projectId: string, write: () => Promise<T>): Promise<T>;
}
/** Decision 0081. The stored restore points. Listing never loads payloads. */
export interface RestorePointStore {
  listRestorePoints(): Promise<import('../domain/types').RestorePointSummary[]>;
  getRestorePointPayload(id: string): Promise<import('../domain/types').RestorePointPayload | undefined>;
  deleteRestorePoint(id: string): Promise<void>;
  keepNewest(count: number): Promise<void>;
  /** Called after a restore point is stored and its transaction has committed. */
  subscribeToRestorePoints(listener: (point: import('../domain/types').RestorePointSummary) => void): () => void;
}
