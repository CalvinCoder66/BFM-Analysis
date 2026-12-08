import type { Data, PlotData } from 'plotly.js';
import { sideConfig, testScenario } from '../../test/scenarios';
import { computeMatchup } from '../comparison/matchup';
import { heightStretch, pointAt, sideViewChart, speedChart, tickStep } from './charts';
import { computeShots, DEFAULT_MISSILE_SETUP } from './shots';

const scenario = testScenario({ defender: sideConfig('f-14d', { loadoutId: 'phoenix' }) });
const shots = computeShots(computeMatchup(scenario), scenario, {
  ...DEFAULT_MISSILE_SETUP,
  side: 'defender',
});
const trace = (data: Data[], name: string) =>
  (data as Partial<PlotData>[]).find((d) => d.name === name) as Partial<PlotData>;

describe('tickStep', () => {
  it('picks the smallest round step giving at most ten marks', () => {
    expect(tickStep(10)).toBe(1);
    expect(tickStep(11)).toBe(2);
    expect(tickStep(45)).toBe(5);
    expect(tickStep(140)).toBe(15);
  });
});

describe('pointAt', () => {
  it('interpolates between fixed steps and stops at the end', () => {
    const path = shots.shots[0]?.flyout.missile ?? [];
    const [a, b] = [path[10], path[11]];
    if (!a || !b) throw new Error('short path');
    const mid = pointAt(path, (a.t_s + b.t_s) / 2);
    expect(mid?.x_m).toBeCloseTo((a.x_m + b.x_m) / 2, 6);
    expect(mid?.mach).toBeCloseTo((a.mach + b.mach) / 2, 9);
    expect(pointAt(path, (path.at(-1)?.t_s ?? 0) + 1)).toBeUndefined();
  });
});

describe('sideViewChart', () => {
  const { data } = sideViewChart(shots);

  it('draws each missile in km and metres, and the target with labelled time marks', () => {
    const aim9 = trace(data, 'AIM-9M ×2');
    const path = shots.shots[0]?.flyout.missile ?? [];
    expect(aim9.x?.[1]).toBeCloseTo((path[1]?.x_m ?? 0) / 1000, 9);
    expect(aim9.y?.[1]).toBe(path[1]?.h_m);
    expect(aim9.line?.color).toBe('#fbbf24');
    const marks = trace(data, 'Target time marks');
    const step = tickStep(Math.max(...shots.shots.map((s) => s.flyout.missile.at(-1)?.t_s ?? 0)));
    expect(marks.text?.slice(0, 2)).toEqual([`${step} s`, `${2 * step} s`]);
    // No label sits under a hit's ×, which always ends on the target's track.
    const hitX = shots.shots.flatMap((s) =>
      s.flyout.outcome.kind === 'hit' ? [(s.flyout.missile.at(-1)?.x_m ?? 0) / 1000] : [],
    );
    expect(hitX.length).toBeGreaterThan(0);
    const labelledX = (marks.x as number[]).filter((_, i) => (marks.text as string[])[i] !== '');
    const span = Math.max(...(aim9.x as number[]), ...(marks.x as number[]));
    for (const x of hitX) {
      expect(labelledX.every((lx) => Math.abs(lx - x) > 0.02 * span)).toBe(true);
    }
  });

  it('leaves out time labels that would run into each other', () => {
    // A slow target 100 km out: the Phoenix flies over a minute, and the target moves ~1.5 km
    // between marks, under 5% of the 100 km axis.
    const far = computeShots(computeMatchup(scenario), scenario, {
      ...DEFAULT_MISSILE_SETUP,
      side: 'defender',
      range_m: 100_000,
      targetMach: 0.3,
    });
    const marks = trace(sideViewChart(far).data, 'Target time marks');
    const labelled = (marks.x as number[]).filter((_, i) => (marks.text as string[])[i] !== '');
    expect(labelled.length).toBeGreaterThan(1);
    expect(labelled.length).toBeLessThan((marks.x as number[]).length);
    const gaps = labelled.slice(1).map((x, i) => Math.abs(x - (labelled[i] as number)));
    const span = Math.max(...(marks.x as number[]), 100) - 0;
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0.05 * span);
  });

  it('marks how each flyout ends', () => {
    for (const shot of shots.shots) {
      const kind = shot.flyout.outcome.kind;
      const end = trace(data, `${shot.missile.name} ${kind}`);
      expect(end.marker?.symbol).toBe(kind === 'hit' ? 'x-thin-open' : 'circle-open');
      expect(end.x?.[0]).toBeCloseTo((shot.flyout.missile.at(-1)?.x_m ?? 0) / 1000, 9);
    }
  });
});

describe('height scale', () => {
  it('measures how many times heights are stretched against range', () => {
    // 16 km over 800 px is 0.05 px/m along; 1,700 m over 500 px is 0.294 px/m up: ×5.88.
    expect(
      heightStretch({ range: [0, 16], length_px: 800 }, { range: [900, 2600], length_px: 500 }),
    ).toBeCloseTo(500 / 1700 / 0.05, 9);
    // 10 km by 1 km in a 1,000 × 100 px plot is true scale.
    expect(
      heightStretch({ range: [-2, 8], length_px: 1000 }, { range: [0, 1000], length_px: 100 }),
    ).toBeCloseTo(1, 12);
  });

  it('locks a metre of height to a metre of range at true scale, growing up from the ground', () => {
    expect(sideViewChart(shots).layout.yaxis?.scaleanchor).toBeUndefined();
    // x is in km and y in m, so one y unit is a thousandth of an x unit on screen.
    expect(sideViewChart(shots, { trueScale: true }).layout.yaxis).toMatchObject({
      scaleanchor: 'x',
      scaleratio: 0.001,
      rangemode: 'tozero',
      constraintoward: 'bottom',
    });
  });
});

describe('speedChart', () => {
  it('plots Mach or true airspeed, with the target for reference', () => {
    const path = shots.shots[0]?.flyout.missile ?? [];
    const mach = speedChart(shots, { unit: 'kmh', speedMode: 'mach' }).data;
    expect(trace(mach, 'AIM-9M ×2').y?.[5]).toBe(path[5]?.mach);
    // The target flies at Mach 0.9 at the 1,000 m merge height.
    expect(trace(mach, 'Target').y).toEqual([0.9, 0.9].map((v) => expect.closeTo(v, 9)));
    const kmh = speedChart(shots, { unit: 'kmh', speedMode: 'speed' }).data;
    expect(trace(kmh, 'AIM-9M ×2').y?.[5]).toBeCloseTo((path[5]?.speed_ms ?? 0) * 3.6, 9);
  });
});
