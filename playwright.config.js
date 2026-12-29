import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 30000,
  // Exercise deep DOM fixtures in full Chromium. The Windows headless shell can
  // exhaust its renderer stack while laying out the 210-level depth guard case.
  use: {
    baseURL: 'http://127.0.0.1:4173',
    ...(process.platform === 'win32' ? { channel: 'chromium' } : {}),
  },
  webServer: { command: 'node scripts/fixture-server.mjs', url: 'http://127.0.0.1:4173/tests/fixtures/workspace.html', reuseExistingServer: false },
  reporter: [['list'], ['json', { outputFile: 'test-results/playwright.json' }]]
});
