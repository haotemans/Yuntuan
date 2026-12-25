import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  workers: process.env.CI ? 3 : 2,
  reporter: process.env.CI ? [['list'], ['github'], ['./scripts/browser-summary.mjs']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4176',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:4176',
    reuseExistingServer: !process.env.CI,
  },
})
