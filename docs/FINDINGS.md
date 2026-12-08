# Findings: datamine against the game

What in-game test flights have shown about the datamine: which values the game follows exactly,
which ones it doesn't, and which ones mean something other than they appear to. Keep adding to this
file as more aircraft are flown; the newest evidence wins, and superseded readings stay listed
with what replaced them.

- **Game version:** War Thunder 2.59.0.65, the latest patch at the time of flying, and the same
  patch as the datamine. All 25 runs were flown on **12 October 2026, 20:54–21:43 UTC**, on the
  live game; the 22 Gripen C runs on **14 October 2026, 18:02–18:26 UTC**, with no newer tag
  by then. The datamine's newest tag, `2.59.0.65` (pinned in `apps/pipeline/pipeline.toml`),
  was published earlier the same day at 14:11 UTC, and no newer tag exists. The telemetry doesn't
  report the game version, so the folder name `2.59.0.65` is the pinned datamine tag; pass
  `--game-version` to the recorder if the game is ever ahead of the datamine.
- **Aircraft flown:** EF-2000 Typhoon FGR.4 (`ef_2000_fgr4`, RB 14.3) and JAS39C Gripen
  (`saab_jas39c`), fully upgraded, clean, Realistic with mouse aim (instructor on), Western Europe
  map. The Gripen flew on very little fuel (190–1,180 kg).
- **Evidence:** 25 Typhoon runs and 22 Gripen runs in
  `apps/pipeline/validation/flights/2.59.0.65/<aircraft>/`, flown to
  the test cards in `apps/pipeline/validation/protocol.md`. Reproduce any number here with
  `mise run data:analyse -- <logs>`.
- **Mass** in the figures below is datamine empty mass (Typhoon 11,340 kg, Gripen 6,865 kg,
  including crew and oil) plus the
  fuel the game reported at that moment. Gun ammunition (71 kg with the countermeasures, from the
  files) is not included, so masses are low by under 1%.

## Summary

