import { Fragment, useState } from 'react';
import { calculatorGroupRevenueHours, calculatorRevenueHours, solveCycle, solveCycleGroup, type CycleResult, type CycleSolveFor } from '../../domain/cycleCalculator';
import type { EstimatedCostingCalculationResult, ImpliedRouteService, RouteFactorSource } from '../../domain/estimatedCosting';
import { SegmentedControl } from '../shared/SegmentedControl';
import { formatMoney, MISSING } from '../format';

type Field = 'run' | 'layover' | 'headway' | 'vehicles';
type Overrides = Record<string, Partial<Record<Field, string>>>;

const SOLVE_OPTIONS = [
  { value: 'vehicles', text: 'Vehicles' },
  { value: 'layover', text: 'Layover %' },
  { value: 'headway', text: 'Headway' },
];

const fixed = (value: number | undefined, digits: number) => value === undefined || !Number.isFinite(value) ? MISSING : value.toFixed(digits);
/** Vehicles: whole numbers without decimals, others to two places. */
const vehiclesText = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? MISSING : Number.isInteger(value) ? String(value) : value.toFixed(2);
const parse = (text: string | undefined) => text === undefined || !text.trim() ? undefined : Number(text.trim().replace(/%$/, ''));
const percentText = (fraction: number | undefined) => fraction === undefined ? '' : String(Number((fraction * 100).toFixed(2)));

/** The schedule's values for one row: the mean running cycle, the median headway when every direction shares it, and the day's layover. */
function scheduleValues(route: ImpliedRouteService, layoverFraction: number | undefined) {
  const headways = [...new Set(route.directions.map((direction) => direction.headwaySeconds))];
  return {
    run: route.roundTripRunSeconds / 60,
    headway: headways.length === 1 && headways[0] !== undefined ? headways[0] / 60 : undefined,
    layover: layoverFraction,
    vehicles: route.impliedVehicles === undefined ? undefined : Math.ceil(route.impliedVehicles - 1e-9),
  };
}

/** Decision 0093 item 5.6: one cycle row under the total row of a Route and day with two or more cycles. */
type CycleRow = { index: number; key: string; label: string; text: Record<'run' | 'headway' | 'vehicles', string>; result: CycleResult };

type Row = {
  key: string; serviceDayId: string; routeId: string; dayName: string; routeName?: string; annualServiceDays: number;
  /** A single-cycle row uses every field. A total row uses `layover` and `vehicles` (the typed total) only. */
  text: Record<Field, string>;
  /** A total row's result carries the Route's shared layover %, the total vehicles, and the group's problem. */
  result: CycleResult; revenue?: number; annualCost?: number; savedLayover?: number;
  /** Present on a total row: the cycle rows that follow it. */
  cycles?: CycleRow[];
  /** Decision 0077: the starting layover % is the Route's own value (day or All days), not inherited from the Trip Profile. */
  routeOwnLayover: boolean;
};

const isRouteSource = (source: RouteFactorSource | undefined) => source === 'routeServiceDay' || source === 'routeAllDays';

/**
 * The Vehicle requirement surface (Decision 0063): one row per service day and Route of an estimated cost basis. The running cycle, headway, and
 * layover start from the trips and the Route's resolved layover % (Decision 0077); one of layover, headway, and vehicles is solved from the
 * others. Typed values stay on this screen until "Use" writes a row's layover % into that day's Estimate factors cell as an unsaved change.
 * "Use" writes only where the Estimate factors grid shows the result: with All routes, on rows whose Route inherits the Trip Profile's
 * layover; with one Route chosen, on that Route's rows (the others are dimmed).
 * Decision 0093 item 5.6: a Route and day with two or more cycles (separate loops) shows a total row and one row per cycle under it.
 */
