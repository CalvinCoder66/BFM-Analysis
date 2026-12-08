/**
 * The Missiles view's model: which missiles a side carries, the launch and target it fires them
 * at, and each missile's flyout. Pure, so the charts and stats share one computation.
 */
import type { Aircraft } from '../../data/aircraft-schema';
import { MISSILE_MODEL } from '../../data/missile-model';
import type { Missile } from '../../data/missile-schema';
import { carriedMissiles, missileFor } from '../../data/missiles';
import { casToTas, isa } from '../../physics/atmosphere';
import {
  type Flyout,
  type Launch,
  launchTableShots,
  maxRange,
  simulateFlyout,
  type Target,
} from '../../physics/missile';
import { formatSpeed, type SpeedUnit } from '../../shared/format';
import {
  effectiveLoadout,
  type Matchup,
  type Scenario,
  type Side,
  sideMergeCas,
} from '../comparison/matchup';

export type { FlyoutEventKind, MissileSample } from '../../physics/missile';
export type Aspect = Target['aspect'];

export type MissileSet = 'loadout' | 'all';

/** The shot the view fires: who launches, which missiles, and the reference target. */
export interface MissileSetup {
  side: Side;
  set: MissileSet;
  range_m: number;
  targetMach: number;
  aspect: Aspect;
  altitudeDelta_m: number;
}

/** The game's launch-table defaults: a Mach 0.9 target, here head-on at 10 km and level. */
export const DEFAULT_MISSILE_SETUP: MissileSetup = {
  side: 'attacker',
  set: 'loadout',
  range_m: 10_000,
  targetMach: 0.9,
  aspect: 'head-on',
  altitudeDelta_m: 0,
};

/** One colour per missile, in order; none clash with the side colours. */
export const MISSILE_COLOURS = ['#fbbf24', '#34d399', '#c084fc', '#f472b6', '#22d3ee', '#a3e635'];
export const TARGET_COLOUR = '#94a3b8';

export interface Shot {
  missile: Missile;
  /** How many the load carries, or null when listing every missile the jet can carry. */
  count: number | null;
  colour: string;
  flyout: Flyout;
}

export interface Shots {
  aircraft: Aircraft;
  launch: Launch;
  target: Target;
  shots: Shot[];
}

/** Every air-to-air missile any of the aircraft's pylon slots can take, in slot order. */
function everyMissile(aircraft: Aircraft): Missile[] {
  const found = new Set<Missile>();
  for (const slot of aircraft.stores?.slots ?? []) {
    for (const preset of slot.presets) {
      for (const weapon of preset.weapons) {
        const missile = missileFor(weapon.id);
        if (missile) found.add(missile);
      }
    }
  }
  return [...found];
}

/** The missiles a side would fire: those on its load, or every one it can carry. */
export function sideMissiles(
  m: Matchup,
  scenario: Scenario,
  side: Side,
  set: MissileSet,
): { missile: Missile; count: number | null }[] {
  const { aircraft } = m[side];
  if (set === 'all') return everyMissile(aircraft).map((missile) => ({ missile, count: null }));
  const selection = effectiveLoadout(aircraft, scenario[side]).selection;
  return aircraft.stores && selection ? carriedMissiles(aircraft.stores, selection) : [];
}

/** Launch at the merge altitude and the side's merge speed; the target flies at its Mach. */
export function computeShots(m: Matchup, scenario: Scenario, setup: MissileSetup): Shots {
  const altitude_m = scenario.altitude_m;
  const launch = { altitude_m, speed_ms: casToTas(sideMergeCas(scenario, setup.side), altitude_m) };
  const targetAltitude = Math.max(0, altitude_m + setup.altitudeDelta_m);
  const target: Target = {
    range_m: setup.range_m,
    speed_ms: setup.targetMach * isa(targetAltitude).speedOfSound,
    altitudeDelta_m: targetAltitude - altitude_m,
    aspect: setup.aspect,
  };
  const shots = sideMissiles(m, scenario, setup.side, setup.set).map(({ missile, count }, i) => ({
    missile,
    count,
    colour: MISSILE_COLOURS[i % MISSILE_COLOURS.length] as string,
    flyout: simulateFlyout(missile, launch, target, { model: MISSILE_MODEL }),
  }));
  return { aircraft: m[setup.side].aircraft, launch, target, shots };
}

