import { defineConfig } from 'vitest/config';

// Tests run against the compiled packages, the same code that ships. Run `pnpm build` first.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          exclude: ['tests/integration/adapters.test.ts'],
          globalSetup: 'tests/integration/setup.ts',
          testTimeout: 60_000,
          hookTimeout: 60_000,
          maxWorkers: 4,
        },
      },
      {
        // On its own: its worker takes every job in the database, including those of other tests.
        test: {
          name: 'adapters',
          include: ['tests/integration/adapters.test.ts'],
          globalSetup: 'tests/integration/setup.ts',
          testTimeout: 60_000,
        },
      },
    ],
  },
});
