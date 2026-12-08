# Plan: air-to-air missile flyouts

**Status:** draft, 2026-12-08 · **Owner:** Calvin · **Progress:** M1 merged, M2 in review

## Goal

Show what each air-to-air missile an aircraft can carry does after launch, against a reference
target. Show it as a 2D picture of the flight path, plus time to impact and speed all along the
route. The game's own comparison tool (added in mid-2026) shows a trajectory graph and
distance/speed against time. We aim to match it and add what it leaves out: Mach and the G the
missile can still pull along the route, the energy left at impact, and where the shot stops
working.

The launch conditions come from the aircraft side of the dashboard: the launch aircraft, its
altitude and speed, and the missiles its loadout carries. So the aircraft data comes first, and
it is now real (milestone 7 of the [pipeline plan](backend-pipeline.md)).

## Decisions

| Topic | Decision |
| --- | --- |
| View | 2D only: a side view (altitude against ground range) and time charts. No 3D scene |
| Missiles | Every air-to-air missile a roster aircraft can carry, read from the same datamine tag as the aircraft |
| Reference target | Flies straight at constant speed, head-on or going away, at a chosen range and height difference. The defaults match the game's launch tables (target at Mach 0.9, launch at Mach 0.9 or 1.2) |
| Physics | A point-mass missile in the vertical plane, stepped in time in pure TypeScript (`physics/missile.ts`) so it reruns live as inputs change |
| Split | The pipeline thread owns the missile data and the flyout physics with their validation. The frontend thread owns the view |

## The data: what the missile files hold

Every missile is a `rocket` block in `aces.vromfs.bin_u/gamedata/weapons/rocketguns/<id>.blkx`.
The aircraft loadouts already name these files (`stores…weapons[].id`). All values are SI.

| Field | From | Meaning |
| --- | --- | --- |
| Mass, calibre, length | `mass`, `caliber`, `length` | Launch mass; reference area = π·(calibre/2)² |
| Motor | `force`/`timeFire`/`massEnd` (+ `…1` for a second stage), or `propulsion0.impulse*` (AIM-54) | Thrust and burn time per stage, with fuel burnt linearly. `fireDelay` delays ignition |
| Thrust with altitude | `extPressureToThrustMult` (AIM-54 only) | Thrust multiplier against ambient pressure |
| Drag | `CxK` | Per-missile multiplier on a shared drag-vs-Mach curve (see below). `dragCx` is the drag of the missile *on the pylon*, already used for the aircraft's store drag |
| Speed cap | `endSpeed` | The game clamps missile speed to this (m/s) |
| Lift and turning | `wingAreaMult`, `finsAoaHor` (rad), `finsLatAccel`, `CyK`/`CyMachMult` (a few), `thrustVectoringAngle` (a few) | Kept with the game's names until the physics milestone pins down their meaning |
| Guidance | `guidanceType`, `guidance.*` | Seeker (IR, semi-active, active), inertial/datalink, the straight-flight time after launch (`timeOut`), guidance time (`workTime`), PN gain (`propNavMult`), G limit (`reqAccelMax`), loft settings, lock range |
| Lifetime | `timeLife`, `maxDistance` | The missile self-destructs at whichever comes first |
| Launch tables | `guidance.table0…3` | The game's own maximum range and time of flight at 1, 5, 10 and 15 km (see below). Each table holds four shots: for each launch Mach, one against a target flying away at `targetMach` and one against `targetMach × targetMach2Mult` (always -1: the same speed, head-on). The files spell each shot out with a signed target Mach |

Missiles whose physics fields are identical (the `_default` copies, aircraft-specific copies such
as `us_aim7m_sparrow_f_15`) are merged into one file that lists the others as aliases.

## The physics, and how we know it's right

Gaijin's open-source Dagor engine publishes the atmosphere model but not the missile or ballistics
code, so the model is worked out from evidence.

**The game's launch tables are the reference.** Each missile file carries tables of the maximum
launch range and its time of flight against a target at Mach 0.9, launched at Mach 0.9 and 1.2,
head-on and going away, at up to four altitudes. The game generated them with its own simulation,
so a flyout fired at the table's range must reach the target in the table's time, and `maxRange`
must find the table's range. The roster's missiles give 520 such shots over 41 distinct missiles.

**The model** (`physics/missile.ts`), per step:

