// The addresses the two applications open each other with (Decision 0100 item 3). Everything after the # stays in the browser.

import type { EntityId } from '../../domain/types';

/** The Transit Analysis Tool, at the pair of a link. */
export const analysisAddress = (linkId: string): string => `/transit-analysis-tool/v3/#costing=${encodeURIComponent(linkId)}`;

/** `#changes=…`: the link that something was sent for (Decision 0102). Undefined for any other address. */
export const changesLinkOf = (hash: string): string | undefined => new URLSearchParams(hash.replace(/^#/, '')).get('changes') || undefined;

/** A place in this application that the other one's drawer opens, such as the Stops of a Route without locations. */
export interface LinkPlace { tab: PlaceTab; projectId: EntityId; scenarioId: EntityId; tripProfileId: EntityId; routeId?: EntityId }
const PLACE_TABS = ['route', 'blocking', 'costing'] as const;
type PlaceTab = typeof PLACE_TABS[number];

/** `#open=route&project=…&scenario=…&profile=…&route=…`. Undefined for any other address. */
export function placeOf(hash: string): LinkPlace | undefined {
  const parts = new URLSearchParams(hash.replace(/^#/, ''));
  const [tab, projectId, scenarioId, tripProfileId, routeId] = ['open', 'project', 'scenario', 'profile', 'route'].map((name) => parts.get(name) ?? '');
  const known = PLACE_TABS.find((candidate) => candidate === tab);
  return known && projectId && scenarioId && tripProfileId ? { tab: known, projectId, scenarioId, tripProfileId, ...(routeId ? { routeId } : {}) } : undefined;
}
