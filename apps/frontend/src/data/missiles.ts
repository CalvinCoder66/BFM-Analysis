import type { Selection, Stores } from './aircraft-schema';
import { files } from './missile-files';
import { type Missile, missileSchema } from './missile-schema';
import { orderedSlots } from './stores';

// Every missile file is validated at load time so a bad edit fails loudly.

export function parseMissileFiles(entries: Record<string, unknown>): Missile[] {
  return Object.entries(entries)
    .map(([path, json]) => {
      const result = missileSchema.safeParse(json);
      if (!result.success) {
        throw new Error(`Invalid missile data in ${path}: ${result.error.message}`);
      }
      return result.data;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Missiles by every weapon id that names them: their own id and their aliases. */
export function missileIndex(missiles: readonly Missile[]): ReadonlyMap<string, Missile> {
  return new Map(missiles.flatMap((m) => [m.id, ...m.aliases].map((id) => [id, m] as const)));
}

export const MISSILES: readonly Missile[] = parseMissileFiles(files);
const INDEX = missileIndex(MISSILES);

/** The missile a loadout weapon id refers to, or undefined for anything else (tanks, bombs). */
export function missileFor(weaponId: string, index = INDEX): Missile | undefined {
  return index.get(weaponId);
}

/** Air-to-air missiles in a load, totalled per missile, in slot order. */
export function carriedMissiles(
  stores: Stores,
  selection: Selection,
  index = INDEX,
): { missile: Missile; count: number }[] {
  const counts = new Map<Missile, number>();
  for (const slot of orderedSlots(stores)) {
    const preset = slot.presets.find((p) => p.id === selection[slot.index]);
    for (const w of preset?.weapons ?? []) {
      const missile = index.get(w.id);
      if (missile) counts.set(missile, (counts.get(missile) ?? 0) + w.count);
    }
  }
  return [...counts].map(([missile, count]) => ({ missile, count }));
}
