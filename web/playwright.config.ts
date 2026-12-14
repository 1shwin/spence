import { defineConfig, devices } from '@playwright/test';

// Runs against the real server with a throwaway database. Build the client first.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  use: { ...devices['Pixel 7'], baseURL: 'http://localhost:8099', contextOptions: { reducedMotion: 'reduce' } },
  webServer: {
    command: 'rm -rf node_modules/.e2e && mkdir -p node_modules/.e2e && go run ../cmd/spence',
    env: {
      SPENCE_ADDR: 'localhost:8099', SPENCE_DB: 'node_modules/.e2e/test.db', SPENCE_INSECURE_COOKIES: 'true',
      SPENCE_LIMIT_PARTIES: '1000', SPENCE_LIMIT_JOINS: '1000', SPENCE_LIMIT_FAILURES: '1000',
    },
    stderr: 'ignore',
    url: 'http://localhost:8099/healthz',
  },
});
