"""Missiles milestone M1: the air-to-air missiles the roster's loadouts carry.

Each missile is the `rocket` block of `gamedata/weapons/rocketguns/<stem>.blkx`, the file the
loadouts already name. We keep what a flyout needs: mass, motor, drag, limits, guidance and the
game's own launch tables, which the flyout physics is checked against. See
docs/plans/missile-flyouts.md.

The models mirror the frontend's zod schema (apps/frontend/src/data/missile-schema.ts), so their
field names follow it. Values are SI; angles are radians.
"""

import math
from collections.abc import Callable, Iterable
from typing import Any, Literal

from pydantic import BaseModel

from .basic import ExtractionError

ROCKETS = 'gamedata/weapons/rocketguns'
Seeker = Literal['ir', 'sarh', 'arh']


class MotorStage(BaseModel):
    """Constant thrust from `start_s` for `duration_s`, burning `massLost_kg` at a steady rate."""

    start_s: float
    duration_s: float
    thrust_N: float
    massLost_kg: float


class PressureThrust(BaseModel):
    """Thrust multiplier against ambient pressure (`extPressureToThrustMult`), linear between."""

    pressure_Pa: list[float]
    mult: list[float]


class MachTable(BaseModel):
    mach: list[float]
    mult: list[float]


class MissileAero(BaseModel):
    """Drag and lift settings. Only `cxK` has a settled meaning (multiplier on the shared drag
    curve); the rest keep the game's names until the flyout physics pins them down."""

    cxK: float
    wingAreaMult: float
    finsAoa_rad: float
    finsLatAccel: float
    #: True when the file has no `finsLatAccel` (some missiles from 2.62 on) and `finsLatAccel`
    #: is the missile's G cap (`loadFactorMax`) instead: in files that have both, it is a median
    #: 1.03x the cap.
    liftEstimated: bool | None = None
    cyK: float | None = None
    cyMaxAoa: float | None = None
    cyMach: MachTable | None = None
    thrustVectoringAngle: float | None = None


class Loft(BaseModel):
    elevation_rad: float
    targetElevation_rad: float
    angleToAccelMult: float
    targetOmegaMax: float


class Guidance(BaseModel):
    seeker: Seeker
    inertial: bool
    datalink: bool
    #: Straight flight after launch before the autopilot steers (`selfHomingAutopilot.timeOut`).
    straightFlight_s: float
    #: How long guidance works (`guidance.workTime`); the missile flies on unguided after.
    workTime_s: float
    #: Proportional-navigation gain (`propNavMult`).
    navigationGain: float
    #: The most the autopilot asks for (`reqAccelMax`), in g.
    maxG: float
    loft: Loft | None = None
    #: Active radar missiles: the range at which the seeker locks on by itself
    #: (`guidance.lockDistance`).
    activeRange_m: float | None = None
    #: Infrared missiles: the farthest launch that gets a seeker lock (`opticalSeeker.rangeMax`).
    #: The game's comparison tool flies the missile unguided from beyond it.
    lockRange_m: float | None = None


class LaunchCase(BaseModel):
    """One shot from the game's table: launched at `launchMach` against a target flying straight
    at `targetMach` along the line of sight (positive: flying away; negative: head-on)."""

    launchMach: float
    targetMach: float
    #: The longest launch range, and that shot's time of flight.
    range_m: float
    time_s: float


class LaunchTable(BaseModel):
    """The game's maximum launch ranges at one altitude (`guidance.tableN`)."""

    altitude_m: float
    cases: list[LaunchCase]


class Missile(BaseModel):
    #: Weapon file stem, as named in the aircraft loadouts (`stores…weapons[].id`).
    id: str
    name: str
    #: Other weapon files with identical physics (`_default` and per-aircraft copies).
    aliases: list[str] = []
    mass_kg: float
    caliber_m: float
    length_m: float
    motor: list[MotorStage]
    pressureThrust: PressureThrust | None = None
    aero: MissileAero
    #: The game clamps missile speed to this (`endSpeed`).
    maxSpeed_ms: float
    timeLife_s: float
    maxDistance_m: float
    guidance: Guidance
    launchTables: list[LaunchTable]


