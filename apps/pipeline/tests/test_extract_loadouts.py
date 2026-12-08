"""Loadout extraction, against a trimmed copy of the F-14D's real slots and weapon files.

Expected values are worked by hand from the fixture's numbers (quoted in each test).
"""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from bfm_pipeline.extract.basic import ExtractionError, internal_tanks
from bfm_pipeline.extract.loadouts import extract_loadouts, rule_breaks

FIXTURE = json.loads(
    (Path(__file__).parent / 'fixtures/f_14d_loadouts.json').read_text(encoding='utf-8')
)
WING_AREA = 54.5


def files(blk: str) -> dict[str, Any]:
    key = blk.replace('\\', '/').lower().replace('//', '/')
    if key not in FIXTURE['files']:
        raise FileNotFoundError(key)
    return FIXTURE['files'][key]


def extract(unit: dict[str, Any] | None = None):
    return extract_loadouts(
        unit or FIXTURE['unit'], FIXTURE['fm'], WING_AREA, files, FIXTURE['names'], 'f_14d'
    )


def preset(data, slot: int, preset_id: str):
    s = next(s for s in data.stores.slots if s.index == slot)
    return next(p for p in s.presets if p.id == preset_id)


def test_missiles_on_rails_add_their_own_mass_and_drag() -> None:
    data = extract()
    # AIM-54C+: rocket.mass 446.788 kg, dragCx 0.018; two on the front fuselage.
    pair = preset(data, 4, 'aim_54c_x2_fuse')
    assert pair.mass_kg == pytest.approx(893.6)
    assert pair.cd0Delta == pytest.approx(2 * 0.018 / WING_AREA, abs=1e-6)
    assert pair.roles == ['aam']
    assert [(w.name, w.count) for w in pair.weapons] == [('AIM-54C+', 2)]
    assert pair.name == '2× AIM-54C+'


def test_nested_containers_count_the_pod_and_its_rockets() -> None:
    # TER with 2 LAU-10A pods; each pod has its own mass 51.25 kg and dragCx 0.005 and holds four
    # Zuni rockets of 57.25696 kg. The TER has no drag of its own, so the pods' drag counts, and
    # the rockets inside the pods add none: 2 × (51.25 + 4 × 57.25696) = 560.6 kg, 0.01 m².
    ter = preset(extract(), 2, 'ter_lau_10a_left_wing')
    assert ter.mass_kg == pytest.approx(560.6)
    assert ter.cd0Delta == pytest.approx(0.01 / WING_AREA, abs=1e-6)
    assert ter.roles == ['rocket']
    assert [(w.name, w.count) for w in ter.weapons] == [('Zuni Mk32', 8)]


def test_drop_tanks_carry_the_fuel_of_their_flight_model_tank() -> None:
    # us_280gal_drop_tank: payload.mass 90.7 kg, itemIndex1 5 → Mass.Parts.tank6_capacity 863 kg.
    tank = preset(extract(), 3, 'ptb_slot3')
    assert tank.mass_kg == pytest.approx(953.7)
    assert tank.fuel_kg == pytest.approx(863.0)
    assert tank.roles == ['fuel']


def test_countermeasure_pods_weigh_their_override_plus_cartridges() -> None:
    # The unit file gives the BOL pod mass 25 kg; 160 cartridges × 0.09 kg = 14.4 kg.
    assert preset(extract(), 1, 'bol_pod').mass_kg == pytest.approx(39.4)
    assert preset(extract(), 1, 'bol_pod').roles == ['pod']


def test_gun_slot_is_left_out_but_its_ammunition_is_reported() -> None:
    data = extract()
    assert 0 not in {s.index for s in data.stores.slots}
    # m61a1_common: 676 rounds × 0.09979 kg + 60 cartridges × 0.09 kg = 72.9 kg.
    assert data.gun_ammo_kg == pytest.approx(72.9)


def test_slots_get_sides_from_their_index_and_the_balance_flag() -> None:
    sides = {s.index: s.side for s in extract().stores.slots}
    # Slots 3–6 are left out of the balance check (fuselage and intake stations).
    assert sides == {
        1: 'left', 2: 'left', 3: 'centre', 4: 'centre',
        5: 'centre', 6: 'centre', 7: 'right', 8: 'right',
    }  # fmt: skip


def test_bans_and_needs_keep_real_presets_and_drop_dangling_ones() -> None:
    data = extract()
    # The AIM-54A on the wing glove rules out the rear AIM-7 pair.
    glove = preset(data, 2, 'aim_54a')
    assert [(b.slot, b.preset) for b in glove.bans] == [(5, 'aim_7m_x2')]
    # Drop tanks come in pairs, and GBU-12s need the LANTIRN pod.
    assert [(r.slot, r.preset) for r in preset(data, 3, 'ptb_slot3').requires] == [(6, 'ptb_slot6')]
    assert [(r.slot, r.preset) for r in preset(data, 4, 'us_gbu_12_x2').requires] == [
        (7, 'lantirn')
    ]
    # The fixture drops the Mk 82 presets, so bans that name them are left out and reported.
    sparrows = preset(data, 4, 'aim_7m_x2_fuse')
    assert (5, 'aim_54c_x2') in [(b.slot, b.preset) for b in sparrows.bans]
    assert (5, 'us_mk82_x8') not in [(b.slot, b.preset) for b in sparrows.bans]
    assert '4:aim_7m_x2_fuse bans 5:us_mk82_x8' in data.dropped


