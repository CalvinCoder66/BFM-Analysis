"""Write the files the dashboard loads: `data/aircraft/<nation>/<id>.json` (milestone 7), the
`data/aircraft-index.json` that lists them (milestone 8) and `data/missiles/<nation>/<id>.json`
(missiles milestone M1).

`AircraftFile` and `MissileFile` mirror the frontend's zod schemas
(apps/frontend/src/data/aircraft-schema.ts and missile-schema.ts), so their field names follow
them. Every committed file is validated against both schemas by the tests (`mise run data:check`),
so the two can't drift apart unnoticed.
"""

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from .extract import ExtractedAircraft, Extraction
from .extract.loadouts import Loadout, LoadoutData, Stores
from .extract.missiles import Missile
from .fetch import Provenance
from .report import HARD_LIMIT_STRENGTH, NATIONS

#: Fraction of the wing-break load the RB instructor holds: about 1.0 on the Typhoon (0.98–1.04)
#: and the Gripen (1.03–1.10), see docs/FINDINGS.md.
INSTRUCTOR_FRACTION = 1.0
#: Roles a default loadout may carry: air-to-air missiles and pods (countermeasures), no tanks.
A2A_ROLES = {'aam', 'pod'}


class Variant(BaseModel):
    id: str
    name: str
    nation: str
    br: float


class FileProvenance(BaseModel):
    datamineRef: str
    commit: str
    validated: bool


class GLimits(BaseModel):
    wingBreakLoad_N: float
    fcs: float | None
    instructorFraction: float = Field(gt=0, le=1)


class Aero(BaseModel):
    mach: list[float]
    clMax: list[float]
    cd0: list[float]
    k: list[float]


class Thrust(BaseModel):
    altitude_m: list[float]
    mach: list[float]
    afterburner_N: list[list[int]]
    military_N: list[list[int]]


class AircraftFile(BaseModel):
    id: str = Field(pattern=r'^[a-z0-9-]+$')
    name: str
    nation: str
    br: float
    variants: list[Variant]
    source: Literal['datamine'] = 'datamine'
    gamePatch: str
    provenance: FileProvenance
    notes: str
    wingArea_m2: float
    emptyMass_kg: float
    internalFuel_kg: float
    gLimits: GLimits
    maxIas_kmh: float
    maxMach: float
    aero: Aero
    thrust: Thrust
    loadouts: list[Loadout]
    stores: Stores | None


class MissileFile(Missile):
    source: Literal['datamine'] = 'datamine'
    gamePatch: str
    provenance: FileProvenance
    notes: str


def _nation(code: str) -> str:
    return NATIONS.get(code, code.title())


def ordered_loadouts(data: LoadoutData) -> list[Loadout]:
    """The dashboard starts on the first loadout: put the game's first air-to-air load there.

    That is the first named loadout carrying air-to-air missiles and nothing but missiles and
    pods (no tanks, no air-to-ground stores); clean comes next, then the rest in the game's order.
    Aircraft without one start clean.
    """
    roles: dict[tuple[str, str], set[str]] = {}
    for slot in data.stores.slots if data.stores else []:
        for p in slot.presets:
            roles[(str(slot.index), p.id)] = set(p.roles)
    clean, *named = data.loadouts

    def is_a2a(lo: Loadout) -> bool:
        carried = set().union(*(roles[pick] for pick in lo.selection.items()))
        return 'aam' in carried and carried <= A2A_ROLES

    first = next((lo for lo in named if is_a2a(lo)), None)
    if first is None:
        return [clean, *named]
    return [first, clean, *(lo for lo in named if lo is not first)]


