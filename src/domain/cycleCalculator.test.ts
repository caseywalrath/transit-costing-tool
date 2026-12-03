import { describe, expect, it } from 'vitest';
import { calculatorGroupRevenueHours, calculatorRevenueHours, solveCycle, solveCycleGroup, type CycleSolveFor } from './cycleCalculator';

describe('solveCycle (Decision 0063): the Westracks Dinosaur Lot case', () => {
  it('solves vehicles from layover and headway, unrounded and rounded up', () => {
    const exact = solveCycle({ runningMinutes: 79, layoverFraction: 0.156, headwayMinutes: 15 }, 'vehicles');
    expect(exact.cycleMinutes).toBeCloseTo(93.60, 2);
    expect(exact.vehicles).toBeCloseTo(6.24, 2);
    const whole = solveCycle({ runningMinutes: 79, layoverFraction: 0.156, headwayMinutes: 15 }, 'vehicles', true);
    expect(whole).toMatchObject({ vehicles: 7, cycleMinutes: 105 });
    expect(whole.layoverFraction).toBeCloseTo(1 - 79 / 105, 12);
  });

  it('solves layover from vehicles and headway, and reports a cycle shorter than the running time', () => {
    expect(solveCycle({ runningMinutes: 79, headwayMinutes: 15, vehicles: 6 }, 'layover').layoverFraction).toBeCloseTo(1 - 79 / 90, 12);
    const short = solveCycle({ runningMinutes: 79, headwayMinutes: 15, vehicles: 5 }, 'layover');
    expect(short.problem).toBe('cycleShorterThanRunning');
    expect(short.layoverFraction).toBeUndefined();
  });

  it('solves headway from layover and vehicles, and ignores rounding when not solving vehicles', () => {
    expect(solveCycle({ runningMinutes: 70, layoverFraction: 0.2222, vehicles: 6 }, 'headway', true).headwayMinutes).toBeCloseTo(70 / 0.7778 / 6, 9);
  });

  it('reports missing or unusable inputs', () => {
    for (const [inputs, mode] of [
      [{ runningMinutes: 0, layoverFraction: 0.2, headwayMinutes: 15 }, 'vehicles'],
      [{ runningMinutes: 70, layoverFraction: 1, headwayMinutes: 15 }, 'vehicles'],
      [{ runningMinutes: 70, layoverFraction: 0.2 }, 'vehicles'],
      [{ runningMinutes: 70, headwayMinutes: 15, vehicles: 0 }, 'layover'],
      [{ runningMinutes: 70, layoverFraction: Number.NaN, vehicles: 6 }, 'headway'],
    ] as const) expect(solveCycle(inputs, mode).problem).toBe('inputMissing');
  });

  it('scales the schedule’s running hours to a typed running cycle and applies the layover', () => {
    const result = solveCycle({ runningMinutes: 79, headwayMinutes: 15, vehicles: 6 }, 'layover');
    expect(calculatorRevenueHours(38.1833, 79, result)).toBeCloseTo(38.1833 / (79 / 90), 6);
    const faster = solveCycle({ runningMinutes: 70, headwayMinutes: 15, vehicles: 6 }, 'layover');
    expect(calculatorRevenueHours(38.1833, 79, faster)).toBeCloseTo(38.1833 * 70 / 79 / (70 / 90), 6);
    expect(calculatorRevenueHours(38.1833, 79, { runningMinutes: 79, problem: 'inputMissing' })).toBeUndefined();
  });
});

