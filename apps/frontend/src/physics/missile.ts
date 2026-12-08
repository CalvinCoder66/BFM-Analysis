/**
 * Missile flyout: a point-mass missile flown in the vertical plane through the launch aircraft
 * and a reference target that flies straight and level. See docs/plans/missile-flyouts.md.
 *
 * Coordinates: x is ground range from the launch point (the target starts at x = range_m), h is
 * absolute altitude. Every sample array shares one fixed time step, FLYOUT_DT.
 *
 * The model, per step:
 * - Thrust from the motor stages along the velocity, scaled by `pressureThrust` with altitude.
 *   Fuel burns at a steady rate per stage. Speed is clamped to the game's `maxSpeed_ms`.
 * - Drag = q·S·cxK·Cx(M), with Cx(M) the curve shared by every missile (fitted to the game's
 *   launch tables, data/missile-model.json) and S = π·(calibre/2)², plus the drag of lift: the
 *   lift times the angle of attack it needs, where the fins reach `finsAoa_rad` at the most lift
 *   they can make. Times a fitted factor.
 * - Lift limit: the fins make `finsLatAccel` g at the game's reference speed (1,800 km/h IAS),
 *   scaling with dynamic pressure; the autopilot never asks for more than `maxG`.
 * - Guidance: straight flight (holding the flight path) for `straightFlight_s`, then a loft if
 *   the missile has one, then proportional navigation with gravity compensation, for the whole
 *   flight: the game's tables have AIM-54 shots lasting 160 s against a 100 s `workTime_s`.
 * - The loft pulls up towards `elevation_rad` and ends once the target sits `targetElevation_rad`
 *   below the missile, or once the line of sight turns faster than `targetOmegaMax` degrees per
 *   second, which keeps short-range lofts low. The pull-up strength (LOFT_GAIN, LOFT_MAX_G) is
 *   fitted to the game's comparison tool (docs/FINDINGS.md).
 * - Infrared missiles launched beyond their seeker's lock range (`lockRange_m`) fly unguided,
 *   with no lift, from launch: the game's comparison tool does the same, and never locks later.
 * - It flies until it hits, its `timeLife_s` runs out, it can no longer close on the target, or
 *   it reaches the ground. `maxDistance_m` is not a limit: the game's own launch tables run
 *   well past it (AIM-9M: 18 km, yet 52 km shots at 15 km altitude).
 *
 * The lift limit and guidance laws are our reading of the game's settings; the drag curve is
 * checked against its launch tables, and the loft against its comparison tool.
 */
import type { Missile } from '../data/missile-schema';
import { G0, isa } from './atmosphere';
import { interp1 } from './interpolate';

/** Fixed time step of every flyout, s. */
export const FLYOUT_DT = 0.05;
/** Closest approach that counts as a hit: the reach of the larger proximity fuses. */
export const HIT_DISTANCE_M = 20;
/** The game's reference speed for missile fin authority (`baseIndSpeed`, 1,800 km/h IAS). */
const REF_Q = 0.5 * 1.225 * (1800 / 3.6) ** 2;
/**
 * The loft's pull-up: `angleToAccelMult` × this, in g per radian short of the loft angle, at most
 * LOFT_MAX_G. Fitted to the comparison tool's AIM-120C-5 lofts at 10 to 60 km, which a plain
 * `angleToAccelMult` undershoots by a third far out; the cap keeps missiles with large
 * multipliers (R-77: 17.5) from overshooting the launch tables' tail chases.
 */
const LOFT_GAIN = 4;
const LOFT_MAX_G = 5;

/** What every missile shares, fitted to the game's launch tables (data/missile-model.json). */
export interface MissileModel {
  /** Shared drag-coefficient curve; each missile multiplies it by its `cxK`. */
  mach: number[];
  cx: number[];
  /** Multiplier on the drag of lift (1 = lift × angle of attack). */
  liftDragFactor: number;
  /**
   * The least closing speed at impact that still counts for a maximum-range shot, per aspect:
   * the game's tables end chases with about 100 m/s left and head-on shots with about 500.
   */
  minClosing_ms: { headOn: number; goingAway: number };
}

export interface Launch {
  altitude_m: number;
  speed_ms: number;
}

export interface Target {
  range_m: number;
  /** Ground speed of the target, along the line from the launch point. */
  speed_ms: number;
  /** Target altitude minus launch altitude. */
  altitudeDelta_m: number;
  aspect: 'head-on' | 'going-away';
}