- Thrust from the motor stages along the flight path, scaled with ambient pressure where the file
  says so (AIM-54), burning fuel at a steady rate. Speed is clamped to `maxSpeed_ms`.
- Drag = q·S·`CxK`·Cx(M), with one Cx(M) curve shared by every missile and S = π·(calibre/2)².
- Drag of lift = lift × the angle of attack it needs, where the fins reach `finsAoa_rad` at the
  most lift they can make. Fitted with a free factor, this came out at 0.80 (0.99 before the loft
  was fitted), close to the plain "lift × angle" reading.
- Lift limit: `finsLatAccel` g at the game's reference speed of 1,800 km/h IAS (`baseIndSpeed`,
  the same for every missile), scaling with dynamic pressure, capped at `maxG`. Our reading,
  supported only by `finsLatAccel` sitting next to each missile's G limit; not checked yet.
- Guidance: straight flight for `straightFlight_s`, then the loft (climb towards
  `elevation_rad` at 4× `angleToAccelMult` g per radian of error, at most 5 g, until the target
  sits `targetElevation_rad` below the line of sight or the line of sight turns faster than
  `targetOmegaMax` degrees per second), then proportional navigation with gravity compensation.
  The loft's strength and cut-off are fitted to the comparison tool's AIM-120C-5 lofts
  (`FINDINGS.md`).
- A hit is the first moment within 20 m of the target.

**Fit and results** (`mise run data:fit-missiles`, stored in `data/missile-model.json`):

| Model | Time of flight, median error | 90th percentile |
| --- | --- | --- |
| G7 ballistic curve × `CxK`, as a community reverse-engineer described | 16% | 32% |
| Fitted shared curve × `CxK`, with lift drag | 2.0% | 10.0% |

| `maxRange` against the tables | Median error | 90th percentile | Shots more than 20% off |
| --- | --- | --- | --- |
| Fitted model and end condition | 2.0% | 12.8% | 24 of 520 (worst: AIM-120D at 1 km, +63%) |

Before the loft was fitted to the comparison tool (see the guidance notes below), these were 2.2%
and 10.5% on time, and 2.4%, 10.6% and 19 shots on range: the steeper loft fits the medians a
little better and the worst range shots a little worse.

The fitted curve is about 2× G7 subsonic, peaks near 0.72 at Mach 1–1.1, and falls to about 1.5×
G7 above Mach 2. Left free, the fit traded subsonic drag for lift drag and drove subsonic Cx to
almost zero. So the fit penalises bends in the ratio to G7, which also gave the best fit of the
weights tried. A committed test holds the shipped model to these figures.

**What the tables showed about the game's rules:**

- *End of a maximum-range shot:* the game's table shots arrive with about 528 m/s of closing
  speed head-on and about 113 m/s in a chase (medians, shots not cut short by the lifetime). `maxRange`
  uses those as the end condition. It's an empirical rule, not the game's stated one.
- *`maxDistance` is not a limit:* the tables run far past it (AIM-9M: 18 km, yet 52 km shots at
  15 km altitude), so flyouts ignore it.
- *Guidance outlasts `workTime`:* AIM-54 table shots last 160 s against a 100 s `workTime`, so
  flyouts guide for the whole lifetime.
- *The tables' target direction can flip:* the R.530's tables use `targetMach` −0.8, so the files
  spell out each shot with a signed target Mach.
- *Some table shots outlast the lifetime:* PL-5EII shots take 30 s against a 23 s `timeLife`.
  These are the largest remaining range errors, with the long lofted AIM-120A and Super 530F
  shots.

**The game's comparison tool is the golden source.** It plots speed against time from the game's
own physics for conditions we choose. A handful of readings (AIM-9M, AIM-120C-5, an AIM-7 and an
R-27ER, at 1 km and 10 km) test the curve shape between Mach 1 and 2, where the tables say least,
and the lift limit. In-game test shots confirm the result.

## Flyout interface (agreed with the frontend thread)

`physics/missile.ts` exports pure functions; `data/missile-model.ts` exports the fitted
`MISSILE_MODEL` to pass in. The view builds on these, so changes go through both threads.

