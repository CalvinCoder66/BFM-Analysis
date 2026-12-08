"""Milestone 6: pylon slots, the presets each can take, and the rules between them.

The unit file's `WeaponSlots` lists every pylon slot (`WeaponSlot`, by `index`) and the presets it
can carry (`WeaponPreset`). A preset can rule out presets in other slots (`BannedWeaponPreset`)
or need them (`DependentWeaponPreset`, all of them: the F-15C's AIM-7 stations with fuselage tanks
need both tanks). `maxloadMass` caps the total, `maxloadMassLeftConsoles` / `RightConsoles` each
side, and `maxDisbalance` the difference between the sides. The game's named loadouts are in
`weapon_presets`, each a file of `{slot, preset}` picks.

Each preset's `Weapon` entries point at weapon files. Masses come from those files: missiles
(`rocket.mass`), bombs (`bomb.mass`), tanks and pods (`payload.mass`, plus the fuel a drop tank
holds, from the flight model's tank `capacity`), containers (their own mass plus their contents)
and gun or countermeasure pods (their mass plus ammunition). A `Weapon` entry may override the
file's `mass` or `dragCx`.

Store drag is a working guess until a loaded flight checks it: we treat each store's `dragCx` as
a drag area in m², so ΔCD0 = Σ dragCx / wing area. The files' alternative reading, a coefficient
on the store's frontal area, gives about a hundredth of that (0.0002 for six AIM-54s on the
F-14D, against roughly 0.01 for the real aircraft), so a loaded card A tells the two apart.

Slot 0 is the internal gun and countermeasure dispensers. Their mass is already in the aircraft,
except the ammunition, which is reported separately (`gun_ammo_kg`) for the empty mass.
"""

from collections.abc import Callable
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..blkx import as_list
from .basic import ExtractionError, internal_tanks

Role = Literal['aam', 'agm', 'bomb', 'rocket', 'pod', 'fuel']
Side = Literal['left', 'centre', 'right']
GUN_SLOT = 0


# These models mirror the frontend's zod schema (apps/frontend/src/data/aircraft-schema.ts), so
# their field names follow it.
class StoreWeapon(BaseModel):
    id: str
    name: str
    count: int


class PresetRef(BaseModel):
    slot: int
    preset: str


class StorePreset(BaseModel):
    id: str
    name: str
    roles: list[Role]
    weapons: list[StoreWeapon]
    #: Mass of the stores, including any fuel in drop tanks.
    mass_kg: float
    #: Drop-tank fuel within mass_kg. The game's load limits leave it out: every game loadout
    #: with tanks fits `maxloadMass` without their fuel, and a dozen don't with it.
    fuel_kg: float = 0.0
    cd0Delta: float
    bans: list[PresetRef] = Field(default_factory=list)
    requires: list[PresetRef] = Field(default_factory=list)


class StoreSlot(BaseModel):
    index: int
    order: int | None = None
    side: Side
    presets: list[StorePreset]


class Stores(BaseModel):
    maxLoad_kg: float
    maxLoadLeft_kg: float | None = None
    maxLoadRight_kg: float | None = None
    maxDisbalance_kg: float | None = None
    dragValidated: bool = False
    slots: list[StoreSlot]


class Loadout(BaseModel):
    id: str
    name: str
    mass_kg: float
    cd0Delta: float
    #: Slot index (as a string) → preset id.
    selection: dict[str, str]


class LoadoutData(BaseModel):
    #: None for aircraft without customisable slots (none in the current roster).
    stores: Stores | None
    #: Clean first, then the game's named loadouts in the game's order.
    loadouts: list[Loadout]
    #: Ammunition and countermeasures of the internal gun slot, to add to the empty mass.
    gun_ammo_kg: float
    #: References the output leaves out (to slot 0, to presets that don't exist, misspelt keys).
    dropped: list[str]
    #: Game loadouts left out because they break a rule as we read it (the game may not check its
    #: own loadouts, or our reading is wrong).
    rule_breaks: list[str]


class Store(BaseModel):
    """What one `Weapon` entry adds to the aircraft."""

    mass_kg: float
    #: Drop-tank fuel within mass_kg.
    fuel_kg: float = 0.0
    #: Drag area, m² (our reading of `dragCx`).
    drag_m2: float
    roles: set[Role]
    #: The munitions or pods it carries, by weapon file stem: (name, count).
    weapons: dict[str, tuple[str, int]]


Files = Callable[[str], dict[str, Any]]


def _stem(blk: str) -> str:
    return blk.replace('\\', '/').lower().rsplit('/', 1)[-1].removesuffix('.blk')


def _folder(blk: str) -> str:
    parts = [p for p in blk.replace('\\', '/').lower().split('/') if p]
    return parts[2] if len(parts) > 3 else ''