| Datamine field | Datamine value (or our reading of it) | What the game does | Verdict |
| --- | --- | --- | --- |
| `Mass.MaxFuelMass0` | 7,110 kg, first read as internal fuel | Telemetry `Mfuel0` = 7,110 kg, but the full-fuel runs started with at most 4,397 kg, airborne | ⚠️ Includes the drop tanks; internal fuel is the internal tanks in `Mass.Parts`, 4,650 kg |
| `WeaponSlots.maxloadMass` and side limits | Cap on store mass | Every game loadout fits once drop-tank fuel is left out; with it, 11 aircraft's own defaults are over | ⚠️ Counts stores without tank fuel |
| Store `dragCx` | A drag area in m² (ΔCD0 = Σ dragCx ÷ wing area), as a working guess | Not flown yet | ❓ Needs a loaded card A |
| `EngineType0.Main.ThrustMax` grid, `Mode*.ThrustMult`, `AfterburnerBoost` | Thrust from the community formula (below) | Logged engine thrust: median 0.992 × the formula at military power, 0.998 × in afterburner | ✅ Within 1% |
| `Main.ThrottleBoost` | 1.01 | Not applied at 100% throttle (it would put the formula 1% further from the log) | ✅ Ignored |
| `WingPlane.Strength.VNE` | 1,607 km/h IAS | Overspeed reported at Mach 1.42, about 1,200 m, where IAS first passed 1,607 km/h | ✅ Matches |
| `WingPlane.Strength.CritOverload` | 810 kN; we read the wing-break load as twice that, 1.62 MN | With the instructor on, maximum G holds a load of 1.59–1.68 MN at every weight (0.98–1.04 × 1.62 MN) | ✅ Twice the value is right, and it is the instructor's limit |
| `Instructor.overloadMult` | 0.90 / 1.05, read as the steady and brief-peak fractions of the wing-break load | Holds about 1.0 × the wing-break load, for 8 s or more | ❌ Neither fraction applies |
| `Autopilot.Pitch` G limit | 12 g, soft (strength 0.5) | No fixed 12 g: from 10.75 g at 15.6 t to 13.3 g at 12.9 t, depending on weight | ❌ Not what limits G |
| `Autopilot.Pitch` angle-of-attack limit | 21° | Levels off at 25–26.5° in every lift-limited pull | ❌ About 5° low on its own |
| `AoaLimits` × (1 + `AoaLimitsMargin` %) | 21° × 1.2 = 25.2° | Median plateau 25.3° over 17 runs | ✅ Fits (one aircraft) |
| Wing polar (`WingPlane.FlapsPolar0`), Dagor maths | Whole-aircraft lift | Measured ÷ wing-only model: median 1.03 at 10–20° | ✅ Within 5% |
| Fuselage polar (`FuselagePlane.Polar`) lift and induced drag | Adds lift and drag | Including them (and the stabiliser's lift) overstates lift by about 20% and drag under load by 20–70% | ❌ Leave out (only its `CdMin` counts) |
| Summed `CdMin` of all surfaces | Zero-lift drag | Measured CD0 is 1.05 × the sum, Mach 0.6–1.45 | ✅ Within 5% |
| Dashboard model (mock data) | Instructor allows 0.85 × wing-break load | 0.98–1.04 × | ❌ Too strict; fix when the frontend switches to real data (milestone 7) |

## Second aircraft: the Gripen C against the Typhoon's rules

The Gripen confirms the G, angle-of-attack and thrust rules, but not the lift reduction: it makes
about 22% more lift than the wing-only model fitted to the Typhoon.

| Rule found on the Typhoon | Typhoon | Gripen C | Verdict |
| --- | --- | --- | --- |
| G limit = 2 × `CritOverload` ÷ weight, instructor on | Load held 0.98–1.04 × 2 × `CritOverload` | 1.03–1.10 × 0.9 MN in the 11 runs at the limit (12.7–13.5 g held at 7.1–7.7 t) | ✅ Holds, about 5% higher |
| `overloadMult` / `instructorCritMult` as fractions of it | 0.90 / 1.05 don't apply | 0.85 / 0.92 and 0.8 would allow 10.4 / 11.3 / 9.8 g at 7.5 t; it held 12.7–13.5 g | ❌ Don't apply (two aircraft now) |
| Angle-of-attack limit = `AoaLimits` × (1 + `AoaLimitsMargin` %) | 25.2° predicted, 25.3° flown | 22° × 1.2 = 26.4° predicted; plateau 25.1–26.5°, median 26.1° over 6 runs | ✅ Holds |
| Thrust formula (milestone 4) | 0.992 military, 0.998 afterburner | 0.998 military, 0.997 afterburner, Mach 0.4–1.8, 1% lower above 10° AoA | ✅ Within 1% |
| Lift from the wing polar alone (milestone 5) | Measured ÷ model 1.03 | 1.22 at 10–20°, rising from 1.19 at Mach 0.5 to 1.27 at Mach 0.9 | ❌ 22% low |
| Wing plus fuselage lift | 0.87 | 1.00 | Fits the Gripen only |
| Summed `CdMin` (CD0) | 1.05 | 1.05–1.07 above Mach 1.1; 1.14–1.22 subsonic | ✅ supersonic, ⚠️ subsonic |
| Drag at high CL | 0.98 | 1.20 | ❌ Follows the missing lift |

**The lift gap has a lead.** Neither "wing only" nor "wing plus fuselage" fits both aircraft. The
clearest difference in their files is the wing's `DownwashCoeff`: 0.4 on the Typhoon, 0.0 on the
Gripen. Across the roster it ranges from 0 to 0.8 (50 aircraft at 0.4, 22 F-16-family at 0.8,
8 at 0.0 including the F-16XL, J-10A and every Gripen). If the game counts fuselage lift and
downwash takes some of it back, both results fit. Until a third aircraft settles it, lift for
other aircraft is uncertain by about ±20%. The F/A-18F (0.4) should match the Typhoon and the
F-16XL (0.0) the Gripen; see Next flights.

**The G excess is small.** The Gripen holds 3–10% more load than 2 × `CritOverload`, against the
Typhoon's −2 to +4%. A 5% error in the Gripen's empty mass would explain it, and gun ammunition
(123 kg) makes it 2% larger, not smaller. The pitch limiter (14 g, strength 0.4) didn't bind:
peaks reached 14.6 g only briefly at 1,100 km/h.

**Speed.** Card A reached 1,469 km/h IAS (Mach 1.27) at 1,000 m, still gaining 1.7 km/h per second,
so the Gripen is thrust-limited just short of its 1,543 km/h VNE. Card B reached Mach 1.77 at
6,100 m (MNE 2.0).

## Patch 2.62: the flight findings still hold

The data moved from datamine tag `2.59.0.65` to `2.62.0.27`, the first major patch since the
flights. Nothing the flights tested changed, so every finding above carries over unchanged.

- **Gripen C:** its flight model file (`fm/saab_jas39c`) is identical on both tags. Only its
  loadouts and pylon rules changed.
- **Typhoon FGR.4:** one flight-model value changed: wing span went from 11.0 to 10.95 m, which
  raises induced drag (`k`) by (11 / 10.95)² = 0.9%. Mass, fuel, `CritOverload`, the angle-of-attack
  limits, the polars and the engine are unchanged (its fuselage length, 19.4 → 15.96 m, feeds
  nothing the pipeline reads). BR went from 14.3 to 14.7.
- **Missiles:** the R-60 and R-73 families were reworked. The R-73 now pulls 60 g instead of 40,
  uses navigation constant 6 instead of 4 and a shorter, stronger motor (4.8 s at 15,600 N instead
  of 5.5 s at 13,750 N). The R-77 family's motors now light at 0.25 s. New: Python 4, R-74M, RVV-MD
  and AIM-9P-5.
- **File layout:** 2.62 renamed `guidanceAutopilot` to `selfHomingAutopilot` and marks radar
  seekers `semiActive` (no longer `active: true`). Many missiles, the R-73 among them, no longer
  have `finsLatAccel`; for those the pipeline uses `loadFactorMax`, which sits within 15% of
  `finsLatAccel` on 146 of the 211 missiles that have both (median ratio 1.03), and marks the
  missile `liftEstimated`.
- **Roster:** top-tier BR now reaches 15.0, which moved ten aircraft out of the old 12.0–14.7
  range, so the roster dropped its upper limit and now takes everything from BR 12.0 up. That
  keeps those ten (the three AESA Typhoons, F-15C Golden Eagle, J-15T, J-16, both Rafale F3-R,
  JAS39E and Su-30SM2) and adds five more at 15.0: F-15EX, F-15IA, F-35A, J-35 and Su-35S. They
  bring eight missiles with them, among them the AIM-9X, IRIS-T, ASRAAM, MICA-IR and PL-10. Four
  aircraft joined below 15.0: an Indonesian F-16 (`f_16bm_indonesia`; no display name in the
  game files yet, so it shows its id), J-15, MiG-29M2 (Egypt) and JAS39 (39-5 pre-serie). The
  roster went from 113 to 122 aircraft and 73 to 81 missiles.

## Values that match

### Speed limit (VNE)

The datamine gives 1,607 km/h IAS (`WingPlane.Strength.VNE`). In card A run 1, the aircraft first
passed 1,607 km/h IAS at 37.2 s, at Mach 1.41 and 1,189 m. The pilot saw the overspeed warning at
Mach 1.42 at about 4,000 ft (1,220 m). The run peaked at 1,648 km/h IAS, Mach 1.45, still
accelerating, so at 1,000 m the Typhoon's top speed is set by VNE, not thrust.

## Values that mean something else

### Internal fuel is the internal tanks, not `MaxFuelMass0`

`Mass.MaxFuelMass0` is 7,110 kg, and telemetry `Mfuel0, kg` reports the same 7,110 kg in every
run, so it was first taken as the Typhoon's internal fuel. It isn't. The flight model's tank list
(`Mass.Parts.tank<n>_capacity`) adds up to 4,650 kg for the tanks marked internal and 2,460 kg for
the three marked `tank<n>_external`, which are the drop tanks: a drop tank's weapon file names its
tank (`payload.itemIndex1`). The runs flown at full fuel (A-100, A-101) started with 4,397 kg, already
airborne, which fits 4,650 kg less the take-off and climb; no run ever logged more than 4,397 kg.
The same holds across the roster: the F-16C's internal tanks add up to 3,305 kg (the real jet holds
about 3,200 kg), and its `MaxFuelMass0` of 6,398 kg is within 5 kg of that plus its three tanks.
`Mfuel0` is the most fuel the aircraft can hold with tanks fitted. Earlier G results are not
affected: they used the logged fuel, not this figure. To confirm in the hangar: a clean Typhoon on
full fuel should show 4,650 kg.

