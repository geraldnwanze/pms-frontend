import { defineConfig, devices } from '@playwright/test';
import { API_PORT, API_URL, BACKEND_DIR, PAYSTACK_PORT, PAYSTACK_URL, WEB_PORT, WEB_URL } from './e2e/env';

export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  // The tests share one database and switch platform-wide settings, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: WEB_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  // Tall enough that the sign-in form needs no scrolling: a click made right after an automatic scroll was occasionally lost.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 1100 } } }],
  webServer: [
    {
      // A stand-in for Paystack: no test ever reaches a real payment provider.
      command: 'node e2e/fake-paystack.mjs',
      url: `${PAYSTACK_URL}/__calls`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
      env: { E2E_PAYSTACK_PORT: String(PAYSTACK_PORT) },
    },
    {
      command: 'node e2e/start-api.mjs',
      url: `${API_URL}/auth/captcha`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 180_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      env: { PMS_BACKEND_DIR: BACKEND_DIR, E2E_API_PORT: String(API_PORT), E2E_WEB_URL: WEB_URL, E2E_PAYSTACK_PORT: String(PAYSTACK_PORT) },
    },
    {
      // A production build in its own folder, so a running `next dev` is left alone.
      command: `npx next build && npx next start -p ${WEB_PORT}`,
      url: `${WEB_URL}/login`,
      reuseExistingServer: false,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 300_000,
      env: { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_API_URL: API_URL, NEXT_PUBLIC_REVERB_APP_KEY: '' },
    },
  ],
});