def build_file(a: ExtractedAircraft, provenance: Provenance, validated: bool) -> AircraftFile:
    b, t, ae, lo = a.basic, a.thrust.value, a.aero.value, a.loadouts.value
    representative = next(v for v in a.entry.variants if v.unit_id == a.entry.representative)
    fc = b.flight_control.value
    hard_fcs = (
        fc.max_g
        if fc.max_g is not None and (fc.limiter_strength or 0) >= HARD_LIMIT_STRENGTH
        else None
    )
    notes = [
        f'Generated from the War Thunder datamine ({provenance.ref}) by apps/pipeline; do not '
        'edit by hand. Lift and drag follow the polar reduction fitted to the Typhoon FGR.4 '
        '(the Gripen C makes about 22% more lift than it predicts); store drag is unvalidated. '
        'See docs/FINDINGS.md.'
    ]
    if any(v.unit_id != a.entry.representative for v in a.entry.variants):
        notes.append(
            f'Variants share this flight model; loadouts are those of {representative.name}.'
        )
    return AircraftFile(
        id=a.entry.id,
        name=a.entry.name,
        nation=_nation(representative.nation),
        br=representative.br,
        variants=[
            Variant(id=v.unit_id, name=v.name, nation=_nation(v.nation), br=v.br)
            for v in a.entry.variants
        ],
        gamePatch=provenance.game_version,
        provenance=FileProvenance(
            datamineRef=provenance.ref, commit=provenance.commit, validated=validated
        ),
        notes=' '.join(notes),
        wingArea_m2=round(b.wing_area_m2.value, 3),
        emptyMass_kg=round(b.empty_mass_kg.value + lo.gun_ammo_kg, 1),
        internalFuel_kg=round(b.internal_fuel_kg.value, 1),
        gLimits=GLimits(
            wingBreakLoad_N=b.wing_break_load_N.value,
            fcs=hard_fcs,
            instructorFraction=INSTRUCTOR_FRACTION,
        ),
        maxIas_kmh=b.vne_kmh.value,
        maxMach=b.mne.value,
        aero=Aero(
            mach=ae.mach,
            clMax=[round(v, 4) for v in ae.cl_max],
            cd0=[round(v, 5) for v in ae.cd0],
            k=[round(v, 4) for v in ae.k],
        ),
        thrust=Thrust(
            altitude_m=t.altitude_m,
            mach=t.mach,
            afterburner_N=[[round(v) for v in row] for row in t.afterburner_N],
            military_N=[[round(v) for v in row] for row in t.military_N],
        ),
        loadouts=ordered_loadouts(lo),
        stores=lo.stores,
    )


def _prune(value: object) -> object:
    """Leave out what the frontend defaults anyway: nulls, empty bans/needs, zero tank fuel."""
    if isinstance(value, dict):
        return {
            k: _prune(v)
            for k, v in value.items()
            if v is not None
            and not (k in ('bans', 'requires') and v == [])
            and not (k == 'fuel_kg' and v == 0)
        }
    if isinstance(value, list):
        return [_prune(v) for v in value]
    return value


def _dumps(value: object, indent: str = '') -> str:
    """JSON with one key per line, but small objects and lists of numbers on one line, so files
    stay small and their diffs readable."""
    flat = json.dumps(value, ensure_ascii=False, separators=(', ', ': '))
    if not isinstance(value, dict | list) or len(flat) + len(indent) <= 100:
        return flat
    if isinstance(value, list) and all(not isinstance(v, dict | list) for v in value):
        return flat
    inner = indent + '  '
    if isinstance(value, list):
        items = [inner + _dumps(v, inner) for v in value]
        return '[\n' + ',\n'.join(items) + '\n' + indent + ']'
    items = [f'{inner}{json.dumps(k)}: {_dumps(v, inner)}' for k, v in value.items()]
    return '{\n' + ',\n'.join(items) + '\n' + indent + '}'


def render(file: AircraftFile) -> str:
    data = file.model_dump()
    # Nulls only mean "absent" in the stores; `gLimits.fcs` is null when there is no limiter.
    stores = data.pop('stores')
    if stores is not None:
        data['stores'] = _prune(stores)
    return _dumps(data) + '\n'