def _name(stem: str, names: dict[str, str]) -> str:
    return names.get(stem) or stem.replace('_', ' ')


class StoreResolver:
    """Turns `Weapon` entries into mass, drag and contents, reading weapon files via `files`."""

    def __init__(self, files: Files, names: dict[str, str], tanks_kg: dict[int, float]) -> None:
        self.files = files
        self.names = names
        #: Fuel capacity of the flight model's tanks by index (`Mass.Parts.tank<n>_capacity`).
        self.tanks_kg = tanks_kg

    def resolve(self, entry: dict[str, Any]) -> Store | None:
        """One `Weapon` entry, or None for placeholders (`dummy_weapon`)."""
        blk = str(entry['blk'])
        stem = _stem(blk)
        if stem == 'dummy_weapon':
            return None
        try:
            data = self.files(blk)
        except FileNotFoundError as error:
            raise ExtractionError(f'weapon file {blk} not found') from error
        own_mass = entry.get('mass')
        own_drag = entry.get('dragCx')

        if 'blk' in data:  # a container: rails, racks or a pod holding other stores
            child = self.resolve({'blk': data['blk']})
            if child is None:
                raise ExtractionError(f'container {blk} holds nothing')
            n = int(entry.get('bullets') or data.get('bullets') or 1)
            pod_drag = own_drag if own_drag is not None else data.get('dragCx')
            return Store(
                mass_kg=float(own_mass if own_mass is not None else data.get('mass', 0.0))
                + n * child.mass_kg,
                fuel_kg=n * child.fuel_kg,
                # A container with its own drag encloses its contents (rocket pods); open rails
                # and racks add their stores' drag.
                drag_m2=float(pod_drag) if pod_drag is not None else n * child.drag_m2,
                roles=child.roles,
                weapons={k: (name, n * count) for k, (name, count) in child.weapons.items()},
            )

        weapon = {stem: (_name(stem, self.names), 1)}
        for key in ('rocket', 'bomb', 'payload'):
            if isinstance(body := data.get(key), dict):
                break
        else:
            if 'bullet' not in data:
                raise ExtractionError(f'weapon file {blk}: no rocket, bomb, payload or bullets')
            # A gun pod or countermeasure pod: its own mass plus its ammunition.
            bullets = int(entry.get('bullets') or data.get('bullets') or 0)
            return Store(
                mass_kg=float(own_mass if own_mass is not None else data.get('mass', 0.0))
                + bullets * _round_mass(data['bullet']),
                drag_m2=float(own_drag if own_drag is not None else data.get('dragCx', 0.0)),
                roles={'pod'},
                weapons=weapon,
            )

        count = int(entry.get('bullets') or 1)
        mass = float(own_mass if own_mass is not None else body['mass'])
        fuel = 0.0
        if body.get('itemType1') == 'fuelTank':
            # `itemIndex1` counts the flight model's tanks from 0; their names count from 1.
            tank = int(body['itemIndex1']) + 1
            if tank not in self.tanks_kg:
                raise ExtractionError(f'drop tank {blk}: no tank{tank}_capacity')
            fuel = self.tanks_kg[tank]
        return Store(
            mass_kg=count * (mass + fuel),
            fuel_kg=count * fuel,
            drag_m2=count * float(own_drag if own_drag is not None else body.get('dragCx', 0.0)),
            roles={_role(key, _folder(blk), data, body)},
            weapons={stem: (weapon[stem][0], count)},
        )


def _round_mass(bullet: Any) -> float:
    """Mean projectile mass of the default belt."""
    rounds = [float(b['mass']) for b in as_list(bullet) if isinstance(b, dict) and 'mass' in b]
    return sum(rounds) / len(rounds) if rounds else 0.0


def _role(key: str, folder: str, data: dict[str, Any], body: dict[str, Any]) -> Role:
    if key == 'payload':
        return 'fuel' if data.get('fuelTankGun') else 'pod'
    if key == 'bomb' or folder == 'bombguns':  # includes rocket-boosted bombs (AASM)
        return 'bomb'
    if body.get('bulletType') == 'aam':
        return 'aam'
    return 'agm' if body.get('guidanceType') else 'rocket'


def _sides(slots: list[dict[str, Any]]) -> dict[int, Side]:
    """Which side each slot is on.

    The files don't say. Slot indices run from one wingtip to the other, so slots below the
    middle index are taken as left and those above as right; slots the game leaves out of the
    balance check (`notUseforDisbalanceCalculation`) are centre. Every roster aircraft has equal
    left and right limits, so which side is called left doesn't change any check.
    """
    indices = [int(s['index']) for s in slots]
    middle = (min(indices) + max(indices)) / 2 if indices else 0.0
    sides: dict[int, Side] = {}
    for s in slots:
        i = int(s['index'])
        if s.get('notUseforDisbalanceCalculation') or i == middle:
            sides[i] = 'centre'
        else:
            sides[i] = 'left' if i < middle else 'right'
    return sides


