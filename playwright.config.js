import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: { command: 'node scripts/fixture-server.mjs', url: 'http://127.0.0.1:4173/tests/fixtures/workspace.html', reuseExistingServer: false },
  reporter: [['list'], ['json', { outputFile: 'test-results/playwright.json' }]]
});
