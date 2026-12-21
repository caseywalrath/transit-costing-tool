// Decision 0090 items 19 and 20: the refusals about the settings (agency details and the date range), and how an issue reads in the report.
// The stop refusals and warnings come from E1 (`exportStops`), and the trip, direction and block checks from the feed builder. Pure.

import type { GtfsExportSettings } from '../types';
import { gtfsDateFromIso, type CalendarRange } from './calendar';
import type { GtfsExportIssue } from './types';

/** Whether a text is an absolute http or https URL with a host (GTFS agency_url). */
function isHttpUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/** Decision 0090 item 19. A blank agency name, URL or time zone refuses the export, and so does a website that is not an http or https URL. */
export function agencyRefusals(settings: GtfsExportSettings): GtfsExportIssue[] {
  const refusals: GtfsExportIssue[] = [];
  if (!settings.agencyName?.trim()) refusals.push({ code: 'gtfsExport.agencyNameBlank' });
  if (!settings.agencyUrl?.trim()) refusals.push({ code: 'gtfsExport.agencyUrlBlank' });
  else if (!isHttpUrl(settings.agencyUrl.trim())) refusals.push({ code: 'gtfsExport.agencyUrlInvalid' });
  if (!settings.agencyTimezone?.trim()) refusals.push({ code: 'gtfsExport.agencyTimezoneBlank' });
  return refusals;
}

/**
 * Decision 0090 item 19. The export range, as GTFS dates. A range with no dates refuses the export: a start or an end that is not a real
 * date, or an end before the start. `range` is undefined exactly when a refusal is returned.
 */
export function exportRange(settings: GtfsExportSettings): { range?: CalendarRange; refusals: GtfsExportIssue[] } {
  const start = gtfsDateFromIso(settings.startDate);
  const end = gtfsDateFromIso(settings.endDate);
  if (start === undefined || end === undefined || end < start) return { refusals: [{ code: 'gtfsExport.rangeEmpty' }] };
  return { range: { start, end }, refusals: [] };
}

/**
 * One line of text for an issue, for the report: its Route, pattern, trip, stop, service day, block and distance, those it names. Empty
 * for an issue that names none (the agency and range refusals).
 */
export function describeIssue(issue: GtfsExportIssue): string {
  const parts: string[] = [];
  if (issue.routeName) parts.push(`Route ${issue.routeName}`);
  if (issue.patternName) parts.push(`pattern ${issue.patternName}`);
  if (issue.tripId) parts.push(`trip ${issue.tripId}`);
  if (issue.serviceDayName) parts.push(`service day ${issue.serviceDayName}`);
  if (issue.blockLabel) parts.push(`block ${issue.blockLabel}`);
  if (issue.stopName) parts.push(`stop ${issue.stopName}`);
  if (issue.stopId) parts.push(`stop ID ${issue.stopId}`);
  if (issue.code === 'gtfsExport.stopIdConflict' && issue.first !== undefined && issue.latitude !== undefined && issue.longitude !== undefined) {
    parts.push(conflictText(issue));
    return parts.join('; ');
  }
  if (issue.code === 'gtfsExport.stopFarFromNeighbors' && issue.straightMiles !== undefined) {
    parts.push(farText(issue));
    return parts.join('; ');
  }
  if (issue.distanceMeters !== undefined) parts.push(`${Math.round(issue.distanceMeters)} m apart`);
  return parts.join('; ');
}

const METERS_PER_MILE = 1609.344;
const FEET_PER_MILE = 5280;

/** Decision 0097 item 3: a distance in the project's unit (miles), in feet below a tenth of a mile. */
export function distanceText(miles: number): string {
  if (miles < 0.1) return `${Math.round(miles * FEET_PER_MILE).toLocaleString('en-US')} ft`;
  return `${(Math.round(miles * 10) / 10).toLocaleString('en-US')} mi`;
}

/** A location as "39.733214, -104.994497", the precision stops.txt has. */
export function locationText(latitude: number, longitude: number): string {
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}

/** Decision 0097 item 1: what the two records of a conflicting stop ID are, where each is, and what to correct. */
export function conflictText(issue: GtfsExportIssue): string {
  const first = issue.first;
  if (first === undefined || issue.latitude === undefined || issue.longitude === undefined) return '';
  const apart = issue.distanceMeters === undefined ? '' : ` ${distanceText(issue.distanceMeters / METERS_PER_MILE)} apart`;
  const firstWhere = first.patternName ? `pattern ${first.patternName}` : 'the Route stops';
  return `this location (${locationText(issue.latitude, issue.longitude)}) and the location entered for ${first.stopName} on ${firstWhere} `
    + `(${locationText(first.latitude, first.longitude)}) are${apart}; one stop ID must be at one place (within 30 m), so correct the wrong location or give one of them another stop ID`;
}

/** Decision 0097 item 2: how far the stop is from its neighbour, against the pattern's miles. */
export function farText(issue: GtfsExportIssue): string {
  if (issue.straightMiles === undefined) return '';
  const where = issue.latitude === undefined || issue.longitude === undefined ? '' : ` (${locationText(issue.latitude, issue.longitude)})`;
  if (issue.patternMiles !== undefined) {
    return `its location${where} is ${distanceText(issue.straightMiles)} in a straight line from ${issue.neighborStopName ?? 'the next stop'}, `
      + `but the pattern runs ${distanceText(issue.patternMiles)} between them; check the location (or the pattern's miles)`;
  }
  return `its location${where} makes a ${distanceText(issue.straightMiles)} detour between ${issue.neighborStopName ?? 'its neighbors'}, `
    + `which are ${distanceText(issue.directMiles ?? 0)} apart; check the location`;
}
