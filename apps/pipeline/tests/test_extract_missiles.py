"""Missile extraction, against trimmed copies of real rocket files (fixtures/missiles.json).

Expected values are worked by hand from the fixture's numbers (quoted in each test).
"""

import json
import math
from pathlib import Path
from typing import Any

import pytest

from bfm_pipeline.extract.missiles import Missile, extract_missiles

FIXTURE = json.loads((Path(__file__).parent / 'fixtures/missiles.json').read_text())
AIM9M = 'gamedata/weapons/rocketguns/us_aim9m_sidewinder.blk'


def files(blk: str) -> dict[str, Any]:
    if blk not in FIXTURE['files']:
        raise FileNotFoundError(blk)
    return FIXTURE['files'][blk]


def extract(*stems: str) -> dict[str, Missile]:
    missiles, failures = extract_missiles(stems, files, FIXTURE['names'])
    assert failures == []
    return {m.id: m for m in missiles}


def test_two_stage_motor_starts_after_the_fire_delay() -> None:
    # AIM-7M: fireDelay 0.25 s; 21,479.88 N for 4.5 s (231.3321 → 188.4676 kg), then
    # 3,765.95 N for 11 s (→ 170.0971 kg).
    m = extract('us_aim7m_sparrow')['us_aim7m_sparrow']
    assert [(s.start_s, s.duration_s, s.thrust_N) for s in m.motor] == [
        (0.25, 4.5, 21479.88),
        (4.75, 11.0, 3765.95),
    ]
    assert [s.massLost_kg for s in m.motor] == pytest.approx([42.8645, 18.3705])
    assert m.guidance.seeker == 'sarh'


def test_impulse_motor_and_pressure_thrust() -> None:
    # AIM-54C: propulsion0 lights at 0.5 s, 12,981.21 N for 27.8 s burning 163.293 kg; thrust
    # rises to 1.223456× at 16,284.3 Pa from 1.0× at 101,300 Pa.
    m = extract('us_aim_54c')['us_aim_54c']
    [stage] = m.motor
    assert (stage.start_s, stage.duration_s, stage.thrust_N, stage.massLost_kg) == (
        0.5,
        27.8,
        12981.21,
        163.293,
    )
    assert m.pressureThrust is not None
    assert m.pressureThrust.pressure_Pa == [101300.0, 16284.3]
    assert m.pressureThrust.mult == [1.0, 1.223456]
    assert m.guidance.seeker == 'arh'


def test_guidance_and_loft_in_si() -> None:
    # AIM-120C-5: lofts to 22° and aims 3.5° below the target line; 0.6 s straight, PN gain 6,
    # 35 g, datalink, seeker active from 20 km (lockDistance).
    g = extract('us_aim_120c_5')['us_aim_120c_5'].guidance
    assert g.loft is not None
    assert g.loft.elevation_rad == pytest.approx(math.radians(22), abs=1e-6)
    assert g.loft.targetElevation_rad == pytest.approx(math.radians(-3.5), abs=1e-6)
    assert (g.straightFlight_s, g.navigationGain, g.maxG, g.datalink) == (0.6, 6.0, 35.0, True)
    assert (g.activeRange_m, g.lockRange_m) == (20000, None)
    # AIM-9M: an infrared seeker locks from rangeMax, 11 km (not rangeBand1, 3 km).
    aim9m = extract('us_aim9m_sidewinder')['us_aim9m_sidewinder'].guidance
    assert (aim9m.loft, aim9m.activeRange_m, aim9m.lockRange_m) == (None, None, 11000)


def test_launch_tables_spell_out_each_shot_and_skip_range_only_tables() -> None:
    # AIM-9M table0 at 1 km: fighterMach [0.9, 1.2], targetMach [0.9, 0.9], targetMach2Mult -1,
    # rangeMax [3032.68, 18814.1, 3635.41, 19680.0], timeMax [11.1628, 26.8336, 11.5625, 27.2896]:
    # the short shots chase a target flying away, the long ones meet it head-on. The AIM-9D's
    # tables have no timeMax, so there is nothing to check a flyout against.
    tables = extract('us_aim9m_sidewinder', 'us_aim9d_sidewinder')
    first = tables['us_aim9m_sidewinder'].launchTables[0]
    assert first.altitude_m == 1000
    assert [(c.launchMach, c.targetMach, c.range_m, c.time_s) for c in first.cases] == [
        (0.9, 0.9, 3032.68, 11.1628),
        (0.9, -0.9, 18814.1, 26.8336),
        (1.2, 0.9, 3635.41, 11.5625),
        (1.2, -0.9, 19680.0, 27.2896),
    ]
    assert tables['us_aim9d_sidewinder'].launchTables == []


def test_same_name_copies_merge_but_different_names_stay_apart() -> None:
    # The AIM-9M and RB 74 files fly the same, but users look for their own name.
    missiles = extract('us_aim_120c_5_default', 'us_aim_120c_5', 'us_aim9m_sidewinder', 'swd_rb74')
    assert sorted(missiles) == ['swd_rb74', 'us_aim9m_sidewinder', 'us_aim_120c_5']
    assert missiles['us_aim_120c_5'].aliases == ['us_aim_120c_5_default']


def test_only_air_to_air_rockets_are_missiles() -> None:
    # AGM-122 is an `aam` whose radar seeker cannot target aircraft; a drop tank has no
    # rocket file at all.
    assert extract('us_agm_122', 'fr_500l_m4000_drop_tank_1') == {}


def test_reads_the_2_62_layout() -> None:
    # 2.62 renamed `guidanceAutopilot` to `selfHomingAutopilot` and dropped `finsLatAccel` from
    # some missiles (R-73, R-60): their fin G is then the G cap, `loadFactorMax` (AIM-9M: 30).
    rocket = json.loads(json.dumps(FIXTURE['files'][AIM9M]['rocket']))
    rocket['guidance']['selfHomingAutopilot'] = rocket['guidance'].pop('guidanceAutopilot')
    del rocket['finsLatAccel']
    missiles, failures = extract_missiles(
        ['us_aim9m_sidewinder'], lambda _: {'rocket': rocket}, FIXTURE['names']
    )
    assert failures == []
    old = extract('us_aim9m_sidewinder')['us_aim9m_sidewinder']
    (new,) = missiles
    assert new.guidance == old.guidance
    assert (old.aero.finsLatAccel, old.aero.liftEstimated) == (37.5, None)
    assert (new.aero.finsLatAccel, new.aero.liftEstimated) == (30, True)

    # And `radarSeeker.active: true` became `semiActive: false` (AIM-120C-5) or true (AIM-7M).
    def relaid(stem: str, semi_active: bool) -> Missile:
        rocket = json.loads(json.dumps(FIXTURE['files'][f'gamedata/weapons/rocketguns/{stem}.blk']))
        seeker = rocket['rocket']['guidance']['radarSeeker']
        seeker.pop('active', None)
        seeker['semiActive'] = semi_active
        missiles, failures = extract_missiles([stem], lambda _: rocket, FIXTURE['names'])
        assert failures == []
        return missiles[0]

    assert relaid('us_aim_120c_5', semi_active=False).guidance.seeker == 'arh'
    assert relaid('us_aim7m_sparrow', semi_active=True).guidance.seeker == 'sarh'
