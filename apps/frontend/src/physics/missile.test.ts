import { testMissile } from '../test/missiles';
import { FLYOUT_DT, type MissileModel, maxRange, simulateFlyout } from './missile';

// Expected values are worked by hand (rocket equation, v' = −k·v² decay, closing-speed geometry),
// on fixture models where the answer has a closed form.

/** No drag at all, and any closing speed counts as a valid shot. */
const NO_DRAG: MissileModel = {
  mach: [0, 6],
  cx: [0, 0],
  liftDragFactor: 0,
  minClosing_ms: { headOn: 0, goingAway: 0 },
};
/** A motor that does nothing: the missile coasts at its launch speed. */
const COAST = [{ start_s: 0, duration_s: 1, thrust_N: 0, massLost_kg: 0.001 }];
const far = { range_m: 300_000, speed_ms: 0, altitudeDelta_m: 0, aspect: 'head-on' as const };
const at = (t: number) => Math.round(t / FLYOUT_DT);

describe('simulateFlyout', () => {
  it('gains the rocket equation’s speed from its motor', () => {
    // 10,800 N for 5.3 s burning 27.4 kg of 84.46 kg: exhaust speed 10,800 / (27.4 / 5.3) =
    // 2,089 m/s, Δv = 2,089 · ln(84.46 / 57.06) = 819.3 m/s on top of the launch 300 m/s.
    const f = simulateFlyout(testMissile(), { altitude_m: 5000, speed_ms: 300 }, far, {
      model: NO_DRAG,
    });
    expect(f.missile[at(6)]?.speed_ms).toBeCloseTo(1119.3, -1);
    expect(f.missile[at(6)]?.h_m).toBeCloseTo(5000, 3);
  });

  it('scales thrust with ambient pressure by the missile’s table', () => {
    // AIM-54: 1.0× thrust at 101,300 Pa and above, 1.223456× at 16,284 Pa and below. With no
    // drag the speed gained is proportional to thrust, so it is 1.223456× higher at 15 km
    // (12,000 Pa) than at sea level (101,325 Pa).
    const aim54 = testMissile({
      mass_kg: 446.788,
      motor: [{ start_s: 0.5, duration_s: 27.8, thrust_N: 12981.21, massLost_kg: 163.293 }],
      pressureThrust: { pressure_Pa: [101300, 16284.3], mult: [1, 1.223456] },
    });
    const gain = (altitude_m: number) => {
      const f = simulateFlyout(aim54, { altitude_m, speed_ms: 300 }, far, { model: NO_DRAG });
      return (f.missile[at(30)]?.speed_ms ?? 0) - 300;
    };
    expect(gain(15000) / gain(0)).toBeCloseTo(1.223456, 3);
  });

  it('slows as drag = q·S·cxK·Cx decays the speed', () => {
    // Coasting level at 5 km (ρ = 0.7364): v' = −k·v² with k = ρ·S·cxK·Cx / 2m
    // = 0.7364 · π·0.1² · 2 · 0.5 / 200 = 1.1568e-4, so v(10 s) = 400 / (1 + 400·k·10) = 273.5.
    const missile = testMissile({ mass_kg: 100, caliber_m: 0.2, motor: COAST, aero: { cxK: 2 } });
    const model = { ...NO_DRAG, cx: [0.5, 0.5] };
    const f = simulateFlyout(missile, { altitude_m: 5000, speed_ms: 400 }, far, { model });
    expect(f.missile[at(10)]?.speed_ms).toBeCloseTo(273.5, 0);
  });

  it('makes its fin G at the reference speed, scaling with dynamic pressure, capped at maxG', () => {
    // 37.5 g at 1,800 km/h (500 m/s) at sea level: 250 m/s is a quarter of the dynamic
    // pressure (9.4 g); 600 m/s would be 54 g, capped at the autopilot's 30 g.
    const missile = testMissile();
    const first = (speed_ms: number) =>
      simulateFlyout(missile, { altitude_m: 0, speed_ms }, far, { model: NO_DRAG }).missile[0];
    expect(first(250)?.gAvailable).toBeCloseTo(9.375, 2);
    expect(first(600)?.gAvailable).toBe(30);
  });

  it('hits a head-on target when the closing distance is gone, on a fixed time grid', () => {
    // 300 m/s each way closes 600 m/s: 6 km less the 20 m hit radius takes 9.967 s.
    const f = simulateFlyout(
      testMissile({ motor: COAST }),
      { altitude_m: 5000, speed_ms: 300 },
      { range_m: 6000, speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' },
      { model: NO_DRAG },
    );
    expect(f.outcome).toMatchObject({ kind: 'hit', speed_ms: 300 });
    expect(f.outcome.kind === 'hit' && f.outcome.time_s).toBeCloseTo(9.967, 2);
    // The target starts at x = range and flies towards the launch point; both tracks share one
    // fixed step.
    expect(f.target.length).toBe(f.missile.length);
    expect(f.target[at(1)]).toEqual({ t_s: 1, x_m: 5700, h_m: 5000 });
    expect(f.missile[at(1)]?.t_s).toBe(1);
  });

  it('gives up when its lifetime runs out, or when it cannot catch the target', () => {
    const missile = testMissile({ motor: COAST, timeLife_s: 5 });
    const launch = { altitude_m: 5000, speed_ms: 300 };
    const headOn = { range_m: 6000, speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' as const };
    // After 5 s the gap has shrunk by 600 m/s · 5 s to 3 km.
    expect(simulateFlyout(missile, launch, headOn, { model: NO_DRAG }).outcome).toEqual({
      kind: 'miss',
      reason: 'timeLife',
      closest_m: expect.closeTo(3000, 0),
    });
    // A target flying away at 400 m/s from a 300 m/s missile only gets further away.
    const runaway = { ...headOn, speed_ms: 400, aspect: 'going-away' as const };
    const f = simulateFlyout({ ...missile, timeLife_s: 60 }, launch, runaway, { model: NO_DRAG });
    expect(f.outcome).toMatchObject({ kind: 'miss', reason: 'cannotClose' });
  });

  it('flies an infrared missile unguided when launched beyond its seeker’s lock range', () => {
    const missile = testMissile({ motor: COAST, guidance: { lockRange_m: 5000 } });
    const launch = { altitude_m: 5000, speed_ms: 300 };
    const shot = (range_m: number, ignoreLock = false) =>
      simulateFlyout(
        missile,
        launch,
        { range_m, speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' },
        { model: NO_DRAG, ignoreLock },
      );
    expect(shot(4000).outcome.kind).toBe('hit');
    expect(shot(6000, true).outcome.kind).toBe('hit');
    // From 6 km it pulls nothing and falls, ½·g·t²: 397 m by 9 s. With no drag its 300 m/s
    // across the ground holds, so it passes the target after 6,000 / 600 = 10 s, 490 m below. The
    // closest straight line is a little less, across the relative path (600 m/s across, 98 m/s
    // down): 484 m.
    const unguided = shot(6000);
    expect(unguided.missile.every((s) => s.gPulled === 0)).toBe(true);
    expect(unguided.missile[at(9)]?.h_m).toBeCloseTo(5000 - 397.2, -1);
    expect(unguided.outcome).toEqual({
      kind: 'miss',
      reason: 'noLock',
      closest_m: expect.closeTo(484, -1),
    });
  });

  it('marks the motor and guidance phases in time order, and only those it reaches', () => {
    // AIM-7M-like two-stage motor: lights at 0.25 s, second stage at 4.75 s, out at 15.75 s.
    const twoStage = testMissile({
      mass_kg: 231.3,
      motor: [
        { start_s: 0.25, duration_s: 4.5, thrust_N: 21480, massLost_kg: 42.86 },
        { start_s: 4.75, duration_s: 11, thrust_N: 3766, massLost_kg: 18.37 },
      ],
    });
    const model = { ...NO_DRAG, cx: [0.3, 0.3] };
    const launch = { altitude_m: 5000, speed_ms: 270 };
    const target = {
      range_m: 30000,
      speed_ms: 270,
      altitudeDelta_m: 0,
      aspect: 'head-on' as const,
    };
    const f = simulateFlyout(twoStage, launch, target, { model });
    expect(f.outcome.kind).toBe('hit');
    expect(f.events).toEqual([
      { t_s: 0.25, kind: 'ignition' },
      { t_s: 0.4, kind: 'guidanceStart' },
      { t_s: 4.75, kind: 'stage2' },
      { t_s: 15.75, kind: 'burnout' },
    ]);
    // Cut short by its lifetime, it never reaches the second stage.
    const short = simulateFlyout({ ...twoStage, timeLife_s: 3 }, launch, target, { model });
    expect(short.events.map((e) => e.kind)).toEqual(['ignition', 'guidanceStart']);
  });

  it('lofts, then marks when an active seeker takes over', () => {
    // AIM-120-like: climbs towards 22° until the target is 3.5° below the line of sight, and
    // its seeker goes active inside 20 km.
    const amraam = testMissile({
      mass_kg: 161.5,
      caliber_m: 0.1778,
      motor: [{ start_s: 0, duration_s: 7.75, thrust_N: 15542, massLost_kg: 51.26 }],
      aero: { cxK: 1.225, finsLatAccel: 35, finsAoa_rad: 0.45 },
      timeLife_s: 120,
      guidance: {
        seeker: 'arh',
        straightFlight_s: 0.6,
        navigationGain: 6,
        maxG: 35,
        activeRange_m: 20000,
        loft: {
          elevation_rad: 0.384,
          targetElevation_rad: -0.0611,
          angleToAccelMult: 5,
          targetOmegaMax: 0.95,
        },
      },
    });
    const model = { ...NO_DRAG, cx: [0.5, 0.5], liftDragFactor: 1 };
    const target = {
      range_m: 50000,
      speed_ms: 270,
      altitudeDelta_m: 0,
      aspect: 'head-on' as const,
    };
    const f = simulateFlyout(amraam, { altitude_m: 5000, speed_ms: 270 }, target, { model });
    expect(f.outcome.kind).toBe('hit');
    const when = (kind: string) => f.events.find((e) => e.kind === kind)?.t_s ?? Number.NaN;
    expect(Math.max(...f.missile.map((s) => s.h_m))).toBeGreaterThan(6000);
    expect(when('loftEnd')).toBeGreaterThan(when('guidanceStart'));
    const terminal = at(when('terminal'));
    expect(f.missile[terminal]?.rangeToTarget_m).toBeLessThanOrEqual(20000);
    expect(f.missile[terminal - 1]?.rangeToTarget_m).toBeGreaterThan(20000);
    // A missile without a loft or an active seeker has neither event.
    const plain = simulateFlyout(testMissile(), { altitude_m: 5000, speed_ms: 270 }, target, {
      model,
    });
    expect(plain.events.some((e) => e.kind === 'loftEnd' || e.kind === 'terminal')).toBe(false);
  });
});

describe('maxRange', () => {
  const coaster = testMissile({ motor: COAST, timeLife_s: 20 });
  const launch = { altitude_m: 5000, speed_ms: 300 };

  it('is the range closed within the lifetime, head-on and going away', () => {
    // Head-on: 600 m/s closing for 20 s, plus the 20 m hit radius = 12,020 m. Going away from a
    // 200 m/s target: 100 m/s for 20 s + 20 m = 2,020 m. Found to within 0.5%.
    const headOn = maxRange(
      coaster,
      launch,
      { speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' },
      NO_DRAG,
    );
    expect(headOn?.range_m).toBeGreaterThan(12020 * 0.995);
    expect(headOn?.range_m).toBeLessThanOrEqual(12020);
    expect(headOn?.time_s).toBeCloseTo(20, 0);
    const away = maxRange(
      coaster,
      launch,
      { speed_ms: 200, altitudeDelta_m: 0, aspect: 'going-away' },
      NO_DRAG,
    );
    expect(away?.range_m).toBeGreaterThan(2020 * 0.995);
    expect(away?.range_m).toBeLessThanOrEqual(2020);
  });

  it('stops at an infrared seeker’s lock range', () => {
    // The coaster reaches 12,020 m head-on (above), but locks only from 5 km.
    const ir = { ...coaster, guidance: { ...coaster.guidance, lockRange_m: 5000 } };
    const target = { speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' as const };
    const r = maxRange(ir, launch, target, NO_DRAG);
    expect(r?.range_m).toBeGreaterThan(5000 * 0.995);
    expect(r?.range_m).toBeLessThanOrEqual(5000);
    expect(maxRange(ir, launch, target, NO_DRAG, { ignoreLock: true })?.range_m).toBeGreaterThan(
      12020 * 0.995,
    );
  });

  it('needs the closing speed the end condition asks for', () => {
    // 600 m/s closing is not enough when a head-on shot must close at 700 m/s or more.
    const strict = { ...NO_DRAG, minClosing_ms: { headOn: 700, goingAway: 0 } };
    expect(
      maxRange(coaster, launch, { speed_ms: 300, altitudeDelta_m: 0, aspect: 'head-on' }, strict),
    ).toBeNull();
  });
});