export interface MissileSample {
  t_s: number;
  x_m: number;
  h_m: number;
  speed_ms: number;
  mach: number;
  /** Load factor the missile pulls at this step. */
  gPulled: number;
  /** The most it could pull here: the lesser of its lift limit and `maxG`. */
  gAvailable: number;
  rangeToTarget_m: number;
  /** Rate the range to the target shrinks; negative when the target pulls away. */
  closing_ms: number;
}

export interface TargetSample {
  t_s: number;
  x_m: number;
  h_m: number;
}

export type FlyoutEventKind =
  | 'ignition'
  | 'stage2'
  | 'burnout'
  | 'guidanceStart'
  | 'loftEnd'
  | 'terminal';

export type FlyoutOutcome =
  | { kind: 'hit'; time_s: number; speed_ms: number; mach: number }
  | {
      kind: 'miss';
      /** `noLock`: an unguided infrared missile, launched beyond its seeker's lock range. */
      reason: 'timeLife' | 'cannotClose' | 'ground' | 'noLock';
      closest_m: number;
    };

export interface Flyout {
  missile: MissileSample[];
  target: TargetSample[];
  events: { t_s: number; kind: FlyoutEventKind }[];
  outcome: FlyoutOutcome;
}

export interface FlyoutOptions {
  model: MissileModel;
  /** Fly on past `timeLife_s` (for fitting the drag curve). Default false. */
  ignoreLimits?: boolean;
  /**
   * Guide infrared missiles from any range, as the game's launch tables do (AIM-9M: 52 km
   * against an 11 km lock range). Default false.
   */
  ignoreLock?: boolean;
  /** Give up after this long even without limits, s. Default 400. */
  maxTime_s?: number;
}

const referenceArea = (m: Missile) => Math.PI * (m.caliber_m / 2) ** 2;

function thrustAt(m: Missile, t: number, pressure: number): { thrust: number; burn: number } {
  let thrust = 0;
  let burn = 0;
  for (const s of m.motor) {
    if (t >= s.start_s && t < s.start_s + s.duration_s) {
      thrust += s.thrust_N;
      burn += s.massLost_kg / s.duration_s;
    }
  }
  if (thrust > 0 && m.pressureThrust) {
    // Tables run from high to low pressure; interp1 wants increasing x.
    const p = [...m.pressureThrust.pressure_Pa].reverse();
    const k = [...m.pressureThrust.mult].reverse();
    thrust *= interp1(p, k, pressure);
  }
  return { thrust, burn };
}

