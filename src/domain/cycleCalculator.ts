/**
 * The Vehicle requirement calculator of the Costing screen (Decision 0063): vehicles = cycle with layover ÷ headway, and
 * cycle with layover = running cycle ÷ (1 − layover). Given the running cycle, one of layover, headway, and vehicles is solved from the
 * other two. Pure; nothing here is stored.
 */

export type CycleSolveFor = 'vehicles' | 'layover' | 'headway';

export interface CycleInputs {
  runningMinutes: number;
  /** A fraction from 0 up to but not including 1. Used unless it is solved for. */
  layoverFraction?: number;
  headwayMinutes?: number;
  vehicles?: number;
}

export type CycleProblem = 'inputMissing' | 'cycleShorterThanRunning';

export interface CycleResult {
  runningMinutes: number;
  layoverFraction?: number;
  cycleMinutes?: number;
  headwayMinutes?: number;
  vehicles?: number;
  problem?: CycleProblem;
}

const positive = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const fraction = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value >= 0 && value < 1;

/**
 * Solves one value from the others. With `roundVehicles` (only when solving for vehicles), vehicles round up to a whole number and the
 * layover grows to fill the longer cycle.
 */
export function solveCycle(inputs: CycleInputs, solveFor: CycleSolveFor, roundVehicles = false): CycleResult {
  const { runningMinutes: run, layoverFraction: layover, headwayMinutes: headway, vehicles } = inputs;
  const missing: CycleResult = { runningMinutes: run, problem: 'inputMissing' };
  if (!positive(run)) return missing;
  if (solveFor === 'vehicles') {
    if (!fraction(layover) || !positive(headway)) return missing;
    const cycle = run / (1 - layover);
    if (!roundVehicles) return { runningMinutes: run, layoverFraction: layover, cycleMinutes: cycle, headwayMinutes: headway, vehicles: cycle / headway };
    const whole = Math.ceil(cycle / headway - 1e-9);
    return { runningMinutes: run, layoverFraction: 1 - run / (whole * headway), cycleMinutes: whole * headway, headwayMinutes: headway, vehicles: whole };
  }
  if (solveFor === 'layover') {
    if (!positive(headway) || !positive(vehicles)) return missing;
    const cycle = vehicles * headway;
    if (cycle <= run) return { runningMinutes: run, cycleMinutes: cycle, headwayMinutes: headway, vehicles, problem: 'cycleShorterThanRunning' };
    return { runningMinutes: run, layoverFraction: 1 - run / cycle, cycleMinutes: cycle, headwayMinutes: headway, vehicles };
  }
  if (!fraction(layover) || !positive(vehicles)) return missing;
  const cycle = run / (1 - layover);
  return { runningMinutes: run, layoverFraction: layover, cycleMinutes: cycle, headwayMinutes: cycle / vehicles, vehicles };
}

/**
 * Revenue hours per day for a calculator row: the schedule's running hours, scaled when the planner types another running cycle, divided by
 * (1 − layover), as the estimated cost basis does. Undefined without a layover.
 */
export function calculatorRevenueHours(scheduleRunningHours: number, scheduleRunningMinutes: number, result: CycleResult): number | undefined {
  if (result.layoverFraction === undefined || !positive(scheduleRunningMinutes)) return undefined;
  return scheduleRunningHours * (result.runningMinutes / scheduleRunningMinutes) / (1 - result.layoverFraction);
}

/** The cycles of one Route on one service day (Decision 0093 item 5.5). Every cycle shares the Route's layover %. */
export interface CycleGroupInputs {
  cycles: { runningMinutes: number; headwayMinutes?: number; vehicles?: number }[];
  /** The Route's layover %, used unless it is solved for. */
  layoverFraction?: number;
  /** The Route's typed total vehicles, used when the layover % is solved for. */
  totalVehicles?: number;
}

