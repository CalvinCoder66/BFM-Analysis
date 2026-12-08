// Every aircraft JSON file in /data/aircraft, and the matchup the dashboard opens on. Tests swap
// this module for src/test/aircraft-files.ts, so they run on fixtures, not the generated data.
export const files = import.meta.glob<unknown>('../../../../data/aircraft/**/*.json', {
  eager: true,
  import: 'default',
});

/** Aircraft ids of the opening matchup; each side starts on its first quick pick. */
export const defaultMatchup = { attacker: 'f-16c-block-50', defender: 'mig-29-9-13' } as const;
