# Missile flyouts

The Missiles view flies each air-to-air missile the selected aircraft carries at a reference
target. It shows the flight path from the side, speed, Mach, distance to target and G against
time, and each missile's time to impact, impact speed and maximum range. It covers what the
game's own comparison tool (hangar, Flightpath tab) shows and adds Mach, the G margin the missile
has left along the way, and the maximum range for the chosen launch and target.

The launch comes from the dashboard's aircraft side: the aircraft, its altitude and speed, and the
missiles in its loadout. The target flies straight at constant speed, head-on or going away, at a
chosen range and height difference. Everything is 2D, in the vertical plane.

## The missile data

`mise run data:extract` writes `data/missiles/<nation>/<id>.json` for every air-to-air missile on a roster
loadout, from `aces.vromfs.bin_u/gamedata/weapons/rocketguns/<id>.blkx` at the same datamine tag
as the aircraft. Missiles whose physics fields are identical (the `_default` copies,
aircraft-specific copies such as `us_aim7m_sparrow_f_15`) share one file that lists the others as
aliases. Values are SI, angles in radians.

| Field | From | Meaning |
| --- | --- | --- |
| Mass, calibre, length | `mass`, `caliber`, `length` | Launch mass; reference area = π·(calibre/2)² |
| Motor | `force`/`timeFire`/`massEnd` (+ `…1` for a second stage), or `propulsion0.impulse*` (AIM-54) | Thrust and burn time per stage, fuel burnt linearly. `fireDelay` delays ignition |
| Thrust with altitude | `extPressureToThrustMult` (AIM-54 only) | Thrust multiplier against ambient pressure |
| Drag | `CxK` | Per-missile multiplier on the shared drag curve. `dragCx` is the drag on the pylon, used for the aircraft's store drag |
| Speed cap | `endSpeed` | The game clamps missile speed to this |
| Lift | `finsLatAccel`, or `loadFactorMax` where 2.62 dropped it (`liftEstimated: true`), `finsAoaHor` | Fin G at the reference speed, and the angle it needs |
| Guidance | `guidanceType`, `guidance.*` (`selfHomingAutopilot` since 2.62) | Seeker (infrared, semi-active, active), straight-flight time after launch, navigation gain, G limit, loft settings |
| Lock range | `opticalSeeker.rangeMax` (infrared) | `lockRange_m`: beyond it, the missile flies unguided |
| Active range | radar seeker settings (active radar) | `activeRange_m`: where the seeker goes active |
| Lifetime | `timeLife` | The missile self-destructs at this time |
| Launch tables | `guidance.table0…3` | The game's own maximum range and time of flight at 1, 5, 10 and 15 km |

Each launch table holds four shots: for each launch Mach (0.9 and 1.2), one against a target flying
away at `targetMach` (0.9) and one head-on (`targetMach2Mult` is always −1). The game generated
them with its own simulation, so they are the reference the model is fitted to.

## The flyout model

`apps/frontend/src/physics/missile.ts` is a point-mass missile in the vertical plane, stepped every
0.05 s in pure TypeScript so it reruns as inputs change. Each step:

- **Thrust** from the motor stages along the flight path, scaled with ambient pressure where the
  file says so, burning fuel at a steady rate. Speed is clamped to `endSpeed`.
- **Drag** = q·S·`CxK`·Cx(M), with one Cx(M) curve shared by every missile.
- **Drag of lift** = lift × the angle of attack it needs, where the fins reach `finsAoaHor` at the
  most lift they can make, times a fitted factor (0.85).
- **Lift limit**: `finsLatAccel` g at the game's reference speed of 1,800 km/h IAS
  (`baseIndSpeed`), scaling with dynamic pressure, capped at the missile's G limit.
- **Guidance**: straight flight for `timeOut`, then the loft, then proportional navigation with
  gravity compensation. The loft climbs towards `loftElevation` at 4 × `loftAngleToAccelMult` g
  per radian of error, at most 5 g, and ends when the target sits `loftTargetElevation` below the
  line of sight or the line of sight turns faster than `loftTargetOmegaMax` degrees per second.
  The loft is fitted to the comparison tool's AIM-120C-5 shots at 10–60 km.
- **Infrared lock** is decided at launch: beyond `lockRange_m` the missile never guides.
- **End**: a hit is the first moment within 20 m of the target. A miss is `timeLife` (lifetime
  ran out), `cannotClose` (burnt out, loft finished and losing ground), `ground` or `noLock`.