export function CycleCalculator({ result, rate, disabled, factorRouteId, onUseLayover }: {
  result: EstimatedCostingCalculationResult;
  /** The applied rate of the selected year; costs show "—" without it. */
  rate?: number;
  disabled?: boolean;
  /** The level the Estimate factors grid edits: '' is All routes, otherwise a Route ID. */
  factorRouteId: string;
  onUseLayover: (serviceDayId: string, layoverFraction: number) => void;
}) {
  const [solveFor, setSolveFor] = useState<CycleSolveFor>('vehicles');
  const [roundVehicles, setRoundVehicles] = useState(false);
  const [overrides, setOverrides] = useState<Overrides>({});

  const rows: Row[] = result.dailyRows.flatMap((day) => (day.impliedService ?? []).map((route): Row => {
    const key = `${day.serviceDayId}:${route.routeId}`;
    const startLayover = route.layoverSource !== undefined || route.layoverFraction !== undefined ? route.layoverFraction : day.factors.layoverFraction;
    const typed = overrides[key] ?? {};
    const base = { key, serviceDayId: day.serviceDayId, routeId: route.routeId, dayName: day.serviceDayName, routeName: route.routeName, annualServiceDays: day.annualServiceDays, savedLayover: startLayover, routeOwnLayover: isRouteSource(route.layoverSource) };
    const cost = (revenue: number | undefined) => revenue === undefined || rate === undefined ? undefined : revenue * rate * day.annualServiceDays;

    if (route.cycles.length >= 2) {
      const cycleRows = route.cycles.map((cycle, index) => {
        const cycleKey = `${key}:${index}`;
        const cycleTyped = overrides[cycleKey] ?? {};
        const runMinutes = cycle.runSeconds / 60;
        const headwayMinutes = cycle.headwaySeconds === undefined ? undefined : cycle.headwaySeconds / 60;
        // Starting vehicles for a cycle row: its implied vehicles rounded up.
        const startVehicles = startLayover === undefined || headwayMinutes === undefined ? undefined : Math.ceil(runMinutes / (1 - startLayover) / headwayMinutes - 1e-9);
        const text = {
          run: cycleTyped.run ?? fixed(runMinutes, 1),
          headway: cycleTyped.headway ?? (headwayMinutes === undefined ? '' : fixed(headwayMinutes, 1)),
          vehicles: cycleTyped.vehicles ?? (startVehicles === undefined ? '' : String(startVehicles)),
        };
        return { index, key: cycleKey, label: cycle.label, text, startVehicles };
      });
      // The total row starts from the sum of the cycle rows' starting vehicles.
      const startTotal = cycleRows.every((cycle) => cycle.startVehicles !== undefined) ? cycleRows.reduce((sum, cycle) => sum + cycle.startVehicles!, 0) : undefined;
      const text: Record<Field, string> = { run: '', headway: '', layover: typed.layover ?? percentText(startLayover), vehicles: typed.vehicles ?? (startTotal === undefined ? '' : String(startTotal)) };
      const layoverPercent = parse(text.layover);
      const group = solveCycleGroup({
        cycles: cycleRows.map((cycle) => ({ runningMinutes: parse(cycle.text.run) ?? Number.NaN, headwayMinutes: parse(cycle.text.headway), vehicles: parse(cycle.text.vehicles) })),
        layoverFraction: layoverPercent === undefined ? undefined : layoverPercent / 100,
        totalVehicles: parse(text.vehicles),
      }, solveFor, roundVehicles);
      const revenue = calculatorGroupRevenueHours(route.cycles.map((cycle, index) => ({
        scheduleRunningHours: cycle.runningHours, scheduleRunningMinutes: cycle.runSeconds / 60, runningMinutes: parse(cycleRows[index].text.run) ?? Number.NaN,
      })), group.layoverFraction);
      return {
        ...base, text, revenue, annualCost: cost(revenue),
        result: { runningMinutes: Number.NaN, layoverFraction: group.layoverFraction, vehicles: group.totalVehicles, ...(group.problem ? { problem: group.problem } : {}) },
        cycles: cycleRows.map(({ startVehicles: _start, ...cycle }, index) => ({ ...cycle, result: group.cycles[index] })),
      };
    }

    const schedule = scheduleValues(route, startLayover);
    const text: Record<Field, string> = {
      run: typed.run ?? fixed(schedule.run, 1),
      layover: typed.layover ?? percentText(schedule.layover),
      headway: typed.headway ?? (schedule.headway === undefined ? '' : fixed(schedule.headway, 1)),
      vehicles: typed.vehicles ?? (schedule.vehicles === undefined ? '' : String(schedule.vehicles)),
    };
    const layoverPercent = parse(text.layover);
    const solved = solveCycle({
      runningMinutes: parse(text.run) ?? Number.NaN,
      layoverFraction: layoverPercent === undefined ? undefined : layoverPercent / 100,
      headwayMinutes: parse(text.headway),
      vehicles: parse(text.vehicles),
    }, solveFor, roundVehicles);
    const revenue = calculatorRevenueHours(route.runningHours, schedule.run, solved);
    return { ...base, text, result: solved, revenue, annualCost: cost(revenue) };
  }));
  if (!rows.length) return null;

  const showRoute = new Set(rows.map((row) => row.key.split(':')[1])).size > 1;
  const solvedLayover = solveFor === 'layover' || (solveFor === 'vehicles' && roundVehicles);
  const edit = (key: string, field: Field, value: string) => setOverrides((current) => ({ ...current, [key]: { ...current[key], [field]: value } }));
  /** A value that was solved becomes a typed value when the solved field changes, so changing what is solved never loses it. */
  function changeSolveFor(next: string) {
    const frozen: Overrides = {};
    const wholeUp = solveFor === 'vehicles' && !roundVehicles;
    for (const row of rows) {
      const { layoverFraction, headwayMinutes, vehicles } = row.result;
      const frozenVehicles = row.cycles
        ? (wholeUp ? row.cycles.reduce((sum, cycle) => sum + Math.ceil((cycle.result.vehicles ?? Number.NaN) - 1e-9), 0) : vehicles)
        : (vehicles !== undefined && wholeUp ? Math.ceil(vehicles - 1e-9) : vehicles);
      frozen[row.key] = {
        ...overrides[row.key],
        ...(layoverFraction !== undefined ? { layover: String(Number((layoverFraction * 100).toFixed(2))) } : {}),
        ...(headwayMinutes !== undefined ? { headway: headwayMinutes.toFixed(1) } : {}),
        ...(frozenVehicles !== undefined && Number.isFinite(frozenVehicles) ? { vehicles: String(Number(frozenVehicles.toFixed(2))) } : {}),
      };
      for (const cycle of row.cycles ?? []) {
        const cycleResult = cycle.result;
        frozen[cycle.key] = {
          ...overrides[cycle.key],
          ...(cycleResult.headwayMinutes !== undefined ? { headway: cycleResult.headwayMinutes.toFixed(1) } : {}),
          ...(cycleResult.vehicles !== undefined ? { vehicles: String(wholeUp ? Math.ceil(cycleResult.vehicles - 1e-9) : Number(cycleResult.vehicles.toFixed(2))) } : {}),
        };
      }
    }
    setOverrides(frozen);
    setSolveFor(next as CycleSolveFor);
  }
  const allCosts = rows.every((row) => row.annualCost !== undefined);
  const total = allCosts ? rows.reduce((sum, row) => sum + row.annualCost!, 0) : undefined;
  const rowLabel = (row: Row) => `${row.dayName}${row.routeName && showRoute ? ` ${row.routeName}` : ''}`;
  const cell = (row: Row, field: Field, label: string, solved: boolean, value: string) => solved
    ? <output className="cycle-solved" aria-label={`${row.dayName} ${label}`}>{value}</output>
    : <input className="cycle-input" type="text" inputMode="decimal" aria-label={`${rowLabel(row)} ${label}`} value={row.text[field]} disabled={disabled} onChange={(event) => edit(row.key, field, event.target.value)} />;
  // Decision 0093 item 5.6: cycle-row names add the Route and the cycle label, for example "Weekday Westracks Clockwise headway minutes".
  const cycleName = (row: Row, cycle: CycleRow, label: string) => [row.dayName, row.routeName, cycle.label, label].filter(Boolean).join(' ');
  const cycleCell = (row: Row, cycle: CycleRow, field: 'run' | 'headway' | 'vehicles', label: string, solved: boolean, value: string) => solved
    ? <output className="cycle-solved" aria-label={cycleName(row, cycle, label)}>{value}</output>
    : <input className="cycle-input" type="text" inputMode="decimal" aria-label={cycleName(row, cycle, label)} value={cycle.text[field]} disabled={disabled} onChange={(event) => edit(cycle.key, field, event.target.value)} />;

  return <>
    <div className="cycle-controls">
      <span className="cycle-controls__label" aria-hidden="true">Solve for</span>
      <SegmentedControl label="Solve for" options={SOLVE_OPTIONS} value={solveFor} disabled={disabled} onChange={changeSolveFor} />
      {solveFor === 'vehicles' && <label className="cycle-round"><input type="checkbox" checked={roundVehicles} disabled={disabled} onChange={(event) => setRoundVehicles(event.target.checked)} />Whole vehicles</label>}
      {Object.keys(overrides).length > 0 && <button type="button" className="cycle-reset" disabled={disabled} onClick={() => setOverrides({})}>Reset to schedule</button>}
    </div>
    <div className="table-scroll data-grid cycle-table"><table>
      <thead><tr>
        <th scope="col">Service day</th>{showRoute && <th scope="col">Route</th>}
        <th scope="col">Cycle running, mean (min)</th><th scope="col">Layover %</th><th scope="col">Cycle with layover (min)</th>
        <th scope="col">Headway, median (min)</th><th scope="col">Vehicles</th><th scope="col">Revenue (h/day)</th><th scope="col">Annual cost</th>
        <th scope="col"><span className="visually-hidden">Use layover</span></th>
      </tr></thead>
      <tbody>{rows.map((row) => {
        const layover = row.result.layoverFraction;
        const changed = layover !== undefined && (row.savedLayover === undefined || Math.abs(layover - row.savedLayover) > 1e-9);
        // Decision 0077: Use writes only to the level the Estimate factors grid shows.
        const otherRoute = factorRouteId !== '' && row.routeId !== factorRouteId;
        const blockedReason = otherRoute ? `This row belongs to another route. Choose ${row.routeName ?? 'it'} in the Route menu to change it.`
          : factorRouteId === '' && row.routeOwnLayover ? 'This route has its own layover %. Choose it in the Route menu to change it.' : undefined;
        const useable = changed && !blockedReason;
        const percent = layover === undefined ? MISSING : (layover * 100).toFixed(2);
        const useButton = <button type="button" className="cycle-use" disabled={disabled || !useable} title={blockedReason} aria-label={`Use ${percent}% layover for ${row.dayName}`} onClick={() => layover !== undefined && onUseLayover(row.serviceDayId, layover)}>Use</button>;
        const layoverCell = <td><span className="cycle-layover">{cell(row, 'layover', 'layover percent', solvedLayover, percent)}<span className="cycle-source">{row.routeOwnLayover ? 'route' : 'trip profile'}</span></span></td>;
        if (row.cycles) {
          const headways = row.cycles.map((cycle) => fixed(cycle.result.headwayMinutes, 1)).join(' / ');
          return <Fragment key={row.key}>
            <tr className={`cycle-row--total${otherRoute ? ' cycle-row--other' : ''}`}>
              <th scope="row">{row.dayName}</th>{showRoute && <td>{row.routeName ?? MISSING}</td>}
              <td />
              {layoverCell}
              <td />
              <td>{headways}</td>
              <td>{cell(row, 'vehicles', 'vehicles', solveFor !== 'layover', vehiclesText(row.result.vehicles))}</td>
              <td>{fixed(row.revenue, 2)}</td>
              <td>{row.annualCost === undefined ? MISSING : formatMoney(row.annualCost)}</td>
              <td>{useButton}</td>
            </tr>
            {row.cycles.map((cycle) => <tr key={cycle.key} className={`cycle-row--cycle${otherRoute ? ' cycle-row--other' : ''}`}>
              <th scope="row">{cycle.label}</th>{showRoute && <td />}
              <td>{cycleCell(row, cycle, 'run', 'cycle running minutes', false, '')}</td>
              <td />
              <td>{fixed(cycle.result.cycleMinutes, 1)}</td>
              <td>{cycleCell(row, cycle, 'headway', 'headway minutes', solveFor === 'headway', fixed(cycle.result.headwayMinutes, 1))}</td>
              <td>{cycleCell(row, cycle, 'vehicles', 'vehicles', solveFor !== 'headway', vehiclesText(cycle.result.vehicles))}</td>
              <td /><td /><td />
            </tr>)}
          </Fragment>;
        }
        return <tr key={row.key} className={otherRoute ? 'cycle-row--other' : undefined}>
          <th scope="row">{row.dayName}</th>{showRoute && <td>{row.routeName ?? MISSING}</td>}
          <td>{cell(row, 'run', 'cycle running minutes', false, '')}</td>
          {layoverCell}
          <td>{fixed(row.result.cycleMinutes, 1)}</td>
          <td>{cell(row, 'headway', 'headway minutes', solveFor === 'headway', fixed(row.result.headwayMinutes, 1))}</td>
          <td>{cell(row, 'vehicles', 'vehicles', solveFor === 'vehicles', vehiclesText(row.result.vehicles))}</td>
          <td>{fixed(row.revenue, 2)}</td>
          <td>{row.annualCost === undefined ? MISSING : formatMoney(row.annualCost)}</td>
          <td>{useButton}</td>
        </tr>;
      })}</tbody>
      {total !== undefined && <tfoot><tr><th scope="row">Total</th>{showRoute && <td />}<td /><td /><td /><td /><td /><td /><td>{formatMoney(total)}</td><td /></tr></tfoot>}
    </table></div>
    {rows.some((row) => row.result.problem === 'cycleShorterThanRunning') && <p className="field-error" role="alert">The cycle with layover is shorter than the running cycle.</p>}
  </>;
}
