// CommonJS. One project per LibreChat version, per risk 7 (one fake
// provider serves all four stacks) and risk 11/18 (preview depends on
// external hosts: generous timeouts, no offline run for the P2 suite).
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/ui',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // the fake provider's /_stats counter is shared; see risk 7
  workers: 1,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],                          // -> playwright-report/
    ['json', { outputFile: 'reports/results.json' }],     // -> reports/results.json
  ],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'v0.8.3',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3080' },
    },
    {
      name: 'rc1',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3081' },
    },
    {
      name: 'v0.8.9',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3082' },
    },
    {
      name: 'v0.8.4',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3083' },
    },
  ],
});
