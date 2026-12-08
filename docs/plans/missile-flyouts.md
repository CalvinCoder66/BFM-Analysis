# Plan: air-to-air missile flyouts

**Status:** draft, 2026-12-08 · **Owner:** Calvin · **Progress:** milestone M1 in review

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
code, so the drag model has to be worked out from evidence.

**The game's launch tables are the main reference.** Each missile file carries tables of the
maximum launch range (`rangeMax`) and its time of flight (`timeMax`) for a target at Mach 0.9.
They cover launch speeds of Mach 0.9 and 1.2, head-on and going away, at four altitudes. The game
generated them with its own simulation, so a flyout fired at `rangeMax` must reach the target in
`timeMax`. That gives about 740 checks over 129 missiles without flying.

**First results (scratch model: level, straight flight, no lift drag):**

| Drag model | Median error in time of flight | 90th percentile |
| --- | --- | --- |
| G7 ballistic curve × `CxK`, as a community reverse-engineer described | 28% too early | 49% |
| One shared fitted curve × `CxK` | 3.8% | 12% |

A single shared curve times `CxK` explains most missiles. That supports the multiplier structure.
The fitted curve has a dip near Mach 1.2–1.5 that no real drag curve has, so the scratch model
still folds missing effects into it. The likely ones are lift drag while holding altitude,
gravity, the guided path (lofting) and the AIM-54's pressure-dependent thrust. Milestone M2 adds
these and refits. The worst cases (Skyflash, AAM-4, AIM-54) show where. The R.530 IR looked worst until we found its table flips the target's direction (`targetMach` -0.8), which the scratch fit had read the wrong way.

**The game's comparison tool is the golden source.** It plots speed against time from the game's
own physics, for launch conditions we choose. A handful of readings (speed at 5 s intervals for an
AIM-9M, AIM-120C-5, AIM-7M and R-27ER, at 1 km and 10 km) pin the curve shape, especially between
Mach 1 and 2, where the tables say least. In-game test shots confirm the result.

## Flyout interface (agreed with the frontend thread)

`physics/missile.ts` exports two pure functions. The view builds on these, so changes go through
both threads.

```ts
simulateFlyout(missile, launch: { altitude_m, speed_ms }, target: {
  range_m, speed_ms, altitudeDelta_m, aspect: 'head-on' | 'going-away'
}): {
  missile: { t_s, x_m, h_m, speed_ms, mach, gPulled, gAvailable, rangeToTarget_m, closing_ms }[];
  target: { t_s, x_m, h_m }[];
  events: { t_s, kind: 'ignition' | 'burnout' | 'stage2' | 'guidanceStart' | 'loftEnd' | 'terminal' }[];
  outcome:
    | { kind: 'hit'; time_s; speed_ms; mach }
    | { kind: 'miss'; reason: 'timeLife' | 'maxDistance' | 'cannotClose' | 'ground'; closest_m };
}

maxRange(missile, launch, target: Omit<Target, 'range_m'>): { range_m, time_s }
```

- **Coordinates.** `x_m` is ground range from the launch point; the target starts at
  `x = range_m`. `h_m` is absolute altitude. `altitudeDelta_m` is target altitude minus launch
  altitude.
- **Time.** `missile` and `target` share one fixed time step and the same length, so the view can
  interpolate time ticks.
- **G.** `gPulled` is the load the missile pulls at that step; `gAvailable` is the most it could
  pull there (the lesser of its lift limit and `maxG`). The gap is its margin.
- **Events.** `ignition` and `stage2` when a motor stage lights, `burnout` when the last one ends,
  `guidanceStart` when the straight-flight time ends, `loftEnd` when a lofting missile turns down
  towards the target, `terminal` when it starts its final homing (an active radar seeker takes
  over, or the loft ends for the others). Events the missile never reaches are left out.
- **Maximum range.** `maxRange` is the longest launch range that still ends in a hit, under the
  same end conditions the game's launch tables use. M2 works out those end conditions from the
  table cases. Its committed test checks `maxRange` against `range_m` and `time_s` for every table
  case, and the view can show that check next to Rmax.

## Milestones (one PR each, on `feat/backend-pipeline` unless noted)

1. **M1: missile data.** `extract` writes `data/missiles/<id>.json` for every air-to-air missile
   on a roster loadout. Each file holds the motor, mass, drag, limits, guidance and the game's
   launch tables. It comes with a zod schema and loader in the frontend, so `data:check` covers
   both schemas, and a missiles section in `EXTRACTION.md`.
2. **M2: flyout physics.** `physics/missile.ts` holds a vertical-plane point mass with thrust
   stages, the speed cap, drag = q·S·`CxK`·Cx(M) plus lift drag, gravity and proportional
   navigation with the game's loft settings. It runs against a straight-flying target and stops at
   impact, `timeLife`, `maxDistance`, or when the missile can no longer close. It exports
   `simulateFlyout` and `maxRange` as set out in the flyout interface above. The shared drag
   curve is fitted to the launch tables and stored in `data/missiles/drag.json` with its
   provenance. A committed test replays the tables and holds the
   error inside a stated tolerance.
3. **M3: the Missiles view** (frontend thread, its own branch). A new hotbar view. The launch
   aircraft and its loadout's missiles come from the selected side; the target's range, speed,
   aspect and height difference are inputs. It shows the 2D side view with time ticks, speed and
   Mach against time, distance to target against time, and per-missile time to impact and impact
   speed. More detail goes behind "show more", as in the other views.
4. **M4: validation.** Read the game's comparison tool for the four reference missiles and refit if
   needed. Fire timed test shots, record them in `FINDINGS.md` and mark validated missiles in the
   data.

## Open questions

- What `finsLatAccel` measures, and how `wingAreaMult`, `finsAoaHor` and `CyK` set the G a missile
  can pull at a given speed. M2 checks candidates against `reqAccelMax` and the comparison tool.
- How the game ends a maximum-range shot (minimum closing speed, a speed floor, or guidance time).
  M2 reads it off the table cases once the drag fits.
- Dual-pulse motors (PL-15): the autopilot decides when the second pulse lights. No roster aircraft
  carries one yet.
