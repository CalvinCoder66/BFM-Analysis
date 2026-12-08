// Test stand-in for data/missile-files.ts (mocked in setup.ts): copies of five generated missiles,
// matching the weapon ids on the fixture F-14D.
export const files = import.meta.glob<unknown>('./missile-data/*.json', {
  eager: true,
  import: 'default',
});
