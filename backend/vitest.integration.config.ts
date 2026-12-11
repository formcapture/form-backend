import { defineConfig } from 'vitest/config';

/**
 * Integration tests against a real postgrest and database (see integration/docker-compose.yml).
 * They call no vi.mock, so the manual mocks in `__mocks__` (jsonwebtoken, postgrest-js, fs) are NOT applied.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['integration/**/*.int.spec.ts'],
    globalSetup: ['integration/setup/globalSetup.ts'],
    // the tests share one database and read the env set in globalSetup
    fileParallelism: false,
    testTimeout: 30_000,
    // hide the expected error logs of the backend; show them with --silent=false
    silent: true
  }
});
