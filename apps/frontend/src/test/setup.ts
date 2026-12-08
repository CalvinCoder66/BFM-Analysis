import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Tests use fixed fixture aircraft (src/test/aircraft), not the generated /data/aircraft.
vi.mock('../data/aircraft-files', () => import('./aircraft-files'));
// Likewise five fixture missiles (src/test/missile-data), not the generated /data/missiles.
vi.mock('../data/missile-files', () => import('./missile-files'));

afterEach(() => {
  cleanup();
});