export interface CycleGroupResult {
  /** The Route's layover %, shared by every cycle. Undefined when the cycles are shorter than their running time. */
  layoverFraction?: number;
  /** The sum of the cycles' vehicles. */
  totalVehicles?: number;
  cycles: CycleResult[];
  problem?: CycleProblem;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/**
 * Solves the cycles of one Route on one service day together (Decision 0093 item 5.5). With one cycle every result equals `solveCycle`
 * (Decision 0063), in each mode and with or without `roundVehicles`, which applies only when solving for vehicles as in `solveCycle`.
 *
 * - Vehicles: each cycle's vehicles are its cycle ÷ headway; the Route needs their sum. With `roundVehicles` each rounds up, and the layover
 *   becomes 1 − Σ running ÷ Σ(vehicles × headway).
 * - Layover: from the typed total vehicles V, 1 − layover = Σ(running ÷ headway) ÷ V. The vehicles of each cycle share V in that proportion.
 * - Headway: each cycle's headway is its cycle ÷ its typed vehicles.
 */
export function solveCycleGroup(input: CycleGroupInputs, solveFor: CycleSolveFor, roundVehicles = false): CycleGroupResult {
  const { cycles, layoverFraction: layover, totalVehicles: typedTotal } = input;
  const missing: CycleGroupResult = { cycles: cycles.map((cycle) => ({ runningMinutes: cycle.runningMinutes, problem: 'inputMissing' })), problem: 'inputMissing' };
  if (!cycles.length || cycles.some((cycle) => !positive(cycle.runningMinutes))) return missing;
  if (solveFor === 'vehicles') {
    if (!fraction(layover) || cycles.some((cycle) => !positive(cycle.headwayMinutes))) return missing;
    const cycleMinutes = cycles.map((cycle) => cycle.runningMinutes / (1 - layover));
    const exact = cycles.map((cycle, index) => cycleMinutes[index] / cycle.headwayMinutes!);
    if (!roundVehicles) {
      return {
        layoverFraction: layover, totalVehicles: sum(exact),
        cycles: cycles.map((cycle, index) => ({ runningMinutes: cycle.runningMinutes, layoverFraction: layover, cycleMinutes: cycleMinutes[index], headwayMinutes: cycle.headwayMinutes!, vehicles: exact[index] })),
      };
    }
    const whole = exact.map((value) => Math.ceil(value - 1e-9));
    const wholeCycleMinutes = cycles.map((cycle, index) => whole[index] * cycle.headwayMinutes!);
    const groupLayover = 1 - sum(cycles.map((cycle) => cycle.runningMinutes)) / sum(wholeCycleMinutes);
    return {
      layoverFraction: groupLayover, totalVehicles: sum(whole),
      cycles: cycles.map((cycle, index) => ({ runningMinutes: cycle.runningMinutes, layoverFraction: groupLayover, cycleMinutes: wholeCycleMinutes[index], headwayMinutes: cycle.headwayMinutes!, vehicles: whole[index] })),
    };
  }
  if (solveFor === 'layover') {
    if (!positive(typedTotal) || cycles.some((cycle) => !positive(cycle.headwayMinutes))) return missing;
    const share = cycles.map((cycle) => cycle.runningMinutes / cycle.headwayMinutes!);
    const vehicles = share.map((value) => typedTotal * (value / sum(share)));
    const cycleMinutes = cycles.map((cycle, index) => vehicles[index] * cycle.headwayMinutes!);
    const runningSum = sum(cycles.map((cycle) => cycle.runningMinutes));
    const cycleSum = sum(cycleMinutes);
    if (cycleSum <= runningSum) {
      return {
        totalVehicles: sum(vehicles), problem: 'cycleShorterThanRunning',
        cycles: cycles.map((cycle, index) => ({ runningMinutes: cycle.runningMinutes, cycleMinutes: cycleMinutes[index], headwayMinutes: cycle.headwayMinutes!, vehicles: vehicles[index], problem: 'cycleShorterThanRunning' })),
      };
    }
    const groupLayover = 1 - runningSum / cycleSum;
    return {
      layoverFraction: groupLayover, totalVehicles: sum(vehicles),
      cycles: cycles.map((cycle, index) => ({ runningMinutes: cycle.runningMinutes, layoverFraction: groupLayover, cycleMinutes: cycleMinutes[index], headwayMinutes: cycle.headwayMinutes!, vehicles: vehicles[index] })),
    };
  }
  if (!fraction(layover) || cycles.some((cycle) => !positive(cycle.vehicles))) return missing;
  const cycleMinutes = cycles.map((cycle) => cycle.runningMinutes / (1 - layover));
  const results = cycles.map((cycle, index) => ({ runningMinutes: cycle.runningMinutes, layoverFraction: layover, cycleMinutes: cycleMinutes[index], headwayMinutes: cycleMinutes[index] / cycle.vehicles!, vehicles: cycle.vehicles! }));
  return { layoverFraction: layover, totalVehicles: sum(results.map((cycle) => cycle.vehicles)), cycles: results };
}

/**
 * Revenue hours per day for a Route's cycles (Decision 0093 item 5.5): each cycle's schedule running hours, scaled to its typed running cycle,
 * summed, then divided by (1 − layover), as `calculatorRevenueHours` does for one cycle. Undefined without a layover.
 */
export function calculatorGroupRevenueHours(cycles: { scheduleRunningHours: number; scheduleRunningMinutes: number; runningMinutes: number }[], layoverFraction: number | undefined): number | undefined {
  if (layoverFraction === undefined || cycles.some((cycle) => !positive(cycle.scheduleRunningMinutes))) return undefined;
  const hours = cycles.reduce((total, cycle) => total + cycle.scheduleRunningHours * (cycle.runningMinutes / cycle.scheduleRunningMinutes), 0);
  return hours / (1 - layoverFraction);
}
