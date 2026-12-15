import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/unit/**/*.test.ts'],
    globalSetup: ['scripts/lib/e2e-doc-counts.mjs'],
    reporters: ['default'],
  },
});
