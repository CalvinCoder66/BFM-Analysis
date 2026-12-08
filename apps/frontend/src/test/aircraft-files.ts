// Test stand-in for data/aircraft-files.ts (mocked in setup.ts): copies of the original mock
// aircraft, so tests don't change when the pipeline regenerates /data/aircraft.
export const files = import.meta.glob<unknown>('./aircraft/*.json', {
  eager: true,
  import: 'default',
});

export const defaultMatchup = { attacker: 'f-16c', defender: 'mig-29' } as const;
