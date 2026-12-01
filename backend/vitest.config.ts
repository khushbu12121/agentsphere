import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://agentsphere:change-me-local-only@localhost:5438/agentsphere_test',
      JWT_SECRET: 'test-secret-test-secret-test-secret',
    },
  },
});