def _preset_name(weapons: list[StoreWeapon]) -> str:
    return ' + '.join(f'{w.count}× {w.name}' if w.count > 1 else w.name for w in weapons)


def _load_name(presets: list[StorePreset]) -> str:
    totals: dict[str, int] = {}
    for p in presets:
        for w in p.weapons:
            totals[w.name] = totals.get(w.name, 0) + w.count
    return ', '.join(f'{n}× {name}' for name, n in totals.items()) or 'Clean'


def rule_breaks(stores: Stores, selection: dict[str, str]) -> list[str]:
    """The rules a selection breaks, as the frontend applies them (bans count both ways)."""
    slots = {s.index: {p.id: p for p in s.presets} for s in stores.slots}
    sides = {s.index: s.side for s in stores.slots}
    chosen = {int(k): slots[int(k)][v] for k, v in selection.items()}
    breaks: list[str] = []
    for slot, preset in chosen.items():
        for ban in preset.bans:
            if selection.get(str(ban.slot)) == ban.preset:
                breaks.append(f'{slot}:{preset.id} bans {ban.slot}:{ban.preset}')
        for need in preset.requires:
            if selection.get(str(need.slot)) != need.preset:
                breaks.append(f'{slot}:{preset.id} needs {need.slot}:{need.preset}')
    # Load limits count the stores without the fuel in drop tanks.
    total = sum(p.mass_kg - p.fuel_kg for p in chosen.values())
    side_mass = {
        side: sum(p.mass_kg - p.fuel_kg for s, p in chosen.items() if sides[s] == side)
        for side in ('left', 'right')
    }
    if total > stores.maxLoad_kg:
        breaks.append(f'{total:.0f} kg over the {stores.maxLoad_kg:.0f} kg maximum load')
    for side, limit in (('left', stores.maxLoadLeft_kg), ('right', stores.maxLoadRight_kg)):
        if limit is not None and side_mass[side] > limit:
            breaks.append(f'{side} {side_mass[side]:.0f} kg over its {limit:.0f} kg limit')
    imbalance = abs(side_mass['left'] - side_mass['right'])
    if stores.maxDisbalance_kg is not None and imbalance > stores.maxDisbalance_kg:
        breaks.append(f'sides differ by {imbalance:.0f} kg (limit {stores.maxDisbalance_kg:.0f})')
    return breaks