/** Fly one missile at a target and record every step until it hits or gives up. */
export function simulateFlyout(
  missile: Missile,
  launch: Launch,
  target: Target,
  options: FlyoutOptions,
): Flyout {
  const { model, ignoreLimits = false, ignoreLock = false, maxTime_s = 400 } = options;
  const g = missile.guidance;
  const area = referenceArea(missile);
  const lastBurn = Math.max(...missile.motor.map((s) => s.start_s + s.duration_s));
  const tEnd = ignoreLimits ? maxTime_s : Math.min(missile.timeLife_s, maxTime_s);
  const targetVx = target.aspect === 'head-on' ? -target.speed_ms : target.speed_ms;
  const targetH = launch.altitude_m + target.altitudeDelta_m;
  const locked =
    ignoreLock ||
    g.lockRange_m === undefined ||
    Math.hypot(target.range_m, target.altitudeDelta_m) <= g.lockRange_m;

  let x = 0;
  let h = launch.altitude_m;
  let v = launch.speed_ms;
  let gamma = 0; // flight path angle, rad
  let mass = missile.mass_kg;
  let lofting = g.loft !== undefined;
  let closest = Number.POSITIVE_INFINITY;

  const samples: MissileSample[] = [];
  const targetSamples: TargetSample[] = [];
  const events: Flyout['events'] = [];
  const once = new Set<FlyoutEventKind>();
  const mark = (t: number, kind: FlyoutEventKind) => {
    if (once.has(kind)) return;
    once.add(kind);
    events.push({ t_s: round(t), kind });
  };
  /** The flyout so far, with the events it reached by `end`, in time order. */
  const finish = (end: number, outcome: FlyoutOutcome): Flyout => ({
    missile: samples,
    target: targetSamples,
    events: events.filter((e) => e.t_s <= end).sort((a, b) => a.t_s - b.t_s),
    outcome,
  });
  missile.motor.forEach((s, i) => {
    events.push({ t_s: s.start_s, kind: i === 0 ? 'ignition' : 'stage2' });
    once.add(i === 0 ? 'ignition' : 'stage2');
  });

  for (let step = 0; ; step++) {
    const t = step * FLYOUT_DT;
    const atm = isa(h);
    const q = 0.5 * atm.density * v * v;
    const xt = target.range_m + targetVx * t;
    const dx = xt - x;
    const dh = targetH - h;
    const range = Math.hypot(dx, dh);
    const vx = v * Math.cos(gamma);
    const vh = v * Math.sin(gamma);
    const closing = -((dx * (targetVx - vx) + dh * -vh) / range);
    const gAvailable = Math.min(g.maxG, (missile.aero.finsLatAccel * q) / REF_Q);

    // Guidance: the normal load factor the autopilot asks for (positive pulls the nose up).
    let nCmd = locked ? Math.cos(gamma) : 0; // hold the flight path, or no lift unguided
    if (locked && t >= g.straightFlight_s) {
      mark(g.straightFlight_s, 'guidanceStart');
      const los = Math.atan2(dh, dx);
      const losRate = (dx * -vh - dh * (targetVx - vx)) / (range * range);
      if (lofting && g.loft) {
        const tooFast = Math.abs(losRate) > (g.loft.targetOmegaMax * Math.PI) / 180;
        if ((los < g.loft.targetElevation_rad && gamma > 0) || tooFast) {
          lofting = false;
          mark(t, 'loftEnd');
        } else {
          const pull = LOFT_GAIN * g.loft.angleToAccelMult * (g.loft.elevation_rad - gamma);
          nCmd += Math.min(pull, LOFT_MAX_G);
        }
      }
      if (!lofting) {
        nCmd += (g.navigationGain * Math.max(closing, 0) * losRate) / G0;
      }
    }
    if (g.activeRange_m !== undefined && range <= g.activeRange_m) mark(t, 'terminal');
    const gPulled = Math.max(-gAvailable, Math.min(gAvailable, nCmd));

    samples.push({
      t_s: round(t),
      x_m: x,
      h_m: h,
      speed_ms: v,
      mach: v / atm.speedOfSound,
      gPulled,
      gAvailable,
      rangeToTarget_m: range,
      closing_ms: closing,
    });
    targetSamples.push({ t_s: round(t), x_m: xt, h_m: targetH });

    // Did it pass the target during the last step? Closest approach of the straight-line
    // relative motion over the step.
    if (step > 0) {
      const prev = samples[step - 1] as MissileSample;
      const pdx = (targetSamples[step - 1] as TargetSample).x_m - prev.x_m;
      const pdh = targetH - prev.h_m;
      const rdx = dx - pdx;
      const rdh = dh - pdh;
      const len2 = rdx * rdx + rdh * rdh;
      const f = len2 > 0 ? Math.min(1, Math.max(0, -(pdx * rdx + pdh * rdh) / len2)) : 0;
      const miss = Math.hypot(pdx + f * rdx, pdh + f * rdh);
      closest = Math.min(closest, miss);
      if (miss <= HIT_DISTANCE_M) {
        // The fuse fires where the distance first falls to the hit radius:
        // |p + f·r|² = R² → len2·f² + 2(p·r)·f + |p|² − R² = 0, smaller root.
        const b = pdx * rdx + pdh * rdh;
        const c = pdx * pdx + pdh * pdh - HIT_DISTANCE_M ** 2;
        const fuse =
          len2 > 0 ? Math.max(0, (-b - Math.sqrt(Math.max(b * b - len2 * c, 0))) / len2) : 0;
        const time = round(prev.t_s + fuse * FLYOUT_DT);
        const speed = prev.speed_ms + fuse * (v - prev.speed_ms);
        samples.pop();
        targetSamples.pop();
        return finish(time, {
          kind: 'hit',
          time_s: time,
          speed_ms: speed,
          mach: speed / atm.speedOfSound,
        });
      }
    }

    const missed = (reason: 'timeLife' | 'cannotClose' | 'ground') =>
      finish(t, {
        kind: 'miss',
        reason: locked ? reason : 'noLock',
        closest_m: Math.min(closest, range),
      });
    if (h < 0) return missed('ground');
    if (t >= tEnd) return missed('timeLife');
    // Burnt out, past the loft, and losing ground: it will never get closer.
    if (t > lastBurn && t > g.straightFlight_s && !lofting && closing <= 0) {
      return missed('cannotClose');
    }
    if (t >= lastBurn) mark(lastBurn, 'burnout');

    // Integrate one step (semi-implicit Euler).
    const { thrust, burn } = thrustAt(missile, t, atm.pressure);
    const cx = missile.aero.cxK * interp1(model.mach, model.cx, v / atm.speedOfSound);
    const liftMax = Math.max((missile.aero.finsLatAccel * q) / REF_Q, 1e-6);
    const aoa = (missile.aero.finsAoa_rad * Math.abs(gPulled)) / liftMax;
    const dragForce = q * area * cx + model.liftDragFactor * Math.abs(gPulled) * mass * G0 * aoa;
    const accel = (thrust - dragForce) / mass - G0 * Math.sin(gamma);
    v = Math.min(Math.max(v + accel * FLYOUT_DT, 1), missile.maxSpeed_ms);
    gamma += ((G0 * (gPulled - Math.cos(gamma))) / v) * FLYOUT_DT;
    x += v * Math.cos(gamma) * FLYOUT_DT;
    h += v * Math.sin(gamma) * FLYOUT_DT;
    mass -= burn * FLYOUT_DT;
  }
}