describe('solveCycleGroup (Decision 0093 item 5.5)', () => {
  it('equals solveCycle for one cycle in every mode, with and without rounding', () => {
    const modes: CycleSolveFor[] = ['vehicles', 'layover', 'headway'];
    let compared = 0;
    for (const runningMinutes of [45, 70, 79]) for (const headwayMinutes of [10, 15, 20]) for (const layoverFraction of [0, 0.156, 0.2222]) for (const vehicles of [1, 2.5, 6]) {
      for (const solveFor of modes) for (const roundVehicles of [false, true]) {
        const single = { runningMinutes, layoverFraction, headwayMinutes, vehicles };
        const group = solveCycleGroup({ cycles: [{ runningMinutes, headwayMinutes, vehicles }], layoverFraction, totalVehicles: vehicles }, solveFor, roundVehicles);
        expect(group.cycles[0]).toEqual(solveCycle(single, solveFor, roundVehicles));
        compared += 1;
      }
    }
    expect(compared).toBe(3 * 3 * 3 * 3 * 2 * 3);
  });

  it('solves the two-loop case of Decision 0093 item 5 at a 20% layover', () => {
    // Clockwise: 30 minutes at a 30-minute headway. Counter-clockwise: 30 minutes at a 20-minute headway.
    const cycles = [{ runningMinutes: 30, headwayMinutes: 30 }, { runningMinutes: 30, headwayMinutes: 20 }];
    const unrounded = solveCycleGroup({ cycles, layoverFraction: 0.2 }, 'vehicles');
    expect(unrounded.cycles[0].vehicles).toBeCloseTo(1.25, 9);
    expect(unrounded.cycles[1].vehicles).toBeCloseTo(1.875, 9);
    expect(unrounded.totalVehicles).toBeCloseTo(3.125, 9);
    const whole = solveCycleGroup({ cycles, layoverFraction: 0.2 }, 'vehicles', true);
    expect(whole.cycles.map((cycle) => cycle.vehicles)).toEqual([2, 2]);
    expect(whole.totalVehicles).toBe(4);
    expect(whole.layoverFraction).toBeCloseTo(0.4, 12);
  });

  it('solves the layover % from typed total vehicles, and reports a total too low for the running time', () => {
    const cycles = [{ runningMinutes: 30, headwayMinutes: 30 }, { runningMinutes: 30, headwayMinutes: 20 }];
    const four = solveCycleGroup({ cycles, totalVehicles: 4 }, 'layover');
    expect(four.layoverFraction).toBeCloseTo(0.375, 12);
    expect(four.totalVehicles).toBeCloseTo(4, 9);
    const two = solveCycleGroup({ cycles, totalVehicles: 2 }, 'layover');
    expect(two.problem).toBe('cycleShorterThanRunning');
    expect(two.layoverFraction).toBeUndefined();
    expect(two.cycles.every((cycle) => cycle.problem === 'cycleShorterThanRunning')).toBe(true);
  });

  it('solves each headway from the typed vehicles of its cycle', () => {
    const headway = solveCycleGroup({ cycles: [{ runningMinutes: 30, vehicles: 2 }, { runningMinutes: 30, vehicles: 2 }], layoverFraction: 0.2 }, 'headway');
    expect(headway.cycles[0].headwayMinutes).toBeCloseTo(18.75, 9);
    expect(headway.cycles[1].headwayMinutes).toBeCloseTo(18.75, 9);
    expect(headway.totalVehicles).toBe(4);
  });

  it('reports missing inputs for every cycle, and a missing layover or total', () => {
    const cycles = [{ runningMinutes: 30, headwayMinutes: 30 }, { runningMinutes: 30, headwayMinutes: 20 }];
    expect(solveCycleGroup({ cycles }, 'vehicles').problem).toBe('inputMissing');
    expect(solveCycleGroup({ cycles, layoverFraction: 0.2 }, 'layover').problem).toBe('inputMissing');
    expect(solveCycleGroup({ cycles: [] }, 'vehicles').problem).toBe('inputMissing');
    expect(solveCycleGroup({ cycles: [{ runningMinutes: 0, headwayMinutes: 30 }] }, 'layover', false).cycles[0].problem).toBe('inputMissing');
  });
});

describe('calculatorGroupRevenueHours (Decision 0093 item 5.5)', () => {
  it('equals calculatorRevenueHours for one cycle, and sums scaled cycles over one layover', () => {
    const one = { scheduleRunningHours: 38.1833, scheduleRunningMinutes: 79, runningMinutes: 70 };
    expect(calculatorGroupRevenueHours([one], 0.2)).toBeCloseTo(calculatorRevenueHours(38.1833, 79, { runningMinutes: 70, layoverFraction: 0.2 }) as number, 9);
    const two = [one, { scheduleRunningHours: 8, scheduleRunningMinutes: 30, runningMinutes: 20 }];
    expect(calculatorGroupRevenueHours(two, 0.2)).toBeCloseTo((38.1833 * 70 / 79 + 8 * 20 / 30) / 0.8, 9);
    expect(calculatorGroupRevenueHours(two, undefined)).toBeUndefined();
  });
});
