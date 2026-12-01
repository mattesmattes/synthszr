import { defineConfig } from '@playwright/test'
import { config as loadDotenv } from 'dotenv'

loadDotenv({ path: '.env.local', quiet: true })

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3199'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list']],
  use: {
    baseURL,
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: {
          command: 'npx next start -p 3199 -H 127.0.0.1',
          url: `${baseURL}/api/languages`,
          reuseExistingServer: false,
          timeout: 60_000,
        },
      }),
})
