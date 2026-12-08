# Data pipeline

`apps/pipeline` turns the community War Thunder datamine,
[gszabi99/War-Thunder-Datamine](https://github.com/gszabi99/War-Thunder-Datamine), into the JSON
the dashboard loads. It covers every fixed-wing aircraft with a unique flight model at
**Realistic Battles BR 12.0 and up** (no upper limit, so new top tiers join on their own) and
every air-to-air missile they carry. Moving to a new game patch is one command and one reviewable
pull request. The site stays static: the pipeline produces files and never serves requests.

Scope is Realistic Battles only, with the instructor on (the RB default). Arcade, Simulator and
full-real controls are not modelled. Models are of fully upgraded aircraft: War Thunder applies
modifications as penalties until each part is researched (`invertEnableLogic` in
`modifications.blkx`), so the flight-model files already describe the spaded aircraft.

## Flow

```
datamine tag ──fetch──▶ .cache/datamine/<tag> ──roster──▶ data/roster.json, data/ROSTER.md
                                              ──extract─▶ data/aircraft/<nation>/*.json, data/aircraft-index.json,
                                                          data/missiles/<nation>/*.json, data/EXTRACTION.md
                                    data/missiles ──fit──▶ data/missile-model.json
```

1. **Fetch.** A shallow, blob-filtered sparse clone of the datamine at a pinned tag (`ref` in
   [`pipeline.toml`](../apps/pipeline/pipeline.toml)), cached in `.cache/datamine/<tag>`. It
   takes only `aces.vromfs.bin_u/gamedata/{flightmodels,weapons}`,
   `char.vromfs.bin_u/config/wpcost.blkx`, `lang.vromfs.bin_u/lang/units.csv` and `version`:
   about 250 MB instead of the repository's 13.6 GB. Every output records the game version, tag
   and commit. The pipeline fails loudly if `wpcost.blkx`, `units.csv` or `version` is missing or
   implausibly small (`wpcost.blkx` has been published empty before).
2. **Roster.** Picks the aircraft and merges duplicates (below).
3. **Extract.** Reads each roster aircraft's flight model, unit file, weapon presets and missile
   files into Pydantic models, then writes one file per aircraft and per missile, a small index,
   and a report of every extracted field with its caveats. Files go in a folder per nation:
   aircraft under the representative variant's nation (`aircraft/usa/f-16c-block-50.json`),
   missiles under their maker's country from the game's file prefix (`missiles/ussr/su_r_73.json`;
   an unknown prefix goes to `other`). If any aircraft fails, the command exits non-zero and the
   report lists the failures.
4. **Fit.** `data:fit-missiles` refits the shared missile model to the missiles' own launch
   tables ([MISSILES.md](MISSILES.md)).
5. **Check.** `data:check` validates every shipped file against both schemas, the pipeline's
   Pydantic models and the frontend's zod schemas, so schema drift fails CI.

## Updating to a new patch

`mise run data:update` finds the newest datamine tag (or takes `-- --ref <tag>`), extracts
everything into memory, and writes nothing if any aircraft or missile fails. Otherwise it writes
the roster, aircraft, index and missile files, re-pins `pipeline.toml`, refits the missile model
and prints a Markdown summary of the aircraft and missiles added, removed or changed, naming the
changed fields.

`.github/workflows/data-update.yml` runs that every Monday at 06:00 UTC, or by hand with a tag. When
the datamine has a tag newer than the pinned one, it runs the update and `mise run test`, then
opens a pull request from `data/update-<tag>` with the test result and the change summary. It
skips a tag that is already pinned or already has a branch. It needs the repository setting
"Allow GitHub Actions to create and approve pull requests". Pull requests opened with the
workflow's token don't start CI by themselves: close and reopen one, or push to it, to run the
checks.

If a patch changes the files' layout so that extraction fails, the update writes nothing and the
failed run emails the owner; the pipeline then needs a change before the data can move.

## Roster: which aircraft, and deduplication

1. **Filter.** `economicRankHistorical` in `wpcost.blkx` gives the RB battle rating
   (BR = 1.0 + rank / 3, so BR 12.0 is rank 33), and `unitClass` must be fixed-wing
   (`exp_fighter`, `exp_assault`, `exp_bomber`). Helicopters are out because the physics is
   fixed-wing only. Killstreak and missile-test copies are dropped through the economy file's
   `isPresentInShop: false`; event and premium aircraft stay. A `deny` list in `pipeline.toml`
   covers anything else.
2. **Group by flight model.** Each unit's `fmFile` points to its physics file. Shared flight models
   are common: the Norwegian and Dutch F-16AM share `fm/f_16a_block_20_mlu`, the German and
   Hungarian MiG-29 share one. Some lookalikes don't: the Belgian F-16AM and the Italian F-16 ADF
   have their own.
3. **Split where performance differs.** Units sharing a flight model stay merged unless the unit
   file changes how the jet flies: instructor multipliers (`instructorCritMult`,
   `instructorOverloadMult`, `advancedInstructor`) or the flight-control type (`autopilotImpl`).
   Weapons and avionics don't split; each merged copy is listed as a variant with its own nation
   and BR. `force_separate` in `pipeline.toml` overrides a merge.
4. **Output.** `data/roster.json` for the later stages and `data/ROSTER.md`, a table per BR with
   each aircraft's nations, merged copies and flight model, plus the excluded units and why.

## What each field comes from

**Confidence** says how well the in-game flights ([FINDINGS.md](FINDINGS.md)) back each
mapping. Aircraft not yet flown are shown as "Unvalidated" in the dashboard; the validated ones
are listed under `[validation]` in `pipeline.toml`.

| Our field | Datamine source | Derivation | Confidence |
| --- | --- | --- | --- |
| `name`, `variants` | `units.csv` `<id>_0`, roster grouping | Direct; non-breaking spaces normalised. An aircraft with no name in `units.csv` shows its id | High |
| `br`, `nation` | `wpcost.blkx` `economicRankHistorical`, `country` | BR = 1 + rank / 3 | High |
| `wingArea_m2` | `Aerodynamics.WingPlane.Areas` | Sum of the six wing panels (not `Aileron`); variable-sweep aircraft (F-14, Tornado) have one wing per sweep position, `WingPlaneSweep0..N` | High |
| `emptyMass_kg` | `Mass.EmptyMass` + oil, pilot and gun ammunition | Ammunition from the gun and countermeasure files | High |
| `internalFuel_kg` | `Mass.Parts.tank<n>_capacity` for tanks not marked `_external` | Sum. `MaxFuelMass0` also counts the drop tanks | High (flown) |
| `maxIas_kmh`, `maxMach` | `WingPlane.Strength.VNE` / `MNE` (fallback: top-level `Vne` / `VneMach`) | Direct | High (flown) |
| `gLimits.wingBreakLoad_N` | `WingPlane.Strength.CritOverload` | 2 × the value: the instructor holds that force, so G limit = force ÷ weight | High (two aircraft) |
| `gLimits.instructorFraction` | — | 1.0 for every aircraft. `overloadMult` and `instructorCritMult` don't scale the limit in flight | Medium (two aircraft) |
| `gLimits.fcs` | `Autopilot` `Pitch.RateMaxLoadFactorMax` when `autopilotImpl` is `FBW` | Direct (F-16: 10 g) | Medium (not flown) |
| `thrust` | `EngineType0.Main` grid (`ThrustMax0`, `ThrustMaxCoeff_i_j`, `ThrAftMaxCoeff_i_j`), mode `ThrustMult`, `AfterburnerBoost`, engine count | Game formula over altitude × TAS, resampled to Mach with ISA | High (within 1% on two aircraft) |
| `aero.clMax(M)` | Wing `FlapsPolar0` and its Mach curves, at the angle-of-attack limit `AoaLimits` × (1 + `AoaLimitsMargin` %) | Dagor Engine polar maths, wing lift only | Low: fits the Typhoon within 3%, 22% low on the Gripen |
| `aero.cd0(M)` | `CdMin` of every surface, weighted by area, with Mach curve 1 | Sum | Medium: 1.05 × measured supersonic; up to 1.2 × subsonic on the Gripen |
| `aero.k(M)` | Wing `OswaldsEfficiencyNumber`, span and area, with Mach curve 5 | k = 1 / (π·e·AR) | Medium (within 2% on the Typhoon) |
| `stores` | `WeaponSlots` | Slot presets with weapons, roles, mass and drag; bans, requirements, total and per-side load limits, balance. Dangling bans and requirements are dropped and listed | High |
| `loadouts[]` | Clean plus the unit's `weapon_presets` | Each is a selection of slot presets; mass and ΔCD0 are sums. Game loadouts that break their own rules are left out and listed | High |
| preset `mass_kg`, `fuel_kg` | Weapon files, unit `Weapon` overrides, drop-tank `capacity` | Load limits leave tank fuel out, as the game does | High |
| preset `cd0Delta` | Store `dragCx` (or the `Weapon` override) | Read as a drag area: Σ dragCx ÷ wing area | Low: needs a loaded flight |
| `provenance` | `version`, tag, commit | Per file, with `validated` | — |

Missile fields are in [MISSILES.md](MISSILES.md).

Not modelled: thrust vectoring (the Su-30 family's pitch nozzles; it changes low-speed pitch
authority, not thrust) and the afterburner's thrust loss at high angle of attack (2–4% above 10°).

## Checking against the game

War Thunder serves live telemetry on `http://127.0.0.1:8111`. `mise run data:record` polls it at
about 19 Hz and writes each response as JSON lines to
`apps/pipeline/validation/flights/<game version>/<aircraft>/<card>-<run>.jsonl.gz`, with a
metadata file per run. `mise run data:analyse` finds the steady segments and works out Ps from
energy height, turn rate from the map track, peak and held G, angle of attack and bleed, with the
spread across repeats. The test cards and how to fly them are in
[protocol.md](../apps/pipeline/validation/protocol.md):

| Card | Procedure | What it checks |
| --- | --- | --- |
| A. Level acceleration | Full afterburner at 1 g, 1,000 m, from 400 km/h to top speed | Ps at 1 g (thrust minus drag), top speed |
| B. Top speed at height | Stabilised top speed at 1,000 m and 6,000 m | Thrust and drag at high Mach |
| C. Sustained turns | Constant speed and altitude for 10 s, at 3–4 speeds | Sustained G and turn rate |
| D. Instantaneous pulls | Full stick back for 3 s, below and above corner speed | Lift limit and the instructor's G limit |
| E. Bleed under load | Hold full pull and let the speed decay | Ps at max G |

The raw logs are committed, and pipeline tests replay them: `test_extract_thrust.py` against the
thrust formula and `test_extract_aero.py` against the lift and drag model, so a change that breaks
agreement with the flights fails CI.

## Prior art

[Alpakinator/wt-aircraft-performance-calculator](https://github.com/Alpakinator/wt-aircraft-performance-calculator)
parses masses, names and jet thrust grids from the same datamine. The pipeline learned from it but
doesn't depend on it.