def is_air_to_air(rocket: dict[str, Any]) -> bool:
    """An `aam` the seeker can aim at aircraft (anti-radar missiles are `aam`s too, with
    `aircraftAsTarget: false`)."""
    seeker = rocket.get('guidance', {}).get('radarSeeker', {})
    return rocket.get('bulletType') == 'aam' and seeker.get('aircraftAsTarget', True) is not False


def _motor(r: dict[str, Any]) -> list[MotorStage]:
    if 'propulsion1' in r:
        # Dual-pulse: the autopilot lights the second pulse; no roster aircraft carries one yet.
        raise ExtractionError('dual-pulse motor (propulsion1) is not modelled')
    stages: list[MotorStage] = []
    if 'propulsion0' in r:
        p = r['propulsion0']
        start, mass = float(p.get('fireDelay', 0.0)), float(r['mass'])
        i = 0
        while (imp := p.get(f'impulse{i}')) is not None:
            lost = float(imp['massLost']) if 'massLost' in imp else mass - float(imp['massEnd'])
            if imp['time'] > 0:
                stages.append(
                    MotorStage(
                        start_s=start,
                        duration_s=imp['time'],
                        thrust_N=imp['force'],
                        massLost_kg=round(lost, 4),
                    )
                )
            start, mass, i = start + imp['time'], mass - lost, i + 1
        return stages
    start = float(r.get('fireDelay', 0.0))
    for suffix, before, after in (('', 'mass', 'massEnd'), ('1', 'massEnd', 'massEnd1')):
        duration = float(r.get(f'timeFire{suffix}', 0.0))
        if duration > 0:
            stages.append(
                MotorStage(
                    start_s=start,
                    duration_s=duration,
                    thrust_N=r[f'force{suffix}'],
                    massLost_kg=round(r[before] - r[after], 4),
                )
            )
        start += duration
    return stages


def _seeker(r: dict[str, Any]) -> Seeker:
    match r.get('guidanceType'):
        case 'optical':
            return 'ir'
        case 'radar':
            # `active: true` until 2.59; `semiActive: false` from 2.62.
            seeker = r['guidance'].get('radarSeeker', {})
            active = not seeker['semiActive'] if 'semiActive' in seeker else seeker.get('active')
            return 'arh' if active else 'sarh'
        case other:
            raise ExtractionError(f'guidance type {other!r} is not an air-to-air seeker')


def _pressure_thrust(raw: list[float] | None) -> PressureThrust | None:
    if not raw:
        return None
    return PressureThrust(pressure_Pa=list(raw[0::2]), mult=list(raw[1::2]))


def _cy_mach(raw: dict[str, Any] | None) -> MachTable | None:
    if not raw:
        return None
    rows = [raw[k] for k in sorted(raw, key=lambda k: int(k.removeprefix('CyMachMult')))]
    return MachTable(mach=[m for m, _ in rows], mult=[v for _, v in rows])


