import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 60_000,
    // beforeAll hooks start worker pools and price sequential baselines; under a full
    // parallel run on a laptop they legitimately exceed Vitest's 10 s default.
    hookTimeout: 60_000,
  },
});
