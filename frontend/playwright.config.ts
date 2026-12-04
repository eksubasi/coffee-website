import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests (KAN-115). They drive the real frontend against a real backend with the demo data.
 *
 *   E2E_BASE_URL  where the frontend runs   (default http://localhost:5173)
 *   E2E_API_URL   where the backend runs    (default http://localhost:8000)
 *   E2E_CHROME    optional path to a Chrome/Chromium binary (otherwise Playwright's own browser is used)
 *
 * Start the backend (with `seed_catalog` and `seed_users`) and the frontend first, then: npm run e2e
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME, args: ['--no-sandbox'] } : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