def _tables(g: dict[str, Any]) -> list[LaunchTable]:
    """Each table holds four shots: for each `fighterMach[j]`, one against `targetMach[j]` and
    one against `targetMach[j] × targetMach2Mult` (always -1: the same speed, the other way)."""
    tables = []
    i = 0
    while (t := g.get(f'table{i}')) is not None:
        i += 1
        if 'timeMax' not in t:  # older tables give ranges only
            continue
        mult = t.get('targetMach2Mult', -1.0)
        cases = [
            LaunchCase(
                launchMach=t['fighterMach'][k // 2],
                targetMach=t['targetMach'][k // 2] * (1 if k % 2 == 0 else mult),
                range_m=t['rangeMax'][k],
                time_s=t['timeMax'][k],
            )
            for k in range(len(t['rangeMax']))
        ]
        tables.append(LaunchTable(altitude_m=t['altitude'], cases=cases))
    return tables


def extract_missile(stem: str, rocket: dict[str, Any], name: str) -> Missile:
    r = rocket
    g = r.get('guidance', {})
    # `guidanceAutopilot` until 2.59; `selfHomingAutopilot` from 2.62, with the same fields.
    ap = g.get('selfHomingAutopilot') or g.get('guidanceAutopilot', {})
    try:
        loft = (
            Loft(
                elevation_rad=round(math.radians(ap['loftElevation']), 6),
                targetElevation_rad=round(math.radians(ap['loftTargetElevation']), 6),
                angleToAccelMult=ap['loftAngleToAccelMult'],
                targetOmegaMax=ap['loftTargetOmegaMax'],
            )
            if ap.get('loftEnabled')
            else None
        )
        return Missile(
            id=stem,
            name=name,
            mass_kg=r['mass'],
            caliber_m=r['caliber'],
            length_m=r['length'],
            motor=_motor(r),
            pressureThrust=_pressure_thrust(r.get('extPressureToThrustMult')),
            aero=MissileAero(
                cxK=r['CxK'],
                wingAreaMult=r['wingAreaMult'],
                finsAoa_rad=r['finsAoaHor'],
                finsLatAccel=r.get('finsLatAccel', r['loadFactorMax']),
                liftEstimated=True if 'finsLatAccel' not in r else None,
                cyK=r.get('CyK'),
                cyMaxAoa=r.get('CyMaxAoA'),
                cyMach=_cy_mach(r.get('CyMachMult')),
                thrustVectoringAngle=r.get('thrustVectoringAngle'),
            ),
            maxSpeed_ms=r['endSpeed'],
            timeLife_s=r['timeLife'],
            maxDistance_m=r['maxDistance'],
            guidance=Guidance(
                seeker=_seeker(r),
                inertial=bool(g.get('inertialNavigation') or 'inertialGuidance' in g),
                datalink=bool(g.get('inertialGuidance', {}).get('datalink')),
                straightFlight_s=ap.get('timeOut', 0.0),
                workTime_s=g['workTime'],
                navigationGain=ap['propNavMult'],
                maxG=ap['reqAccelMax'],
                loft=loft,
                activeRange_m=g.get('lockDistance') if _seeker(r) == 'arh' else None,
                lockRange_m=g.get('opticalSeeker', {}).get('rangeMax'),
            ),
            launchTables=_tables(g),
        )
    except KeyError as error:
        raise ExtractionError(f'missile {stem}: no {error}') from error


class MissileFailure(BaseModel):
    id: str
    error: str


def extract_missiles(
    stems: Iterable[str], files: Callable[[str], dict[str, Any]], names: dict[str, str]
) -> tuple[list[Missile], list[MissileFailure]]:
    """Every air-to-air missile among `stems` (weapon ids from the loadouts). Copies with the
    same name and physics (`_default`, per-aircraft files) merge under the shortest stem;
    differently named missiles stay apart even when they fly the same (AIM-9M and RB 74)."""
    found: dict[str, Missile] = {}
    failures: list[MissileFailure] = []
    for stem in sorted(set(stems)):
        try:
            rocket = files(f'{ROCKETS}/{stem}.blk').get('rocket')
        except FileNotFoundError:
            continue  # not a rocket: drop tanks, pods, bombs
        if not isinstance(rocket, dict) or not is_air_to_air(rocket):
            continue
        try:
            found[stem] = extract_missile(stem, rocket, names.get(stem, stem))
        except ExtractionError as error:
            failures.append(MissileFailure(id=stem, error=str(error)))

    groups: dict[str, list[Missile]] = {}
    for m in found.values():
        key = m.model_dump_json(exclude={'id', 'aliases'})
        groups.setdefault(key, []).append(m)
    merged = []
    for group in groups.values():
        group.sort(key=lambda m: (len(m.id), m.id))
        first, *rest = group
        merged.append(first.model_copy(update={'aliases': [m.id for m in rest]}))
    return sorted(merged, key=lambda m: m.id), failures