def test_quick_picks_start_clean_and_total_their_presets() -> None:
    data = extract()
    assert data.loadouts[0].id == 'clean'
    phoenix = next(lo for lo in data.loadouts if lo.id == 'f_14d_aim_54c')
    # Six AIM-54C+ at 446.788 kg (the slot 5 pair uses the `_default` file, same mass): presets
    # are rounded to 0.1 kg first, so 2 × 446.8 + 2 × 893.6, keeping the pick equal to its parts.
    assert phoenix.mass_kg == pytest.approx(2680.8)
    assert phoenix.name == '6× AIM-54C+'
    assert phoenix.selection == {
        '2': 'aim_54c', '4': 'aim_54c_x2_fuse', '5': 'aim_54c_x2', '7': 'aim_54c',
    }  # fmt: skip
    for lo in data.loadouts:
        picked = [preset(data, int(s), p) for s, p in lo.selection.items()]
        assert lo.mass_kg == pytest.approx(sum(p.mass_kg for p in picked), abs=0.1)
        assert lo.cd0Delta == pytest.approx(sum(p.cd0Delta for p in picked), abs=1e-6)
    assert data.rule_breaks == []


def test_load_limit_leaves_out_drop_tank_fuel() -> None:
    # The default load is 4,836 kg with 2 × 863 kg of tank fuel: 3,110 kg against the limit.
    unit = copy.deepcopy(FIXTURE['unit'])
    unit['WeaponSlots']['maxloadMass'] = 3200.0
    data = extract(unit)
    default = next(lo for lo in data.loadouts if lo.id == 'f_14d_default')
    assert default.mass_kg == pytest.approx(4836.0, abs=0.1)
    assert data.rule_breaks == []


def test_game_loadouts_that_break_a_rule_are_left_out() -> None:
    unit = copy.deepcopy(FIXTURE['unit'])
    unit['WeaponSlots']['maxloadMass'] = 3000.0
    data = extract(unit)
    assert 'f_14d_default' not in [lo.id for lo in data.loadouts]
    assert data.rule_breaks == ['f_14d_default: 3110 kg over the 3000 kg maximum load']


def test_rule_breaks_report_bans_either_way_and_missing_needs() -> None:
    stores = extract().stores
    # Only the slot 2 preset lists the ban; picking both breaks it.
    assert rule_breaks(stores, {'2': 'aim_54a', '5': 'aim_7m_x2'}) == ['2:aim_54a bans 5:aim_7m_x2']
    assert rule_breaks(stores, {'3': 'ptb_slot3'}) == ['3:ptb_slot3 needs 6:ptb_slot6']


def test_a_preset_listed_twice_in_a_slot_is_kept_once() -> None:
    unit = copy.deepcopy(FIXTURE['unit'])
    slot1 = unit['WeaponSlots']['WeaponSlot'][1]
    slot1['WeaponPreset'].append(copy.deepcopy(slot1['WeaponPreset'][0]))
    data = extract(unit)
    ids = [p.id for p in next(s for s in data.stores.slots if s.index == 1).presets]
    assert ids.count('aim_9m_default') == 1
    assert '1:aim_9m_default listed twice (kept the first)' in data.dropped


def test_aircraft_without_slots_get_only_the_clean_loadout() -> None:
    data = extract({'weapon_presets': FIXTURE['unit']['weapon_presets']})
    assert data.stores is None
    assert [lo.id for lo in data.loadouts] == ['clean']


def test_missing_weapon_file_fails_loudly() -> None:
    unit = copy.deepcopy(FIXTURE['unit'])
    unit['WeaponSlots']['WeaponSlot'][1]['WeaponPreset'][0]['Weapon'] = [
        {'blk': 'gameData/Weapons/rocketGuns/no_such_missile.blk'}
    ]
    with pytest.raises(ExtractionError, match='no_such_missile'):
        extract(unit)


def test_internal_fuel_leaves_out_drop_tank_tanks() -> None:
    tanks, internal = internal_tanks(FIXTURE['fm'])
    # Tanks 1–5 are internal (2,146 + 1,141 + 2,150 + 956 + 956); 6 and 7 are the drop tanks,
    # which MaxFuelMass0 (9,076 kg) also counts.
    assert internal == pytest.approx(7349.0)
    assert tanks[6] == tanks[7] == 863.0
    assert internal_tanks({'Mass': {'MaxFuelMass0': 2293.0}}) == ({}, None)
