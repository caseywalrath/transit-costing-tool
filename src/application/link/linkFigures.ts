// The figures of one side of a pair, from the side that the comparison costed (Decision 0100 item 5). No Costing arithmetic is repeated:
// hours and annual cost are read from `computeSide`, and the cost of one day is its hours at the rate those annual costs use.

import type { SideDay, SideRouteFigures } from '../../domain/compare/types';
import type { EntityId, ServiceDayDefinition } from '../../domain/types';
import { ordinaryDays } from './linkSide';
import { LINK_DAYS, type LinkDay, type LinkDayFigures, type LinkFigures } from './linkRecord';

export interface SideFigures { total: LinkFigures; byRoute: Map<EntityId, LinkFigures> }

/** Eight decimals, so that a sum of the same numbers in another order is the same number. */
const tidy = (value: number): number => Number(value.toFixed(8));

/** `serviceDays` and `days` are the counted side's, whose annual counts the comparison chose. `rate` is the first service year's. */
export function sideFigures(serviceDays: ServiceDayDefinition[], days: ReadonlyMap<EntityId, SideDay>, rate: number): SideFigures {
  const ordinary = ordinaryDays(serviceDays);
  const routeIds = new Set([...days.values()].flatMap((day) => [...day.routes.keys()]));

  const figuresOf = (own: ReadonlySet<EntityId | null>, vehiclesOn: (day: SideDay) => number | null): LinkFigures => {
    const rowsOn = (dayId: EntityId): SideRouteFigures[] => [...(days.get(dayId)?.routes ?? [])].flatMap(([routeId, row]) => (own.has(routeId) ? [row] : []));
    const onDay = (type: LinkDay): LinkDayFigures | null => {
      const day = ordinary[type];
      const rows = day ? rowsOn(day.id) : [];
      const trips = rows.reduce((sum, row) => sum + row.measures.trips, 0);
      if (!day || trips === 0) return null;
      const hours = rows.reduce((sum, row) => sum + row.revenueHoursPerDay, 0);
      return { trips, hours: tidy(hours), cost: tidy(hours * rate), vehicles: vehiclesOn(days.get(day.id)!) };
    };
    const all = serviceDays.flatMap((day) => rowsOn(day.id));
    const annual = (value: (row: SideRouteFigures) => number) => tidy(all.reduce((sum, row) => sum + value(row), 0));
    const running = all.filter((row) => row.measures.trips > 0);
    return {
      days: Object.fromEntries(LINK_DAYS.map((type) => [type, onDay(type)])) as LinkFigures['days'],
      year: {
        trips: annual((row) => row.measures.trips * row.annualServiceDays),
        hours: annual((row) => row.revenueHoursPerDay * row.annualServiceDays),
        miles: running.some((row) => row.measures.revenueMiles === undefined) ? null : annual((row) => (row.measures.revenueMiles ?? 0) * row.annualServiceDays),
        cost: annual((row) => row.firstYearCost ?? 0),
      },
    };
  };

  const peakOf = (routeId: EntityId) => (day: SideDay) => (day.peaks === 'notBlocked' ? null : day.peaks.byRoute.get(routeId) ?? 0);
  return {
    total: figuresOf(routeIds, (day) => (day.peaks === 'notBlocked' ? null : day.peaks.system)),
    byRoute: new Map([...routeIds].flatMap((routeId) => (routeId === null ? [] : [[routeId, figuresOf(new Set([routeId]), peakOf(routeId))] as const]))),
  };
}