### Load limits leave out drop-tank fuel

`WeaponSlots.maxloadMass`, the per-side `maxloadMassLeftConsoles` / `RightConsoles` and
`maxDisbalance` cap the stores. Counting full drop tanks, 11 aircraft's own game loadouts are over
`maxloadMass` (the Mirage F1C's default by 499 kg, the MiG-29K's by 1,814 kg); leaving the tanks'
fuel out, every one of the roster's 2,293 game loadouts fits except two: the F-2A ADTW's Mk 84
loadouts are 8 kg over a side limit. So the game counts stores without tank fuel, and the pipeline
reports tank fuel separately (`fuel_kg`) so limits can leave it out while the physics keeps it.
Two aircraft have game loadouts that break a ban or a dependency as written (Tornado GR.4,
F-16D Barak II); those and the two F-2A loadouts are left out of the quick picks. 8 aircraft
name dependencies on presets that aren't in the slot given (usually a targeting pod in another
slot); `data/EXTRACTION.md` lists them.

### Store drag (`dragCx`): unvalidated

Each weapon file has a `dragCx`, and the unit file overrides it for some stores (0.028 for the
F-15's tanks, 0.035 for targeting pods). The game's carriage drag formula isn't in the files. Two
readings are possible, and they differ a hundredfold. For the Typhoon with 8 AIM-120C and 2 AIM-9M
(1,461 kg):

- as a drag area in m² (ΔCD0 = Σ dragCx ÷ wing area): ΔCD0 0.0035, about +21% on the clean 0.0166;
- as a coefficient on each store's frontal area: ΔCD0 0.00008, about +0.5%.

The pipeline uses the first reading, which gives store drag of the size real aircraft see, and
marks it unvalidated. A loaded card A settles it (Next flights).

### G limit: a constant force, with the instructor on

Every run that reached the G limit held almost the same **force** on the airframe (G × weight),
while the G itself varied with weight by 24%:

| Run | Mass (kg) | Held G | IAS (km/h) | Mach | Height (m) | Load (MN) | × 1.62 MN |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D-901 | 13,582 | 11.91 | 851 | 0.84 | 3,090 | 1.586 | 0.98 |
| D-902 | 12,955 | 12.50 | 872 | 0.90 | 3,810 | 1.589 | 0.98 |
| D-903 | 12,886 | 12.62 | 865 | 0.80 | 2,024 | 1.595 | 0.98 |
| E-1 | 13,293 | 12.39 | 777 | 0.76 | 3,026 | 1.615 | 1.00 |
| A-100 | 15,597 | 10.75 | 1,254 | 1.05 | 476 | 1.643 | 1.01 |
| E-1000 | 13,545 | 12.45 | 935 | 0.93 | 3,251 | 1.653 | 1.02 |
| A-101 | 15,404 | 10.99 | 902 | 0.87 | 2,768 | 1.660 | 1.02 |
| E-3 | 12,914 | 13.24 | 920 | 0.90 | 2,966 | 1.677 | 1.04 |
| E-2 | 13,132 | 13.03 | 928 | 0.90 | 2,859 | 1.678 | 1.04 |

"Held G" is the median of the highest ten samples (about half a second). A-100 held 10.6–10.7 g
for about 8 s at a time.

- **Twice `CritOverload` is right.** The datamine's `CritOverload` is 810 kN; twice that, 1.62 MN,
  is what the instructor holds the airframe to. So the rule is: **G limit = 1.62 MN ÷ weight.** On a
  full tank (18,450 kg) that predicts about 9.0 g, and at the lightest flown about 13 g.
- **Height doesn't matter** (476 m to 3,810 m), and nor does Mach (0.76 to 1.05).
- **The wings never broke**, including at 11 g and 15.4 t. That is consistent with the instructor
  capping the load at about the wing-break load. A pilot report of 10–11 g "on full fuel" turned
  out to be at 58–62% fuel (4,100–4,400 kg), which the rule predicts.
- The spread (0.98–1.04) is not yet explained. The afterburner runs sit highest (E-2, E-3), but
  E-1000 at military power is higher than the D-90x runs, so throttle alone doesn't account for it.
- Confirmed on **one aircraft**. Flying a second aircraft whose `overloadMult` differs is the next
  test of whether the rule is general.

### Instructor `overloadMult`

The Typhoon's `Instructor.overloadMult` is `[0.90, 1.05, 0.90, 1.05]`, with
`overloadTimeRange [0.9, 1.0]`. We had read these as a steady fraction (0.90) and a brief peak
(1.05) of the wing-break load. The flights match neither: the instructor holds about 1.0 × for as
long as the pilot pulls. What these numbers do is still open.

### Pitch limiter (`Autopilot.Pitch`)

The datamine gives a 12 g limit with strength 0.5. It is not what limits the Typhoon: held G ran
from 10.75 g to 13.3 g with weight, exceeding 12 g whenever the jet was light enough. Its 21°
angle-of-attack limit doesn't match either (next section).

### Angle-of-attack limit

Every lift-limited pull (cards C, D and E) levelled off at **25–26.5°**, never at the datamine's
21°. Medians of each run's highest angles: 24.9–26.5°. Below about 780 km/h IAS this limit, not
G, decides the turn.

`Autopilot.Pitch` also has `AoaLimitsMargin` = 20. Read as a percentage on top of `AoaLimits`, it
gives 21° × 1.2 = **25.2°**, against a median plateau of 25.3° (95th-percentile angle of the 17
runs that reached the limit: 23.9–26.8°). Milestone 5 uses that rule for every aircraft. The
margin varies across the roster (5–20%), so a second aircraft is the real test: the Gripen
(22°, 20%) predicts 26.4°, the Su-30MKK (22°, 7%) 23.5° and the F/A-18F (30°, 10%) 33°. The
Mach-dependent multipliers next to it (`AoaLimitsMult0/1`) don't show in the Typhoon data: the
angle still reached 15–17° at Mach 0.9, where halving would allow 12.6°.

## Measured performance (reference for milestones 4 and 5)

These have no direct datamine counterpart. They are what the extracted thrust and aerodynamics
must reproduce.

### Engine thrust (logged by the game per engine)

| Condition | Mach | Height (m) | Thrust per engine (kgf) |
| --- | --- | --- | --- |
| Afterburner (110%) | 0.80 | 1,024 | 9,943 |
| Afterburner | 0.90 | 1,044 | 10,450 |
| Afterburner | 1.00 | 1,069 | 10,941 |
| Afterburner | 1.20 | 1,097 | 11,223 |
| Afterburner | 1.40 | 1,180 | 11,140 |
| Military (100%) | 0.60 | 1,074 | 3,880 |
| Military | 0.96 | 991 | 5,507 |
| Military | 0.90 | 3,023 | 4,741 |
| Military | 0.99 | 3,224 | 4,766 |

Total afterburner thrust levels off at about 218–220 kN above Mach 1.1.

**The datamine reproduces it (milestone 4).** Per engine, with bilinear interpolation over
altitude and true airspeed:

- military = `ThrustMax0` × `ThrustMaxCoeff`(h, V) × `ThrustMult` of the throttle 1.0 mode;
- afterburner = `ThrustMax0` × `ThrustMaxCoeff` × `ThrAftMaxCoeff`(h, V) × `ThrustMult` of the
  throttle 1.1 mode × `AfterburnerBoost`.

Against every steady full-power sample in the 25 runs (logged thrust ÷ formula, using the logged
height and true airspeed):

| Setting | Samples | Median | 5th–95th percentile | Within 3% |
| --- | --- | --- | --- | --- |
| Military | 3,444 | 0.992 | 0.976–0.999 | 97% |
| Afterburner, angle of attack ≤ 10° | 1,284 | 0.998 | 0.990–1.003 | 98% |
| Afterburner, all | 1,779 | 0.998 | 0.959–1.003 | 83% |

- In afterburner, the logged thrust falls below the formula as the angle of attack rises: about
  1.6% low at 10–15°, 2.5% at 15–20° and 3.7% at 20–30°. At military power there is no such
  trend. The game must apply an angle-of-attack (or intake) loss in reheat that isn't in the grid;
  it costs Ps in hard turns but not top speed.
- `ThrottleBoost` (1.01) is not applied at 100% throttle.
- The test `tests/test_extract_thrust.py` replays these logs against the formula, so a change
  that breaks it fails CI.

### Ps at 1 g, afterburner (card A run 1)

About 1,000–1,240 m, fuel falling from 2,320 to 1,820 kg.

| Mach | 0.83 | 0.96 | 1.14 | 1.22 | 1.29 | 1.34 | 1.38 | 1.43 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ps (m/s) | 328 | 371 | 277 | 240 | 197 | 165 | 134 | 92 |

Ps peaks just below Mach 1 and falls through the transonic drag rise.

### Lift-limited G and lift at the angle-of-attack limit

- Peak G at about 500 km/h IAS: **6.12 ± 0.17 g** (D-501 to D-503, about 3,100 m).
- Peak G at about 690 km/h IAS: **9.91 ± 0.08 g** (D-701 to D-703, 3,850–4,020 m).
- The earlier 700 km/h pull at 3,140 m also peaked near 10 g: equal G at equal IAS across
  heights, as lift theory predicts.
- Preliminary normal-force coefficient at the angle-of-attack limit (samples at 24.5° or more):
  C_N = n·m·g / (½·ρ₀·IAS²·S), with S = 51.4 m². Body-axis `Ny` and IAS-based dynamic pressure, so
  treat as approximate.

| Mach | 0.3 | 0.4 | 0.5 | 0.6 | 0.7 |
| --- | --- | --- | --- | --- | --- |
| C_N | 1.28 | 1.28 | 1.24 | 1.17 | 1.13 |

### Lift and drag from the polars (milestone 5)

The polar maths is in Gaijin's open-source Dagor Engine
(`prog/gameLibs/gamePhys/common/polares.cpp`): a linear lift curve that rounds into a parabola at
`alphaCritHigh` / `ClCritHigh`, drag = `CdMin` + k·CL² with k = 1 / (π·e·b²/S), and seven Mach
curves (1 `CdMin`, 2 lift slope, 3 `ClCrit`, 4 critical angle, 5 k, 6 aerodynamic centre, 7 `Cl0`).
How the game adds the surfaces together isn't public, so the reduction was fitted to these
flights, using the logged thrust and the energy rate for drag (D = T·cos α − W·Ps / V):

| Comparison (measured ÷ model) | Samples | Median | 10th–90th percentile |
| --- | --- | --- | --- |
| Lift, 10–20° angle of attack, Mach 0.35–0.95 | 1,053 | 1.03 | 0.99–1.06 |
| Zero-lift drag, Mach 0.6–1.45 | 1,207 | 1.05 | 1.04–1.37 |
| Drag at CL 0.6–1.2 | 1,682 | 0.98 | 0.92–1.10 |

- **Lift comes from the wing polar alone** (with the wing's 0.7° incidence). Adding the fuselage
  and stabiliser polars' lift makes the model about 20% too high, and its slope too steep. The canards may trim it
  out; the files don't say.
- **Drag is the wing polar plus every surface's `CdMin` by area.** The fuselage polar's induced
  drag (k = 0.68 on its own area) doesn't appear in the data.
- Zero-lift drag runs 5% above the summed `CdMin`; small items such as `OilRadiatorCd` (0.002)
  may account for it.
- The game's load factor includes the thrust's component normal to the flight path
  (T·sin α, up to about 0.5 g at low speed and full power). The frontend's turn model should add
  it in the lift-limited region; it is also why the kinematic turn rate from `Ny` ran up to 12%
  below the track-measured rate in the 500 km/h turns.
- `tests/test_extract_aero.py` replays the flights against the model.

### Corner speed and turn rates

- **Corner speed ≈ 780 km/h IAS** at about 13 t: D-902 held 12.2 g down to about 780 km/h, then G
  fell as the angle-of-attack limit took over.
- **Best instantaneous turn rate:** 26.9°/s (E-1, military, 762 km/h) and 26.9–28.6°/s (E-2/E-3,
  afterburner, 740–750 km/h).

### Bleed under load (card E)

At about 810–840 km/h and 12.3–12.8 g, about 3,000 m: Ps was −594 m/s at military power (E-1)
and −483 to −509 m/s in afterburner (E-2, E-3). Afterburner is worth about 100–150 m/s of Ps at
equal speed and G. The full curves are the `bleed` lists in each run's summary.

### Sustained turns, military power (card C)

About 960–1,580 m, 1,690–2,300 kg fuel. From a fit of Ps against n² over each turn; runs with
r² below 0.8 are not trusted.

| Run | IAS (km/h) | Sustained G | Turn rate | r² |
| --- | --- | --- | --- | --- |
| C-502 | 471 | 3.52 | 13.8°/s | 0.98 |
| C-501 | 502 | 3.73 | 13.8°/s | 0.96 |
| C-702 | 708 | 5.10 | 13.5°/s | 0.96 |
| C-902 | 898 | 4.75 | 9.7°/s | 0.81 |
| C-1101 | 1,065 | 3.55 | 6.1°/s | 0.96 |
| C-701 | 699 | 4.12 | 10.9°/s | 0.71, rejected |
| C-901 | 903 | 4.02 | 8.2°/s | 0.46, rejected |

Sustained turns in afterburner, and card B (top speed at 6,000 m), have not been flown.

## Missiles: the game's own launch tables against the datamine

No missile has been fired in a test yet. The evidence so far is the launch tables in each missile
file (`guidance.tableN`): maximum range and time of flight, which the game generated with its own
simulation. A flyout model fitted to them reproduces 632 table shots over 50 missiles. The game's
comparison tool then checked it on shots the tables don't cover (below). Details and the model are
in [the missile plan](plans/missile-flyouts.md).

| Datamine field | Appears to mean | What the tables show | Verdict |
| --- | --- | --- | --- |
| `CxK` | Per-missile drag multiplier | One shared Cx(M) curve × `CxK` fits time of flight to 2.0% (median); the community's "G7 × `CxK`" is 16% off | Multiplier confirmed; the curve is about 2× G7 subsonic, 1.5× above Mach 2 |
| `maxDistance` | The missile self-destructs after this distance | Table shots run far past it (AIM-9M: 18 km, yet 52 km shots at 15 km) | Not a limit in the tables |
| `guidance.workTime` | Guidance stops after this | AIM-54 shots last 160 s against a 100 s `workTime` | Guidance continues past it |
| `timeLife` | The missile self-destructs after this | Most table shots stop at it; PL-5EII shots take 30 s against 23 s | Mostly a limit, with exceptions |
| `targetMach`, `targetMach2Mult` | Target speed per table shot | The second shot flies the other way (`targetMach2Mult` is always −1), and the R.530's tables use a negative `targetMach` | Read as signed shots |
| `finsLatAccel` | Fin G at the reference speed (1,800 km/h IAS) | Sits next to each missile's G limit; nothing in the tables tests it | Unverified |

### The comparison tool (read 8 December 2026, on game patch 2.62)

The game's missile comparison tool (hangar, Flightpath tab) flies one shot at a target closing
head-on in level flight, and reports time, speed and position at the end. Every shot below
launched at 510 m/s; the target flew level, at the speed given, towards the launch aircraft. Our
flyout is `simulateFlyout` with the shipped model, under the same conditions, on the 2.62.0.27
data. The tool showed patch 2.62, which reworked the R-60 and R-73 families: on the 2.59 data our
R-73 below ended 177 m short of the tool's, on 2.62 data 64 m past it.

| Missile | Launch → target altitude | Target speed, range | Game: time, speed | Ours: time, speed |
| --- | --- | --- | --- | --- |
| AIM-120C-5 | 7.9 → 3 km | 250 m/s, 30 km | 25.56 s, 716 m/s | 25.27 s (−1.1%), 735 m/s (+2.7%) |
| AIM-120D | 7.9 → 3 km | 250 m/s, 30 km | 25.60 s, 716 m/s | 25.31 s (−1.1%), 735 m/s (+2.7%) |
| R-77-1 | 10 → 3 km | 400 m/s, 80 km | 75.90 s, 287 m/s | 74.94 s (−1.3%), 274 m/s (−4.5%) |
| PL-12A | 10 → 3 km | 400 m/s, 80 km | 72.65 s, 312 m/s | 72.14 s (−0.7%), 294 m/s (−5.8%) |
| AIM-120D | 10 → 3 km | 400 m/s, 80 km | 72.17 s, 327 m/s | 71.85 s (−0.4%), 308 m/s (−5.8%) |
| AIM-120B | 10 → 3 km | 400 m/s, 80 km | 74.67 s, 319 m/s | 74.80 s (+0.2%), 297 m/s (−6.9%) |
| AAM-4 | 10 → 3 km | 400 m/s, 80 km | 73.92 s, 323 m/s | 74.08 s (+0.2%), 300 m/s (−7.1%) |
| MICA-EM | 10 → 3 km | 400 m/s, 50 km | 42.50 s, 377 m/s | 41.50 s (−2.4%), 393 m/s (+4.2%) |

- **Radar missiles match.** Time to impact is within 2.5% on all eight shots, including diving
  shots 7 km below the launch height that the level launch tables never test. Impact speed is
  within 7%; on the 80 km shots ours arrives 4–7% slow, so the drag curve may be slightly high
  late in a long glide. The data check holds the model to these shots.
- **The tool does not guide infrared missiles out of seeker range.** The AIM-9M (7.9 → 3 km,
  250 m/s, 30 km) ends at 29.98 s, 303 m/s, at 17,750 m and 4,883 m altitude, far short of the
  target. The AAM-3 (both at 10 km, 400 m/s, 20 km) ends at 15.02 s, 795 m/s, at 8,830 m: it
  passed 1,170 m under the target. Flown unguided, with no lift, our flyout lands within 125 m of
  both points (AIM-9M: 17,872 m, 4,895 m, 289 m/s; AAM-3: 13,913 m, 8,801 m, 813 m/s). So the
  drag holds for infrared missiles too, and the tool simply never locks them at these ranges.
  The AIM-9M's 60 s is its `timeLife`; its guidance runs for `workTime` 20 s.
- **The infrared lock range is `rangeMax`, decided at launch.** AIM-9M shots with both
  aircraft at 5 km, launched at 510 m/s at a 250 m/s target, from the F/A-18F:

  | Aspect, range | Game | Ours |
  | --- | --- | --- |
  | Tail chase, 2 km | Hit, 4.23 s, 930 m/s | Hit, 4.18 s, 927 m/s |
  | Tail chase, 4 km | Hit, 7.04 s, 875 m/s | Hit, 6.98 s, 885 m/s |
  | Tail chase, 6 km | Hit, 11.15 s, 619 m/s | Hit, 11.01 s, 630 m/s |
  | Tail chase, 8 km | Hit, 23.33 s, 290 m/s | Hit, 22.45 s, 289 m/s |
  | Head-on, 8 km | Hit, 7.48 s, 841 m/s | Hit, 7.44 s, 850 m/s |
  | Head-on, 10 km | Hit, 9.44 s, 711 m/s | Hit, 9.38 s, 719 m/s |
  | Head-on, 12 km | Unguided: at 11.65 s, 587 m/s, 9,031 m, 4,340 m | Unguided: 592 m/s, 9,033 m, 4,317 m |
  | AIM-9P (F-14A IRIAF), head-on, 6 km | Hit, 5.73 s, 719 m/s | Hit, 5.70 s, 722 m/s |
  | AIM-9P, head-on, 9 km | Hit, 9.13 s, 556 m/s | Hit, 9.09 s, 558 m/s |
  | R-73 (Su-30SM2), head-on, 20 km | Guided, `timeLife` at 20 s: 12,997 m, 326 m/s | Guided, `timeLife` at 20 s: 13,061 m, 319 m/s |
  | R-27ET, head-on, 30 km | Hit, 28.69 s, 411 m/s | Hit, 28.05 s, 435 m/s |
  | R-27ET, head-on, 45 km | Hit, 56.83 s, 215 m/s | Hit, 55.99 s, 219 m/s |

  The AIM-9M guides at 10 km head-on and not at 12 km. Its bands 0, 2 and 3 and `rangeMax` are
  all 11 km, so the AIM-9P told them apart: its `rangeBand0` is 5.5 km and bands 2 and 3 are
  8 km, yet it guides from 9 km. Only `rangeMax` (11 km on the AIM-9M, AIM-9P and AAM-3) fits
  every shot; the per-band ranges don't limit the tool. The tool uses the same range head-on as
  from behind; in a real fight a head-on lock may be shorter. The lock is settled at launch: the
  30 km shot above passed within 5 km of the target and never guided. The flyouts now read
  `rangeMax` as `lockRange_m` and fly the missile unguided from beyond it. The R-73, R-27T and
  R-27ET families and the PL-8B have `rangeMax` 100 km, and the tool guides them like it: the
  R-73 flies level from 20 km until its 20 s `timeLife`, and the R-27ET hits from 45 km.
- **The loft: real at every range, steeper than a plain reading of the files.** Shots with both
  aircraft at 5 km, launched at 500 m/s at a 250 m/s target closing head-on. The tool's highest
  point against the flyouts before and after refitting the loft:

  | Shot | Game: peak | First reading | Fitted loft |
  | --- | --- | --- | --- |
  | AIM-120C-5, 10 km | +206 m at 5.05 s, 3,617 m out | +289 m at 6.1 s | +208 m at 4.4 s |
  | AIM-120C-5, 20 km | +805 m at 7.54 s, 6,198 m out | +725 m at 9.5 s | +763 m at 7.5 s |
  | AIM-120C-5, 40 km | +2,661 m at 13.75 s, 12,757 m out | +1,746 m at 16.4 s | +2,520 m at 13.7 s |
  | AIM-120C-5, 60 km | +4,467 m at 23.2 s, 21,023 m out | +2,908 m at 24.2 s | +3,997 m at 19.8 s |
  | R-77-1, 60 km | about +3,990 m near 19.5 s, 18,600 m out | +4,161 m at 18.1 s | +3,038 m at 16.0 s |
  | PL-12A, 60 km | about +3,900 m near 19.5 s, 19,000 m out | +3,096 m at 17.4 s | +3,237 m at 16.9 s |

  The game lofts even at 10 km, so a short-range loft is not a bug; it looks steep in our view
  because the height scale is stretched. The loft settings (`loftElevation`,
  `loftTargetElevation`, `loftAngleToAccelMult`, `loftTargetOmegaMax`) have no minimum range.
  The first reading pulled up at `loftAngleToAccelMult` g per radian short of the loft angle and
  ignored `loftTargetOmegaMax`. The fitted loft pulls up 4× harder, at most 5 g, and ends once
  the line of sight turns faster than `loftTargetOmegaMax` read as degrees per second, which keeps
  the 10 km loft low. Without the 5 g cap the R-77, PL-12 and SD-10 (multipliers 17.5–20 against
  the AIM-120's 5) overshoot 34 launch-table tail chases. In the game the R-77-1 and PL-12A climb
  a little faster than the AIM-120C-5 early on but peak lower, which neither reading reproduces:
  the fitted loft still ends 3–4 s early at 60 km, most for the R-77-1. Times to impact barely
  move: the refitted model fits the launch tables to 2.2% median and 8.6% p90 on time, and the
  radar shots above stay within 2.5%.

## Telemetry lessons

Not datamine findings, but they shaped how the evidence is gathered:

- **Windows `localhost` is slow:** it tries IPv6 first and the game only listens on IPv4, which
  capped recording at about 1 Hz. The recorder uses `127.0.0.1` (about 19 Hz). From WSL,
  `localhost` is the Linux VM, so record from PowerShell.
- **The Typhoon has no compass** in `/indicators`. Position and heading come from `/map_obj.json`.
- **The map's heading vector is the nose**, which points inside the flight path by about the angle
  of attack in a hard turn. It overstated turn rates by up to 20% while the angle of attack built
  up. Turn rate now comes from the map track, which agrees with g·√(n² − 1)/V within about 3% at
  high G. The Western Europe map works out at about 131.5 km across.
- **`Ny` is the body-axis load factor:** it leaves out the thrust's component normal to the flight
  path, which matters a little at low G and high angle of attack.
- **Throttle:** 100% is full military power and 110% is afterburner.
- **The game logs** total engine thrust per engine, full-tank fuel (`Mfuel0`), current fuel and
  vertical speed, so start fuel no longer needs noting by hand. The fuel set before a flight is
  not what remains at the start of a card: runs meant for 50% began at about 27%.
- **Mouse aim can't hold a steady pull:** sustained turns wander by a g or two, so card C is
  analysed by a Ps–n² fit rather than by waiting for a steady stretch.

## Open questions

- What `Instructor.overloadMult` and `overloadTimeRange` do. They don't scale the G limit on
  either the Typhoon (0.90 / 1.05) or the Gripen (0.85 / 0.92, `instructorCritMult` 0.8).
- Whether the constant-force G rule holds with a hard fly-by-wire limit (the F-16's
  `Autopilot.Pitch` strength is 1.0). It holds for the Typhoon and the Gripen, whose limiters are
  soft.
- ~~Where the instructor's 25–26.5° angle-of-attack limit comes from~~ — `AoaLimits` ×
  (1 + `AoaLimitsMargin` %) fits the Typhoon and the Gripen.
- **How the game adds up lift.** Wing-only lift fits the Typhoon (1.03) but is 22% low for the
  Gripen; wing plus fuselage fits the Gripen (1.00) but is 13% high for the Typhoon. Lead: the
  wing's `DownwashCoeff` (0.4 vs 0.0). See the Gripen section.
- ~~Whether the datamine thrust tables reproduce the logged thrust~~ — yes, within 1% (see
  Engine thrust).
- Where the afterburner's angle-of-attack thrust loss comes from in the files.
- **Thrust vectoring.** The Su-30SM, SM2 and MKM have pitch thrust vectoring in the files:
  `ElevatorToThrustDeflection0` = [550, 15, 0, −15] and `…1` = [900, 1, 0, −1], read as up to
  ±15° of nozzle deflection at full stick below 550 km/h, fading to ±1° by 900 km/h. It doesn't
  change thrust magnitude, so milestone 4 ignores it; it matters for low-speed pitch authority and
  adds a lift component (thrust × sin of the deflection), which milestone 5 should account for.
  None of these is flyable by us yet, so it is unvalidated. The Harriers' nozzle rotation
  (`HasThrustVecMainControlsMode`, VTOL) is a separate mechanism.

## Next flights (to do)

Aircraft available to fly, ranked by what they would settle. Predictions use the rule found on
the Typhoon (instructor holds 2 × `CritOverload`), so each test either confirms it or shows what
replaces it. Masses are datamine empty mass plus fuel; aim for the stated fuel at the start of the
card and check `Mfuel` in the log.

- [x] **1. JAS39C Gripen (`saab_jas39c`) — flown 14 October 2026.** G, angle-of-attack and
  thrust rules hold; lift doesn't fit the Typhoon's reduction (Gripen section). Still missing: a
  run at 70% fuel or more, to confirm the G limit scales with weight.
- [ ] **2. F/A-18F Super Hornet (`fa_18f_block_2_raaf`) — next.** Now the most useful flight:
  its wing `DownwashCoeff` is 0.4 like the Typhoon's, so if downwash explains the lift gap its
  lift should fit the wing-only model (about 1.0) rather than the Gripen's 1.2. It also has a
  strong soft limiter (11 g, strength 0.85) and a 30° angle-of-attack limit in the files (the
  margin rule predicts 33°). Force rule at about 3,000 kg of fuel: 13.1 g. Cards D at 500, 700 and
  900 km/h and E at 700 km/h, two runs each, at low fuel.
- [ ] **3. Su-30MKK (`su_30mkk`).** Tests whether a near-hard limiter binds: `Autopilot.Pitch` is
  12 g at strength 0.95, below the 0.99 we treat as hard. At about 3,000 kg of fuel the force rule
  predicts 14.3 g (2 × 1,450 kN over 20,730 kg); a binding limiter would hold 12 g. Covers the
  Flanker family. Same cards as the Gripen, at low fuel.
- [ ] **4. F-16XL (`f_16xl`).** `DownwashCoeff` 0.0 like the Gripen, so its lift should fit wing plus
  fuselage. A hard fly-by-wire limit (10 g, strength 1.0) with the F-16
  family's `overloadMult` 0.6 / 0.67. At about 2,000 kg of fuel the force rule predicts 15.3 g,
  so a fixed 10 g would show the limiter overriding it. Its flight model is separate from the
  F-16C's, but the limiter setting is the same.
- [ ] **5. F-14D (`f_14d`).** The variable-sweep flight-model layout, with no pitch limiter. Useful
  once the sweep extraction exists (milestone 5).
- [ ] **6. CF-18 (`cf_188a_canada`, same flight model as the F/A-18A) and Sea Harrier FA 2.**
  Lowest priority: the Super Hornet covers the Hornet limiter, and the Harrier is subsonic.

For the Typhoon, still missing: card B (top speed at 6,000 m) and card C in afterburner, and
**a loaded card A** for store drag: 8× AIM-120C-5 and 2× AIM-9M (the game's AIM-120C loadout plus
the wingtip AIM-9Ms), about 30% fuel, from 600 km/h to VNE at 1,000 m, three runs, recorded with
`--loadout "8x AIM-120C-5, 2x AIM-9M"`. If ΔCD0 is near 0.0035 the drag-area reading holds; if
the acceleration matches the clean runs once the extra 1,461 kg is allowed for, store drag is
almost nil.