/**
 * The longest range that still makes a valid shot under the same launch and target, or null.
 * About 60 flyouts, so callers memoise it.
 */
export function shotMaxRange(shots: Shots, missile: Missile) {
  const { range_m: _, ...target } = shots.target;
  return maxRange(missile, shots.launch, target, MISSILE_MODEL);
}

/** The game's launch-table case nearest this shot: closest altitude and launch Mach, same aspect. */
export function nearestTableCase(missile: Missile, shots: Shots) {
  const table = [...missile.launchTables].sort(
    (a, b) =>
      Math.abs(a.altitude_m - shots.launch.altitude_m) -
      Math.abs(b.altitude_m - shots.launch.altitude_m),
  )[0];
  const launchMach = shots.launch.speed_ms / isa(shots.launch.altitude_m).speedOfSound;
  const sign = shots.target.aspect === 'head-on' ? -1 : 1;
  const match = table?.cases
    .filter((c) => Math.sign(c.targetMach) === sign)
    .sort((a, b) => Math.abs(a.launchMach - launchMach) - Math.abs(b.launchMach - launchMach))[0];
  return table && match ? { altitude_m: table.altitude_m, ...match } : null;
}

/**
 * The game's own maximum range for the table shot nearest this one, beside our model's for the
 * same shot, so the view can show how far to trust the curves. Null without launch tables.
 */
export function tableCheck(missile: Missile, shots: Shots) {
  const game = nearestTableCase(missile, shots);
  if (!game) return null;
  const shot = launchTableShots(missile).find(
    (s) =>
      s.launch.altitude_m === game.altitude_m &&
      s.target.range_m === game.range_m &&
      s.time_s === game.time_s,
  );
  const { range_m: _, ...target } = shot?.target ?? shots.target;
  return {
    game,
    // The tables assume a seeker lock at any range.
    ours: shot ? maxRange(missile, shot.launch, target, MISSILE_MODEL, { ignoreLock: true }) : null,
  };
}

/**
 * Infrared missiles in the shot launched beyond their seeker's lock range, so flying unguided,
 * grouped by lock range: e.g. AIM-9L and AIM-9M at 11 km.
 */
export function beyondLock(shots: Shots): { lockRange_m: number; names: string[] }[] {
  const slant = Math.hypot(shots.target.range_m, shots.target.altitudeDelta_m);
  const groups = new Map<number, string[]>();
  for (const { missile } of shots.shots) {
    const lock = missile.guidance.lockRange_m;
    if (lock !== undefined && slant > lock)
      groups.set(lock, [...(groups.get(lock) ?? []), missile.name]);
  }
  return [...groups].map(([lockRange_m, names]) => ({ lockRange_m, names }));
}

export const MISS_REASONS = {
  timeLife: 'runs out of time',
  cannotClose: 'can no longer close',
  ground: 'hits the ground',
  noLock: 'no seeker lock at launch, flies unguided',
} as const;

/** Hotbar headline: the quickest hit, or why none hit. */
export function missileHeadline(shots: Shots, unit: SpeedUnit): { lead: string; detail: string } {
  if (shots.shots.length === 0) return { lead: 'No missiles', detail: 'on this load' };
  const hits = shots.shots
    .flatMap((s) => (s.flyout.outcome.kind === 'hit' ? [{ s, o: s.flyout.outcome }] : []))
    .sort((a, b) => a.o.time_s - b.o.time_s);
  const first = hits[0];
  const km = `${(shots.target.range_m / 1000).toFixed(1)} km`;
  if (!first) return { lead: 'No hit', detail: `at ${km}` };
  return {
    lead: first.s.missile.name,
    detail: `hits in ${first.o.time_s.toFixed(1)} s at ${formatSpeed(first.o.speed_ms, unit)}`,
  };
}
