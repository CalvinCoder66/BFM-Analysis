import { sideConfig, testScenario } from '../../test/scenarios';
import { computeMatchup } from '../comparison/matchup';
import {
  beyondLock,
  computeShots,
  DEFAULT_MISSILE_SETUP,
  missileHeadline,
  nearestTableCase,
  sideMissiles,
} from './shots';

// The fixture F-14D's "phoenix" quick pick: AIM-9M on both outer wing slots and six AIM-54C.
const scenario = testScenario({ defender: sideConfig('f-14d', { loadoutId: 'phoenix' }) });
const matchup = computeMatchup(scenario);
const names = (list: { missile: { name: string }; count: number | null }[]) =>
  list.map(({ missile, count }) => [missile.name, count]);

describe('sideMissiles', () => {
  it('lists the missiles on the load, totalled, in slot order', () => {
    expect(names(sideMissiles(matchup, scenario, 'defender', 'loadout'))).toEqual([
      ['AIM-9M', 2],
      ['AIM-54C', 6],
    ]);
  });

  it('lists every missile the jet can carry, without counts', () => {
    expect(names(sideMissiles(matchup, scenario, 'defender', 'all'))).toEqual([
      ['AIM-9M', null],
      ['AIM-9L', null],
      ['AIM-7M', null],
      ['AIM-54A', null],
      ['AIM-54C', null],
    ]);
  });

  it('has none for a load without pylon picks', () => {
    expect(sideMissiles(matchup, scenario, 'attacker', 'loadout')).toEqual([]);
    expect(missileHeadline(computeShots(matchup, scenario, DEFAULT_MISSILE_SETUP), 'kmh')).toEqual({
      lead: 'No missiles',
      detail: 'on this load',
    });
  });
});

describe('computeShots', () => {
  it('fires at the target Mach at its own height, kept above the ground', () => {
    const shots = computeShots(matchup, scenario, {
      ...DEFAULT_MISSILE_SETUP,
      side: 'defender',
      altitudeDelta_m: -6_000,
    });
    // ISA speed of sound at sea level is 340.29 m/s; the 1,000 m merge leaves the target 1 km below.
    expect(shots.target.speed_ms).toBeCloseTo(0.9 * 340.29, 1);
    expect(shots.target.altitudeDelta_m).toBe(-1_000);
    expect(shots.launch.altitude_m).toBe(1_000);
    expect(shots.shots.map((s) => s.colour)).toEqual(['#fbbf24', '#34d399']);
  });

  it('heads the hotbar with the quickest hit', () => {
    const shots = computeShots(matchup, scenario, {
      ...DEFAULT_MISSILE_SETUP,
      side: 'defender',
      range_m: 8_000,
    });
    const hits = shots.shots.flatMap((s) =>
      s.flyout.outcome.kind === 'hit' ? [[s.missile.name, s.flyout.outcome.time_s] as const] : [],
    );
    const [name, time] = [...hits].sort((a, b) => a[1] - b[1])[0] ?? ['', 0];
    expect(missileHeadline(shots, 'kmh').lead).toBe(name);
    expect(missileHeadline(shots, 'kmh').detail).toMatch(
      new RegExp(`^hits in ${time.toFixed(1)} s at \\d+ km/h$`),
    );
  });
});

describe('nearestTableCase', () => {
  it('picks the closest altitude and launch Mach with the same aspect', () => {
    const shots = computeShots(matchup, scenario, {
      ...DEFAULT_MISSILE_SETUP,
      side: 'defender',
      aspect: 'going-away',
    });
    const aim9m = shots.shots[0]?.missile;
    if (!aim9m) throw new Error('no AIM-9M');
    // Launch at 800 km/h IAS at 1,000 m is about Mach 0.69, nearer 0.9 than 1.2; the AIM-9M's
    // 1 km table gives 3,033 m and 11.2 s against a Mach 0.9 target flying away.
    expect(nearestTableCase(aim9m, shots)).toEqual({
      altitude_m: 1_000,
      launchMach: 0.9,
      targetMach: 0.9,
      range_m: 3032.68,
      time_s: 11.1628,
    });
  });
});

describe('beyondLock', () => {
  it('names the infrared missiles launched past their seeker lock range, by slant range', () => {
    const at = (range_m: number, altitudeDelta_m = 0) =>
      beyondLock(
        computeShots(matchup, scenario, {
          ...DEFAULT_MISSILE_SETUP,
          side: 'defender',
          range_m,
          altitudeDelta_m,
        }),
      );
    // The AIM-9M locks out to 11 km; the radar-guided AIM-54C has no lock range.
    expect(at(10_500)).toEqual([]);
    expect(at(12_000)).toEqual([{ lockRange_m: 11_000, names: ['AIM-9M'] }]);
    // 10.5 km away but 4 km higher: √(10.5² + 4²) = 11.2 km, past the lock range.
    expect(at(10_500, 4_000)).toEqual([{ lockRange_m: 11_000, names: ['AIM-9M'] }]);
  });
});
