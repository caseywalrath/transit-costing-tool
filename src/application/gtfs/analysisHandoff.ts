// Routes sent by the Transit Analysis Tool (Decision 0098). Both applications are published at one web address, so they share the browser's
// storage. The other application stores the Routes as a GTFS feed under an id and opens this one with that id after the `#`.

import type { ScenarioRecords } from '../../domain/project';
import type { Named, SentName } from '../link/linkRecord';
import type { HandedProject } from '../link/linkService';

const ORDINARY_DAYS = ['weekday', 'saturday', 'sunday'] as const;
type AnnualDays = Record<(typeof ORDINARY_DAYS)[number], number>;

/** What the other application sent, ready for the GTFS import dialog. */
export interface AnalysisHandoff {
  id: string;
  /** The name of the project the Routes come from. */
  name: string;
  /** The Routes as a zipped GTFS feed, named after that project. */
  file: File;
  /** How many of each service day that project counts in a year. A feed has dates only, so it cannot say this. */
  annualDays: AnnualDays;
  /** The project the Routes come from, and which Route is which there, for a link with the new Project (Decision 0102 item 6). Undefined for a project that has a link. */
  link?: { analysis: Named; routes: SentName[] };
}

/** The new Project's part of that link. Undefined without one. A Route that was left out of the import is left out here. */
export function handedProjectOf({ link }: AnalysisHandoff, records: ScenarioRecords): HandedProject | undefined {
  const tripProfile = records.tripProfiles?.[0];
  if (!link || !tripProfile) return undefined;
  const applied = link.routes.flatMap(({ id, from, mark }) => { const route = records.routes.find(({ gtfsRouteId }) => gtfsRouteId === id); return route ? [{ route: route.id, from, mark, stops: {} }] : []; });
  return { analysis: link.analysis, projectId: records.scenario.projectId, side: { scenarioId: records.scenario.id, tripProfileId: tripProfile.id, blockingScenarioId: null }, applied };
}

/** Where handoffs wait. `read` gives nothing for an id that is not there. */
export interface AnalysisHandoffs {
  read(id: string): Promise<AnalysisHandoff | undefined>;
  forget(id: string): Promise<void>;
}

/** The handoff id in the part of the page's address from `#`, as in `#analysis=3f2a`. */
export function handoffIdOf(hash: string): string | undefined {
  return new URLSearchParams(hash.replace(/^#/, '')).get('analysis') || undefined;
}

/** Characters that a file name cannot hold on some systems. */
const NOT_IN_FILE_NAMES = /[\\/:*?"<>|]+/g;

/** A total above 365 is let through: the dialog's Days step shows it as the problem to correct. */
const isDays = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

const hasTexts = (value: unknown, keys: readonly string[]): boolean => typeof value === 'object' && value !== null && keys.every((key) => typeof (value as Record<string, unknown>)[key] === 'string');

/** Checks a stored record. Anything but a version 1 record with a feed gives nothing. */
export function analysisHandoffOf(id: string, record: unknown): AnalysisHandoff | undefined {
  if (!record || typeof record !== 'object') return undefined;
  const { version, name, feed, annualDays, analysis, routes } = record as Record<string, unknown>;
  if (version !== 1 || typeof name !== 'string' || !(feed instanceof ArrayBuffer)) return undefined;
  if (!annualDays || typeof annualDays !== 'object') return undefined;
  const days = annualDays as Record<string, unknown>;
  if (!ORDINARY_DAYS.every((day) => isDays(days[day]))) return undefined;
  const title = name.trim() || 'Analysis project';
  return {
    id,
    name: title,
    file: new File([feed], `${title.replace(NOT_IN_FILE_NAMES, '-')}.zip`, { type: 'application/zip' }),
    annualDays: { weekday: days.weekday as number, saturday: days.saturday as number, sunday: days.sunday as number },
    ...(hasTexts(analysis, ['id', 'name']) && Array.isArray(routes) && routes.every((route) => hasTexts(route, ['id', 'from', 'mark'])) ? { link: { analysis: analysis as unknown as Named, routes: routes as SentName[] } } : {}),
  };
}
