import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // integration tests run separately: npm run test:integration
    include: ['src/**/*.spec.ts'],
    reporters: [
      'default',
      ['vitest-sonar-reporter', { outputFile: 'coverage/sonar-report.xml' }]
    ],
    coverage: {
      provider: 'v8',
      reporter: ['json-summary', 'lcov', 'text'],
      thresholds: {
        lines: 92,
        statements: 92,
        functions: 95,
        branches: 82
      }
    }
  }
});
