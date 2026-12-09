import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:5500',
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    channel: 'chrome',
    headless: true,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: undefined,
})