const round = (t: number) => Math.round(t * 1e6) / 1e6;

/** Whether a flyout counts as a maximum-range shot would: a hit with enough closing speed left. */
export function isValidShot(flyout: Flyout, target: Target, model: MissileModel): boolean {
  const last = flyout.missile.at(-1);
  if (flyout.outcome.kind !== 'hit' || last === undefined) return false;
  const min =
    target.aspect === 'head-on' ? model.minClosing_ms.headOn : model.minClosing_ms.goingAway;
  return last.closing_ms >= min;
}

/**
 * The longest launch range that still gives a valid shot (see `isValidShot`) within the
 * missile's lifetime, and that shot's time of flight. Null if no range
 * works. Short shots can fail where longer ones work (a lofting missile overflies a close
 * target), so it scans ranges from 500 m to 400 km in 10% steps, then bisects above the longest
 * valid one to within 0.5%. An infrared missile's range stops at its seeker's lock range unless
 * `ignoreLock` is set.
 */
export function maxRange(
  missile: Missile,
  launch: Launch,
  target: Omit<Target, 'range_m'>,
  model: MissileModel,
  { ignoreLock = false }: { ignoreLock?: boolean } = {},
): { range_m: number; time_s: number } | null {
  const fly = (range_m: number) => {
    const t = { ...target, range_m };
    const flyout = simulateFlyout(missile, launch, t, { model, ignoreLock });
    return isValidShot(flyout, t, model) && flyout.outcome.kind === 'hit'
      ? flyout.outcome.time_s
      : null;
  };
  let best: { range_m: number; time_s: number } | null = null;
  for (let range = 500; range <= 400_000; range *= 1.1) {
    const time = fly(range);
    if (time !== null) best = { range_m: range, time_s: time };
  }
  if (best === null) return null;
  let hi = best.range_m * 1.1;
  while (hi - best.range_m > 0.005 * best.range_m) {
    const mid: number = (best.range_m + hi) / 2;
    const time = fly(mid);
    if (time === null) hi = mid;
    else best = { range_m: mid, time_s: time };
  }
  return best;
}

export interface TableShot {
  launch: Launch;
  target: Target;
  /** The game's time of flight for this shot. */
  time_s: number;
}

/** Every shot in the missile's launch tables, as flyout inputs (target at the launch altitude). */
export function launchTableShots(missile: Missile): TableShot[] {
  return missile.launchTables.flatMap((table) => {
    const a = isa(table.altitude_m).speedOfSound;
    return table.cases.map((c) => ({
      launch: { altitude_m: table.altitude_m, speed_ms: c.launchMach * a },
      target: {
        range_m: c.range_m,
        speed_ms: Math.abs(c.targetMach) * a,
        altitudeDelta_m: 0,
        aspect: c.targetMach < 0 ? ('head-on' as const) : ('going-away' as const),
      },
      time_s: c.time_s,
    }));
  });
}
