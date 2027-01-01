import { defineConfig, devices } from "@playwright/test";

const artifacts = process.env.WHEEL_ARTIFACTS || "/tmp/wheel-artifacts";

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: `${artifacts}/playwright-results.json` }]],
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "off",
  },
  webServer: {
    command: "WHEEL_RESET_LOCAL=1 node ../scripts/dev.mjs",
    url: "http://127.0.0.1:3000/api/health",
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