**Maximum range** is the longest launch range whose shot hits within the lifetime with at least
the closing speed the game's table shots end with (medians: 525 m/s head-on, 117 m/s going away).
It scans 500 m to 400 km and bisects to 0.5%.

## How well it fits

`mise run data:fit-missiles` fits the shared drag curve, the lift-drag factor and the end
condition to every launch-table shot and writes `data/missile-model.json`. A data test holds the
shipped model to the fit and to the comparison-tool shots in [FINDINGS.md](FINDINGS.md).

| Against the launch tables (632 shots, 50 missiles) | Median error | 90th percentile |
| --- | --- | --- |
| Time of flight | 2.2% | 8.6% |
| Maximum range | 2.1% | 12.3% |
| Time of flight with the community's "G7 × `CxK`" drag | 16% | 32% |

The fitted curve is about 2× G7 subsonic, peaks near 0.72 at Mach 1–1.1, and falls to about
1.5× G7 above Mach 2. Left free, the fit traded subsonic drag for lift drag and drove subsonic Cx
to almost zero, so it penalises bends in the ratio to G7.

Against the game's comparison tool, radar missiles reach the target within 2.5% of the game's time
and infrared missiles guide or fall exactly where the lock range says; details in
[FINDINGS.md](FINDINGS.md).

What the tables showed about the game's rules:

- `maxDistance` is not a limit: the AIM-9M's is 18 km, yet its tables run 52 km shots at 15 km.
- Guidance outlasts `guidance.workTime`: AIM-54 table shots last 160 s against a 100 s
  `workTime`, so flyouts guide for the whole lifetime.
- The tables' target direction can flip: the R.530's use `targetMach` −0.8, so the files spell
  out each shot with a signed target Mach.
- Some table shots outlast the lifetime (PL-5EII: 30 s against 23 s). These, with the long lofted
  AIM-120A and Super 530F shots, are the largest remaining range errors.

## Interface

The view builds on these pure functions; `data/missile-model.ts` exports the fitted
`MISSILE_MODEL` to pass in.

```ts
simulateFlyout(missile, launch: { altitude_m, speed_ms }, target: {
  range_m, speed_ms, altitudeDelta_m, aspect: 'head-on' | 'going-away'
}, { model, ignoreLock?, ignoreLimits? }): {
  missile: { t_s, x_m, h_m, speed_ms, mach, gPulled, gAvailable, rangeToTarget_m, closing_ms }[];
  target: { t_s, x_m, h_m }[];
  events: { t_s, kind: 'ignition' | 'stage2' | 'burnout' | 'guidanceStart' | 'loftEnd' | 'terminal' }[];
  outcome:
    | { kind: 'hit'; time_s; speed_ms; mach }
    | { kind: 'miss'; reason: 'timeLife' | 'cannotClose' | 'ground' | 'noLock'; closest_m };
}

maxRange(missile, launch, target: Omit<Target, 'range_m'>, model): { range_m, time_s } | null
launchTableShots(missile): { launch, target, time_s }[]   // the game's table shots, as inputs
```

- `x_m` is ground range from the launch point, with the target starting at `x = range_m`; `h_m` is
  absolute altitude; `altitudeDelta_m` is target minus launch altitude.
- `missile` and `target` share the time step and length. A hit ends them at the last step before
  impact.
- `gPulled` is the load the missile pulls; `gAvailable` is the most it could pull there. The gap is
  its margin.
- Events come in time order and only when reached: `terminal` marks an active radar seeker coming
  within `activeRange_m`.
- `ignoreLock` guides infrared missiles from any range, as the launch tables do; `ignoreLimits`
  flies past the lifetime, for fitting.

## Open questions

- Whether the lift limit reading (`finsLatAccel` g at 1,800 km/h IAS) is right. The comparison
  tool's figures against a turning target, or a test shot, would tell.
- What `loftAngleToAccelMult` means. The fitted loft matches the AIM-120C-5, but the R-77-1 and
  PL-12A still end their lofts 3–4 s early at 60 km.
- The game's own end condition for a maximum-range shot; ours is the median closing speed of its
  table shots.
- Dual-pulse motors (PL-15): the autopilot decides when the second pulse lights. No roster aircraft
  carries one yet.
- No missile has been fired in a timed in-game test yet; the comparison tool is the only check
  beyond the tables.
