"""The committed aircraft files: valid against the pipeline's model of the frontend schema,
written exactly as the pipeline renders them, and starting on an air-to-air loadout."""

import json
from pathlib import Path

import pytest
from test_extract_loadouts import extract

from bfm_pipeline.config import AIRCRAFT_DIR
from bfm_pipeline.output import AircraftFile, ordered_loadouts, render

FILES = sorted(
    p
    for p in AIRCRAFT_DIR.glob('*.json')
    if json.loads(p.read_text(encoding='utf-8')).get('source') == 'datamine'
)


def test_every_roster_aircraft_has_a_file() -> None:
    roster = json.loads((AIRCRAFT_DIR.parent / 'roster.json').read_text(encoding='utf-8'))
    assert {p.stem for p in FILES} == {e['id'] for e in roster['entries']}


@pytest.mark.parametrize('path', FILES, ids=lambda p: p.stem)
def test_file_validates_and_matches_the_renderer(path: Path) -> None:
    text = path.read_text(encoding='utf-8')
    assert render(AircraftFile.model_validate_json(text)) == text


def test_flight_tested_values_land_in_the_files() -> None:
    typhoon = AircraftFile.model_validate_json((AIRCRAFT_DIR / 'ef-2000-fgr4.json').read_text())
    # Internal tanks only (FINDINGS.md), no hard FBW limit, and validated in flight.
    assert typhoon.internalFuel_kg == 4650
    assert typhoon.gLimits.fcs is None
    assert typhoon.gLimits.instructorFraction == 1.0
    assert typhoon.provenance.validated
    f16 = AircraftFile.model_validate_json((AIRCRAFT_DIR / 'f-16c-block-50.json').read_text())
    # The F-16's pitch limiter is hard (strength 1.0) at 10 g.
    assert f16.gLimits.fcs == 10
    assert not f16.provenance.validated


def test_the_first_loadout_is_the_games_first_air_to_air_load() -> None:
    # The game's default F-14D load carries drop tanks; its 6× AIM-54C load is the first pure
    # air-to-air one, so the dashboard starts there, then clean, then the rest.
    order = [lo.id for lo in ordered_loadouts(extract())]
    assert order == ['f_14d_aim_54c', 'clean', 'f_14d_default']