```ts
simulateFlyout(missile, launch: { altitude_m, speed_ms }, target: {
  range_m, speed_ms, altitudeDelta_m, aspect: 'head-on' | 'going-away'
}, { model: MISSILE_MODEL }): {
  missile: { t_s, x_m, h_m, speed_ms, mach, gPulled, gAvailable, rangeToTarget_m, closing_ms }[];
  target: { t_s, x_m, h_m }[];
  events: { t_s, kind: 'ignition' | 'burnout' | 'stage2' | 'guidanceStart' | 'loftEnd' | 'terminal' }[];
  outcome:
    | { kind: 'hit'; time_s; speed_ms; mach }
    | { kind: 'miss'; reason: 'timeLife' | 'cannotClose' | 'ground'; closest_m };
}

maxRange(missile, launch, target: Omit<Target, 'range_m'>, MISSILE_MODEL): { range_m, time_s } | null
launchTableShots(missile): { launch, target, time_s }[]   // the game's table shots, as inputs
```

- **Coordinates.** `x_m` is ground range from the launch point; the target starts at
  `x = range_m`. `h_m` is absolute altitude. `altitudeDelta_m` is target altitude minus launch
  altitude.
- **Time.** `missile` and `target` share one fixed time step (`FLYOUT_DT`, 0.05 s) and the same
  length, so the view can interpolate time ticks. A hit ends the arrays at the last step before
  impact.
- **G.** `gPulled` is the load the missile pulls at that step; `gAvailable` is the most it could
  pull there (the lesser of its lift limit and `maxG`). The gap is its margin.
- **Events,** in time order: `ignition` and `stage2` when a motor stage lights, `burnout` when the
  last one ends, `guidanceStart` when the straight-flight time ends, `loftEnd` when a lofting
  missile turns down towards the target, `terminal` when an active radar seeker comes within its
  `activeRange_m` (active radar missiles only). Events the missile never reaches are left out.
- **Misses.** `timeLife` when the lifetime runs out, `cannotClose` when it has burnt out, finished
  any loft and is losing ground, `ground` below sea level.
- **Maximum range.** `maxRange` is the longest launch range whose shot hits within the lifetime
  with at least the end condition's closing speed (`isValidShot`), or null if none does.
  It scans 500 m to 400 km and bisects to 0.5%.

## Milestones (one PR each, on `feat/backend-pipeline` unless noted)

1. **M1: missile data.** `extract` writes `data/missiles/<id>.json` for every air-to-air missile
   on a roster loadout. Each file holds the motor, mass, drag, limits, guidance and the game's
   launch tables. It comes with a zod schema and loader in the frontend, so `data:check` covers
   both schemas, and a missiles section in `EXTRACTION.md`.
2. **M2: flyout physics.** `physics/missile.ts` with `simulateFlyout`, `maxRange` and
   `launchTableShots`, as set out above. `mise run data:fit-missiles` fits the shared drag curve,
   lift-drag factor and end condition to the launch tables and writes `data/missile-model.json`.
   The pipeline adds `activeRange_m` for active radar missiles. Unit tests check the physics
   against closed-form cases; a data test holds the shipped model to the tables.
3. **M3: the Missiles view** (frontend thread, its own branch). A new hotbar view. The launch
   aircraft and its loadout's missiles come from the selected side; the target's range, speed,
   aspect and height difference are inputs. It shows the 2D side view with time ticks, speed and
   Mach against time, distance to target against time, and per-missile time to impact and impact
   speed. More detail goes behind "show more", as in the other views.
4. **M4: validation.** Read the game's comparison tool for the four reference missiles and refit if
   needed. Fire timed test shots, record them in `FINDINGS.md` and mark validated missiles in the
   data. The comparison tool is read: radar missiles match within 2% on time without a refit, and
   it shows infrared missiles flying unguided beyond seeker lock range (`opticalSeeker.rangeMax`,
   now `lockRange_m` in the data; `FINDINGS.md`). Left: test shots.

## Open questions

- Whether the lift limit reading (`finsLatAccel` g at 1,800 km/h IAS) is right; the comparison
  tool's turn figures or a test shot against a turning target would tell.
- What `loftAngleToAccelMult` means. The flyouts pull up at 4× it, capped at 5 g, and end the loft
  at a line-of-sight rate of `loftTargetOmegaMax` degrees per second: fitted to the comparison
  tool's AIM-120C-5 lofts, but the R-77-1 still ends its loft early at 60 km (`FINDINGS.md`).
- The game's own end condition for a maximum-range shot; ours is the median closing speed of its
  table shots.
- Dual-pulse motors (PL-15): the autopilot decides when the second pulse lights. No roster aircraft
  carries one yet.
