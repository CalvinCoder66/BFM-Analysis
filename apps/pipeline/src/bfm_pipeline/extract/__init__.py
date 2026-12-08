"""Extraction: turn each roster entry's datamine files into the fields our model needs."""

from pydantic import BaseModel

from ..datamine import Datamine
from ..fetch import Provenance
from ..roster import Roster, RosterEntry
from .aero import AeroTable, extract_aero
from .basic import BasicData, ExtractionError, Sourced, extract_basic
from .loadouts import LoadoutData, extract_loadouts
from .thrust import ThrustTable, extract_thrust

__all__ = ['ExtractedAircraft', 'Extraction', 'extract_all']


class ExtractedAircraft(BaseModel):
    entry: RosterEntry
    basic: BasicData
    thrust: Sourced[ThrustTable]
    aero: Sourced[AeroTable]
    loadouts: Sourced[LoadoutData]


class Failure(BaseModel):
    entry_id: str
    error: str


class Extraction(BaseModel):
    provenance: Provenance
    aircraft: list[ExtractedAircraft]
    failures: list[Failure]


def extract_all(dm: Datamine, roster: Roster) -> Extraction:
    aircraft: list[ExtractedAircraft] = []
    failures: list[Failure] = []
    for entry in roster.entries:
        unit_id = entry.representative
        try:
            fm = dm.fm(unit_id)
            unit = dm.unit(unit_id)
            basic = extract_basic(fm, unit, label=unit_id)
            thrust = extract_thrust(fm, label=unit_id)
            aero = extract_aero(fm, label=unit_id)
            stores = extract_loadouts(
                unit, fm, basic.wing_area_m2.value, dm.game_file, dm.weapon_names, unit_id
            )
        except (ExtractionError, KeyError, TypeError, ValueError, OSError) as error:
            failures.append(Failure(entry_id=entry.id, error=f'{type(error).__name__}: {error}'))
            continue
        loadouts = Sourced(
            value=stores,
            source='WeaponSlots, weapon_presets and the weapon files',
            confidence='low',
            note='Masses are read directly; store drag (each dragCx taken as a drag area in m²) '
            'is unvalidated until a loaded flight.',
        )
        aircraft.append(
            ExtractedAircraft(entry=entry, basic=basic, thrust=thrust, aero=aero, loadouts=loadouts)
        )
    return Extraction(provenance=roster.provenance, aircraft=aircraft, failures=failures)