def extract_loadouts(
    unit: dict[str, Any],
    fm: dict[str, Any],
    wing_area_m2: float,
    files: Files,
    names: dict[str, str],
    label: str,
) -> LoadoutData:
    weapon_slots = unit.get('WeaponSlots')
    if not isinstance(weapon_slots, dict) or 'maxloadMass' not in weapon_slots:
        clean = Loadout(id='clean', name='Clean', mass_kg=0.0, cd0Delta=0.0, selection={})
        return LoadoutData(
            stores=None,
            loadouts=[clean],
            gun_ammo_kg=0.0,
            dropped=[f'{label}: no WeaponSlots, so only the clean loadout'],
            rule_breaks=[],
        )
    tanks_kg, _ = internal_tanks(fm)
    resolver = StoreResolver(files, names, tanks_kg)
    raw_slots = sorted(as_list(weapon_slots.get('WeaponSlot')), key=lambda s: int(s['index']))
    pylons = [s for s in raw_slots if int(s['index']) != GUN_SLOT and s.get('WeaponPreset')]
    sides = _sides(pylons)
    known = {int(s['index']): {str(p['name']) for p in as_list(s['WeaponPreset'])} for s in pylons}
    dropped: list[str] = []

    def refs(slot: int, preset: str, raw: Any, kind: str) -> list[PresetRef]:
        kept: list[PresetRef] = []
        for ref in as_list(raw):
            target = PresetRef(slot=int(ref['slot']), preset=str(ref['preset']))
            if target.preset in known.get(target.slot, set()):
                kept.append(target)
            else:
                dropped.append(f'{slot}:{preset} {kind} {target.slot}:{target.preset}')
        return kept

    slots: list[StoreSlot] = []
    for raw in pylons:
        index = int(raw['index'])
        presets: list[StorePreset] = []
        for p in as_list(raw['WeaponPreset']):
            pid = str(p['name'])
            if any(q.id == pid for q in presets):
                # A few files list a preset twice, identically; keep the first.
                dropped.append(f'{index}:{pid} listed twice (kept the first)')
                continue
            stores = [s for w in as_list(p.get('Weapon')) if (s := resolver.resolve(w))]
            weapons: dict[str, tuple[str, int]] = {}
            for s in stores:
                for key, (name, count) in s.weapons.items():
                    weapons[key] = (name, weapons.get(key, (name, 0))[1] + count)
            listed = [StoreWeapon(id=k, name=n, count=c) for k, (n, c) in weapons.items()]
            if 'banedBannedWeaponPreset' in p:
                dropped.append(f'{index}:{pid} misspelt banedBannedWeaponPreset (ignored)')
            presets.append(
                StorePreset(
                    id=pid,
                    name=_preset_name(listed) or pid,
                    roles=sorted({r for s in stores for r in s.roles}),
                    weapons=listed,
                    mass_kg=round(sum(s.mass_kg for s in stores), 1),
                    fuel_kg=round(sum(s.fuel_kg for s in stores), 1),
                    cd0Delta=round(sum(s.drag_m2 for s in stores) / wing_area_m2, 6),
                    bans=refs(index, pid, p.get('BannedWeaponPreset'), 'bans'),
                    requires=refs(index, pid, p.get('DependentWeaponPreset'), 'needs'),
                )
            )
        order = raw.get('order')
        slots.append(
            StoreSlot(
                index=index,
                order=None if order is None else int(order),
                side=sides[index],
                presets=presets,
            )
        )

    def limit(key: str) -> float | None:
        value = weapon_slots.get(key)
        return None if value is None else float(value)

    stores = Stores(
        maxLoad_kg=float(weapon_slots['maxloadMass']),
        maxLoadLeft_kg=limit('maxloadMassLeftConsoles'),
        maxLoadRight_kg=limit('maxloadMassRightConsoles'),
        maxDisbalance_kg=limit('maxDisbalance'),
        slots=slots,
    )
    by_slot = {s.index: {p.id: p for p in s.presets} for s in slots}

    loadouts = [Loadout(id='clean', name='Clean', mass_kg=0.0, cd0Delta=0.0, selection={})]
    breaks: list[str] = []
    seen: set[tuple[tuple[str, str], ...]] = {()}
    for named in as_list((unit.get('weapon_presets') or {}).get('preset')):
        selection: dict[str, str] = {}
        for pick in as_list(files(str(named['blk'])).get('Weapon')):
            slot, preset = int(pick['slot']), str(pick['preset'])
            if slot == GUN_SLOT:
                continue
            if preset in by_slot.get(slot, {}):
                selection[str(slot)] = preset
            else:
                dropped.append(f'loadout {named["name"]} picks missing {slot}:{preset}')
        key = tuple(sorted(selection.items()))
        if key in seen:
            continue
        seen.add(key)
        broken = rule_breaks(stores, selection)
        if broken:
            # The dashboard would flag it as illegal, so it is left out (and reported).
            breaks += [f'{named["name"]}: {b}' for b in broken]
            continue
        picked = [by_slot[int(s)][p] for s, p in sorted(selection.items(), key=lambda x: int(x[0]))]
        loadouts.append(
            Loadout(
                id=str(named['name']),
                name=_load_name(picked),
                mass_kg=round(sum(p.mass_kg for p in picked), 1),
                cd0Delta=round(sum(p.cd0Delta for p in picked), 6),
                selection=selection,
            )
        )

    return LoadoutData(
        stores=stores,
        loadouts=loadouts,
        gun_ammo_kg=round(_gun_ammo(unit, raw_slots, resolver), 1),
        dropped=dropped,
        rule_breaks=breaks,
    )


def _gun_ammo(unit: dict[str, Any], raw_slots: list[dict[str, Any]], r: StoreResolver) -> float:
    """Ammunition (and countermeasures) of slot 0's default preset."""
    gun = next((s for s in raw_slots if int(s['index']) == GUN_SLOT), None)
    if gun is None:
        return 0.0
    presets = as_list(gun.get('WeaponPreset'))
    common = next(
        (
            str(w['preset'])
            for w in as_list((unit.get('commonWeapons') or {}).get('Weapon'))
            if int(w.get('slot', -1)) == GUN_SLOT
        ),
        None,
    )
    preset = next((p for p in presets if p.get('name') == common), presets[0] if presets else None)
    total = 0.0
    for entry in as_list((preset or {}).get('Weapon')):
        if _stem(str(entry['blk'])) == 'dummy_weapon':
            continue
        data = r.files(str(entry['blk']))
        if 'bullet' in data:
            total += int(entry.get('bullets') or data.get('bullets') or 0) * _round_mass(
                data['bullet']
            )
    return total