def _write_all(out_dir: Path, texts: dict[tuple[str, str], str]) -> list[Path]:
    """Write `<nation>/<id>.json` for each text, keyed (nation, id), and remove generated files
    no longer produced, with any nation folder left empty."""
    out_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for (nation, file_id), text in texts.items():
        path = out_dir / nation / f'{file_id}.json'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding='utf-8', newline='\n')
        written.append(path)
    for stale in set(out_dir.rglob('*.json')) - set(written):
        if json.loads(stale.read_text(encoding='utf-8')).get('source') == 'datamine':
            stale.unlink()
    for folder in out_dir.iterdir():
        if folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()
    return written


def write_aircraft(extraction: Extraction, out_dir: Path, validated: set[str]) -> list[Path]:
    """Write one file per extracted aircraft, in a folder per nation (`usa/f-16c-block-50.json`),
    and remove generated files no longer in the roster."""
    files = [
        build_file(a, extraction.provenance, a.entry.id in validated) for a in extraction.aircraft
    ]
    return _write_all(out_dir, {(f.nation.lower(), f.id): render(f) for f in files})


class IndexEntry(BaseModel):
    id: str
    name: str
    nation: str
    br: float
    variants: list[Variant]
    validated: bool


class AircraftIndex(BaseModel):
    """Every aircraft file in one small file, so the dashboard can list them all up front and
    load each full file only when it is picked."""

    source: Literal['datamine'] = 'datamine'
    gamePatch: str
    datamineRef: str
    aircraft: list[IndexEntry]


def write_index(extraction: Extraction, path: Path, validated: set[str]) -> Path:
    files = [
        build_file(a, extraction.provenance, a.entry.id in validated) for a in extraction.aircraft
    ]
    index = AircraftIndex(
        gamePatch=extraction.provenance.game_version,
        datamineRef=extraction.provenance.ref,
        aircraft=[
            IndexEntry(
                id=f.id,
                name=f.name,
                nation=f.nation,
                br=f.br,
                variants=f.variants,
                validated=f.provenance.validated,
            )
            for f in sorted(files, key=lambda f: f.id)
        ],
    )
    path.write_text(_dumps(index.model_dump()) + '\n', encoding='utf-8', newline='\n')
    return path


#: Missile files are named after their maker's country, as the game names them
#: (`us_aim9m_sidewinder`, `su_r_73`); the folder uses the aircraft files' nation names.
MISSILE_NATIONS = {
    'us': 'usa',
    'su': 'ussr',
    'uk': 'britain',
    'de': 'germany',
    'cn': 'china',
    'fr': 'france',
    'it': 'italy',
    'swd': 'sweden',
    'jp': 'japan',
    'il': 'israel',
    'ir': 'iran',
}


def missile_nation(missile_id: str) -> str:
    """The folder for a missile file: its maker's country, or `other` for an unknown prefix."""
    return MISSILE_NATIONS.get(missile_id.split('_', 1)[0], 'other')


def build_missile_file(missile: Missile, provenance: Provenance) -> MissileFile:
    return MissileFile(
        **missile.model_dump(),
        gamePatch=provenance.game_version,
        provenance=FileProvenance(
            datamineRef=provenance.ref, commit=provenance.commit, validated=False
        ),
        notes=f'Generated from the War Thunder datamine ({provenance.ref}) by apps/pipeline; do '
        "not edit by hand. Launch tables are the game's own; the shared flyout model "
        '(data/missile-model.json) is fitted to them. See docs/MISSILES.md.',
    )


def render_missile(file: MissileFile) -> str:
    return _dumps(file.model_dump(exclude_none=True)) + '\n'


def write_missiles(extraction: Extraction, out_dir: Path) -> list[Path]:
    """Write one file per extracted missile, in a folder per maker's country
    (`usa/us_aim9m_sidewinder.json`), and remove generated files no longer carried."""
    return _write_all(
        out_dir,
        {
            (missile_nation(m.id), m.id): render_missile(
                build_missile_file(m, extraction.provenance)
            )
            for m in extraction.missiles
        },
    )
