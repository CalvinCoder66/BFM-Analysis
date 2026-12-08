"""The committed aircraft and missile files: valid against the pipeline's model of the frontend
schemas, written exactly as the pipeline renders them and filed under their nation, aircraft
starting on an air-to-air loadout and every missile carried by one."""

import json
from pathlib import Path

import pytest
from test_extract_loadouts import extract

from bfm_pipeline.config import AIRCRAFT_DIR, INDEX_PATH, MISSILES_DIR
from bfm_pipeline.output import (
    AircraftFile,
    AircraftIndex,
    MissileFile,
    missile_nation,
    ordered_loadouts,
    render,
    render_missile,
)

FILES = sorted(
    p
    for p in AIRCRAFT_DIR.rglob('*.json')
    if json.loads(p.read_text(encoding='utf-8')).get('source') == 'datamine'
)

MISSILE_FILES = sorted(MISSILES_DIR.rglob('*.json'))


def test_every_roster_aircraft_has_a_file() -> None:
    roster = json.loads((AIRCRAFT_DIR.parent / 'roster.json').read_text(encoding='utf-8'))
    # Sorted lists, not sets: an aircraft filed under two nations would load twice.
    assert sorted(p.stem for p in FILES) == sorted(e['id'] for e in roster['entries'])


def test_the_index_lists_every_aircraft_file_as_it_is() -> None:
    index = AircraftIndex.model_validate_json(INDEX_PATH.read_text(encoding='utf-8'))
    files = [AircraftFile.model_validate_json(p.read_text(encoding='utf-8')) for p in FILES]
    assert [e.id for e in index.aircraft] == sorted(f.id for f in files)
    for entry, f in zip(index.aircraft, sorted(files, key=lambda f: f.id), strict=True):
        assert (entry.name, entry.nation, entry.br, entry.variants, entry.validated) == (
            f.name,
            f.nation,
            f.br,
            f.variants,
            f.provenance.validated,
        )
        assert (index.gamePatch, index.datamineRef) == (f.gamePatch, f.provenance.datamineRef)


@pytest.mark.parametrize('path', FILES, ids=lambda p: p.stem)
def test_file_validates_and_matches_the_renderer(path: Path) -> None:
    text = path.read_text(encoding='utf-8')
    file = AircraftFile.model_validate_json(text)
    assert render(file) == text
    assert path.parent.name == file.nation.lower()


def test_flight_tested_values_land_in_the_files() -> None:
    typhoon = AircraftFile.model_validate_json(
        (AIRCRAFT_DIR / 'britain/ef-2000-fgr4.json').read_text()
    )
    # Internal tanks only (FINDINGS.md), no hard FBW limit, and validated in flight.
    assert typhoon.internalFuel_kg == 4650
    assert typhoon.gLimits.fcs is None
    assert typhoon.gLimits.instructorFraction == 1.0
    assert typhoon.provenance.validated
    f16 = AircraftFile.model_validate_json((AIRCRAFT_DIR / 'usa/f-16c-block-50.json').read_text())
    # The F-16's pitch limiter is hard (strength 1.0) at 10 g.
    assert f16.gLimits.fcs == 10
    assert not f16.provenance.validated


def test_the_first_loadout_is_the_games_first_air_to_air_load() -> None:
    # The game's default F-14D load carries drop tanks; its 6× AIM-54C load is the first pure
    # air-to-air one, so the dashboard starts there, then clean, then the rest.
    order = [lo.id for lo in ordered_loadouts(extract())]
    assert order == ['f_14d_aim_54c', 'clean', 'f_14d_default']


@pytest.mark.parametrize('path', MISSILE_FILES, ids=lambda p: p.stem)
def test_missile_file_validates_and_matches_the_renderer(path: Path) -> None:
    text = path.read_text(encoding='utf-8')
    assert render_missile(MissileFile.model_validate_json(text)) == text
    assert path.parent.name == missile_nation(path.stem)


def test_every_missile_file_is_carried_and_the_typhoons_missiles_have_files() -> None:
    carried = {
        w['id']
        for p in FILES
        for slot in (json.loads(p.read_text(encoding='utf-8')).get('stores') or {})['slots']
        for preset in slot['presets']
        for w in preset['weapons']
    }
    missiles = [MissileFile.model_validate_json(p.read_text()) for p in MISSILE_FILES]
    names = {stem: m.name for m in missiles for stem in [m.id, *m.aliases]}
    assert set(names) <= carried
    assert names['us_aim_120c_5'] == 'AIM-120C-5'
    assert names['us_aim9m_sidewinder_default'] == 'AIM-9M'
